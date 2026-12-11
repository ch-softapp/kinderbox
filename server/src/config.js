import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..', '..');

export const DEFAULTS = {
  port: 8080,
  host: '0.0.0.0',
  dataDir: '/var/lib/kinderbox',
  uiFile: path.join(ROOT, 'ui', 'index.html'),
  elternFile: path.join(ROOT, 'server', 'public', 'eltern.html'),
  // Token für den iOS-Kurzbefehl "An Kinderbox senden" und für Home-Assistant-Ereignisse
  shareToken: '',
  wandToken: 'zauberstab',
  ai: { provider: 'anthropic', apiKey: '', model: 'claude-haiku-5-5', maxTokens: 4000 },
  tts: {
    // Platzhalter: {model} {out}. Text kommt über stdin.
    cmd: ['/opt/kinderbox/venv/bin/piper', '-m', '{model}', '-f', '{out}'],
    voices: {
      erzaehler: '/opt/kinderbox/voices/de_DE-thorsten-medium.onnx',
      held: '/opt/kinderbox/voices/de_DE-kerstin-low.onnx',
      freund: '/opt/kinderbox/voices/de_DE-eva_k-x_low.onnx',
      andere: '/opt/kinderbox/voices/de_DE-karlsson-low.onnx',
      en: '/opt/kinderbox/voices/en_US-amy-low.onnx'
    },
    // Roboterstimme nur auf ausdrücklichen Wunsch: ["espeak-ng","-v","{lang}","-w","{out}","--stdin"]
    fallbackCmd: [],
    azure: { key: '', region: 'westeurope', rate: '-8%', voices: {} }
  },
  stt: { cmd: [], openaiKey: '', model: 'whisper-1' }, // z. B. ["/opt/whisper/main","-m","/opt/whisper/ggml-tiny.bin","-l","de","-nt","-f","{in}"]
  mpv: { bin: 'mpv', socket: '/run/kinderbox/mpv.sock', extraArgs: ['--audio-device=auto'] },
  ytdlp: { bin: 'yt-dlp' },
  spotify: { api: 'http://127.0.0.1:3678' },
  ha: { url: '', token: '', light: '' },
  volume: { cmd: ['amixer', '-q', 'sset', 'Master', '{pct}%'] },
  gpio: { chip: 'gpiochip0', up: 17, down: 27, home: 22 },
  wifi: { enabled: true, ifname: 'wlan0', hotspot: true, hotspotPassword: '' },
  update: { repo: 'ch-softapp/kinderbox', branch: 'release', token: '', base: '/opt/kinderbox', auto: false },
  backup: { dir: '', auto: true }
};

function merge(a, b) {
  const out = Array.isArray(a) ? [...a] : { ...a };
  for (const [k, v] of Object.entries(b || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && a && typeof a[k] === 'object' && !Array.isArray(a[k]) ? merge(a[k], v) : v;
  }
  return out;
}

export function loadConfig(file = process.env.KINDERBOX_CONFIG || '/etc/kinderbox/config.json', overrides = {}) {
  let user = {};
  try { user = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new Error(`Konfiguration ${file} ist kein gültiges JSON: ${e.message}`); }
  const cfg = merge(merge(DEFAULTS, user), overrides);
  if (process.env.KINDERBOX_DATA) cfg.dataDir = process.env.KINDERBOX_DATA;
  if (process.env.KINDERBOX_PORT) cfg.port = Number(process.env.KINDERBOX_PORT);
  if (process.env.ANTHROPIC_API_KEY && !cfg.ai.apiKey) cfg.ai.apiKey = process.env.ANTHROPIC_API_KEY;
  return cfg;
}
