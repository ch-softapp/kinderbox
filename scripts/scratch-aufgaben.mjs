// Erzeugt die Startprojekte (.sb3) für die Scratch-Aufgaben der Kinderbox.
// Alle Figuren, Hintergründe und Klänge sind hier selbst gezeichnet bzw. erzeugt,
// damit die Aufgaben auch ohne Internet funktionieren.
// Aufruf: node scripts/scratch-aufgaben.mjs  → server/public/scratch-aufgaben/*.sb3
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'public', 'scratch-aufgaben');

// ---------- ZIP (ohne Kompression) ----------
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const parts = [], central = []; let off = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name), crc = crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0, 6); h.writeUInt16LE(0, 8);
    h.writeUInt16LE(0, 10); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26); h.writeUInt16LE(0, 28);
    parts.push(h, n, data);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0, 8); c.writeUInt16LE(0, 10);
    c.writeUInt16LE(0, 12); c.writeUInt16LE(0x21, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    central.push(c, n); off += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}

// ---------- Zeichnungen (eigene) ----------
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const ART = {
  'robo-a': [svg(80, 110, `<rect x="36" y="2" width="8" height="14" fill="#90a4ae"/><circle cx="40" cy="4" r="5" fill="#ff7043"/><rect x="12" y="14" width="56" height="38" rx="12" fill="#4fc3f7" stroke="#0277bd" stroke-width="3"/><circle cx="29" cy="33" r="8" fill="#fff"/><circle cx="51" cy="33" r="8" fill="#fff"/><circle cx="31" cy="34" r="4" fill="#263238"/><circle cx="53" cy="34" r="4" fill="#263238"/><rect x="18" y="56" width="44" height="34" rx="8" fill="#81d4fa" stroke="#0277bd" stroke-width="3"/><circle cx="40" cy="73" r="6" fill="#ffca28"/><rect x="4" y="60" width="12" height="24" rx="6" fill="#4fc3f7" stroke="#0277bd" stroke-width="3"/><rect x="64" y="60" width="12" height="24" rx="6" fill="#4fc3f7" stroke="#0277bd" stroke-width="3"/><rect x="24" y="90" width="10" height="16" rx="4" fill="#546e7a"/><rect x="46" y="90" width="10" height="16" rx="4" fill="#546e7a"/>`), 40, 55],
  'robo-b': [svg(80, 110, `<rect x="36" y="2" width="8" height="14" fill="#90a4ae"/><circle cx="40" cy="4" r="5" fill="#ffca28"/><rect x="12" y="14" width="56" height="38" rx="12" fill="#4fc3f7" stroke="#0277bd" stroke-width="3"/><path d="M22 34 q7 -8 14 0" stroke="#263238" stroke-width="4" fill="none"/><path d="M44 34 q7 -8 14 0" stroke="#263238" stroke-width="4" fill="none"/><rect x="18" y="56" width="44" height="34" rx="8" fill="#81d4fa" stroke="#0277bd" stroke-width="3"/><circle cx="40" cy="73" r="6" fill="#ff7043"/><rect x="2" y="34" width="12" height="26" rx="6" fill="#4fc3f7" stroke="#0277bd" stroke-width="3"/><rect x="66" y="34" width="12" height="26" rx="6" fill="#4fc3f7" stroke="#0277bd" stroke-width="3"/><rect x="20" y="90" width="10" height="16" rx="4" fill="#546e7a"/><rect x="50" y="90" width="10" height="16" rx="4" fill="#546e7a"/>`), 40, 55],
  'fisch-a': [svg(100, 64, `<path d="M18 32 L2 12 L2 52 Z" fill="#ff9800" stroke="#e65100" stroke-width="3"/><ellipse cx="54" cy="32" rx="40" ry="26" fill="#ffb74d" stroke="#e65100" stroke-width="3"/><path d="M46 8 q10 -8 20 2" fill="#ff9800" stroke="#e65100" stroke-width="3"/><circle cx="76" cy="26" r="7" fill="#fff"/><circle cx="78" cy="26" r="3.5" fill="#263238"/><path d="M84 40 q-6 5 -12 2" stroke="#e65100" stroke-width="3" fill="none"/><path d="M40 22 v20 M50 20 v24" stroke="#ff9800" stroke-width="3"/>`), 54, 32],
  'fisch-b': [svg(100, 64, `<path d="M18 32 L2 20 L2 44 Z" fill="#ff9800" stroke="#e65100" stroke-width="3"/><ellipse cx="54" cy="32" rx="40" ry="26" fill="#ffb74d" stroke="#e65100" stroke-width="3"/><path d="M46 8 q10 -8 20 2" fill="#ff9800" stroke="#e65100" stroke-width="3"/><circle cx="76" cy="26" r="7" fill="#fff"/><circle cx="78" cy="27" r="3.5" fill="#263238"/><circle cx="84" cy="42" r="4" fill="#e65100"/><path d="M40 22 v20 M50 20 v24" stroke="#ff9800" stroke-width="3"/>`), 54, 32],
  'stift': [svg(70, 70, `<path d="M4 66 L12 46 L52 6 L64 18 L24 58 Z" fill="#ffd54f" stroke="#f57f17" stroke-width="3"/><path d="M4 66 L12 46 L24 58 Z" fill="#ffe0b2" stroke="#f57f17" stroke-width="3"/><path d="M4 66 L7 58 L12 63 Z" fill="#263238"/><path d="M52 6 L64 18 L58 24 L46 12 Z" fill="#f48fb1" stroke="#ad1457" stroke-width="3"/>`), 4, 66],
  'rakete': [svg(60, 120, `<path d="M30 4 C48 20 50 50 46 84 H14 C10 50 12 20 30 4 Z" fill="#eceff1" stroke="#455a64" stroke-width="3"/><circle cx="30" cy="40" r="10" fill="#4fc3f7" stroke="#455a64" stroke-width="3"/><path d="M14 64 L2 92 L16 84 Z M46 64 L58 92 L44 84 Z" fill="#e53935" stroke="#b71c1c" stroke-width="3"/><path d="M18 86 Q30 118 42 86 Z" fill="#ffa000"/><path d="M24 86 Q30 106 36 86 Z" fill="#ffeb3b"/>`), 30, 60],
  'apfel': [svg(56, 60, `<path d="M28 14 C10 2 0 22 4 38 C8 54 20 60 28 54 C36 60 48 54 52 38 C56 22 46 2 28 14 Z" fill="#e53935" stroke="#b71c1c" stroke-width="3"/><path d="M28 14 V4" stroke="#5d4037" stroke-width="4"/><path d="M30 8 Q42 0 46 8 Q38 14 30 8 Z" fill="#66bb6a" stroke="#2e7d32" stroke-width="2"/><ellipse cx="18" cy="26" rx="4" ry="7" fill="#ef9a9a"/>`), 28, 30],
  'schale': [svg(120, 50, `<path d="M4 8 H116 C112 36 92 46 60 46 C28 46 8 36 4 8 Z" fill="#a1887f" stroke="#4e342e" stroke-width="3"/><path d="M14 18 H106" stroke="#d7ccc8" stroke-width="4"/>`), 60, 25],
  'ballon': [svg(60, 110, `<ellipse cx="30" cy="32" rx="26" ry="30" fill="#ec407a" stroke="#880e4f" stroke-width="3"/><path d="M26 61 L30 68 L34 61 Z" fill="#880e4f"/><path d="M30 68 q-8 12 0 22 q8 10 0 20" stroke="#455a64" stroke-width="2" fill="none"/><ellipse cx="20" cy="20" rx="6" ry="9" fill="#f8bbd0"/>`), 30, 34],
  // Hintergründe 480×360
  'zimmer': [svg(480, 360, `<rect width="480" height="260" fill="#fff8e1"/><rect y="260" width="480" height="100" fill="#d7a86e"/><path d="M0 260 H480" stroke="#a1887f" stroke-width="4"/><rect x="330" y="50" width="100" height="80" fill="#b3e5fc" stroke="#8d6e63" stroke-width="6"/><path d="M380 50 V130 M330 90 H430" stroke="#8d6e63" stroke-width="4"/>`), 240, 180],
  'meer': [svg(480, 360, `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4fc3f7"/><stop offset="1" stop-color="#0277bd"/></linearGradient></defs><rect width="480" height="360" fill="url(#g)"/><path d="M0 320 Q120 300 240 320 T480 316 V360 H0 Z" fill="#ffe082"/><path d="M60 320 q-10 -40 4 -70 M70 320 q10 -30 -2 -60" stroke="#43a047" stroke-width="6" fill="none"/><path d="M420 322 q-8 -50 8 -80" stroke="#2e7d32" stroke-width="6" fill="none"/><circle cx="300" cy="80" r="6" fill="none" stroke="#e1f5fe" stroke-width="2"/><circle cx="310" cy="50" r="4" fill="none" stroke="#e1f5fe" stroke-width="2"/>`), 240, 180],
  'weiss': [svg(480, 360, `<rect width="480" height="360" fill="#ffffff"/>`), 240, 180],
  'weltall': [svg(480, 360, `<rect width="480" height="360" fill="#1a1442"/>${[[40, 40], [120, 90], [200, 30], [300, 70], [420, 40], [380, 150], [60, 180], [250, 200], [440, 260], [150, 260]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.5" fill="#fff"/>`).join('')}<circle cx="380" cy="80" r="30" fill="#ffca28"/><path d="M0 330 Q240 300 480 330 V360 H0 Z" fill="#78909c"/>`), 240, 180],
  'wiese': [svg(480, 360, `<rect width="480" height="360" fill="#b3e5fc"/><circle cx="60" cy="60" r="34" fill="#ffeb3b"/><path d="M0 250 Q240 210 480 250 V360 H0 Z" fill="#7cb342"/><path d="M380 250 v-70" stroke="#6d4c41" stroke-width="14"/><circle cx="380" cy="160" r="50" fill="#43a047"/>`), 240, 180],
  'himmel': [svg(480, 360, `<defs><linearGradient id="h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#81d4fa"/><stop offset="1" stop-color="#e1f5fe"/></linearGradient></defs><rect width="480" height="360" fill="url(#h)"/><g fill="#fff"><ellipse cx="100" cy="80" rx="50" ry="20"/><ellipse cx="130" cy="70" rx="30" ry="20"/><ellipse cx="360" cy="140" rx="60" ry="22"/><ellipse cx="330" cy="128" rx="30" ry="18"/><ellipse cx="220" cy="270" rx="50" ry="18"/></g>`), 240, 180],
};

// ---------- Klänge (erzeugt) ----------
function wav(sec, fn) {
  const rate = 22050, n = Math.round(rate * sec), d = Buffer.alloc(44 + n * 2);
  d.write('RIFF', 0); d.writeUInt32LE(36 + n * 2, 4); d.write('WAVEfmt ', 8); d.writeUInt32LE(16, 16); d.writeUInt16LE(1, 20); d.writeUInt16LE(1, 22);
  d.writeUInt32LE(rate, 24); d.writeUInt32LE(rate * 2, 28); d.writeUInt16LE(2, 32); d.writeUInt16LE(16, 34); d.write('data', 36); d.writeUInt32LE(n * 2, 40);
  let ph = 0; for (let i = 0; i < n; i++) { const t = i / rate; ph += 2 * Math.PI * fn(t, sec) / rate; d.writeInt16LE(Math.round(Math.sin(ph) * Math.exp(-t * 6 / sec) * 0.6 * 32767), 44 + i * 2); }
  return { data: d, rate, n };
}
const SOUND = {
  Plopp: wav(0.18, (t, s) => 620 - 440 * (t / s)),
  Pling: wav(0.5, () => 1046),
  Tusch: wav(0.6, t => (t < 0.15 ? 523 : t < 0.3 ? 659 : 784)),
};

// ---------- Blöcke (für vorgebaute Skripte) ----------
let bid = 0; const nid = () => 'kb' + (++bid);
function script(blocks, x = 40, y = 40) {
  // blocks: [{op, inputs:{NAME:val}, fields, sub:[...]}] – erstes ist der Hut
  const out = {};
  function num(v) { return [1, [4, String(v)]]; }
  function chain(list, parent, top) {
    let first = null, prev = null;
    for (const b of list) {
      const id = nid(); out[id] = { opcode: b.op, next: null, parent: prev || parent, inputs: {}, fields: b.fields || {}, shadow: false, topLevel: !!(top && !prev) };
      if (top && !prev) { out[id].x = x; out[id].y = y; }
      for (const [k, v] of Object.entries(b.inputs || {})) {
        if (v && typeof v === 'object' && v.op) { // Reporter
          const rid = nid(); out[rid] = { opcode: v.op, next: null, parent: id, inputs: {}, fields: v.fields || {}, shadow: false, topLevel: false };
          for (const [k2, v2] of Object.entries(v.inputs || {})) out[rid].inputs[k2] = num(v2);
          out[id].inputs[k] = [3, rid, [4, '0']];
        } else out[id].inputs[k] = num(v);
      }
      if (b.sub) out[id].inputs.SUBSTACK = [2, chain(b.sub, id, false)];
      if (prev) out[prev].next = id; else first = id;
      prev = id;
    }
    return first;
  }
  chain(blocks, null, true);
  return out;
}

// ---------- Projekte ----------
function costume(name, key) {
  const [s, cx, cy] = ART[key]; const data = Buffer.from(s); const md5 = crypto.createHash('md5').update(data).digest('hex');
  return { json: { name, bitmapResolution: 1, dataFormat: 'svg', assetId: md5, md5ext: md5 + '.svg', rotationCenterX: cx, rotationCenterY: cy }, file: [md5 + '.svg', data] };
}
function sound(name) {
  const s = SOUND[name]; const md5 = crypto.createHash('md5').update(s.data).digest('hex');
  return { json: { name, assetId: md5, dataFormat: 'wav', format: '', rate: s.rate, sampleCount: s.n, md5ext: md5 + '.wav' }, file: [md5 + '.wav', s.data] };
}
function project({ backdrop, sprites, vars = [], ext = [] }) {
  const files = new Map(); const add = a => { files.set(a.file[0], a.file[1]); return a.json; };
  const variables = {}; const monitors = [];
  for (const v of vars) { const id = 'var-' + v; variables[id] = [v, 0]; monitors.push({ id, mode: 'large', opcode: 'data_variable', params: { VARIABLE: v }, spriteName: null, value: 0, width: 0, height: 0, x: 5, y: 5, visible: true, sliderMin: 0, sliderMax: 100, isDiscrete: true }); }
  const stage = { isStage: true, name: 'Stage', variables, lists: {}, broadcasts: {}, blocks: {}, comments: {}, currentCostume: 0, costumes: [add(costume(backdrop, backdrop))], sounds: [], volume: 100, layerOrder: 0, tempo: 60, videoTransparency: 50, videoState: 'on', textToSpeechLanguage: null };
  const targets = [stage];
  sprites.forEach((s, i) => targets.push({
    isStage: false, name: s.name, variables: {}, lists: {}, broadcasts: {}, blocks: s.blocks || {}, comments: {}, currentCostume: 0,
    costumes: s.costumes.map(([n, k]) => add(costume(n, k))), sounds: (s.sounds || ['Plopp']).map(n => add(sound(n))),
    volume: 100, layerOrder: i + 1, visible: true, x: s.x || 0, y: s.y || 0, size: s.size || 100, direction: 90, draggable: false, rotationStyle: s.rot || 'all around',
  }));
  const pj = { targets, monitors, extensions: ext, meta: { semver: '3.0.0', vm: '0.2.0', agent: 'Kinderbox' } };
  return zip([['project.json', Buffer.from(JSON.stringify(pj))], ...files]);
}

const ROBO = { name: 'Robo', costumes: [['Robo', 'robo-a'], ['Robo jubelt', 'robo-b']], x: -60, y: -40 };
const FISCH = { name: 'Fisch', costumes: [['Fisch', 'fisch-a'], ['Fisch blubbert', 'fisch-b']], rot: 'left-right', x: -100, y: 0 };
const APFEL_FALL = script([{ op: 'event_whenflagclicked' }, { op: 'motion_gotoxy', inputs: { X: 0, Y: 180 } }, { op: 'control_forever', sub: [{ op: 'motion_changeyby', inputs: { DY: -5 } }] }]);
const SCHALE_FOLGT = script([{ op: 'event_whenflagclicked' }, { op: 'control_forever', sub: [{ op: 'motion_setx', inputs: { X: { op: 'sensing_mousex' } } }] }]);

export const PROJEKTE = {
  robo: { backdrop: 'zimmer', sprites: [ROBO] },
  fisch: { backdrop: 'meer', sprites: [FISCH] },
  malen: { backdrop: 'weiss', sprites: [{ name: 'Stift', costumes: [['Stift', 'stift']], size: 70 }], ext: ['pen'] },
  rakete: { backdrop: 'weltall', sprites: [{ name: 'Rakete', costumes: [['Rakete', 'rakete']], y: -110, sounds: ['Tusch'] }] },
  apfel: { backdrop: 'wiese', sprites: [{ name: 'Schale', costumes: [['Schale', 'schale']], y: -140, blocks: SCHALE_FOLGT }, { name: 'Apfel', costumes: [['Apfel', 'apfel']], y: 150, sounds: ['Pling'] }], vars: ['Punkte'] },
  apfel2: { backdrop: 'wiese', sprites: [{ name: 'Schale', costumes: [['Schale', 'schale']], y: -140, blocks: SCHALE_FOLGT }, { name: 'Apfel', costumes: [['Apfel', 'apfel']], y: 150, sounds: ['Pling'], blocks: APFEL_FALL }], vars: ['Punkte'] },
  ballon: { backdrop: 'himmel', sprites: [{ name: 'Ballon', costumes: [['Ballon', 'ballon']] }], vars: ['Punkte'] },
  geschichte: { backdrop: 'meer', sprites: [{ ...ROBO, x: -120, y: -60 }, { ...FISCH, x: 120, y: 40 }] },
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, p] of Object.entries(PROJEKTE)) { const buf = project(p); fs.writeFileSync(path.join(OUT, name + '.sb3'), buf); console.log(name + '.sb3', buf.length, 'Bytes'); }
}
