import fs from 'node:fs';
import path from 'node:path';
import { run } from './util.js';

// Scratch-Werkstatt: TurboWarp (freie Scratch-3-Version, GPLv3) liegt als fertiger Build im GitHub-Release „scratch“.
// Die Box lädt ihn auf Wunsch herunter (Eltern-Seite) und stellt ihn unter /scratch/ bereit. Projekte liegen auf der Box.
export class Scratch {
  constructor({ dataDir, repo, token = () => '', fetchImpl = fetch }) {
    Object.assign(this, { repo, token, fetch: fetchImpl });
    this.dir = path.join(dataDir, 'scratch'); this.proj = path.join(dataDir, 'scratch-projekte'); fs.mkdirSync(this.proj, { recursive: true });
    this.state = { busy: false, msg: '' };
  }
  get installed() { return fs.existsSync(path.join(this.dir, 'index.html')) || fs.existsSync(path.join(this.dir, 'editor.html')); }
  info() { let v = ''; try { v = fs.readFileSync(path.join(this.dir, '.version'), 'utf8').trim(); } catch {} return { installed: this.installed, version: v, ...this.state, entry: fs.existsSync(path.join(this.dir, 'editor.html')) ? 'editor.html' : 'index.html' }; }
  headers(extra = {}) { const t = this.token(); return { 'user-agent': 'Kinderbox', accept: 'application/vnd.github+json', ...(t ? { authorization: 'Bearer ' + t } : {}), ...extra }; }
  async install() {
    if (this.state.busy) throw Object.assign(new Error('Läuft schon'), { status: 409 });
    this.state = { busy: true, msg: 'Suche die Scratch-Werkstatt …' };
    const tmp = this.dir + '.neu', file = this.dir + '.tar.gz';
    try {
      const r = await this.fetch(`https://api.github.com/repos/${this.repo}/releases/tags/scratch`, { headers: this.headers() });
      if (!r.ok) throw new Error(r.status === 404 ? 'Noch kein Scratch-Paket gebaut (GitHub → Actions → „Scratch bauen“).' : 'GitHub: ' + r.status);
      const rel = await r.json(), asset = (rel.assets || []).find(a => /scratch.*\.tar\.gz$/.test(a.name));
      if (!asset) throw new Error('Im Release fehlt scratch.tar.gz');
      this.state.msg = `Lade ${Math.round(asset.size / 1e6)} MB herunter …`;
      const d = await this.fetch(asset.url, { headers: this.headers({ accept: 'application/octet-stream' }), redirect: 'follow' });
      if (!d.ok) throw new Error('Download: ' + d.status);
      fs.writeFileSync(file, Buffer.from(await d.arrayBuffer()));
      this.state.msg = 'Entpacke …';
      fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
      const list = (await run('tar', ['-tzf', file], { timeout: 120000 })).split('\n').filter(Boolean);
      if (list.some(n => n.startsWith('/') || n.split('/').includes('..'))) throw new Error('Paket ungültig');
      await run('tar', ['-xzf', file, '-C', tmp, '--no-same-owner'], { timeout: 600000 });
      fs.writeFileSync(path.join(tmp, '.version'), String(rel.name || rel.tag_name || '') + ' ' + (asset.updated_at || ''));
      fs.rmSync(this.dir, { recursive: true, force: true }); fs.renameSync(tmp, this.dir);
      this.state = { busy: false, msg: 'Fertig installiert.' };
    } catch (e) { this.state = { busy: false, msg: '⚠️ ' + e.message }; fs.rmSync(tmp, { recursive: true, force: true }); throw Object.assign(e, { status: e.status || 502 }); }
    finally { fs.rmSync(file, { force: true }); }
  }
  /** Datei aus dem Build (nur innerhalb des Ordners). */
  file(rel) { const f = path.join(this.dir, path.normalize('/' + rel).slice(1)); return f.startsWith(this.dir + path.sep) || f === this.dir ? f : null; }
  // ---- Projekte ----
  safe(name) { const n = String(name || '').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 40); if (!n) throw Object.assign(new Error('Name fehlt'), { status: 400 }); return n; }
  projects() { return fs.readdirSync(this.proj).filter(f => f.endsWith('.sb3')).map(f => { const st = fs.statSync(path.join(this.proj, f)); return { name: f.slice(0, -4), size: st.size, at: st.mtimeMs }; }).sort((a, b) => b.at - a.at); }
  save(name, buf) { if (!buf?.length || buf.length > 50e6) throw Object.assign(new Error('Projekt zu groß oder leer'), { status: 400 }); if (buf.slice(0, 2).toString() !== 'PK') throw Object.assign(new Error('Kein Scratch-Projekt'), { status: 400 }); const n = this.safe(name); fs.writeFileSync(path.join(this.proj, n + '.sb3'), buf); return { name: n }; }
  projectFile(name) { return path.join(this.proj, this.safe(name) + '.sb3'); }
  remove(name) { fs.rmSync(this.projectFile(name), { force: true }); }
}
