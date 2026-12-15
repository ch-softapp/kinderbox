import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Display } from '../src/display.js';
import { tmpDir } from './helpers.js';

function setup({ wayland = true } = {}) {
  const dir = tmpDir(), drm = path.join(dir, 'drm'), rt = `/run/user/${process.getuid()}`;
  fs.mkdirSync(path.join(drm, 'card1-HDMI-A-1'), { recursive: true });
  fs.writeFileSync(path.join(drm, 'card1-HDMI-A-1', 'status'), 'connected\n');
  fs.writeFileSync(path.join(drm, 'card1-HDMI-A-1', 'modes'), '1920x1080\n1280x720\n1024x600\n1920x1080\n');
  const calls = []; let live = '1920x1080'; const saved = path.join(dir, 'display'); let reboots = 0;
  const run = async (cmd, args) => { calls.push([cmd, ...args].join(' '));
    if (cmd === 'wlr-randr') { if (!wayland) throw new Error('no'); if (!args.length) return `HDMI-A-1 "Display"\n  Modes:\n    1920x1080 px, 60 Hz${live === '1920x1080' ? ' (preferred, current)' : ''}\n    1024x600 px, 60 Hz${live === '1024x600' ? ' (current)' : ''}\n`;
      live = args[3]; return ''; }
    if (cmd === 'sudo') { fs.writeFileSync(saved, args[2] + '\n'); return ''; }
    throw new Error('unbekannt ' + cmd); };
  const d = new Display({ dataDir: dir, drmDir: drm, savedFile: saved, run, reboot: () => reboots++, confirmMs: 150, bootMs: 150 });
  d.waylandEnv = () => (wayland ? { WAYLAND_DISPLAY: 'wayland-0' } : null);
  return { d, calls, saved, get live() { return live; }, get reboots() { return reboots; } };
}

test('Bildschirm: Modi vom Display, sofort umstellen und behalten', async () => {
  const s = setup(); const i = await s.d.info();
  assert.deepEqual(i.reported.sort(), ['1024x600', '1280x720', '1920x1080']); assert.ok(i.all.includes('800x480')); assert.equal(i.live, '1920x1080'); assert.equal(i.liveOk, true); assert.equal(i.saved, 'auto');
  assert.deepEqual(await s.d.tryMode('1024x600'), { live: true, mode: '1024x600' }); assert.equal(s.live, '1024x600');
  await assert.rejects(s.d.tryMode('800x480'), /bestätigen/);
  await s.d.keep(); assert.equal(fs.readFileSync(s.saved, 'utf8').trim(), '1024x600'); assert.equal(s.d.pending(), null);
  await new Promise(r => setTimeout(r, 250)); assert.equal(s.live, '1024x600'); // kein Zurückstellen nach Bestätigung
  await assert.rejects(s.d.tryMode('1024x600; rm -rf /'), /Ungültig/);
});

test('Bildschirm: ohne Bestätigung geht es von selbst zurück', async () => {
  const s = setup(); await s.d.tryMode('1024x600'); assert.equal(s.live, '1024x600');
  await new Promise(r => setTimeout(r, 300));
  assert.equal(s.live, '1920x1080'); assert.equal(s.d.pending(), null); assert.equal(fs.existsSync(s.saved), false);
});

test('Bildschirm: ohne Sofort-Umstellung → speichern, Neustart, nach dem Start bestätigen oder zurück', async () => {
  const s = setup({ wayland: false });
  assert.deepEqual(await s.d.tryMode('1024x600'), { reboot: true, mode: '1024x600' }); assert.equal(fs.readFileSync(s.saved, 'utf8').trim(), '1024x600');
  await new Promise(r => setTimeout(r, 1700)); assert.equal(s.reboots, 1);
  // „nach dem Neustart“: niemand bestätigt → alte Einstellung, nochmal Neustart
  s.d.boot(); await new Promise(r => setTimeout(r, 1200));
  assert.equal(fs.readFileSync(s.saved, 'utf8').trim(), 'auto'); assert.equal(s.d.pending(), null); assert.equal(s.reboots, 2);
  // mit Bestätigung bleibt es
  await s.d.tryMode('1280x720'); s.d.boot(); await s.d.keep(); await new Promise(r => setTimeout(r, 300));
  assert.equal(fs.readFileSync(s.saved, 'utf8').trim(), '1280x720'); assert.equal(s.d.pending(), null);
});

test('Bildschirm: Vergrößerung wird gespeichert, Chromium neu gestartet, höchstens 3-mal', async () => {
  const s = setup(); const f = path.join(s.d.dataDir, 'display-scale');
  assert.deepEqual(await s.d.setScale(1.8), { ok: true, scale: 1.8, restart: true }); assert.equal(fs.readFileSync(f, 'utf8'), '1.80');
  await new Promise(r => setTimeout(r, 700)); assert.ok(s.calls.some(c => c.startsWith('pkill')));
  assert.equal((await s.d.setScale(1.81)).restart, false); // kleine Abweichung: nichts tun
  await assert.rejects(s.d.setScale(9), /Ungültig/);
  await s.d.setScale(1.25); await s.d.setScale(1.5); assert.equal((await s.d.setScale(2)).restart, false); // Schutz vor Endlosschleife
});
