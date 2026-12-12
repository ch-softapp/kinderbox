import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { run } from './util.js';

const COLORS = [['#ff5a4e', '#8e1f3b'], ['#4cb6ff', '#1b5fa6'], ['#3ddc97', '#118a6a'], ['#ffc93c', '#d9821b'], ['#7c6cf0', '#2e2477'], ['#ff8fb1', '#c2366b']];

/** Erkennt, was für ein Link das ist. */
export function classify(url) {
  let u; try { u = new URL(String(url).trim()); } catch { return null; }
  const h = u.hostname.replace(/^www\.|^m\.|^music\./, '');
  if (h === 'open.spotify.com' || h === 'spotify.link') {
    const m = u.pathname.match(/\/(?:intl-[a-z]+\/)?(album|playlist|episode|show|track|artist)\/([A-Za-z0-9]+)/);
    if (!m) return h === 'spotify.link' ? { kind: 'spotify', type: 'short', url: u.href } : null;
    return { kind: 'spotify', type: m[1], id: m[2], uri: `spotify:${m[1]}:${m[2]}`, url: `https://open.spotify.com/${m[1]}/${m[2]}` };
  }
  if (h === 'youtube.com' || h === 'youtu.be') {
    const list = u.searchParams.get('list');
    const v = h === 'youtu.be' ? u.pathname.slice(1) : u.searchParams.get('v') || (u.pathname.match(/\/(?:shorts|live)\/([\w-]{6,})/) || [])[1];
    if (list && (!v || u.pathname === '/playlist')) return { kind: 'youtube', type: 'playlist', id: list, url: `https://www.youtube.com/playlist?list=${list}` };
    if (v) return { kind: 'youtube', type: 'video', id: v, url: `https://www.youtube.com/watch?v=${v}` };
    if (/^\/(@[\w.-]+|channel\/[\w-]+|c\/[\w-]+)/.test(u.pathname)) return { kind: 'youtube', type: 'channel', url: `https://www.youtube.com${u.pathname.split('/').slice(0, 3).join('/')}/videos` };
    return null;
  }
  return null;
}

export class Library {
  constructor({ store, dataDir, ytdlp = 'yt-dlp', fetchImpl = fetch, autoOffline = true }) {
    this.autoDefault = autoOffline;
    this.store = store; // JsonStore mit { items: [] }
    this.dir = dataDir;
    this.ytdlp = ytdlp;
    this.fetch = fetchImpl;
    for (const d of ['covers', 'media', 'offline']) fs.mkdirSync(path.join(dataDir, d), { recursive: true });
    this.offDir = path.join(dataDir, 'offline');
    this.queue = []; this.busy = false; this.onChange = () => {};
    // Downloads, die beim Ausschalten unterbrochen wurden oder noch warteten (auch nach einer Wiederherstellung), neu anstoßen
    for (const it of this.store.data.items || []) if (it.offline && ['lädt', 'wartet'].includes(it.offline.state)) { it.offline.state = 'wartet'; this.queue.push(it.id); }
    setTimeout(() => this.next(), 2000).unref?.();
    if (!Array.isArray(this.store.data.items)) this.store.data.items = [];
  }
  get items() { return this.store.data.items; }
  publicList() {
    return this.items.map(({ id, title, kind, cover, icon, colors, chapters, source, offline }) => ({ id, t: title, src: kind === 'spotify' ? 'Spotify' : kind === 'youtube' ? 'YouTube' : kind === 'radio' ? 'Radio' : 'Datei', radio: kind === 'radio' || undefined, img: cover ? `media/covers/${cover}` : '', ico: icon || '🎧', c: colors, ch: chapters?.length ? chapters : [0], source,
      off: kind === 'file' ? 'ok' : kind === 'youtube' ? (this.offlineFile(this.get(id)) ? 'ok' : offline ? offline.state : '') : '', offMB: offline && offline.size ? Math.round(offline.size / 1048576) : 0, offErr: offline && offline.state === 'fehler' ? offline.err : '' }));
  }
  get(id) { return this.items.find(i => i.id === id); }

  // ---------- Offline speichern (YouTube) ----------
  get autoOffline() { const v = this.store.data.autoOffline; return v === undefined ? this.autoDefault : !!v; }
  set autoOffline(v) { this.store.data.autoOffline = !!v; this.store.save(); }
  /** Pfad der heruntergeladenen Datei, wenn vorhanden. */
  offlineFile(it) {
    if (!it || it.kind !== 'youtube' || !it.offline || it.offline.state !== 'ok' || !it.offline.file) return null;
    const f = path.join(this.offDir, path.basename(it.offline.file));
    return fs.existsSync(f) ? f : null;
  }
  offlineStats() {
    let used = 0, count = 0;
    for (const f of fs.readdirSync(this.offDir)) { try { used += fs.statSync(path.join(this.offDir, f)).size; count++; } catch {} }
    let free = null; try { const st = fs.statfsSync(this.offDir); free = st.bavail * st.bsize; } catch {}
    const waiting = this.items.filter(i => i.offline && ['wartet', 'lädt'].includes(i.offline.state)).length;
    return { auto: this.autoOffline, usedMB: Math.round(used / 1048576), count, freeMB: free == null ? null : Math.round(free / 1048576), waiting };
  }
  queueOffline(id) {
    const it = this.get(id);
    if (!it || it.kind !== 'youtube') throw Object.assign(new Error('Nur YouTube-Hörspiele können offline gespeichert werden.'), { status: 400 });
    if (this.offlineFile(it) || (it.offline && ['wartet', 'lädt'].includes(it.offline.state))) return it;
    it.offline = { state: 'wartet' }; this.store.save();
    if (!this.queue.includes(id)) this.queue.push(id);
    this.onChange(); this.next(); return it;
  }
  queueAllOffline() { let n = 0; for (const it of this.items) if (it.kind === 'youtube' && !this.offlineFile(it) && !(it.offline && ['wartet', 'lädt'].includes(it.offline.state))) { this.queueOffline(it.id); n++; } return n; }
  dropOffline(id) {
    const it = this.get(id); if (!it || !it.offline) return false;
    this.queue = this.queue.filter(x => x !== id);
    if (it.offline.file) fs.rm(path.join(this.offDir, path.basename(it.offline.file)), () => {});
    delete it.offline; this.store.save(); this.onChange(); return true;
  }
  async next() {
    if (this.busy) return; const id = this.queue.shift(); if (!id) return;
    const it = this.get(id); if (!it || !it.offline || it.offline.state !== 'wartet') return this.next();
    this.busy = true; it.offline.state = 'lädt'; this.store.save(); this.onChange();
    try {
      const stats = this.offlineStats();
      if (stats.freeMB != null && stats.freeMB < 500) throw new Error('Die SD-Karte ist fast voll (unter 500 MB frei).');
      for (const f of fs.readdirSync(this.offDir)) if (f.startsWith(it.ytid + '.')) fs.rmSync(path.join(this.offDir, f), { force: true });
      // mit niedriger Priorität, damit Oberfläche und Wiedergabe flüssig bleiben
      await run('nice', ['-n', '15', this.ytdlp, '-f', 'bestaudio[ext=m4a]/bestaudio/best', '--no-playlist', '--no-progress', '--no-warnings', '-o', path.join(this.offDir, `${it.ytid}.%(ext)s`), it.url], { timeout: 45 * 60000 });
      const file = fs.readdirSync(this.offDir).find(f => f.startsWith(it.ytid + '.') && !/\.(part|ytdl|tmp)$/.test(f));
      if (!file) throw new Error('Download ohne Datei beendet.');
      if (this.get(id) !== it || !it.offline) { fs.rmSync(path.join(this.offDir, file), { force: true }); }
      else it.offline = { state: 'ok', file, size: fs.statSync(path.join(this.offDir, file)).size, at: Date.now() };
    } catch (e) {
      if (it.offline) it.offline = { state: 'fehler', err: String(e.message || e).replace(/^.*?ERROR:\s*/s, '').slice(0, 200) };
    }
    this.store.save(); this.busy = false; this.onChange(); this.next();
  }
  newId() { return crypto.randomBytes(5).toString('hex'); }
  colors() { return COLORS[this.items.length % COLORS.length]; }

  async saveCover(id, url) {
    if (!url || !/^https:\/\//.test(url)) return '';
    try {
      const r = await this.fetch(url);
      if (!r.ok) return '';
      const type = r.headers.get('content-type') || '';
      if (type && !type.startsWith('image/')) return '';
      const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 5e6) return '';
      const name = `${id}.${ext}`;
      fs.writeFileSync(path.join(this.dir, 'covers', name), buf);
      return name;
    } catch { return ''; }
  }

  async add(url, { title, duration } = {}) {
    const c = classify(url);
    if (!c) throw Object.assign(new Error('Das ist kein Spotify- oder YouTube-Link.'), { status: 400 });
    if (c.kind === 'spotify') return [await this.addSpotify(c, title)];
    // aus der Suche: Titel und Länge sind schon bekannt – kein langsamer yt-dlp-Aufruf auf dem Pi nötig
    if (c.type === 'video' && title && Number(duration) > 0) {
      if (this.items.some(i => i.kind === 'youtube' && i.ytid === c.id)) throw Object.assign(new Error('Ist schon in der Bibliothek.'), { status: 409 });
      return [await this.pushYt({ id: c.id, title: String(title), duration: Number(duration), thumb: `https://i.ytimg.com/vi/${c.id}/hqdefault.jpg` })];
    }
    return this.addYouTube(c, title);
  }

  async addSpotify(c, title) {
    if (c.uri && this.items.some(i => i.uri === c.uri)) throw Object.assign(new Error('Ist schon in der Bibliothek.'), { status: 409 });
    let meta = {};
    try {
      const r = await this.fetch('https://open.spotify.com/oembed?url=' + encodeURIComponent(c.url));
      if (r.ok) meta = await r.json();
    } catch { /* offline: Titel bleibt leer */ }
    let uri = c.uri;
    if (!uri && meta.iframe_url) { const m = String(meta.iframe_url).match(/embed\/(\w+)\/([A-Za-z0-9]+)/); if (m) uri = `spotify:${m[1]}:${m[2]}`; }
    if (!uri) throw Object.assign(new Error('Spotify-Link konnte nicht aufgelöst werden.'), { status: 400 });
    const id = this.newId();
    const item = { id, kind: 'spotify', uri, source: c.url, title: title || meta.title || 'Spotify-Hörspiel', icon: '🎧', colors: this.colors(), chapters: [], added: Date.now() };
    item.cover = await this.saveCover(id, meta.thumbnail_url);
    this.items.push(item); this.store.save();
    return item;
  }

  async ytInfo(url, flat) {
    const args = ['-J', '--no-warnings', '--skip-download'];
    if (flat) args.push('--flat-playlist');
    args.push(url);
    const out = await run(this.ytdlp, args, { timeout: 120000 });
    return JSON.parse(out);
  }

  async addYouTube(c, title) {
    if (c.type === 'video') {
      if (this.items.some(i => i.kind === 'youtube' && i.ytid === c.id)) throw Object.assign(new Error('Ist schon in der Bibliothek.'), { status: 409 });
      const j = await this.ytInfo(c.url, false);
      return [await this.pushYt({ id: j.id, title: title || j.title, duration: j.duration, thumb: j.thumbnail, chapters: j.chapters })];
    }
    const j = await this.ytInfo(c.url, true);
    const entries = (j.entries || []).filter(e => e && e.id && !this.items.some(i => i.ytid === e.id)).slice(0, 200);
    const added = [];
    for (const e of entries) {
      const thumb = e.thumbnails?.length ? e.thumbnails[e.thumbnails.length - 1].url : `https://i.ytimg.com/vi/${e.id}/hqdefault.jpg`;
      added.push(await this.pushYt({ id: e.id, title: e.title, duration: e.duration, thumb }));
    }
    return added;
  }

  // ---------- Radio (Livestreams aus der offenen Radio-Browser-Datenbank) ----------
  async rb(pathq) {
    let last;
    for (const host of ['de1.api.radio-browser.info', 'de2.api.radio-browser.info', 'fi1.api.radio-browser.info']) {
      try { const r = await this.fetch(`https://${host}${pathq}`, { headers: { 'user-agent': 'Kinderbox/1.0' } }); if (r.ok) return await r.json(); last = new Error('Radio-Datenbank: ' + r.status); } catch (e) { last = e; }
    }
    throw Object.assign(new Error('Radio-Datenbank nicht erreichbar (Internet?)'), { status: 502, cause: last });
  }
  async radioSearch(q) {
    const j = await this.rb(`/json/stations/search?name=${encodeURIComponent(String(q).slice(0, 60))}&limit=25&hidebroken=true&order=clickcount&reverse=true`);
    return (Array.isArray(j) ? j : []).filter(x => /^https?:\/\//.test(x.url_resolved || x.url)).map(x => ({ uuid: x.stationuuid, name: String(x.name || '').trim().slice(0, 80), logo: /^https:\/\//.test(x.favicon || '') ? x.favicon : '', country: x.countrycode || '', tags: String(x.tags || '').split(',').slice(0, 3).join(', '), codec: x.codec || '', kbps: x.bitrate || 0, url: x.url_resolved || x.url }));
  }
  async addRadio({ uuid, name, url, logo }) {
    if (!/^https?:\/\//.test(String(url || ''))) throw Object.assign(new Error('Ungültige Stream-Adresse'), { status: 400 });
    if (uuid && this.items.some(i => i.kind === 'radio' && i.rbid === uuid)) throw Object.assign(new Error('Der Sender ist schon da.'), { status: 409 });
    const id = this.newId();
    const item = { id, kind: 'radio', rbid: String(uuid || '').slice(0, 64), url: String(url), title: String(name || 'Radio').slice(0, 80), icon: '📻', colors: this.colors(), chapters: [0], added: Date.now() };
    if (logo) item.cover = await this.saveCover(id, logo).catch(() => undefined);
    this.items.push(item); this.store.save(); this.onChange?.();
    return item;
  }
  /** Aktuelle Stream-Adresse holen (Sender ändern sie gelegentlich); zählt nebenbei einen Klick, wie es die Datenbank wünscht. */
  async radioUrl(item) {
    if (item.rbid) { try { const j = await this.rb(`/json/url/${encodeURIComponent(item.rbid)}`); if (j && /^https?:\/\//.test(j.url || '')) { if (j.url !== item.url) { item.url = j.url; this.store.save(); } } } catch {} }
    return item.url;
  }

  async pushYt({ id: ytid, title, duration, thumb, chapters }) {
    const id = this.newId();
    const ch = Array.isArray(chapters) && chapters.length > 1 ? chapters.map(x => Math.round(x.end_time - x.start_time)) : [Math.round(duration || 0)];
    const item = { id, kind: 'youtube', ytid, url: `https://www.youtube.com/watch?v=${ytid}`, title: String(title || 'YouTube-Hörspiel').slice(0, 120), icon: '🎧', colors: this.colors(), chapters: ch, chapterStarts: Array.isArray(chapters) && chapters.length > 1 ? chapters.map(x => x.start_time) : [0], added: Date.now() };
    item.cover = await this.saveCover(id, thumb);
    this.items.push(item); this.store.save();
    if (this.autoOffline) this.queueOffline(id);
    return item;
  }

  async search(q) {
    const out = await run(this.ytdlp, ['-J', '--flat-playlist', '--no-warnings', `ytsearch12:${q}`], { timeout: 60000 });
    const j = JSON.parse(out);
    return (j.entries || []).map(e => ({ id: e.id, title: e.title, duration: e.duration, channel: e.channel || e.uploader || '', thumb: `https://i.ytimg.com/vi/${e.id}/mqdefault.jpg`, url: `https://www.youtube.com/watch?v=${e.id}` }));
  }

  addFile({ title, file, durations }) {
    const id = this.newId();
    const item = { id, kind: 'file', files: Array.isArray(file) ? file : [file], title: title || 'Hörspiel', icon: '🎵', colors: this.colors(), chapters: durations || [0], added: Date.now() };
    this.items.push(item); this.store.save();
    return item;
  }

  update(id, patch) {
    const it = this.get(id); if (!it) return null;
    if (typeof patch.title === 'string') it.title = patch.title.slice(0, 120);
    if (typeof patch.icon === 'string') it.icon = patch.icon.slice(0, 8);
    this.store.save();
    return it;
  }

  move(id, dir) {
    const i = this.items.findIndex(x => x.id === id), j = i + (dir < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= this.items.length) return false;
    [this.items[i], this.items[j]] = [this.items[j], this.items[i]];
    this.store.save(); return true;
  }

  remove(id) {
    const i = this.items.findIndex(x => x.id === id); if (i < 0) return false;
    const [it] = this.items.splice(i, 1);
    if (it.cover) fs.rm(path.join(this.dir, 'covers', it.cover), () => {});
    if (it.kind === 'file') for (const f of it.files) fs.rm(path.join(this.dir, 'media', path.basename(f)), () => {});
    if (it.offline && it.offline.file) fs.rm(path.join(this.offDir, path.basename(it.offline.file)), () => {});
    this.queue = this.queue.filter(x => x !== id);
    this.store.save(); return true;
  }
}
