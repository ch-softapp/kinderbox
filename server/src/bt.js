import fs from 'node:fs';
import { run } from './util.js';

// Bluetooth-Kopfhörer über bluetoothctl (BlueZ). Der Ton läuft über die Ton-Brücke zu BlueALSA.
const MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/i;
const okMac = m => { if (!MAC.test(String(m || ''))) throw Object.assign(new Error('Ungültige Geräte-Adresse'), { status: 400 }); return String(m).toUpperCase(); };

export class Bluetooth {
  constructor({ file, bin = '/usr/bin/bluetoothctl', onChange = () => {} } = {}) {
    Object.assign(this, { file, bin, onChange }); this.connected = null; this.busy = false;
  }
  get available() { return fs.existsSync(this.bin); }
  get cfg() { try { return { max: 60, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; } catch { return { max: 60 }; } }
  setCfg(p) { const c = { ...this.cfg, ...p }; fs.writeFileSync(this.file, JSON.stringify(c)); return c; }
  ctl(args, timeout = 15000) { return run(this.bin, args, { timeout }); }
  parseDevices(out) {
    return String(out).split('\n').map(l => l.match(/^Device ([0-9A-F:]{17}) (.+)$/i)).filter(Boolean).map(m => ({ mac: m[1].toUpperCase(), name: m[2].trim() }));
  }
  async info(mac) {
    const out = await this.ctl(['info', okMac(mac)]).catch(() => '');
    const g = k => (out.match(new RegExp('^\\s*' + k + ':\\s*(.+)$', 'mi')) || [])[1]?.trim();
    return { mac: mac.toUpperCase(), name: g('Alias') || g('Name') || mac, icon: g('Icon') || '', paired: g('Paired') === 'yes', connected: g('Connected') === 'yes' };
  }
  isAudio(i) { return /^audio|headset|headphone|speaker/i.test(i.icon || '') || !i.icon; }
  async paired() {
    const list = this.parseDevices(await this.ctl(['devices', 'Paired']).catch(() => ''));
    return Promise.all(list.slice(0, 10).map(d => this.info(d.mac)));
  }
  /** Ein paar Sekunden nach Geräten suchen; nur Kopfhörer und Lautsprecher zurückgeben. */
  async scan(sec = 10) {
    if (this.busy) throw Object.assign(new Error('Suche läuft schon'), { status: 409 });
    this.busy = true;
    try {
      await this.ctl(['power', 'on']).catch(() => {});
      await this.ctl(['--timeout', String(sec), 'scan', 'on'], (sec + 5) * 1000).catch(() => {});
      const list = this.parseDevices(await this.ctl(['devices']).catch(() => '')).slice(0, 20);
      const infos = await Promise.all(list.map(d => this.info(d.mac)));
      return infos.filter(i => this.isAudio(i) && !/^([0-9A-F]{2}[-:]){5}/i.test(i.name));
    } finally { this.busy = false; }
  }
  /** Koppeln, vertrauen (für automatisches Verbinden) und verbinden. Kopfhörer brauchen keine PIN. */
  async pair(mac, name = '') {
    mac = okMac(mac);
    await this.ctl(['--agent', 'NoInputNoOutput', 'pair', mac], 40000).catch(e => { if (!/already|AlreadyExists/i.test(e.message)) throw Object.assign(new Error('Koppeln hat nicht geklappt. Ist der Kopfhörer im Kopplungsmodus (meist Knopf lange drücken, bis es blinkt)?'), { status: 502 }); });
    await this.ctl(['trust', mac]).catch(() => {});
    await this.connect(mac);
    this.setCfg({ dev: { mac, name: String(name || mac).slice(0, 60) } });
    return this.poll();
  }
  async connect(mac) { await this.ctl(['connect', okMac(mac)], 25000).catch(() => { throw Object.assign(new Error('Verbinden hat nicht geklappt. Ist der Kopfhörer eingeschaltet?'), { status: 502 }); }); return this.poll(); }
  async disconnect(mac) { await this.ctl(['disconnect', okMac(mac)]).catch(() => {}); return this.poll(); }
  async remove(mac) {
    mac = okMac(mac); await this.ctl(['remove', mac]).catch(() => {});
    if (this.cfg.dev?.mac === mac) this.setCfg({ dev: null });
    return this.poll();
  }
  /** Prüft, ob der gewählte Kopfhörer verbunden ist; meldet Änderungen. */
  async poll() {
    const d = this.cfg.dev; let now = null;
    if (d?.mac && this.available) { const i = await this.info(d.mac); if (i.connected) now = { mac: d.mac, name: d.name || i.name }; }
    if ((now?.mac || null) !== (this.connected?.mac || null)) { this.connected = now; this.onChange(now); }
    return now;
  }
  start() { if (!this.available) return; this.timer = setInterval(() => this.poll().catch(() => {}), 5000); this.timer.unref?.(); this.poll().catch(() => {}); }
  stop() { clearInterval(this.timer); }
}
