import { Display } from './display.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { WebSocketServer } from 'ws';
import { JsonStore, mergeState } from './store.js';
import { Library } from './library.js';
import { Player, MpvEngine, SpotifyEngine } from './player.js';
import { AI, TTS, STT, HomeAssistant, Hardware, AZURE_VOICES, AZURE_DEFAULT } from './services.js';
import { readBody, readJson, run } from './util.js';
import { Audio } from './audio.js';
import { Bluetooth } from './bt.js';
import { Scratch } from './scratch.js';
import { makeBackup, openBackup, restoreFiles } from './backup.js';
import { Updater } from './updater.js';
import { collectMemories, renderYearbook, backup, Weather } from './memories.js';
import QRCode from 'qrcode';
import { Photos } from './photos.js';
import { Wifi } from './wifi.js';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.webm': 'audio/webm', '.svg': 'image/svg+xml', '.gif': 'image/gif', '.wasm': 'application/wasm', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.ico': 'image/x-icon', '.sb3': 'application/x.scratch.sb3', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8' };
const AUDIO_EXT = { 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a', 'audio/ogg': '.ogg', 'audio/webm': '.webm', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/wave': '.wav', 'video/webm': '.webm' };
const IMG_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
const SPELLS = ['kreis', 'hoch', 'runter', 'schuetteln', 'stoss'];

// Adresse der Box im Heimnetz (für QR-Codes: „localhost“ funktioniert auf dem Handy nicht)
export function lanAddr(nets = os.networkInterfaces()) {
  const all = Object.entries(nets).flatMap(([n, l]) => (l || []).map(x => ({ n, ...x }))).filter(x => (x.family === 'IPv4' || x.family === 4) && !x.internal);
  const pick = all.find(x => /^wlan|^eth|^en|^wl/.test(x.n) && !x.address.startsWith('169.254.')) || all[0];
  return pick ? pick.address : '';
}

export function createApp(cfg, deps = {}) {
  const dataDir = cfg.dataDir;
  for (const d of ['rec', 'family', 'files', 'drawings']) fs.mkdirSync(path.join(dataDir, 'media', d), { recursive: true });
  const stateStore = deps.stateStore || new JsonStore(path.join(dataDir, 'state.json'), { pin: '0000' });
  const libStore = deps.libStore || new JsonStore(path.join(dataDir, 'library.json'), { items: [], pos: {} });
  const recStore = deps.recStore || new JsonStore(path.join(dataDir, 'recordings.json'), { rec: [], family: [], drawings: [] });
  if (!Array.isArray(recStore.data.drawings)) recStore.data.drawings = [];
  // Mehrere Kinder: jedes hat seinen eigenen Stand (Sterne, Wesen, Album, Stufen …); Haus-Einstellungen sind gemeinsam
  const SHARED = ['pin', 'lat', 'lon', 'wxPlace', 'frame', 'boxVoices', 'vol', 'max', 'nightStory', 'huntPlan', 'huntRun'];
  const profStore = deps.profStore || new JsonStore(path.join(dataDir, 'profiles.json'), null);
  if (!profStore.data || !Array.isArray(profStore.data.list) || !profStore.data.list.length) { profStore.data = { cur: 'p1', list: [{ id: 'p1', name: stateStore.data.kidName || 'Kind 1', ico: '🦊' }], saved: {} }; profStore.save(true); }
  profStore.data.saved = profStore.data.saved || {};
  if (!profStore.data.list.some(x => x.id === profStore.data.cur)) profStore.data.cur = profStore.data.list[0].id;
  stateStore.data.__prof = profStore.data.cur;
  const switchProfile = id => {
    const cur = profStore.data.cur; if (id === cur) return;
    const mine = {}, shared = {};
    for (const [k, v] of Object.entries(stateStore.data)) (SHARED.includes(k) ? shared : mine)[k] = v;
    delete mine.__prof; profStore.data.saved[cur] = mine;
    const next = profStore.data.saved[id] || { kidName: profStore.data.list.find(x => x.id === id)?.name || '' };
    delete profStore.data.saved[id];
    stateStore.data = { ...next, ...shared, __prof: id };
    profStore.data.cur = id; profStore.save(true); stateStore.save(true);
    broadcast({ type: 'profile', cur: id });
  };
  if (!stateStore.data.pin) stateStore.data.pin = '0000';
  const library = deps.library || new Library({ store: libStore, dataDir, ytdlp: cfg.ytdlp.bin, fetchImpl: deps.fetch, autoOffline: cfg.offlineAuto !== false });
  library.onChange = () => broadcast({ type: 'library' });
  const photos = deps.photos || new Photos(dataDir);
  const wifi = deps.wifi || new Wifi(cfg.wifi || {}, { log: m => console.log(m) });
  wifi.onChange = () => broadcast({ type: 'wifi' });
  // Handy im Notfall-Hotspot der Box (10.42.0.x) darf ohne PIN ein WLAN eintragen
  const hotspotClient = req => wifi.hotspotOn && /^(::ffff:)?10\.42\.0\.\d+$/.test(req.socket.remoteAddress || '');
  const mpv = deps.mpv || new MpvEngine({ bin: cfg.mpv.bin, socket: cfg.mpv.socket, ytdlp: cfg.ytdlp.bin, extraArgs: cfg.mpv.extraArgs });
  const spotify = deps.spotify || new SpotifyEngine({ api: cfg.spotify.api, fetchImpl: deps.fetch });
  const player = new Player({ library, store: libStore, mpv, spotify });
  // Schlüssel aus dem Eltern-Menü (überschreiben die Werte aus config.json)
  const keysFile = path.join(dataDir, 'keys.json');
  let keys = {}; try { keys = JSON.parse(fs.readFileSync(keysFile, 'utf8')) || {}; } catch {}
  cfg.tts.azure = cfg.tts.azure || {}; cfg.update = cfg.update || {};
  const base = { azure: cfg.tts.azure.key || '', region: cfg.tts.azure.region || 'westeurope', ai: cfg.ai.apiKey || '', openai: cfg.stt.openaiKey || '', github: cfg.update.token || '' };
  const applyKeys = () => {
    cfg.tts.azure.key = keys.azure || base.azure; cfg.tts.azure.region = keys.region || base.region;
    cfg.ai.apiKey = keys.ai || base.ai; cfg.stt.openaiKey = keys.openai || base.openai; cfg.update.token = keys.github || base.github;
  };
  applyKeys();
  queueMicrotask(() => ensureHotspotPw());
  const keyInfo = () => Object.fromEntries(['azure', 'ai', 'openai', 'github'].map(k => {
    const v = keys[k] || base[k];
    return [k, { set: !!v, hint: v ? '…' + v.slice(-4) : '', src: keys[k] ? 'eltern' : base[k] ? 'config' : '' }];
  }).concat([['region', keys.region || base.region]]));
  // Passwort fürs Notfall-WLAN: pro Box zufällig, beim ersten Start erzeugt (nicht im Image)
  cfg.wifi = { ...(cfg.wifi || {}) };
  const ensureHotspotPw = () => { if (!cfg.wifi.hotspotPassword) { if (!keys.hotspot) { keys.hotspot = String(crypto.randomInt(10000000, 99999999)); try { saveKeys(); } catch {} } cfg.wifi.hotspotPassword = keys.hotspot; } if (!deps.wifi) wifi.cfg = cfg.wifi; };
  const saveKeys = () => { const tmp = keysFile + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(keys), { mode: 0o600 }); fs.renameSync(tmp, keysFile); applyKeys(); };
  const ai = deps.ai || new AI(cfg.ai, deps.fetch);
  const display = deps.display || new Display({ dataDir, log: m => console.log(m), reboot: () => (deps.power || (a => run('systemctl', [a], { timeout: 30000 })))('reboot').catch(e => console.log('Neustart fehlgeschlagen: ' + e.message)) });
  try { display.boot(); } catch {}
  // Auflösung in der Bildschirm-Sitzung setzen, sobald sie läuft (die ersten Minuten nach dem Start)
  { let n = 0; const iv = setInterval(() => { display.fit().catch(() => {}); if (++n >= 16) clearInterval(iv); }, 15000); iv.unref?.(); }
  const tts = deps.tts || new TTS(cfg.tts, dataDir, { fetchImpl: deps.fetch, voicesFor: () => stateStore.data.boxVoices });
  const stt = deps.stt || new STT(cfg.stt, dataDir, deps.fetch, cfg.tts.azure, { mode: () => stateStore.data.sttMode || 'auto' });
  const ha = deps.ha || new HomeAssistant(cfg.ha, deps.fetch);
  const hw = deps.hw || new Hardware(cfg);
  const updater = deps.updater || new Updater(cfg.update, { fetchImpl: deps.fetch });
  // Automatische Updates: Schalter aus dem Eltern-Menü (überschreibt config.json)
  const updFile = path.join(dataDir, 'update.json');
  try { const u = JSON.parse(fs.readFileSync(updFile, 'utf8')); if (typeof u.auto === 'boolean') cfg.update.auto = u.auto; } catch {}
  // Token aus dem Eltern-Menü sofort nutzen, nicht erst nach Neustart
  if (updater.cfg && updater.cfg !== cfg.update) for (const k of ['token', 'auto']) Object.defineProperty(updater.cfg, k, { get: () => cfg.update[k], set: v => { cfg.update[k] = v; }, enumerable: true, configurable: true });
  const weather = deps.weather || new Weather(deps.fetch);
  const audio = deps.audio || new Audio({ file: path.join(dataDir, 'audio.json') });
  const scratch = deps.scratch || new Scratch({ dataDir, repo: cfg.update?.repo || 'ch-softapp/kinderbox', token: () => cfg.update?.token || '', fetchImpl: deps.fetch || fetch });
  // Bluetooth-Kopfhörer: verbunden → Ton geht über die Brücke an die Kopfhörer, Lautstärke wird begrenzt
  const bt = deps.bt || new Bluetooth({ file: path.join(dataDir, 'bt.json'), onChange: async now => {
    try { audio.apply(); } catch {}
    if (now) { const lim = Number(bt.cfg.max ?? 6); if ((stateStore.data.vol ?? 5) > lim) { stateStore.data.vol = lim; stateStore.save(); await hw.setVolume(lim, stateStore.data.max ?? 10).catch(() => {}); broadcast({ type: 'state', from: 'volume', state: { vol: lim, max: stateStore.data.max } }); } }
    broadcast({ type: 'bt', connected: !!now, name: now?.name || '' });
  } });
  audio.btMac = () => bt.connected?.mac || '';
  try { audio.apply(); } catch (e) { console.log('Ton: ' + e.message); }
  const restart = deps.exit || (() => process.exit(0));
  let lastBackup = null;
  const doBackup = () => { stateStore.flush(); libStore.flush(); recStore.flush(); lastBackup = backup(dataDir, cfg.backup?.dir); return lastBackup; };
  const nightly = setInterval(() => { const d = new Date(); if (cfg.backup?.dir && cfg.backup.auto !== false && d.getHours() === 3 && d.getMinutes() < 15) { try { doBackup(); } catch (e) { lastBackup = { error: e.message, at: Date.now() }; } } }, 15 * 60e3);
  nightly.unref?.();
  updater.startAuto?.();
  if (!deps.wifi && cfg.wifi?.enabled !== false && fs.existsSync('/usr/bin/nmcli')) wifi.start();
  if (!deps.bt) bt.start();

  // ---- Sitzungen für den Elternbereich ----
  const sessions = new Map(); // token -> Ablauf
  let fails = 0, lockUntil = 0;
  const cookieToken = req => (String(req.headers.cookie || '').match(/(?:^|;\s*)kb_session=([a-f0-9]{48})/) || [])[1];
  const authed = req => { const t = cookieToken(req); const exp = t && sessions.get(t); return !!exp && exp > Date.now(); };

  // ---- WebSocket ----
  const server = http.createServer((req, res) => handle(req, res).catch(e => send(res, e.status || 500, { error: e.message || 'Fehler' })));
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, sock, head) => {
    if (new URL(req.url, 'http://x').pathname !== '/ws') { sock.destroy(); return; }
    wss.handleUpgrade(req, sock, head, ws => wss.emit('connection', ws, req));
  });
  const broadcast = msg => { const s = JSON.stringify(msg); for (const c of wss.clients) if (c.readyState === 1) c.send(s); };
  // Familienmodus: Nachrichten zwischen Box und Handys weiterreichen
  wss.on('connection', ws => ws.on('message', d => {
    if (d.length > 4000) return;
    let m; try { m = JSON.parse(d); } catch { return; }
    if (m && m.type === 'duo') { const s = JSON.stringify(m); for (const c of wss.clients) if (c !== ws && c.readyState === 1) c.send(s); }
  }));
  let lastStatus = null;
  player.on('status', st => { lastStatus = st; broadcast(st); });
  hw.watchButtons(key => broadcast({ type: 'key', key }));

  const publicState = () => { const { pin, ...rest } = stateStore.data; return rest; };
  const publicRec = list => list.map(r => ({ id: r.id, t: r.title, fx: r.fx || 1, url: `media/${r.dir}/${r.file}`, added: r.added, kind: r.kind || '' }));

  function send(res, code, body, headers = {}) {
    if (res.headersSent) return;
    const isBuf = Buffer.isBuffer(body) || typeof body === 'string';
    res.writeHead(code, { 'content-type': isBuf ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
    res.end(isBuf ? body : JSON.stringify(body));
  }
  function sendFile(req, res, file, cache = 'no-cache') {
    let st; try { st = fs.statSync(file); } catch { return send(res, 404, { error: 'Nicht gefunden' }); }
    if (!st.isFile()) return send(res, 404, { error: 'Nicht gefunden' });
    const pipe = (rs) => { rs.on('error', () => res.destroy()); rs.pipe(res); };
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (range) {
      let start = range[1] ? Number(range[1]) : 0, end = range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
      if (!range[1] && range[2]) { start = Math.max(0, st.size - Number(range[2])); end = st.size - 1; } // „die letzten n Bytes“
      if (start > end || start >= st.size) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { 'content-type': type, 'content-range': `bytes ${start}-${end}/${st.size}`, 'accept-ranges': 'bytes', 'content-length': end - start + 1 });
      pipe(fs.createReadStream(file, { start, end })); return;
    }
    res.writeHead(200, { 'content-type': type, 'content-length': st.size, 'accept-ranges': 'bytes', 'cache-control': cache });
    pipe(fs.createReadStream(file));
  }
  const need = (req, ok) => { if (!ok) throw Object.assign(new Error('Bitte zuerst mit der PIN anmelden'), { status: 401 }); };
  const tokenOk = (req, given, expected) => authed(req) || (!!expected && typeof given === 'string' && given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected)));

  async function saveUpload(req, sub, url) {
    const type = String(req.headers['content-type'] || '').split(';')[0].trim();
    const ext = AUDIO_EXT[type]; if (!ext) throw Object.assign(new Error('Nur Audiodateien'), { status: 415 });
    const buf = await readBody(req, 200e6);
    if (!buf.length) throw Object.assign(new Error('Leere Datei'), { status: 400 });
    const file = crypto.randomBytes(8).toString('hex') + ext;
    fs.writeFileSync(path.join(dataDir, 'media', sub, file), buf);
    return { file, title: String(url.searchParams.get('title') || url.searchParams.get('name') || '').slice(0, 80) };
  }

  async function handle(req, res) {
    let mm0;
    const url = new URL(req.url, 'http://box');
    const p = url.pathname, m = req.method;

    // ---- Seiten ----
    if (m === 'GET' && (p === '/' || p === '/index.html')) return sendFile(req, res, cfg.uiFile);
    if (m === 'GET' && (p === '/eltern' || p === '/eltern/')) return sendFile(req, res, cfg.elternFile);
    if (m === 'GET' && (p === '/wlan' || p === '/wlan/')) return sendFile(req, res, path.join(path.dirname(cfg.elternFile), 'wlan.html'));
    if (m === 'GET' && p === '/api/wifi/status') return send(res, 200, await wifi.status());
    if (p === '/api/wifi' && m === 'GET') { need(req, authed(req)); return send(res, 200, { status: await wifi.status(), nets: await wifi.list(), hotspotPassword: cfg.wifi.hotspotPassword }); }
    if (p === '/api/wifi/scan' && m === 'GET') { need(req, authed(req) || hotspotClient(req)); return send(res, 200, await wifi.scan()); }
    if (p === '/api/wifi' && m === 'POST') { need(req, authed(req) || hotspotClient(req)); const b = await readJson(req, 4e3); return send(res, 200, await wifi.add(b)); }
    { const mw = p.match(/^\/api\/wifi\/([0-9a-f-]{36})$/i);
      if (mw && m === 'DELETE') { need(req, authed(req)); return send(res, 200, await wifi.remove(mw[1])); }
      if (mw && m === 'PATCH') { need(req, authed(req)); const b = await readJson(req, 1e3); return send(res, 200, await wifi.setPrio(mw[1], b.prio)); } }
    { const ti = m === 'GET' && /^\/tiere\/([a-z_]+-[0-9]+)\.ogg$/.exec(p);
      if (ti) { const f = path.join(path.dirname(cfg.elternFile), 'tiere', ti[1] + '.ogg'); if (fs.existsSync(f)) return sendFile(req, res, f); return send(res, 404, { error: 'Nicht gefunden' }); } }
    { const sa = m === 'GET' && /^\/scratch-aufgaben\/([a-z0-9-]+)\.sb3$/.exec(p);
      if (sa) { const f = path.join(path.dirname(cfg.elternFile), 'scratch-aufgaben', sa[1] + '.sb3'); if (fs.existsSync(f)) return sendFile(req, res, f); return send(res, 404, { error: 'Nicht gefunden' }); } }
    if (m === 'GET' && (p === '/mitspielen' || p === '/mitspielen/')) return sendFile(req, res, path.join(path.dirname(cfg.elternFile), 'mitspielen.html'));
    if (m === 'GET' && p === '/jahrbuch') {
      if (!authed(req)) { res.writeHead(302, { location: '/eltern' }); res.end(); return; }
      const year = Number(url.searchParams.get('year')) || new Date().getFullYear();
      const html = await renderYearbook({ memories: collectMemories({ state: stateStore.data, rec: recStore.data, year }), year, host: req.headers.host || 'kinderbox.local' });
      return send(res, 200, html, { 'content-type': 'text/html; charset=utf-8' });
    }
    if (m === 'GET' && p.startsWith('/media/')) {
      const parts = p.split('/').filter(Boolean); // media, sub, file
      if (parts.length !== 3 || !['covers', 'rec', 'family', 'files', 'drawings'].includes(parts[1]) || !/^[\w.-]+$/.test(parts[2])) return send(res, 404, { error: 'Nicht gefunden' });
      const base = parts[1] === 'covers' ? path.join(dataDir, 'covers') : path.join(dataDir, 'media', parts[1]);
      return sendFile(req, res, path.join(base, parts[2]), 'max-age=86400');
    }
    // ---- Scratch-Werkstatt ----
    if (m === 'GET' && (p === '/scratch' || p.startsWith('/scratch/'))) {
      if (!scratch.installed) return send(res, 404, { error: 'Scratch ist noch nicht installiert (Eltern-Seite → System).' });
      let rel = decodeURIComponent(p.slice('/scratch/'.length)) || scratch.info().entry;
      if (p === '/scratch') { res.writeHead(302, { location: '/scratch/' }); return res.end(); }
      const f = scratch.file(rel); if (!f) return send(res, 404, { error: 'Nicht gefunden' });
      return sendFile(req, res, f, /\.(js|css|svg|png|wav|mp3|woff2?|wasm)$/.test(rel) ? 'max-age=604800' : 'no-cache');
    }
    if (!p.startsWith('/api/')) return send(res, 404, { error: 'Nicht gefunden' });

    // ---- Allgemein ----
    if (m === 'GET' && p === '/api/info') return send(res, 200, { addr: lanAddr(), kinderbox: true, version: updater.current, ai: ai.enabled, tts: tts.enabled, stt: stt.enabled, ha: ha.enabled, authed: authed(req) });
    // Familienfotos nur für den Bildschirm der Box selbst (oder mit Eltern-PIN), nicht für jedes Gerät im WLAN
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    // Fehler der Oberfläche auf dem Display ins Protokoll schreiben (journalctl -u kinderbox), nur von der Box selbst
    if (m === 'POST' && p === '/api/clientlog') {
      if (!local) return send(res, 403, { error: 'Nur auf der Box' });
      const b = await readJson(req, 4e3).catch(() => ({}));
      console.log('[Oberfläche] ' + String(b.msg || '').replace(/[\r\n]+/g, ' | ').slice(0, 600));
      return send(res, 200, { ok: true });
    }
    if ((p === '/api/photos' || p === '/api/photo') && !local && !authed(req)) return send(res, 403, { error: 'Nur auf der Box' });
    if (m === 'GET' && p === '/api/photos') return send(res, 200, photos.info((stateStore.data.frame || {}).dir || ''));
    if (m === 'GET' && p === '/api/photo') {
      const f = await photos.file((stateStore.data.frame || {}).dir || '', Number(url.searchParams.get('i')) || 0);
      return f ? sendFile(req, res, f, 'max-age=3600') : send(res, 404, { error: 'Keine Fotos' });
    }
    if (m === 'GET' && p === '/api/radio/search') { need(req, authed(req)); return send(res, 200, { results: await library.radioSearch(url.searchParams.get('q') || '') }); }
    if (m === 'POST' && p === '/api/radio') { need(req, authed(req)); const b = await readJson(req, 4e3); const it = await library.addRadio(b); return send(res, 200, { id: it.id }); }
    if (m === 'GET' && p === '/api/geocode') {
      need(req, authed(req));
      const q = String(url.searchParams.get('q') || '').trim().slice(0, 80); if (!q) return send(res, 400, { error: 'Ort fehlt' });
      const r = await (deps.fetch || fetch)(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=de&format=json`).catch(() => null);
      if (!r || !r.ok) return send(res, 502, { error: 'Ortssuche gerade nicht erreichbar (Internet?)' });
      const j = await r.json();
      return send(res, 200, { results: (j.results || []).map(x => ({ name: x.name, region: [x.admin3 || x.admin2, x.admin1, x.country_code !== 'DE' ? x.country : ''].filter(Boolean).join(', '), lat: Math.round(x.latitude * 1e4) / 1e4, lon: Math.round(x.longitude * 1e4) / 1e4 })) });
    }
    if (m === 'GET' && p === '/api/weather') return send(res, 200, await weather.get(stateStore.data.lat || 47.78, stateStore.data.lon || 9.61));
    if (m === 'GET' && p === '/api/qr') { const t = String(url.searchParams.get('text') || '').slice(0, 300); if (!t) return send(res, 400, { error: 'text fehlt' }); return send(res, 200, await QRCode.toString(t, { type: 'svg', margin: 1 }), { 'content-type': 'image/svg+xml', 'cache-control': 'max-age=86400' }); }
    // ---- Bildschirm ----
    if (p === '/api/display' && m === 'GET') { need(req, local || authed(req)); return send(res, 200, await display.info()); }
    if (p === '/api/display' && m === 'POST') { need(req, local || authed(req)); const b = await readJson(req, 1e3); return send(res, 200, await display.tryMode(String(b.mode || ''))); }
    if (p === '/api/display/report' && m === 'POST') { need(req, local); display.report = { ...(await readJson(req, 2e3)), at: Date.now() }; display.fit().catch(() => {}); return send(res, 200, { ok: true }); }
    if (p === '/api/display/diag' && m === 'GET') { need(req, local || authed(req)); return send(res, 200, await display.diag()); }
    if (p === '/api/display/keep' && m === 'POST') { need(req, local || authed(req)); return send(res, 200, await display.keep()); }
    if (p === '/api/display/revert' && m === 'POST') { need(req, local || authed(req)); return send(res, 200, await display.revert()); }
    if (p === '/api/update') {
      need(req, authed(req));
      if (m === 'GET') { let last = null, error = ''; try { last = await updater.check(); } catch (e) { error = e.message; } return send(res, 200, { current: updater.current, supported: updater.supported, branch: updater.cfg.branch, auto: !!updater.cfg.auto, last, error, warn: await osWarnings() }); }
      if (m === 'POST') { const r = await updater.apply(); if (r.updated) broadcast({ type: 'update' }); return send(res, 200, r); }
    }
    if (m === 'PUT' && p === '/api/update/auto') {
      need(req, authed(req)); const b = await readJson(req);
      cfg.update.auto = !!b.auto; fs.writeFileSync(updFile, JSON.stringify({ auto: cfg.update.auto }));
      return send(res, 200, { auto: cfg.update.auto });
    }
    if (m === 'POST' && p === '/api/update/rollback') { need(req, authed(req)); const r = updater.rollback(); broadcast({ type: 'update' }); return send(res, 200, r); }
    if (p === '/api/backup') {
      need(req, authed(req));
      if (m === 'GET') { let file = null; try { file = JSON.parse(fs.readFileSync(path.join(cfg.backup?.dir || '/nonexistent', 'kinderbox', 'letzte-sicherung.json'), 'utf8')); } catch {} return send(res, 200, { dir: cfg.backup?.dir || '', last: lastBackup || file }); }
      if (m === 'POST') return send(res, 200, doBackup());
    }
    if (p === '/api/scratch' && m === 'GET') return send(res, 200, scratch.info());
    if (p === '/api/scratch/install' && m === 'POST') { need(req, authed(req)); scratch.install().then(() => broadcast({ type: 'scratch' })).catch(() => {}); return send(res, 202, scratch.info()); }
    if (p === '/api/scratch/projects' && m === 'GET') { need(req, local || authed(req)); return send(res, 200, { projects: scratch.projects() }); }
    { const sp = p.match(/^\/api\/scratch\/projects\/([^/]+)$/);
      if (sp) {
        need(req, local || authed(req)); const name = decodeURIComponent(sp[1]);
        if (m === 'GET') return sendFile(req, res, scratch.projectFile(name));
        if (m === 'PUT') { const buf = await readBody(req, 50e6); return send(res, 200, scratch.save(name, buf)); }
        if (m === 'DELETE') { scratch.remove(name); return send(res, 200, { ok: true }); }
      }
    }
    if (m === 'GET' && p === '/api/bt/status') return send(res, 200, { connected: !!bt.connected, name: bt.connected?.name || '' });
    if (p.startsWith('/api/bt')) {
      need(req, authed(req));
      if (!bt.available) return send(res, 501, { error: 'Bluetooth ist noch nicht eingerichtet (einmal einrichten.sh ausführen).' });
      if (m === 'GET' && p === '/api/bt') return send(res, 200, { available: true, dev: bt.cfg.dev || null, max: bt.cfg.max ?? 6, connected: bt.connected, paired: await bt.paired() });
      if (m === 'PUT' && p === '/api/bt') { const b = await readJson(req, 1e3); return send(res, 200, bt.setCfg({ max: Math.max(1, Math.min(10, Number(b.max) || 6)) })); }
      if (m === 'POST' && p === '/api/bt/scan') return send(res, 200, { results: await bt.scan(10) });
      const b = m === 'POST' ? await readJson(req, 1e3) : {};
      if (m === 'POST' && p === '/api/bt/pair') return send(res, 200, { connected: await bt.pair(b.mac, b.name) });
      if (m === 'POST' && p === '/api/bt/use') { bt.setCfg({ dev: { mac: String(b.mac || '').toUpperCase(), name: String(b.name || '').slice(0, 60) } }); return send(res, 200, { connected: await bt.connect(b.mac) }); }
      if (m === 'POST' && p === '/api/bt/connect') return send(res, 200, { connected: await bt.connect(b.mac) });
      if (m === 'POST' && p === '/api/bt/disconnect') return send(res, 200, { connected: await bt.disconnect(b.mac) });
      if (m === 'POST' && p === '/api/bt/remove') return send(res, 200, { connected: await bt.remove(b.mac) });
    }
    if (p === '/api/system/audio') {
      need(req, authed(req));
      if (m === 'GET') return send(res, 200, audio.info());
      if (m === 'PUT') {
        const { out } = await readJson(req, 1e3); const changed = audio.set(String(out || ''));
        if (changed) { mpv.proc?.kill?.(); } // mpv startet nach 3 s mit dem neuen Ausgang neu
        return send(res, 200, { ...audio.info(), changed });
      }
    }
    if (m === 'GET' && p === '/api/backup/download') {
      need(req, authed(req));
      stateStore.flush(); libStore.flush(); recStore.flush();
      const withKeys = url.searchParams.get('keys') !== '0';
      const b = await makeBackup({ dataDir, withKeys, wifi: (deps.wifi || fs.existsSync('/usr/bin/nmcli')) ? wifi : null, version: updater.current });
      const st = fs.statSync(b.file);
      res.writeHead(200, { 'content-type': 'application/gzip', 'content-length': st.size, 'cache-control': 'no-store', 'content-disposition': `attachment; filename="kinderbox-sicherung-${new Date().toISOString().slice(0, 10)}.tar.gz"` });
      const rs = fs.createReadStream(b.file); rs.pipe(res); rs.on('close', b.cleanup); res.on('close', () => { rs.destroy(); b.cleanup(); });
      return;
    }
    if (m === 'POST' && p === '/api/backup/restore') {
      need(req, authed(req));
      const tmp = path.join(os.tmpdir(), 'kb-upload-' + crypto.randomBytes(4).toString('hex') + '.tar.gz');
      try {
        await new Promise((resolve, reject) => {
          let n = 0; const ws = fs.createWriteStream(tmp);
          req.on('data', c => { n += c.length; if (n > 2e9) { reject(Object.assign(new Error('Datei zu groß'), { status: 413 })); req.destroy(); } });
          req.pipe(ws); ws.on('finish', resolve); ws.on('error', reject); req.on('error', reject);
        });
        const b = await openBackup(tmp);
        let done, nets = [];
        try {
          // laufende Speicherungen stoppen, damit nichts die wiederhergestellten Dateien überschreibt
          for (const st of [stateStore, libStore, recStore, profStore]) { clearTimeout(st.timer); st.timer = null; st.save = () => {}; st.flush = () => {}; }
          done = restoreFiles(b.dir, dataDir);
          try { nets = JSON.parse(fs.readFileSync(path.join(b.dir, 'wlan.json'), 'utf8')); } catch {}
        } finally { b.cleanup(); }
        send(res, 200, { ok: true, files: done, wifi: nets.length, from: b.meta.at });
        // WLANs erst nach der Antwort eintragen (die Verbindung kann kurz wegbrechen), dann neu starten
        setTimeout(async () => { try { if (nets.length && (deps.wifi || fs.existsSync('/usr/bin/nmcli'))) await wifi.import(nets); } catch {} restart(); }, 500);
        return;
      } finally { fs.rmSync(tmp, { force: true }); }
    }
    if (m === 'GET' && p === '/api/memories') { need(req, authed(req)); const year = Number(url.searchParams.get('year')) || 0; return send(res, 200, collectMemories({ state: stateStore.data, rec: recStore.data, year })); }
    if (p === '/api/drawings' && m === 'GET') return send(res, 200, { items: recStore.data.drawings.map(d => ({ id: d.id, url: `media/drawings/${d.file}`, added: d.added })) });
    if (p === '/api/drawings' && m === 'POST') {
      const type = String(req.headers['content-type'] || '').split(';')[0].trim(); const ext = IMG_EXT[type];
      if (!ext) return send(res, 415, { error: 'Nur Bilder' });
      const buf = await readBody(req, 8e6); if (!buf.length) return send(res, 400, { error: 'Leer' });
      const d = { id: crypto.randomBytes(5).toString('hex'), file: crypto.randomBytes(8).toString('hex') + ext, added: Date.now() };
      fs.writeFileSync(path.join(dataDir, 'media', 'drawings', d.file), buf); recStore.data.drawings.push(d); recStore.save(); broadcast({ type: 'drawings' });
      return send(res, 200, { id: d.id, url: `media/drawings/${d.file}` });
    }
    if ((mm0 = p.match(/^\/api\/drawings\/([a-f0-9]{10})$/)) && m === 'DELETE') {
      need(req, local || authed(req)); // das Kind darf an der Box seine eigenen Bilder löschen
      const i = recStore.data.drawings.findIndex(d => d.id === mm0[1]);
      if (i >= 0) { const [d] = recStore.data.drawings.splice(i, 1); fs.rm(path.join(dataDir, 'media', 'drawings', d.file), () => {}); recStore.save(); }
      return send(res, 200, { ok: true });
    }
    if (m === 'POST' && p === '/api/auth') {
      if (Date.now() < lockUntil) return send(res, 429, { error: 'Zu viele Versuche', wait: Math.ceil((lockUntil - Date.now()) / 1000) });
      const { pin } = await readJson(req);
      if (String(pin) !== String(stateStore.data.pin)) { fails++; if (fails >= 3) lockUntil = Date.now() + 60000 * Math.min(10, fails - 2); return send(res, 403, { error: 'Falsche PIN' }); }
      fails = 0; const t = crypto.randomBytes(24).toString('hex'); sessions.set(t, Date.now() + 30 * 864e5);
      return send(res, 200, { ok: true }, { 'set-cookie': `kb_session=${t}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${30 * 86400}` });
    }
    if (m === 'POST' && p === '/api/logout') { sessions.delete(cookieToken(req)); return send(res, 200, { ok: true }, { 'set-cookie': 'kb_session=; Path=/; Max-Age=0' }); }
    if (m === 'POST' && p === '/api/pin') {
      need(req, authed(req)); const { pin } = await readJson(req);
      if (!/^\d{4}$/.test(String(pin))) return send(res, 400, { error: 'Die PIN muss aus 4 Ziffern bestehen' });
      stateStore.data.pin = String(pin); stateStore.save(); return send(res, 200, { ok: true });
    }

    // ---- Mehrere Kinder ----
    if (m === 'GET' && p === '/api/profiles') return send(res, 200, { cur: profStore.data.cur, list: profStore.data.list });
    if (m === 'POST' && p === '/api/profiles/switch') {
      const { id } = await readJson(req, 1e3); if (!profStore.data.list.some(x => x.id === id)) return send(res, 404, { error: 'Unbekanntes Kind' });
      switchProfile(id); return send(res, 200, { ok: true, cur: id });
    }
    if (m === 'POST' && p === '/api/profiles') {
      need(req, authed(req)); const b = await readJson(req, 1e3); const name = String(b.name || '').trim().slice(0, 30); if (!name) return send(res, 400, { error: 'Name fehlt' });
      if (profStore.data.list.length >= 8) return send(res, 400, { error: 'Höchstens 8 Kinder' });
      const x = { id: 'p' + crypto.randomBytes(3).toString('hex'), name, ico: String(b.ico || '🐻').slice(0, 8) }; profStore.data.list.push(x); profStore.save(true);
      broadcast({ type: 'profiles' }); return send(res, 200, x);
    }
    { const pm = p.match(/^\/api\/profiles\/(p[0-9a-f]+)$/);
      if (pm) {
        need(req, authed(req)); const x = profStore.data.list.find(y => y.id === pm[1]); if (!x) return send(res, 404, { error: 'Unbekanntes Kind' });
        if (m === 'PATCH') { const b = await readJson(req, 1e3); if (b.name) x.name = String(b.name).trim().slice(0, 30); if (b.ico) x.ico = String(b.ico).slice(0, 8); if (x.id === profStore.data.cur && b.name) { stateStore.data.kidName = x.name; stateStore.save(); } profStore.save(true); broadcast({ type: 'profiles' }); return send(res, 200, x); }
        if (m === 'DELETE') { if (x.id === profStore.data.cur) return send(res, 400, { error: 'Das aktive Kind kann nicht gelöscht werden. Erst zu einem anderen wechseln.' }); profStore.data.list = profStore.data.list.filter(y => y !== x); delete profStore.data.saved[x.id]; profStore.save(true); broadcast({ type: 'profiles' }); return send(res, 200, { ok: true }); }
      }
    }
    // ---- Ausschalten / Neustart (Eltern-Seite oder Eltern-Bereich auf dem Display) ----
    if (m === 'POST' && (p === '/api/system/poweroff' || p === '/api/system/reboot')) {
      need(req, authed(req) || local);
      const off = p.endsWith('poweroff');
      stateStore.flush(); libStore.flush(); recStore.flush(); profStore.flush?.();
      send(res, 200, { ok: true, msg: off ? 'Die Box fährt herunter. Nach etwa 20 Sekunden kannst du den Strom trennen.' : 'Die Box startet neu.' });
      broadcast({ type: 'power', off });
      setTimeout(() => { (deps.power || (a => run('systemctl', [a], { timeout: 30000 })))(off ? 'poweroff' : 'reboot').catch(e => console.log('Ausschalten fehlgeschlagen: ' + e.message)); }, 1500);
      return;
    }

    // ---- Zustand der Kinder-Oberfläche ----
    if (m === 'GET' && p === '/api/state') return send(res, 200, publicState());
    if (m === 'PUT' && p === '/api/state') {
      const { state, from, replace } = await readJson(req, 4e6);
      if (!state || typeof state !== 'object') return send(res, 400, { error: 'state fehlt' });
      if (from === 'eltern') need(req, authed(req));
      // gespeicherter Stand eines anderen Kindes (kurz vor dem Wechsel abgeschickt) wird verworfen
      if (from !== 'eltern' && state.__prof && state.__prof !== stateStore.data.__prof) return send(res, 200, { ok: true, ignored: true });
      delete state.__prof;
      stateStore.data = mergeState(stateStore.data, state);
      stateStore.save();
      broadcast({ type: 'state', from: from || 'kind', state: from === 'eltern' ? state : undefined });
      if (state.vol != null || state.max != null) hw.setVolume(stateStore.data.vol ?? 5, stateStore.data.max ?? 10);
      return send(res, 200, { ok: true });
    }

    // ---- Bibliothek ----
    if (m === 'POST' && p === '/api/library/reset-pos') { need(req, authed(req)); libStore.data.pos = {}; libStore.save(); return send(res, 200, { ok: true }); }
    if (m === 'GET' && p === '/api/library') return send(res, 200, { items: library.publicList(), pos: libStore.data.pos || {} });
    if (m === 'POST' && p === '/api/library') {
      need(req, authed(req)); const { url: link, title, duration } = await readJson(req);
      const added = await library.add(link, { title, duration }); broadcast({ type: 'library' });
      return send(res, 200, { added: added.map(a => ({ id: a.id, t: a.title })) });
    }
    if (m === 'POST' && p === '/api/library/upload') {
      need(req, authed(req)); const { file, title } = await saveUpload(req, 'files', url);
      const it = library.addFile({ title: title || 'Hörspiel', file: path.join(dataDir, 'media', 'files', file) }); broadcast({ type: 'library' });
      return send(res, 200, { id: it.id });
    }
    if (p === '/api/offline' && m === 'GET') { need(req, authed(req)); return send(res, 200, library.offlineStats()); }
    if (p === '/api/offline' && m === 'PUT') { need(req, authed(req)); const b = await readJson(req, 1e3); if (b.auto !== undefined) library.autoOffline = b.auto; return send(res, 200, library.offlineStats()); }
    if (p === '/api/offline/all' && m === 'POST') { need(req, authed(req)); const n = library.queueAllOffline(); return send(res, 200, { queued: n, ...library.offlineStats() }); }
    let mm;
    if ((mm = p.match(/^\/api\/library\/([a-f0-9]{10})\/offline$/))) {
      need(req, authed(req));
      if (m === 'POST') { library.queueOffline(mm[1]); return send(res, 200, { ok: true }); }
      if (m === 'DELETE') { library.dropOffline(mm[1]); return send(res, 200, { ok: true }); }
    }
    if ((mm = p.match(/^\/api\/library\/([a-f0-9]{10})(\/move)?$/))) {
      need(req, authed(req));
      if (m === 'DELETE') { if (player.cur?.id === mm[1]) { await player.pause().catch(() => {}); player.cur = null; } library.remove(mm[1]); broadcast({ type: 'library' }); return send(res, 200, { ok: true }); }
      if (m === 'PATCH') { const it = library.update(mm[1], await readJson(req)); broadcast({ type: 'library' }); return send(res, it ? 200 : 404, it ? { ok: true } : { error: 'Nicht gefunden' }); }
      if (m === 'POST' && mm[2]) { const { dir } = await readJson(req); library.move(mm[1], dir); broadcast({ type: 'library' }); return send(res, 200, { ok: true }); }
    }
    if (m === 'GET' && p === '/api/search') { need(req, authed(req)); const q = String(url.searchParams.get('q') || '').slice(0, 100); if (!q) return send(res, 400, { error: 'Suchbegriff fehlt' }); return send(res, 200, { results: await library.search(q) }); }
    if (m === 'POST' && p === '/api/share') {
      const body = await readJson(req);
      if (!tokenOk(req, body.token, cfg.shareToken)) return send(res, 403, { error: 'Falscher Token' });
      const link = String(body.url || body.text || '').match(/https?:\/\/\S+/)?.[0];
      const added = await library.add(link || '');
      broadcast({ type: 'share' }); broadcast({ type: 'library' });
      return send(res, 200, { ok: true, added: added.map(a => a.title) });
    }

    // ---- Wiedergabe ----
    if (p === '/api/player') {
      if (m === 'GET') return send(res, 200, lastStatus || { type: 'player', playing: false });
      if (m === 'POST') {
        const b = await readJson(req);
        if (b.cmd === 'play') await player.play(String(b.id), b.chapter, b.pos);
        else if (b.cmd === 'sleep') player.sleep(Number(b.min) || 0);
        else if (b.cmd === 'pause') await player.pause();
        else if (b.cmd === 'resume') await player.resume();
        else if (b.cmd === 'chapter') await player.chapter(Number(b.chapter) || 0);
        else if (b.cmd === 'seek') await player.seek(Number(b.pos) || 0);
        else return send(res, 400, { error: 'Unbekannter Befehl' });
        return send(res, 200, { ok: true });
      }
    }
    if (m === 'POST' && p === '/api/volume') {
      const { vol, max } = await readJson(req);
      let capped = Math.min(Number(vol), Number(max ?? stateStore.data.max ?? 10));
      if (bt.connected) capped = Math.min(capped, Number(bt.cfg.max ?? 6)); // Kopfhörer: Ohren schonen
      stateStore.data.vol = capped; if (max != null) { need(req, authed(req)); stateStore.data.max = Number(max); }
      stateStore.save(); const pct = await hw.setVolume(capped, stateStore.data.max ?? 10);
      broadcast({ type: 'state', from: 'volume', state: { vol: capped, max: stateStore.data.max } });
      return send(res, 200, { ok: true, vol: capped, pct });
    }

    // ---- KI, Sprache, Haus ----
    if (m === 'POST' && p === '/api/ai') { need(req, local || authed(req)); const { prompt } = await readJson(req, 1e5); return send(res, 200, { text: await ai.text(String(prompt || '')) }); }
    if (m === 'GET' && p === '/api/tts') {
      let gone = false; res.on('close', () => { if (!res.writableEnded) gone = true; });
      const f = await tts.file(url.searchParams.get('text') || '', url.searchParams.get('voice') || 'erzaehler', { aborted: () => gone });
      return sendFile(req, res, f, 'max-age=604800');
    }
    if (p === '/api/keys' && m === 'GET') { need(req, authed(req)); return send(res, 200, keyInfo()); }
    if (p === '/api/keys' && m === 'PUT') {
      need(req, authed(req)); const b = await readJson(req, 1e4);
      for (const k of ['azure', 'ai', 'openai', 'github']) {
        if (b[k] === undefined) continue;
        const v = String(b[k] || '').trim();
        if (v && !/^[\w\-.:]{8,300}$/.test(v)) return send(res, 400, { error: 'Der Schlüssel enthält ungültige Zeichen. Bitte nur den Schlüssel selbst einfügen.' });
        if (v) keys[k] = v; else delete keys[k];
      }
      if (b.region !== undefined) { const r = String(b.region || '').trim().toLowerCase(); if (r && !/^[a-z0-9]{3,40}$/.test(r)) return send(res, 400, { error: 'Unbekannte Region.' }); if (r) keys.region = r; else delete keys.region; }
      saveKeys(); broadcast({ type: 'keys' }); return send(res, 200, keyInfo());
    }
    if (p === '/api/keys/test' && m === 'POST') {
      need(req, authed(req)); const { which } = await readJson(req, 1e3); const f = deps.fetch || fetch;
      try {
        if (which === 'azure') {
          if (!cfg.tts.azure.key) return send(res, 200, { ok: false, msg: 'Noch kein Schlüssel eingetragen.' });
          const r = await f(`https://${cfg.tts.azure.region}.api.cognitive.microsoft.com/sts/v1.0/issueToken`, { method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': cfg.tts.azure.key, 'content-length': '0' } });
          return send(res, 200, r.ok ? { ok: true, msg: 'Schlüssel funktioniert. Die Box spricht jetzt mit natürlichen Stimmen und versteht gesprochene Wörter.' } : { ok: false, msg: r.status === 401 ? 'Schlüssel oder Region passt nicht (Fehler 401). Prüfe, ob die Region zur Ressource gehört.' : 'Azure antwortet mit Fehler ' + r.status + '.' });
        }
        if (which === 'ai') {
          if (!cfg.ai.apiKey) return send(res, 200, { ok: false, msg: 'Noch kein Schlüssel eingetragen.' });
          await ai.text('Antworte nur mit dem Wort: OK');
          return send(res, 200, { ok: true, msg: 'Schlüssel funktioniert. Geschichten, Serie und Antworten kommen jetzt von der KI.' });
        }
        if (which === 'openai') {
          if (!cfg.stt.openaiKey) return send(res, 200, { ok: false, msg: 'Noch kein Schlüssel eingetragen.' });
          const r = await f('https://api.openai.com/v1/models', { headers: { authorization: 'Bearer ' + cfg.stt.openaiKey } });
          return send(res, 200, r.ok ? { ok: true, msg: 'Schlüssel funktioniert. Die Box versteht jetzt gesprochene Fragen.' } : { ok: false, msg: 'OpenAI antwortet mit Fehler ' + r.status + '.' });
        }
        if (which === 'github') { const r = await updater.check(); return send(res, 200, r && !r.error ? { ok: true, msg: 'Zugriff auf GitHub klappt.' } : { ok: false, msg: (r && r.error) || 'GitHub antwortet nicht.' }); }
        return send(res, 400, { error: 'unbekannt' });
      } catch (e) { return send(res, 200, { ok: false, msg: /fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT/.test(e.message + (e.cause?.code || '')) ? 'Die Box kommt gerade nicht ins Internet. Der Schlüssel ist gespeichert und wird benutzt, sobald sie wieder online ist.' : 'Fehler: ' + e.message }); }
    }
    if (m === 'GET' && p === '/api/voices') return send(res, 200, { azure: tts.azure, voices: AZURE_VOICES, defaults: AZURE_DEFAULT, chosen: stateStore.data.boxVoices || {} });
    if (m === 'POST' && p === '/api/stt') { const buf = await readBody(req, 20e6); return send(res, 200, { text: await stt.text(buf) }); }
    if (m === 'POST' && p === '/api/light') { await ha.light(await readJson(req)); return send(res, 200, { ok: true }); }
    if (m === 'POST' && p === '/api/wand') {
      const { spell, token } = await readJson(req);
      if (!tokenOk(req, token, cfg.wandToken)) return send(res, 403, { error: 'Falscher Token' });
      if (!SPELLS.includes(spell)) return send(res, 400, { error: 'Unbekannter Zauber' });
      broadcast({ type: 'wand', spell }); return send(res, 200, { ok: true });
    }
    if (m === 'POST' && p === '/api/event') {
      const b = await readJson(req);
      if (!tokenOk(req, b.token, cfg.shareToken)) return send(res, 403, { error: 'Falscher Token' });
      if (b.type === 'announce') broadcast({ type: 'announce', text: String(b.text || 'Durchsage').slice(0, 200) });
      else if (b.type === 'bell') broadcast({ type: 'bell' });
      else return send(res, 400, { error: 'Unbekanntes Ereignis' });
      return send(res, 200, { ok: true });
    }

    // ---- Aufnahmen ----
    for (const [route, key, dir, guard] of [['/api/rec', 'rec', 'rec', false], ['/api/family', 'family', 'family', true]]) {
      if (p === route && m === 'GET') return send(res, 200, { items: publicRec(recStore.data[key]) });
      if (p === route && m === 'POST') {
        if (guard) need(req, authed(req));
        const { file, title } = await saveUpload(req, dir, url);
        const kind = String(url.searchParams.get('kind') || '').replace(/[^a-z]/g, '').slice(0, 20);
        const r = { id: crypto.randomBytes(5).toString('hex'), title: title || (key === 'family' ? 'Oma liest vor' : 'Meine Geschichte'), fx: Number(url.searchParams.get('fx')) || 1, dir, file, added: Date.now(), ...(kind ? { kind } : {}) };
        recStore.data[key].push(r); recStore.save(); broadcast({ type: key }); return send(res, 200, { id: r.id });
      }
      if ((mm = p.match(new RegExp('^' + route + '/([a-f0-9]{10})$'))) && m === 'DELETE') {
        need(req, authed(req)); const i = recStore.data[key].findIndex(r => r.id === mm[1]);
        if (i >= 0) { const [r] = recStore.data[key].splice(i, 1); fs.rm(path.join(dataDir, 'media', dir, r.file), () => {}); recStore.save(); broadcast({ type: key }); }
        return send(res, 200, { ok: true });
      }
    }

    // ---- System (nur Eltern) ----
    // Warnungen zum Betriebssystem, die nur mit Admin-Rechten zu beheben sind
    async function osWarnings() {
      const w = [];
      try { if ((await run('systemctl', ['is-enabled', 'userconfig.service'], { timeout: 5000 })).trim() === 'enabled') { let auto = false; try { auto = (await run('systemctl', ['is-active', 'kinderbox-hdmiton.service'], { timeout: 5000 })).trim() === 'active'; } catch {}
          w.push(auto ? 'Eine Systemeinstellung wird beim nächsten Neustart automatisch korrigiert (Benutzer-Assistent von Raspberry Pi OS). Am besten die Box einmal neu starten.' : 'Der Benutzer-Assistent von Raspberry Pi OS ist noch eingeschaltet und kann nach einem Neustart die Kinderbox verdecken. Einmal per SSH ausführen: sudo systemctl mask userconfig'); } } catch {}
      return w;
    }
    if (m === 'GET' && p === '/api/system') {
      need(req, authed(req));
      const out = { ai: ai.enabled, tts: tts.enabled, stt: stt.enabled, sttLocal: !!stt.localCmd, sttMode: stt.mode, bt: bt.available, ha: ha.enabled, shareToken: cfg.shareToken ? true : false, spotify: null, ytdlp: null };
      try { const s = await spotify.poll(); out.spotify = { ok: true, user: s?.username || '', device: s?.device_name || '' }; } catch { out.spotify = { ok: false }; }
      try { out.ytdlp = (await run(cfg.ytdlp.bin, ['--version'], { timeout: 10000 })).trim(); } catch { out.ytdlp = ''; }
      out.warn = await osWarnings();
      try { const mc = fs.readFileSync('/etc/alsa/kinderbox-mic.conf', 'utf8'); out.mic = (mc.match(/CARD=([^,"]+)/) || [])[1] || ''; } catch { out.mic = null; }
      return send(res, 200, out);
    }
    if (m === 'POST' && p === '/api/system/update-ytdlp') { need(req, authed(req)); const o = await run(cfg.ytdlp.bin, ['-U'], { timeout: 180000 }).catch(e => e.message); return send(res, 200, { output: String(o).slice(-800) }); }
    if (m === 'GET' && p === '/api/share-info') { need(req, authed(req)); return send(res, 200, { token: cfg.shareToken || '', url: `http://${req.headers.host}/api/share` }); }

    return send(res, 404, { error: 'Unbekannter Pfad' });
  }

  return {
    server, wss, player, updater, library, stateStore, libStore, recStore, broadcast,
    async start() { mpv.start?.()?.catch?.(e => console.error('mpv:', e.message)); // nicht warten: Oberfläche soll sofort laden, mpv verbindet sich nach
      await new Promise(r => server.listen(cfg.port, cfg.host, r)); return server.address(); },
    async stop() { clearInterval(player.timer); clearInterval(nightly); clearInterval(updater.timer); hw.stop?.(); wifi.stop?.(); bt.stop?.(); for (const c of wss.clients) c.terminate(); stateStore.flush(); libStore.flush(); recStore.flush(); profStore.flush(); await new Promise(r => server.close(r)); }
  };
}
