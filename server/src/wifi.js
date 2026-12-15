// WLAN über NetworkManager (nmcli): bekannte Netze verwalten, Notfall-Hotspot zum Einrichten vor Ort.
import { run } from './util.js';

const PREFIX = 'Kinderbox: ';
export const HOTSPOT = 'Kinderbox-Setup';
// nmcli -t trennt Felder mit ':' und maskiert ':' im Inhalt als '\:'
const fields = line => line.split(/(?<!\\):/).map(x => x.replace(/\\:/g, ':').replace(/\\\\/g, '\\'));

export class Wifi {
  constructor(cfg = {}, { nmcli = 'nmcli', log = () => {} } = {}) {
    this.cfg = cfg; this.nmcli = nmcli; this.log = log;
    this.hotspotOn = false; this.offlineSince = null; this.timer = null; this.lastProbe = 0; this.onChange = () => {};
  }
  nm(args, timeout = 20000) { return run(this.nmcli, args, { timeout }); }
  get ifname() { return this.cfg.ifname || 'wlan0'; }

  /** Gespeicherte WLANs (ohne Passwörter). */
  async list() {
    const out = await this.nm(['-t', '-f', 'NAME,UUID,TYPE,AUTOCONNECT-PRIORITY,ACTIVE', 'connection', 'show']);
    const nets = [];
    for (const l of out.split('\n').filter(Boolean)) {
      const [name, uuid, type, prio, active] = fields(l);
      if (!/wireless|wifi/.test(type) || name === HOTSPOT) continue;
      let ssid = name; try { ssid = (await this.nm(['-t', '-g', '802-11-wireless.ssid', 'connection', 'show', uuid])).trim() || name; } catch {}
      nets.push({ uuid, name: name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name, ssid, prio: Number(prio) || 0, active: active === 'yes' });
    }
    return nets.sort((a, b) => b.active - a.active || b.prio - a.prio);
  }
  /** Sichtbare WLANs in der Nähe. */
  async scan() {
    const out = await this.nm(['-t', '-f', 'IN-USE,SSID,SIGNAL,SECURITY', 'device', 'wifi', 'list', '--rescan', 'auto'], 30000);
    const seen = new Map();
    for (const l of out.split('\n').filter(Boolean)) {
      const [use, ssid, sig, sec] = fields(l);
      if (!ssid || ssid === HOTSPOT) continue;
      const s = { ssid, signal: Number(sig) || 0, secure: !!sec && sec !== '--', inUse: use === '*' };
      if (!seen.has(ssid) || seen.get(ssid).signal < s.signal) seen.set(ssid, s);
    }
    return [...seen.values()].sort((a, b) => b.signal - a.signal);
  }
  async status() {
    let ssid = '', ip = '', mode = 'offline';
    try {
      const out = await this.nm(['-t', '-f', 'GENERAL.CONNECTION,IP4.ADDRESS', 'device', 'show', this.ifname]);
      for (const l of out.split('\n')) { const [k, ...v] = fields(l); if (k === 'GENERAL.CONNECTION') ssid = v.join(':'); if (k.startsWith('IP4.ADDRESS')) ip = ip || v.join(':').split('/')[0]; }
    } catch {}
    if (ssid === HOTSPOT) mode = 'hotspot'; else if (ssid && ssid !== '--') mode = 'wlan';
    let wired = false; try { wired = /:ethernet:connected/.test(await this.nm(['-t', '-f', 'DEVICE,TYPE,STATE', 'device'])); } catch {}
    return { mode, ssid: mode === 'wlan' ? ssid.replace(PREFIX, '') : '', ip, wired, hotspot: mode === 'hotspot' ? { ssid: HOTSPOT, password: this.cfg.hotspotPassword, url: 'http://10.42.0.1/wlan' } : null };
  }
  /** Neues WLAN merken. Höhere Priorität = wird bevorzugt, wenn mehrere da sind. */
  async add({ ssid, password = '', label = '', prio = 0, hidden = false, connect = false }) {
    ssid = String(ssid || '').trim(); password = String(password || ''); label = String(label || '').trim().slice(0, 40) || ssid;
    if (!ssid || ssid.length > 32) throw Object.assign(new Error('Bitte den WLAN-Namen eintragen.'), { status: 400 });
    if (password && (password.length < 8 || password.length > 63)) throw Object.assign(new Error('Ein WLAN-Passwort hat 8 bis 63 Zeichen.'), { status: 400 });
    // gleiches WLAN schon gespeichert? Dann ersetzen
    for (const n of await this.list()) if (n.ssid === ssid) await this.nm(['connection', 'delete', 'uuid', n.uuid]).catch(() => {});
    const args = ['connection', 'add', 'type', 'wifi', 'con-name', PREFIX + label, 'ifname', this.ifname, 'ssid', ssid,
      'connection.autoconnect', 'yes', 'connection.autoconnect-priority', String(Math.max(-50, Math.min(50, Number(prio) || 0)))];
    if (hidden) args.push('802-11-wireless.hidden', 'yes');
    if (password) args.push('wifi-sec.key-mgmt', 'wpa-psk', 'wifi-sec.psk', password);
    await this.nm(args);
    this.log('WLAN gespeichert: ' + label);
    // Wenn die Box gerade im Notfall-Hotspot ist: gleich versuchen, sich zu verbinden
    if (this.hotspotOn) await this.stopHotspot().catch(() => {});
    // Auf Wunsch sofort verbinden (z. B. bei Oma, eingerichtet direkt an der Box)
    if (connect) {
      try { await this.nm(['connection', 'up', 'id', PREFIX + label], 45000); this.log('WLAN verbunden: ' + label); return { ok: true, connected: true }; }
      catch (e) { this.log('Verbinden fehlgeschlagen: ' + e.message); return { ok: true, connected: false, error: /secrets|password|802-1x|auth/i.test(e.message) ? 'Das Passwort scheint nicht zu stimmen.' : 'Verbinden hat nicht geklappt. Ist das WLAN in Reichweite?' }; }
    }
    return { ok: true };
  }
  /** Für die Sicherung: gespeicherte WLANs MIT Passwort. */
  async export() {
    const out = [];
    for (const n of await this.list()) {
      let psk = '', hidden = false;
      try { psk = (await this.nm(['-s', '-t', '-g', '802-11-wireless-security.psk', 'connection', 'show', n.uuid])).trim(); } catch {}
      try { hidden = (await this.nm(['-t', '-g', '802-11-wireless.hidden', 'connection', 'show', n.uuid])).trim() === 'yes'; } catch {}
      out.push({ ssid: n.ssid, label: n.name, prio: n.prio, hidden, password: psk });
    }
    return out;
  }
  /** Aus einer Sicherung: WLANs wieder anlegen (vorhandene mit gleichem Namen werden ersetzt). */
  async import(nets = []) {
    let n = 0;
    for (const x of Array.isArray(nets) ? nets.slice(0, 50) : []) { try { await this.add({ ssid: x.ssid, password: x.password || '', label: x.label, prio: x.prio, hidden: !!x.hidden }); n++; } catch {} }
    return n;
  }
  async remove(uuid) {
    if (!/^[0-9a-f-]{36}$/i.test(uuid)) throw Object.assign(new Error('Unbekanntes WLAN'), { status: 400 });
    await this.nm(['connection', 'delete', 'uuid', uuid]); return { ok: true };
  }
  async setPrio(uuid, prio) {
    if (!/^[0-9a-f-]{36}$/i.test(uuid)) throw Object.assign(new Error('Unbekanntes WLAN'), { status: 400 });
    await this.nm(['connection', 'modify', 'uuid', uuid, 'connection.autoconnect-priority', String(Math.max(-50, Math.min(50, Number(prio) || 0)))]); return { ok: true };
  }

  // ---------- Notfall-Hotspot ----------
  async startHotspot() {
    const pw = this.cfg.hotspotPassword;
    if (!pw || pw.length < 8) return;
    await this.nm(['device', 'wifi', 'hotspot', 'ifname', this.ifname, 'con-name', HOTSPOT, 'ssid', HOTSPOT, 'password', pw]);
    this.hotspotOn = true; this.log('Kein bekanntes WLAN – Hotspot „' + HOTSPOT + '“ ist an'); this.onChange();
  }
  async stopHotspot() {
    await this.nm(['connection', 'down', HOTSPOT]).catch(() => {});
    this.hotspotOn = false; this.onChange();
  }
  /** Alle 30 s: ohne Verbindung nach 2 Minuten Hotspot an; im Hotspot alle 5 Minuten kurz nach bekannten WLANs schauen. */
  async tick(now = Date.now()) {
    const st = await this.status();
    if (st.mode === 'wlan' || st.wired) { this.offlineSince = null; if (this.hotspotOn) { this.hotspotOn = false; this.onChange(); } return st; }
    if (st.mode === 'hotspot') {
      this.hotspotOn = true;
      if (now - this.lastProbe > 5 * 60000) {
        this.lastProbe = now;
        let known = []; try { known = (await this.list()).map(n => n.ssid); } catch {}
        if (known.length) { await this.stopHotspot(); setTimeout(() => this.tick().catch(() => {}), 45000).unref?.(); }
      }
      return st;
    }
    this.offlineSince = this.offlineSince || now;
    if (this.cfg.hotspot !== false && now - this.offlineSince > 2 * 60000) { this.offlineSince = now; this.lastProbe = now; await this.startHotspot(); }
    return st;
  }
  start() { if (this.timer) return; this.timer = setInterval(() => this.tick().catch(() => {}), 30000); this.timer.unref?.(); }
  stop() { clearInterval(this.timer); this.timer = null; }
}
