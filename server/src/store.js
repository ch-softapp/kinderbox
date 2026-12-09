import fs from 'node:fs';
import path from 'node:path';

/** Kleine JSON-Datei mit atomarem Schreiben und Entprellung. */
export class JsonStore {
  constructor(file, initial) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { this.data = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch { this.data = structuredClone(initial); }
    this.timer = null;
  }
  save(now = false) {
    clearTimeout(this.timer);
    const write = () => {
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
      fs.renameSync(tmp, this.file);
    };
    if (now) write(); else this.timer = setTimeout(write, 400);
  }
  flush() { if (this.timer) { clearTimeout(this.timer); this.timer = null; this.save(true); } }
}

/** Zustand der Kinder-Oberfläche (S) – flaches Zusammenführen auf oberster Ebene. */
export const PROTECTED_KEYS = ['pin'];
export function mergeState(cur, patch, { allowPin = false } = {}) {
  const out = { ...cur };
  for (const [k, v] of Object.entries(patch || {})) {
    if (k === '__proto__' || k === 'constructor') continue;
    if (!allowPin && PROTECTED_KEYS.includes(k)) continue;
    out[k] = v;
  }
  return out;
}
