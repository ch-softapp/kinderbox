import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { loadConfig } from '../src/config.js';

export function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'kinderbox-test-')); }

/** Ein kleines Programm, das sich wie yt-dlp verhält. */
export function fakeYtDlp(dir) {
  const f = path.join(dir, 'fake-yt-dlp.mjs');
  fs.writeFileSync(f, `#!/usr/bin/env node
const a = process.argv.slice(2), url = a[a.length - 1];
if (a.includes('--version')) { console.log('2026.12.01'); process.exit(0); }
if (url.startsWith('ytsearch')) { console.log(JSON.stringify({ entries: [{ id: 'abcdefghijk', title: 'Suche Treffer', duration: 1500, channel: 'Kanal' }] })); process.exit(0); }
if (url.includes('playlist')) { console.log(JSON.stringify({ entries: [{ id: 'aaaaaaaaaaa', title: 'Folge 1', duration: 1200 }, { id: 'bbbbbbbbbbb', title: 'Folge 2', duration: 1300 }] })); process.exit(0); }
if (url.includes('fail')) { console.error('ERROR: kaputt'); process.exit(1); }
if (a.includes('-o')) { const o = a[a.indexOf('-o') + 1].replace('%(ext)s', 'm4a'); (await import('node:fs')).writeFileSync(o, 'AUDIO'.repeat(1000)); process.exit(0); }
console.log(JSON.stringify({ id: 'dQw4w9WgXcQ', title: 'Ein Hörspiel', duration: 1800, thumbnail: 'https://i.ytimg.com/x.jpg', chapters: [{ start_time: 0, end_time: 600 }, { start_time: 600, end_time: 1800 }] }));
`);
  fs.chmodSync(f, 0o755);
  return f;
}

/** Programm, das eine WAV-Datei schreibt (statt Piper/espeak). */
export function fakeTts(dir) {
  const f = path.join(dir, 'fake-tts.mjs');
  fs.writeFileSync(f, `#!/usr/bin/env node
import fs from 'node:fs';
const out = process.argv[process.argv.indexOf('-w') + 1];
let text = ''; process.stdin.on('data', d => text += d); process.stdin.on('end', () => { fs.writeFileSync(out, 'RIFF' + text); });
`);
  fs.chmodSync(f, 0o755);
  return f;
}

/** fetch-Ersatz: liefert vorbereitete Antworten nach URL-Anfang. */
export function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    for (const [prefix, handler] of Object.entries(routes)) {
      if (String(url).startsWith(prefix)) {
        const r = await handler(String(url), opts);
        const body = r.body ?? '';
        const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
        return { ok: (r.status || 200) < 300, status: r.status || 200, headers: new Map([['content-type', r.type || 'application/json']]), json: async () => JSON.parse(buf.toString()), text: async () => buf.toString(), arrayBuffer: async () => buf };
      }
    }
    return { ok: false, status: 404, headers: new Map(), json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) };
  };
  fn.calls = calls;
  return fn;
}

/** mpv-Ersatz im Speicher. */
export class FakeMpv extends EventEmitter {
  constructor() { super(); this.log = []; this.t = 0; this.paused = true; this.item = null; }
  async start() {}
  async play(item, ch, pos) { this.log.push(['play', item.id, ch, pos]); this.item = item; this.ch = ch; this.t = pos; this.paused = false; }
  async pause() { this.log.push(['pause']); this.paused = true; }
  async resume() { this.log.push(['resume']); this.paused = false; }
  async stop() { this.log.push(['stop']); this.paused = true; }
  async seek(s) { this.log.push(['seek', s]); this.t = s; }
  status() { return { chapter: this.ch || 0, pos: this.t, playing: !this.paused }; }
}

export function testConfig(dir, extra = {}) {
  const yt = fakeYtDlp(dir), tts = fakeTts(dir);
  return loadConfig(path.join(dir, 'gibt-es-nicht.json'), {
    port: 0, host: '127.0.0.1', offlineAuto: false, dataDir: path.join(dir, 'data'), shareToken: 'teiltoken', wandToken: 'stab',
    ytdlp: { bin: yt }, tts: { cmd: [], fallbackCmd: [tts, '-w', '{out}'] }, volume: { cmd: [] }, gpio: { chip: '' }, ...extra
  });
}
