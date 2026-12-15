// Bildschirm-Auflösung: anzeigen, sofort umstellen (wlr-randr in der cage-Sitzung) und
// – wie bei Windows – nur behalten, wenn es jemand innerhalb von Sekunden bestätigt.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const MODE_RE = /^([0-9]{3,4}x[0-9]{3,4}|auto)$/;
const COMMON = ['800x480', '1024x600', '1280x720', '1280x800', '1920x1080'];
const run = (cmd, args, opt = {}) => new Promise((res, rej) => execFile(cmd, args, { timeout: 15000, ...opt }, (e, out, err) => e ? rej(Object.assign(e, { stderr: String(err || '') })) : res(String(out))));

export class Display {
  constructor({ dataDir, drmDir = '/sys/class/drm', savedFile = '/etc/kinderbox/display', run: r = run, reboot, log = () => {}, confirmMs = 12000, bootMs = 90000 }) {
    Object.assign(this, { dataDir, drmDir, savedFile, run: r, reboot, log, confirmMs, bootMs });
    this.pendFile = path.join(dataDir, 'display-pending.json'); this.timer = null;
  }
  saved() { try { const m = fs.readFileSync(this.savedFile, 'utf8').trim(); return MODE_RE.test(m) ? m : 'auto'; } catch { return 'auto'; } }
  /** Auflösungen, die das angeschlossene Display meldet (+ die üblichen). */
  modes() {
    const out = new Set();
    try { for (const d of fs.readdirSync(this.drmDir)) {
      if (!/HDMI-A-\d$/.test(d)) continue;
      let st = ''; try { st = fs.readFileSync(path.join(this.drmDir, d, 'status'), 'utf8').trim(); } catch {}
      if (st && st !== 'connected') continue;
      try { for (const l of fs.readFileSync(path.join(this.drmDir, d, 'modes'), 'utf8').split('\n')) if (/^\d+x\d+$/.test(l.trim())) out.add(l.trim()); } catch {}
    } } catch {}
    const reported = [...out];
    for (const m of COMMON) out.add(m);
    const all = (reported.length ? reported : [...out]).slice().sort((a, b) => { const [aw, ah] = a.split('x').map(Number), [bw, bh] = b.split('x').map(Number); return aw * ah - bw * bh || aw - bw; });
    return { all, reported };
  }
  waylandEnv() {
    const rt = `/run/user/${process.getuid ? process.getuid() : 0}`;
    let sock = ''; try { sock = fs.readdirSync(rt).find(f => /^wayland-\d+$/.test(f)) || ''; } catch {}
    return sock ? { ...process.env, XDG_RUNTIME_DIR: rt, WAYLAND_DISPLAY: sock } : null;
  }
  async outputs() {
    const env = this.waylandEnv(); if (!env) return null;
    try { const out = await this.run('wlr-randr', [], { env }); const o = []; let cur = null;
      for (const l of out.split('\n')) { const m = l.match(/^(\S+)/); if (m && !l.startsWith(' ')) { cur = { name: m[1], mode: '', modes: [] }; o.push(cur); }
        const md = l.match(/^\s+(\d+x\d+) px/); if (md && cur && !cur.modes.includes(md[1])) cur.modes.push(md[1]);
        const c = l.match(/^\s+(\d+x\d+) px.*current/); if (c && cur) cur.mode = c[1]; }
      return o.length ? o : null; } catch { return null; }
  }
  async info() { const o = await this.outputs(); const md = this.modes(); return { ...md, best: Display.best(md.reported.length ? md.reported : md.all), saved: this.saved(), live: o ? (o[0]?.mode || '') : '', liveOk: !!o, pending: this.pending() }; }
  pending() { try { return JSON.parse(fs.readFileSync(this.pendFile, 'utf8')); } catch { return null; } }
  setPending(p) { if (p) fs.writeFileSync(this.pendFile, JSON.stringify(p)); else fs.rmSync(this.pendFile, { force: true }); }
  async liveSet(mode) {
    const o = await this.outputs(); if (!o) return false; const env = this.waylandEnv(); let ok = false;
    for (const x of o) { try { await this.run('wlr-randr', ['--output', x.name, '--mode', mode], { env }); ok = true; } catch { try { await this.run('wlr-randr', ['--output', x.name, '--custom-mode', mode], { env }); ok = true; } catch {} } }
    return ok;
  }
  async persist(mode) { await this.run('sudo', ['-n', '/usr/local/sbin/kinderbox-display', mode]); }
  /** Neue Auflösung ausprobieren. Ohne Bestätigung geht es von selbst zurück. */
  async tryMode(mode) {
    if (!MODE_RE.test(String(mode))) throw Object.assign(new Error('Ungültige Auflösung'), { status: 400 });
    if (this.pending()) throw Object.assign(new Error('Bitte erst die letzte Änderung bestätigen.'), { status: 409 });
    const o = await this.outputs(); const prevLive = o ? o[0]?.mode : '';
    const prev = this.saved();
    if (mode !== 'auto' && o && await this.liveSet(mode)) {
      this.setPending({ mode, prev, prevLive, live: true, at: Date.now() });
      clearTimeout(this.timer); this.timer = setTimeout(() => this.revert().catch(() => {}), this.confirmMs);
      this.log(`Bildschirm testweise auf ${mode}`); return { live: true, mode };
    }
    // Sofort umstellen geht nicht (z. B. ältere Bildschirm-Software): speichern und neu starten, nach dem Start bestätigen
    await this.persist(mode);
    this.setPending({ mode, prev, reboot: true, at: Date.now() });
    this.log(`Bildschirm auf ${mode} gespeichert – Neustart`);
    setTimeout(() => this.reboot && this.reboot(), 1500);
    return { reboot: true, mode };
  }
  async keep() {
    const p = this.pending(); if (!p) return { ok: true };
    clearTimeout(this.timer);
    if (p.live) await this.persist(p.mode).catch(e => this.log('Speichern fehlgeschlagen: ' + e.message));
    this.setPending(null); this.log(`Bildschirm ${p.mode} behalten`); return { ok: true, mode: p.mode };
  }
  async revert() {
    const p = this.pending(); if (!p) return { ok: true };
    clearTimeout(this.timer); this.setPending(null);
    if (p.live) { if (p.prevLive) await this.liveSet(p.prevLive); this.log('Bildschirm zurückgestellt'); return { ok: true, reverted: true }; }
    await this.persist(p.prev).catch(() => {}); this.log('Bildschirm zurückgestellt – Neustart');
    setTimeout(() => this.reboot && this.reboot(), 800); return { ok: true, reverted: true, reboot: true };
  }
  /** Die angebotene Auflösung, die am besten zur Kinderbox-Oberfläche (1024×600) passt. */
  static best(modes) {
    const sc = m => { const [w, h] = m.split('x').map(Number); return Math.abs(w - 1024) / 1024 + Math.abs(h - 600) / 600; };
    return [...modes].sort((a, b) => sc(a) - sc(b))[0] || '';
  }
  /** Auflösung in der laufenden Bildschirm-Sitzung setzen – nur Modi, die das Display selbst anbietet.
      Gespeichert „auto“ = so lassen, wie das Display es will. */
  async fit() {
    if (this.pending()) return { skip: 'pending' };
    const o = await this.outputs(); if (!o || !o.length) return { skip: 'keine Sitzung' };
    const saved = this.saved(); if (saved === 'auto') return { skip: 'auto' };
    const out = o.find(x => x.modes.length) || o[0];
    const want = out.modes.includes(saved) ? saved : Display.best(out.modes);
    if (!want || want === out.mode) return { ok: true, mode: out.mode };
    const env = this.waylandEnv();
    try { await this.run('wlr-randr', ['--output', out.name, '--mode', want], { env }); this.log(`Bildschirm: ${out.mode} → ${want}`); return { ok: true, mode: want, changed: true }; }
    catch (e) { this.log('Bildschirm umstellen fehlgeschlagen: ' + e.message); return { ok: false }; }
  }
  /** Alles, was zur Bildschirm-Frage gehört – für die Anzeige auf der Eltern-Seite. */
  async diag() {
    const rd = f => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
    const con = [];
    try { for (const d of fs.readdirSync(this.drmDir)) { if (!/-(HDMI|DSI|DPI|Composite)/.test(d)) continue; const b = path.join(this.drmDir, d);
      con.push({ name: d, status: rd(path.join(b, 'status')), modes: [...new Set(rd(path.join(b, 'modes')).split('\n').filter(Boolean))].slice(0, 12) }); } } catch {}
    let wlr = ''; const env = this.waylandEnv(); if (env) { try { wlr = (await this.run('wlr-randr', [], { env })).trim(); } catch (e) { wlr = 'wlr-randr: ' + e.message.split('\n')[0]; } } else wlr = '(keine Bildschirm-Sitzung gefunden)';
    let chrome = ''; try { chrome = (await this.run('pgrep', ['-a', 'chromium'])).split('\n').find(l => l.includes('--kiosk')) || ''; chrome = (chrome.match(/--(force-device-scale-factor|window-size|ozone-platform)[^ ]*/g) || []).join(' '); } catch {}
    let cage = ''; try { cage = (await this.run('cage', ['-v'])).trim(); } catch (e) { cage = String(e.stderr || '').trim().split('\n')[0]; }
    return { cmdline: rd('/proc/cmdline').split(' ').filter(x => /^video=|^vc4|^drm/.test(x)).join(' ') || '(keine Vorgabe)', saved: this.saved(), connectors: con, wlr, chromium: chrome, cage, browser: this.report || null, model: rd('/proc/device-tree/model').replace(/\0/g, '') };
  }
  /** Beim Start: wartet eine Änderung von vor dem Neustart auf Bestätigung? Dann Sicherheits-Zeitschalter. */
  boot() {
    try { const mk = path.join(this.dataDir, 'display-v2'); if (!fs.existsSync(mk)) { fs.writeFileSync(mk, '1'); if (this.saved() !== 'auto' && this.saved() !== '1024x600') this.persist('1024x600').catch(() => {}); } } catch {}
    try { if (fs.existsSync(path.join(this.dataDir, 'display-scale'))) { fs.rmSync(path.join(this.dataDir, 'display-scale'), { force: true }); setTimeout(() => this.run('pkill', ['-x', 'chromium']).catch(() => {}), 4000); this.log('Bildschirm-Vergrößerung entfernt'); } } catch {}
    const p = this.pending(); if (!p) return;
    if (p.live) { this.setPending(null); return; } // Sofort-Test war nicht bestätigt, Box wurde neu gestartet: alte Einstellung gilt noch
    clearTimeout(this.timer); this.timer = setTimeout(() => this.revert().catch(() => {}), this.bootMs);
  }
}
