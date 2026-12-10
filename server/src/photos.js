// Bilderrahmen: Fotos aus einem Ordner (z. B. NAS) zeigen, iPhone-Fotos (HEIC) werden einmalig umgewandelt.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { run } from './util.js';

const IMG = /\.(jpe?g|png|webp|heic|heif)$/i;

export class Photos {
  constructor(dataDir, { convert = 'heif-convert' } = {}) {
    this.cache = path.join(dataDir, 'photocache'); fs.mkdirSync(this.cache, { recursive: true });
    this.convert = convert; this.list = []; this.dir = ''; this.at = 0;
  }
  /** Bilder im Ordner (rekursiv, höchstens 20.000), 10 Minuten zwischengespeichert. */
  scan(dir) {
    if (!dir) return [];
    if (dir === this.dir && Date.now() - this.at < 600000) return this.list;
    const out = [], walk = (d, depth) => {
      if (depth > 8 || out.length >= 20000) return;
      let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        if (e.name.startsWith('.') || e.name.startsWith('@')) continue; // versteckt, Synology @eaDir
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f, depth + 1); else if (IMG.test(e.name)) out.push(f);
        if (out.length >= 20000) return;
      }
    };
    walk(dir, 0);
    this.list = out; this.dir = dir; this.at = Date.now(); return out;
  }
  info(dir) {
    let exists = false; try { exists = !!dir && fs.statSync(dir).isDirectory(); } catch {}
    return { dir, exists, count: exists ? this.scan(dir).length : 0 };
  }
  /** Datei für Bild Nr. i (Rest-Division, damit jede Zahl passt). JPEG/PNG/WebP direkt, HEIC als JPEG aus dem Cache. */
  async file(dir, i) {
    const list = this.scan(dir); if (!list.length) return null;
    const f = list[((i % list.length) + list.length) % list.length];
    if (!/\.(heic|heif)$/i.test(f)) return f;
    let st; try { st = fs.statSync(f); } catch { return null; }
    const out = path.join(this.cache, crypto.createHash('sha1').update(f + st.mtimeMs).digest('hex').slice(0, 20) + '.jpg');
    if (!fs.existsSync(out)) {
      await run('nice', ['-n', '10', this.convert, '-q', '82', f, out], { timeout: 60000 });
      this.prune();
    }
    return out;
  }
  prune(max = 400) {
    try {
      const fl = fs.readdirSync(this.cache).map(n => { const p = path.join(this.cache, n); return { p, t: fs.statSync(p).mtimeMs }; }).sort((a, b) => b.t - a.t);
      for (const x of fl.slice(max)) fs.rmSync(x.p, { force: true });
    } catch {}
  }
}
