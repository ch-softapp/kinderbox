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
  constructor({ store, dataDir, ytdlp = 'yt-dlp', fetchImpl = fetch }) {
    this.store = store; // JsonStore mit { items: [] }
    this.dir = dataDir;
    this.ytdlp = ytdlp;
    this.fetch = fetchImpl;
    for (const d of ['covers', 'media']) fs.mkdirSync(path.join(dataDir, d), { recursive: true });
    if (!Array.isArray(this.store.data.items)) this.store.data.items = [];
  }
  get items() { return this.store.data.items; }
  publicList() {
    return this.items.map(({ id, title, kind, cover, icon, colors, chapters, source }) => ({ id, t: title, src: kind === 'spotify' ? 'Spotify' : kind === 'youtube' ? 'YouTube' : 'Datei', img: cover ? `media/covers/${cover}` : '', ico: icon || '🎧', c: colors, ch: chapters?.length ? chapters : [0], source }));
  }
  get(id) { return this.items.find(i => i.id === id); }
  newId() { return crypto.randomBytes(5).toString('hex'); }
  colors() { return COLORS[this.items.length % COLORS.length]; }

  async saveCover(id, url) {
    if (!url || !/^https:\/\//.test(url)) return '';
    try {
      const r = await this.fetch(url);
      if (!r.ok) return '';
      const type = r.headers.get('content-type') || '';
      const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 5e6) return '';
      const name = `${id}.${ext}`;
      fs.writeFileSync(path.join(this.dir, 'covers', name), buf);
      return name;
    } catch { return ''; }
  }

  async add(url, { title } = {}) {
    const c = classify(url);
    if (!c) throw Object.assign(new Error('Das ist kein Spotify- oder YouTube-Link.'), { status: 400 });
    if (c.kind === 'spotify') return [await this.addSpotify(c, title)];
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

  async pushYt({ id: ytid, title, duration, thumb, chapters }) {
    const id = this.newId();
    const ch = Array.isArray(chapters) && chapters.length > 1 ? chapters.map(x => Math.round(x.end_time - x.start_time)) : [Math.round(duration || 0)];
    const item = { id, kind: 'youtube', ytid, url: `https://www.youtube.com/watch?v=${ytid}`, title: String(title || 'YouTube-Hörspiel').slice(0, 120), icon: '🎧', colors: this.colors(), chapters: ch, chapterStarts: Array.isArray(chapters) && chapters.length > 1 ? chapters.map(x => x.start_time) : [0], added: Date.now() };
    item.cover = await this.saveCover(id, thumb);
    this.items.push(item); this.store.save();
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
    this.store.save(); return true;
  }
}
