import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// Tonausgang der Box wählen: Display (HDMI), Klinke oder USB.
// Geschrieben wird ~/.asoundrc des Benutzers „kinderbox“ – das liest ALSA nach /etc/asound.conf,
// so geht die Umstellung ohne root und auch nach einem Update übers Netz.
export const OUTS = { auto: 'Wie eingerichtet (Standard)', hdmi: 'Display (HDMI)', klinke: 'Klinke (3,5 mm)', usb: 'USB-Lautsprecher' };

export class Audio {
  constructor({ file, proc = process.env.KB_ASOUND || '/proc/asound', rc = path.join(os.homedir(), '.asoundrc'), targetFile = file ? path.join(path.dirname(file), 'audio-target.conf') : '' } = {}) {
    Object.assign(this, { file, proc, rc, targetFile });
  }
  /** Tonkarten mit Wiedergabe, nach Art sortiert. */
  cards(all = false) {
    const out = [];
    let names = []; try { names = fs.readdirSync(this.proc).filter(n => /^card\d+$/.test(n)).sort((a, b) => a.slice(4) - b.slice(4)); } catch {}
    for (const n of names) {
      const d = path.join(this.proc, n);
      let id = ''; try { id = fs.readFileSync(path.join(d, 'id'), 'utf8').trim(); } catch { continue; }
      let play = false; try { play = fs.readdirSync(d).some(f => /^pcm\d+p$/.test(f)); } catch {}
      if (!play || !/^[A-Za-z0-9_]+$/.test(id)) continue;
      if (id === 'Loopback' && !all) continue; // die Ton-Brücke ist kein eigener Ausgang
      const kind = fs.existsSync(path.join(d, 'usbid')) ? 'usb' : /^vc4hdmi/i.test(id) ? 'hdmi' : /headphones|bcm2835/i.test(id) ? 'klinke' : 'other';
      out.push({ id, kind });
    }
    return out;
  }
  /** Läuft die Ton-Brücke (alsaloop)? Ohne sie bliebe der Mix in der Loopback-Karte stumm. */
  bridge() {
    if (this.bridgeCheck) return this.bridgeCheck();
    try { return fs.readdirSync('/proc').some(n => /^\d+$/.test(n) && (() => { try { return fs.readFileSync(`/proc/${n}/comm`, 'utf8').trim() === 'alsaloop'; } catch { return false; } })()); } catch { return false; }
  }
  get choice() { try { const v = JSON.parse(fs.readFileSync(this.file, 'utf8')).out; return OUTS[v] ? v : 'auto'; } catch { return 'auto'; } }
  info() {
    const cards = this.cards();
    return { out: this.choice, outputs: Object.entries(OUTS).map(([k, label]) => ({ k, label, ok: k === 'auto' || cards.some(c => c.kind === k) })) };
  }
  set(out) {
    if (!OUTS[out]) throw Object.assign(new Error('Unbekannter Tonausgang'), { status: 400 });
    fs.writeFileSync(this.file, JSON.stringify({ out }));
    return this.apply();
  }
  /** Schreibt ~/.asoundrc passend zur Auswahl. Rückgabe: true, wenn sich etwas geändert hat. */
  /** Schreibt ~/.asoundrc (wohin die Programme spielen) und – mit Ton-Brücke – das Ziel der Brücke.
   *  Mit Brücke mischen alle Programme in die Loopback-Karte; die Brücke reicht den Mix an Display, Klinke,
   *  USB oder Bluetooth-Kopfhörer weiter. Rückgabe: true, wenn sich etwas geändert hat. */
  apply() {
    const out = this.choice, cards = this.cards(), card = cards.find(c => c.kind === out);
    const loop = this.cards(true).some(c => c.id === 'Loopback') && this.bridge();
    const bt = this.btMac?.();
    let text = '', target = '';
    if (loop) {
      text = `pcm.kbout { type dmix; ipc_key 2049; ipc_perm 0666; slave { pcm "hw:CARD=Loopback,DEV=0,SUBDEV=0"; format S16_LE; channels 2; period_time 0; period_size 1024; buffer_size 8192; rate 48000 } }`;
      const main = card || (out === 'auto' ? (cards.find(c => c.kind === 'hdmi') ? null : cards[0]) : null) || cards.find(c => c.kind === 'hdmi') || cards[0];
      const dev = bt && /^[0-9A-F:]{17}$/i.test(bt) ? `bluealsa:DEV=${bt},PROFILE=a2dp`
        : main ? (main.kind === 'hdmi' ? `hdmi:CARD=${main.id},DEV=0` : `hw:CARD=${main.id},DEV=0`) : '';
      if (dev) target = `# Von der Kinderbox geschrieben: Ziel der Ton-Brücke\npcm.kbtarget { type plug; slave.pcm "${dev}" }\n`;
    } else if (out !== 'auto' && card) {
      text = card.kind === 'hdmi'
        ? `pcm.kbout { type plug; slave.pcm "hdmi:CARD=${card.id},DEV=0" }` // ohne Brücke: direkt (dann nur ein Ton gleichzeitig)
        : `pcm.kbout { type dmix; ipc_key 2048; ipc_perm 0666; slave { pcm "hw:CARD=${card.id},DEV=0"; period_time 0; period_size 1024; buffer_size 8192; rate 48000 } }`;
    }
    if (text) text = `# Von der Kinderbox geschrieben (Eltern-Seite → System → Ton). Nicht von Hand ändern.\npcm.softvol.slave.pcm "kbout"\n${text}\n`;
    let changed = false;
    if (this.targetFile && target) { let t = null; try { t = fs.readFileSync(this.targetFile, 'utf8'); } catch {} if (t !== target) { fs.writeFileSync(this.targetFile, target); changed = true; } }
    let cur = null; try { cur = fs.readFileSync(this.rc, 'utf8'); } catch {}
    if (!text) { if (cur !== null && cur.startsWith('# Von der Kinderbox')) { fs.rmSync(this.rc, { force: true }); return true; } return changed; }
    if (cur === text) return changed;
    if (cur !== null && !cur.startsWith('# Von der Kinderbox')) fs.copyFileSync(this.rc, this.rc + '.vorher');
    fs.writeFileSync(this.rc, text); return true;
  }

}
