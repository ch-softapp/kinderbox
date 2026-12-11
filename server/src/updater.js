import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { run } from './util.js';
import { ROOT } from './config.js';

/**
 * Updates übers Netz: holt den neuesten Stand des Zweigs (Standard „release“) von GitHub,
 * legt ihn unter <base>/releases/<sha> ab, installiert die Abhängigkeiten und biegt <base>/app um.
 * Danach beendet sich der Server; systemd startet ihn mit der neuen Version neu.
 */
export class Updater {
  constructor(cfg, { fetchImpl = fetch, exit = () => process.exit(0), root = ROOT, install } = {}) {
    this.cfg = { repo: 'ch-softapp/kinderbox', branch: 'release', token: '', base: '/opt/kinderbox', auto: false, ...cfg };
    this.fetch = fetchImpl; this.exit = exit; this.root = root;
    this.install = install || (dir => run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { timeout: 900000, cwd: dir })); this.busy = false; this.lastCheck = null;
  }
  get current() { try { return fs.readFileSync(path.join(this.root, 'VERSION'), 'utf8').trim() || 'dev'; } catch { return 'dev'; } }
  get appLink() { return path.join(this.cfg.base, 'app'); }
  get supported() { try { return fs.lstatSync(this.appLink).isSymbolicLink(); } catch { return false; } }
  headers() { const h = { accept: 'application/vnd.github+json', 'user-agent': 'kinderbox' }; if (this.cfg.token) h.authorization = 'Bearer ' + this.cfg.token; return h; }

  async check() {
    const r = await this.fetch(`https://api.github.com/repos/${this.cfg.repo}/commits/${encodeURIComponent(this.cfg.branch)}`, { headers: this.headers() });
    if (r.status === 404) throw Object.assign(new Error('Repository nicht gefunden – bei einem privaten Repository auf der Eltern-Seite unter System → Schlüssel einen GitHub-Token eintragen.'), { status: 502 });
    if (!r.ok) throw Object.assign(new Error('GitHub antwortet nicht (' + r.status + ')'), { status: 502 });
    const j = await r.json();
    this.lastCheck = { sha: j.sha, short: j.sha.slice(0, 7), message: String(j.commit?.message || '').split('\n')[0], date: j.commit?.committer?.date || '', available: j.sha !== this.current, checked: Date.now() };
    return this.lastCheck;
  }

  async apply() {
    if (!this.supported) throw Object.assign(new Error('Updates gehen nur auf der installierten Box (/opt/kinderbox/app ist kein Verweis).'), { status: 409 });
    if (this.busy) throw Object.assign(new Error('Update läuft bereits'), { status: 409 });
    this.busy = true;
    try {
      const info = await this.check();
      if (!info.available) return { updated: false, version: this.current };
      const rel = path.join(this.cfg.base, 'releases', info.sha.slice(0, 12));
      const tmp = path.join(os.tmpdir(), `kinderbox-${info.sha.slice(0, 12)}.tgz`);
      const r = await this.fetch(`https://api.github.com/repos/${this.cfg.repo}/tarball/${info.sha}`, { headers: this.headers(), redirect: 'follow' });
      if (!r.ok) throw Object.assign(new Error('Download fehlgeschlagen (' + r.status + ')'), { status: 502 });
      fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
      fs.rmSync(rel, { recursive: true, force: true }); fs.mkdirSync(rel, { recursive: true });
      await run('tar', ['-xzf', tmp, '-C', rel, '--strip-components=1'], { timeout: 120000 });
      fs.rmSync(tmp, { force: true });
      fs.writeFileSync(path.join(rel, 'VERSION'), info.sha + '\n');
      await this.install(path.join(rel, 'server'));
      await run(process.execPath, ['--check', path.join(rel, 'server', 'src', 'app.js')], { timeout: 30000 });
      this.switchTo(rel);
      this.prune();
      setTimeout(() => this.exit(), 800);
      return { updated: true, version: info.sha };
    } finally { this.busy = false; }
  }

  switchTo(target) {
    const prev = fs.readlinkSync(this.appLink);
    const tmpLink = this.appLink + '.neu';
    fs.rmSync(tmpLink, { force: true });
    fs.symlinkSync(target, tmpLink);
    fs.renameSync(tmpLink, this.appLink); // atomar
    fs.writeFileSync(path.join(this.cfg.base, 'previous'), prev);
  }

  rollback() {
    if (!this.supported) throw Object.assign(new Error('Nicht auf der installierten Box'), { status: 409 });
    let prev; try { prev = fs.readFileSync(path.join(this.cfg.base, 'previous'), 'utf8').trim(); } catch { prev = ''; }
    if (!prev || !fs.existsSync(prev)) throw Object.assign(new Error('Keine vorige Version vorhanden'), { status: 404 });
    this.switchTo(prev);
    setTimeout(() => this.exit(), 800);
    return { ok: true };
  }

  prune(keep = 3) {
    const dir = path.join(this.cfg.base, 'releases');
    const cur = fs.realpathSync(this.appLink);
    let prev = ''; try { prev = fs.readFileSync(path.join(this.cfg.base, 'previous'), 'utf8').trim(); } catch {}
    const list = fs.readdirSync(dir).map(n => path.join(dir, n)).filter(p => p !== cur && p !== prev)
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    for (const p of list.slice(Math.max(0, keep - 2))) fs.rmSync(p, { recursive: true, force: true });
  }

  /** Optional: nachts automatisch aktualisieren (zwischen 3 und 4 Uhr). Schalter im Eltern-Menü. */
  startAuto() {
    clearInterval(this.timer);
    this.timer = setInterval(() => { const h = new Date().getHours(); if (this.cfg.auto && h === 3 && !this.busy) this.apply().catch(() => {}); }, 3600e3);
    this.timer.unref?.();
  }
}
