import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { run } from './util.js';

// Sicherung zum Herunterladen und Wiederherstellen (z. B. beim Umzug auf eine neue Box).
// Offline gespeicherte Hörspiele sind nicht dabei (zu groß) – die lädt die neue Box selbst neu.
const DATA = ['state.json', 'library.json', 'recordings.json', 'update.json', 'audio.json', 'profiles.json'];
const DIRS = ['media', 'covers', 'scratch-projekte'];
const SECRET = ['keys.json', 'go-librespot'];

export async function makeBackup({ dataDir, withKeys = true, wifi = null, version = '' }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-sich-'));
  const meta = { kinderbox: 1, at: Date.now(), version, withKeys };
  fs.writeFileSync(path.join(tmp, 'sicherung.json'), JSON.stringify(meta));
  const extra = ['sicherung.json'];
  if (withKeys && wifi) {
    let nets = []; try { nets = await wifi.export(); } catch {}
    fs.writeFileSync(path.join(tmp, 'wlan.json'), JSON.stringify(nets)); fs.chmodSync(path.join(tmp, 'wlan.json'), 0o600); extra.push('wlan.json');
  }
  const names = [...DATA, ...DIRS, ...(withKeys ? SECRET : [])].filter(n => fs.existsSync(path.join(dataDir, n)));
  const out = path.join(tmp, 'kinderbox.tar.gz');
  await run('tar', ['-czf', out, '-C', tmp, ...extra, '-C', dataDir, ...names], { timeout: 15 * 60000 });
  return { file: out, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

const allowed = n => {
  const p = n.replace(/^\.\//, '');
  if (!p || p.startsWith('/') || p.split('/').includes('..')) return false;
  const top = p.split('/')[0];
  return ['sicherung.json', 'wlan.json', ...DATA, ...DIRS, ...SECRET].includes(top);
};

/** Entpackt und prüft eine Sicherung. Gibt den Ordner zurück (danach cleanup aufrufen). */
export async function openBackup(file) {
  const list = (await run('tar', ['-tzf', file], { timeout: 120000 }).catch(() => { throw Object.assign(new Error('Das ist keine Kinderbox-Sicherung (Datei kaputt oder falsches Format).'), { status: 400 }); })).split('\n').filter(Boolean);
  if (!list.length || list.some(n => !allowed(n))) throw Object.assign(new Error('Das ist keine Kinderbox-Sicherung.'), { status: 400 });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-wieder-'));
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  try {
    await run('tar', ['-xzf', file, '-C', dir, '--no-same-owner', '--no-same-permissions'], { timeout: 15 * 60000 });
    // keine Verknüpfungen o. Ä. – nur normale Dateien und Ordner
    const walk = d => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n), s = fs.lstatSync(p); if (s.isDirectory()) walk(p); else if (!s.isFile()) throw Object.assign(new Error('Sicherung enthält ungültige Einträge.'), { status: 400 }); } };
    walk(dir);
    let meta = null; try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'sicherung.json'), 'utf8')); } catch {}
    if (!meta || meta.kinderbox !== 1) throw Object.assign(new Error('Das ist keine Kinderbox-Sicherung.'), { status: 400 });
    for (const f of DATA.filter(f => f.endsWith('.json'))) { const p = path.join(dir, f); if (fs.existsSync(p)) { try { JSON.parse(fs.readFileSync(p, 'utf8')); } catch { throw Object.assign(new Error(`Sicherung beschädigt (${f}).`), { status: 400 }); } } }
    return { dir, meta, cleanup };
  } catch (e) { cleanup(); throw e; }
}

/** Kopiert die Dateien aus einer geöffneten Sicherung in den Datenordner. */
export function restoreFiles(dir, dataDir) {
  const done = [];
  for (const n of [...DATA, ...SECRET.filter(s => s.endsWith('.json'))]) {
    const src = path.join(dir, n); if (!fs.existsSync(src)) continue;
    const dst = path.join(dataDir, n), tmp = dst + '.' + crypto.randomBytes(3).toString('hex');
    fs.copyFileSync(src, tmp); if (n === 'keys.json') fs.chmodSync(tmp, 0o600); fs.renameSync(tmp, dst); done.push(n);
  }
  for (const d of [...DIRS, 'go-librespot']) {
    const src = path.join(dir, d); if (!fs.existsSync(src)) continue;
    fs.cpSync(src, path.join(dataDir, d), { recursive: true, force: true }); done.push(d + '/');
  }
  // Offline-Kopien gibt es auf der neuen Box noch nicht: beim Start neu laden
  const lib = path.join(dataDir, 'library.json');
  if (done.includes('library.json')) {
    const j = JSON.parse(fs.readFileSync(lib, 'utf8'));
    for (const it of j.items || []) if (it.offline) { const f = it.offline.file && path.join(dataDir, 'offline', path.basename(it.offline.file)); if (!f || !fs.existsSync(f)) { if (it.kind === 'youtube' && it.offline.state !== 'fehler') it.offline = { state: 'wartet' }; else delete it.offline; } }
    fs.writeFileSync(lib, JSON.stringify(j, null, 1));
  }
  return done;
}
