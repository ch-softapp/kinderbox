import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';

/** Steuert mpv über die JSON-IPC-Schnittstelle (YouTube über yt-dlp und lokale Dateien). */
export class MpvEngine extends EventEmitter {
  constructor({ bin = 'mpv', socket, ytdlp = 'yt-dlp', extraArgs = [], spawnMpv = true }) {
    super();
    Object.assign(this, { bin, socket, ytdlp, extraArgs, spawnMpv });
    this.reqId = 0; this.pending = new Map(); this.props = { 'time-pos': 0, pause: true, duration: 0, 'playlist-pos': 0, 'idle-active': true };
    this.conn = null; this.buf = '';
  }
  async start() {
    if (this.spawnMpv) {
      fs.mkdirSync(path.dirname(this.socket), { recursive: true });
      try { fs.rmSync(this.socket); } catch {}
      const proc = spawn(this.bin, ['--idle=yes', '--no-video', '--no-terminal', `--input-ipc-server=${this.socket}`, '--ytdl-format=bestaudio/best',
        `--script-opts=ytdl_hook-ytdl_path=${this.ytdlp}`, '--keep-open=no', ...this.extraArgs], { stdio: ['ignore', 'ignore', 'pipe'] });
      this.proc = proc; let err = '';
      proc.stderr?.on('data', d => { err = (err + d).slice(-1500); });
      proc.on('error', e => console.log('mpv lässt sich nicht starten: ' + e.message));
      // Abgestürzt oder beendet: Grund ins Protokoll und neu starten (nur, wenn es noch der aktuelle Prozess ist)
      proc.on('exit', (code, sig) => {
        if (this.proc !== proc) return;
        console.log(`mpv beendet (${sig || code})${err.trim() ? ': ' + err.trim().split('\n').slice(-4).join(' | ') : ''}`);
        this.conn = null; this.proc = null; this.restarts = (this.restarts || 0) + 1;
        setTimeout(() => this.start().catch(e => console.log('mpv: ' + e.message)), Math.min(30000, 3000 * this.restarts));
      });
    }
    // auf dem Pi 3 braucht mpv beim Hochfahren (neben Browser und Server) manchmal deutlich länger als 10 Sekunden
    for (let i = 0; i < 150 && !this.conn; i++) {
      try { await this.connect(); } catch { await new Promise(r => setTimeout(r, 200)); }
    }
    if (!this.conn) throw new Error('mpv nicht erreichbar');
    this.restarts = 0;
  }
  connect() {
    return new Promise((resolve, reject) => {
      const c = net.createConnection(this.socket);
      c.once('connect', () => { this.conn = c; let n = 1; for (const p of ['time-pos', 'pause', 'duration', 'playlist-pos', 'idle-active', 'chapter']) this.send(['observe_property', n++, p]).catch(() => {}); resolve(); });
      c.once('error', reject);
      c.on('data', d => this.onData(d));
      c.on('close', () => { if (this.conn === c) this.conn = null; });
    });
  }
  onData(d) {
    this.buf += d;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
      if (!line.trim()) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.request_id && this.pending.has(m.request_id)) { const p = this.pending.get(m.request_id); this.pending.delete(m.request_id); m.error === 'success' ? p.res(m.data) : p.rej(new Error(m.error)); }
      else if (m.event === 'property-change') { this.props[m.name] = m.data; this.emit('change', m.name); }
      else if (m.event === 'end-file') this.emit('end', m.reason);
      else if (m.event === 'file-loaded') this.emit('loaded');
    }
  }
  async send(command) {
    // Selbstheilung: Verbindung weg? Einmal neu verbinden bzw. mpv neu starten, statt dem Kind einen Fehler zu zeigen
    if (!this.conn && this.spawnMpv) {
      try { await this.connect(); } catch { if (!this.proc) { this.restarts = 0; await this.start().catch(() => {}); } else { for (let i = 0; i < 25 && !this.conn; i++) { try { await this.connect(); } catch { await new Promise(r => setTimeout(r, 200)); } } } }
    }
    if (!this.conn) throw new Error('Der Hörspiel-Player startet gerade neu. Bitte gleich nochmal probieren.');
    const request_id = ++this.reqId;
    return new Promise((res, rej) => {
      this.pending.set(request_id, { res, rej });
      this.conn.write(JSON.stringify({ command, request_id }) + '\n');
      setTimeout(() => { if (this.pending.delete(request_id)) rej(new Error('mpv antwortet nicht')); }, 5000);
    });
  }
  async play(item, chapter = 0, pos = 0) {
    const urls = item.kind === 'file' ? item.files : [item.localFile || item.url];
    let start = pos, idx = 0;
    if (item.kind === 'file') idx = Math.max(0, Math.min(chapter, urls.length - 1));
    else if (item.chapterStarts && item.chapterStarts[chapter] != null) start = item.chapterStarts[chapter] + pos;
    this.offset = idx;
    await this.send(['set_property', 'start', start > 0 ? `+${Math.floor(start)}` : 'none']);
    await this.send(['set_property', 'pause', false]);
    await this.send(['set_property', 'aid', 'auto']).catch(() => {});
    await this.send(['loadfile', urls[idx], 'replace']);
    for (const u of urls.slice(idx + 1)) await this.send(['loadfile', u, 'append']);
    this.once('loaded', () => this.send(['set_property', 'start', 'none']).catch(() => {}));
  }
  // Beim Pausieren den Tonausgang freigeben (aid=no): Über HDMI kann nur ein Programm gleichzeitig Ton ausgeben,
  // sonst blieben Spiele und Ansagen stumm, solange ein Hörspiel pausiert ist.
  async pause() { await this.send(['set_property', 'pause', true]); await this.send(['set_property', 'aid', 'no']).catch(() => {}); }
  async resume() { await this.send(['set_property', 'aid', 'auto']).catch(() => {}); return this.send(['set_property', 'pause', false]); }
  stop() { return this.send(['stop']); }
  seek(sec) { return this.send(['seek', sec, 'absolute']); }
  /** Status relativ zum Element: Kapitel und Position innerhalb des Kapitels. */
  status(item) {
    const t = Number(this.props['time-pos']) || 0;
    if (item.kind === 'file') return { chapter: (this.offset || 0) + (Number(this.props['playlist-pos']) || 0), pos: t, dur: Number(this.props.duration) || 0, playing: !this.props.pause && !this.props['idle-active'] };
    const st = item.chapterStarts || [0];
    let ch = 0; for (let i = 0; i < st.length; i++) if (t >= st[i]) ch = i;
    return { chapter: ch, pos: t - st[ch], playing: !this.props.pause && !this.props['idle-active'] };
  }
}

/** Steuert go-librespot über dessen lokale HTTP-API (Spotify Premium nötig). */
export class SpotifyEngine extends EventEmitter {
  constructor({ api = 'http://127.0.0.1:3678', fetchImpl = fetch }) { super(); this.api = api.replace(/\/$/, ''); this.fetch = fetchImpl; this.last = null; }
  async call(p, body, method = 'POST') {
    const r = await this.fetch(this.api + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) throw new Error(`go-librespot ${p}: ${r.status}`);
    const t = await r.text(); return t ? JSON.parse(t) : null;
  }
  async tracks(item) {
    if (item.tracks) return item.tracks;
    try {
      const j = await this.call('/context/tracks?uri=' + encodeURIComponent(item.uri), null, 'GET');
      const list = Array.isArray(j) ? j : j?.tracks || j?.items || [];
      item.tracks = list.map(t => ({ uri: t.uri, dur: Math.round((t.duration || t.duration_ms || 0) / 1000) })).filter(t => t.uri);
      if (item.tracks.length) item.chapters = item.tracks.map(t => t.dur);
    } catch { item.tracks = []; }
    return item.tracks;
  }
  async play(item, chapter = 0, pos = 0) {
    const tr = await this.tracks(item);
    const body = { uri: item.uri, paused: false };
    if (tr[chapter]) body.skip_to_uri = tr[chapter].uri;
    await this.call('/player/play', body);
    if (pos > 2) setTimeout(() => this.call('/player/seek', { position: Math.round(pos * 1000) }).catch(() => {}), 1200);
  }
  pause() { return this.call('/player/pause'); }
  resume() { return this.call('/player/resume'); }
  stop() { return this.call('/player/pause'); }
  seek(sec) { return this.call('/player/seek', { position: Math.round(sec * 1000) }); }
  async poll() { this.last = await this.call('/status', null, 'GET'); return this.last; }
  status(item) {
    const s = this.last; if (!s || !s.track) return { chapter: 0, pos: 0, playing: false };
    let ch = (item.tracks || []).findIndex(t => t.uri === s.track.uri);
    if (ch < 0) ch = Math.max(0, (s.track.track_number || 1) - 1);
    return { chapter: ch, pos: (s.track.position || 0) / 1000, dur: (s.track.duration || 0) / 1000, playing: !s.paused && !s.stopped };
  }
}

/** Gemeinsame Wiedergabe: merkt sich Positionen und meldet den Status. */
export class Player extends EventEmitter {
  constructor({ library, store, mpv, spotify }) {
    super();
    Object.assign(this, { library, store, mpv, spotify });
    if (!store.data.pos) store.data.pos = {};
    this.cur = null; this.timer = setInterval(() => this.tick().catch(() => {}), 1000);
    this.timer.unref?.();
    mpv?.on('end', reason => { if (this.cur && this.engine() === mpv && reason === 'eof') this.ended(); });
  }
  engine(item = this.cur) { return item && item.kind === 'spotify' ? this.spotify : this.mpv; }
  async play(id, chapter, pos) {
    const item = this.library.get(id); if (!item) throw Object.assign(new Error('Unbekanntes Hörspiel'), { status: 404 });
    if (this.cur && this.cur.id !== id) await this.engine().stop().catch(() => {});
    if (item.kind === 'radio') { // Livestream: keine Position, aktuelle Adresse holen
      this.cur = item; this.playing = true;
      if (this.library.radioUrl) await this.library.radioUrl(item);
      await this.mpv.play(item, 0, 0); this.emitStatus({ chapter: 0, pos: 0, playing: true }); return;
    }
    const saved = this.store.data.pos[id] || { chapter: 0, pos: 0 };
    const ch = chapter ?? saved.chapter, p = pos ?? (chapter == null ? saved.pos : 0);
    this.cur = item; this.playing = true;
    const local = this.library.offlineFile ? this.library.offlineFile(item) : null;
    await this.engine().play(local ? { ...item, localFile: local } : item, ch, p);
    this.emitStatus({ chapter: ch, pos: p, playing: true });
  }
  async pause() { if (!this.cur) return; await this.engine().pause(); this.playing = false; this.remember(); this.emitStatus(); }
  async resume() { if (!this.cur) return; await this.engine().resume(); this.playing = true; this.emitStatus(); }
  async chapter(i) { if (!this.cur || this.cur.kind === 'radio') return; await this.play(this.cur.id, Math.max(0, Math.min(i, (this.cur.chapters?.length || 1) - 1)), 0); }
  async seek(sec) {
    if (!this.cur) return; const st = this.engine().status(this.cur);
    const base = this.cur.kind === 'youtube' && this.cur.chapterStarts ? this.cur.chapterStarts[st.chapter] || 0 : 0;
    await this.engine().seek(base + sec);
  }
  ended() { if (!this.cur) return; this.store.data.pos[this.cur.id] = { chapter: 0, pos: 0 }; this.store.save(); this.playing = false; this.emitStatus({ playing: false, chapter: 0, pos: 0 }); }
  remember() {
    if (!this.cur || this.cur.kind === 'radio') return; const st = this.engine().status(this.cur);
    this.store.data.pos[this.cur.id] = { chapter: st.chapter, pos: Math.floor(st.pos) }; this.store.save();
  }
  /** Schlaf-Timer: nach min Minuten pausieren (0 = aus) */
  sleep(min) { this.sleepAt = min > 0 ? Date.now() + Math.min(180, min) * 60e3 : 0; this.emitStatus(); }
  async tick() {
    if (this.sleepAt && Date.now() >= this.sleepAt) { this.sleepAt = 0; await this.pause().catch(() => {}); }
    if (!this.cur) return;
    if (this.engine() === this.spotify) await this.spotify.poll().catch(() => {});
    if (this.playing) { this.n = (this.n || 0) + 1; if (this.n % 5 === 0) this.remember(); }
    this.emitStatus();
  }
  emitStatus(over = {}) {
    if (!this.cur) return;
    const st = { ...this.engine().status(this.cur), ...over };
    if (st.dur && this.cur.kind !== 'youtube' && this.cur.kind !== 'radio') {
      if (!this.cur.chapters?.length) this.cur.chapters = [];
      if (!this.cur.chapters[st.chapter]) { this.cur.chapters[st.chapter] = Math.round(st.dur); this.library.store.save(); }
    }
    this.emit('status', { type: 'player', id: this.cur.id, playing: !!st.playing, chapter: st.chapter || 0, pos: Math.max(0, Math.floor(st.pos || 0)), chapters: this.cur.chapters?.length ? this.cur.chapters : [Math.round(st.dur || 0)], live: this.cur.kind === 'radio' || undefined, sleep: this.sleepAt ? Math.ceil((this.sleepAt - Date.now()) / 60e3) : 0 });
  }
}
