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
  assert.deepEqual(i.reported.sort(), ['1024x600', '1280x720', '1920x1080']); assert.equal(i.best, '1024x600'); assert.ok(!i.all.includes('800x480')); assert.equal(i.live, '1920x1080'); assert.equal(i.liveOk, true); assert.equal(i.saved, 'auto');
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

test('Bildschirm: Diagnose liefert Anschlüsse, Modi und Browser-Meldung', async () => {
  const s = setup(); s.d.report = { screen: [1280, 800], win: [1024, 600], outer: [1024, 600], avail: [1280, 800], dpr: 1, at: Date.now() };
  const d = await s.d.diag();
  assert.equal(d.connectors[0].name, 'card1-HDMI-A-1'); assert.deepEqual(d.connectors[0].modes, ['1920x1080', '1280x720', '1024x600']);
  assert.match(d.wlr, /HDMI-A-1/); assert.deepEqual(d.browser.win, [1024, 600]);
});

test('Bildschirm: passende Auflösung aus dem Angebot des Displays wählen und in der Sitzung setzen', async () => {
  assert.equal(Display.best(['1920x1080', '1600x900', '1280x720', '1152x648', '1024x576', '800x450']), '1024x576');
  assert.equal(Display.best(['1920x1080', '1024x600', '800x480']), '1024x600');
  const s = setup(); // Display bietet 1920x1080 und 1024x600, läuft mit 1920x1080, nichts gespeichert
  fs.writeFileSync(s.saved, 'auto\n'); assert.deepEqual(await s.d.fit(), { skip: 'auto' }); assert.equal(s.live, '1920x1080');
  fs.writeFileSync(s.saved, '1024x600\n'); assert.equal((await s.d.fit()).changed, true); assert.equal(s.live, '1024x600');
  assert.equal((await s.d.fit()).changed, undefined); // schon richtig: nichts tun
  fs.writeFileSync(s.saved, '1366x768\n'); await s.d.fit(); assert.equal(s.live, '1024x600'); // nicht angeboten → bestes Angebot, nie etwas Erfundenes
});
