// Startet die Box für den Ende-zu-Ende-Test: echtes mpv (ohne Tonausgabe), Ersatz für yt-dlp, espeak-ng.
import path from 'node:path';
import { createApp } from '../../src/app.js';
import { tmpDir, testConfig } from '../helpers.js';
const dir = tmpDir();
const cfg = testConfig(dir, { port: Number(process.env.PORT || 8099), mpv: { bin: 'mpv', socket: path.join(dir, 'mpv.sock'), extraArgs: ['--ao=null'] },
  tts: { cmd: [], fallbackCmd: ['espeak-ng', '-v', '{lang}', '-w', '{out}', '--stdin'] } });
const app = createApp(cfg, { weather: { get: async () => ({ t: 4, tmax: 6, rain: true, snow: false, sun: false }) } });
await app.start();
console.log('BEREIT ' + cfg.port + ' ' + dir);
process.on('SIGTERM', async () => { await app.stop(); process.exit(0); });
