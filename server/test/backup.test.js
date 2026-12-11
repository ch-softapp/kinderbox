import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { Audio } from '../src/audio.js';
import { tmpDir, testConfig, FakeMpv } from './helpers.js';

function fakeCards(dir, cards) {
  for (const [i, c] of cards.entries()) {
    const d = path.join(dir, 'card' + i); fs.mkdirSync(path.join(d, 'pcm0p'), { recursive: true });
    fs.writeFileSync(path.join(d, 'id'), c.id + '\n'); if (c.usb) fs.writeFileSync(path.join(d, 'usbid'), '1234:5678');
  }
}

test('Tonausgang: Display, Klinke, USB und zurück auf Standard', () => {
  const dir = tmpDir(), proc = path.join(dir, 'asound'), rc = path.join(dir, '.asoundrc');
  fakeCards(proc, [{ id: 'Headphones' }, { id: 'vc4hdmi' }]);
  const a = new Audio({ file: path.join(dir, 'audio.json'), proc, rc });
  const info = a.info();
  assert.equal(info.out, 'auto');
  assert.deepEqual(info.outputs.filter(o => o.ok).map(o => o.k), ['auto', 'hdmi', 'klinke']);
  assert.equal(a.set('hdmi'), true);
  assert.match(fs.readFileSync(rc, 'utf8'), /pcm.softvol.slave.pcm "kbout"\npcm.kbout \{ type plug; slave.pcm "hdmi:CARD=vc4hdmi,DEV=0" \}/);
  assert.equal(a.set('hdmi'), false, 'nichts geändert');
  a.set('klinke'); assert.match(fs.readFileSync(rc, 'utf8'), /type dmix.*hw:CARD=Headphones,DEV=0/);
  a.set('auto'); assert.equal(fs.existsSync(rc), false);
  // fremde .asoundrc wird gesichert, nicht einfach überschrieben
  fs.writeFileSync(rc, 'eigene Einstellung'); a.set('hdmi'); assert.equal(fs.readFileSync(rc + '.vorher', 'utf8'), 'eigene Einstellung');
  // Pi 4: anderer Kartenname – gleiche Auswahl passt sich an
  const proc4 = path.join(dir, 'asound4'); fakeCards(proc4, [{ id: 'vc4hdmi0' }, { id: 'vc4hdmi1' }, { id: 'Headphones' }]);
  const a4 = new Audio({ file: path.join(dir, 'audio.json'), proc: proc4, rc }); a4.apply();
  assert.match(fs.readFileSync(rc, 'utf8'), /hdmi:CARD=vc4hdmi0,DEV=0/);
  assert.throws(() => a.set('quatsch'), /Unbekannt/);
  // HDMI mit Ton-Brücke: alle Programme mischen in die Loopback-Karte
  const procL = path.join(dir, 'asoundL'); fakeCards(procL, [{ id: 'Headphones' }, { id: 'vc4hdmi' }, { id: 'Loopback' }]);
  const aL = new Audio({ file: path.join(dir, 'audioL.json'), proc: procL, rc: path.join(dir, 'rcL') });
  aL.bridgeCheck = () => true; aL.set('hdmi');
  assert.match(fs.readFileSync(path.join(dir, 'rcL'), 'utf8'), /type dmix.*hw:CARD=Loopback,DEV=0,SUBDEV=0/);
  assert.ok(!aL.info().outputs.some(o => o.k === 'other'));
  aL.bridgeCheck = () => false; aL.apply();
  assert.match(fs.readFileSync(path.join(dir, 'rcL'), 'utf8'), /hdmi:CARD=vc4hdmi,DEV=0/, 'ohne laufende Brücke direkt auf HDMI');
});

async function login(base) {
  const r = await fetch(base + '/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: '0000' }) });
  return r.headers.get('set-cookie').split(';')[0];
}

test('Sicherung herunterladen und auf neuer Box wiederherstellen', async t => {
  // alte Box
  const dirA = tmpDir(), cfgA = testConfig(dirA);
  const nets = [{ ssid: 'Oma', password: 'geheim123', label: 'Oma', prio: 5, hidden: false }];
  const wifiA = { export: async () => nets, start() {}, stop() {}, onChange() {} };
  const appA = createApp(cfgA, { mpv: new FakeMpv(), wifi: wifiA, exit: () => {} });
  const pA = (await appA.start()).port; t.after(() => appA.stop());
  const A = `http://127.0.0.1:${pA}`; const cA = await login(A);
  assert.equal((await fetch(A + '/api/backup/download')).status, 401);
  await fetch(A + '/api/state', { method: 'PUT', headers: { cookie: cA, 'content-type': 'application/json' }, body: JSON.stringify({ state: { stars: 42, name: 'Testkind' } }) });
  await fetch(A + '/api/keys', { method: 'PUT', headers: { cookie: cA, 'content-type': 'application/json' }, body: JSON.stringify({ azure: 'abcdefgh12345678' }) });
  fs.writeFileSync(path.join(cfgA.dataDir, 'media', 'rec', 'hallo.webm'), 'AUFNAHME');
  const lib = { items: [], pos: {} };
  lib.items.push({ id: 'y1', kind: 'youtube', ytid: 'abcdefghijk', url: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'Folge', chapters: [60], offline: { state: 'ok', file: 'abcdefghijk.m4a', size: 5 } });
  fs.writeFileSync(path.join(cfgA.dataDir, 'library.json'), JSON.stringify(lib));
  const dl = await fetch(A + '/api/backup/download', { headers: { cookie: cA } });
  assert.equal(dl.status, 200); assert.match(dl.headers.get('content-disposition'), /kinderbox-sicherung-\d{4}-\d\d-\d\d\.tar\.gz/);
  const file = Buffer.from(await dl.arrayBuffer());
  const noKeys = Buffer.from(await (await fetch(A + '/api/backup/download?keys=0', { headers: { cookie: cA } })).arrayBuffer());

  // neue Box
  const dirB = tmpDir(), cfgB = testConfig(dirB); let restarted = 0; const imported = [];
  const wifiB = { import: async n => { imported.push(...n); return n.length; }, start() {}, stop() {}, onChange() {} };
  const appB = createApp(cfgB, { mpv: new FakeMpv(), wifi: wifiB, exit: () => { restarted++; } });
  const pB = (await appB.start()).port; t.after(() => appB.stop());
  const B = `http://127.0.0.1:${pB}`; const cB = await login(B);
  const bad = await fetch(B + '/api/backup/restore', { method: 'POST', headers: { cookie: cB }, body: 'kein tar' });
  assert.equal(bad.status, 400);
  const r = await (await fetch(B + '/api/backup/restore', { method: 'POST', headers: { cookie: cB, 'content-type': 'application/gzip' }, body: file })).json();
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.wifi, 1);
  await new Promise(res => setTimeout(res, 800));
  assert.equal(restarted, 1); assert.equal(imported[0].password, 'geheim123');
  const st = JSON.parse(fs.readFileSync(path.join(cfgB.dataDir, 'state.json'), 'utf8')); assert.equal(st.stars, 42); assert.equal(st.name, 'Testkind');
  assert.equal(fs.readFileSync(path.join(cfgB.dataDir, 'media', 'rec', 'hallo.webm'), 'utf8'), 'AUFNAHME');
  assert.equal(JSON.parse(fs.readFileSync(path.join(cfgB.dataDir, 'keys.json'), 'utf8')).azure, 'abcdefgh12345678');
  assert.equal(fs.statSync(path.join(cfgB.dataDir, 'keys.json')).mode & 0o777, 0o600);
  const libB = JSON.parse(fs.readFileSync(path.join(cfgB.dataDir, 'library.json'), 'utf8'));
  assert.deepEqual(libB.items.find(i => i.id === 'y1').offline, { state: 'wartet' }, 'Offline-Kopie wird auf der neuen Box neu geladen');
  // ohne Schlüssel: keine Passwörter in der Datei
  const { execFileSync } = await import('node:child_process');
  const tmpf = path.join(dirB, 'nk.tgz'); fs.writeFileSync(tmpf, noKeys);
  const names = execFileSync('tar', ['-tzf', tmpf]).toString();
  assert.ok(!/keys\.json|wlan\.json/.test(names), names);
});

test('Wiederherstellen lehnt fremde Pfade ab', async t => {
  const dir = tmpDir(), cfg = testConfig(dir);
  const app = createApp(cfg, { mpv: new FakeMpv(), wifi: { start() {}, stop() {} }, exit: () => {} });
  const p = (await app.start()).port; t.after(() => app.stop());
  const B = `http://127.0.0.1:${p}`; const c = await login(B);
  const { execFileSync } = await import('node:child_process');
  const src = tmpDir(); fs.writeFileSync(path.join(src, 'sicherung.json'), '{"kinderbox":1}'); fs.writeFileSync(path.join(src, 'evil.sh'), 'x');
  const f = path.join(src, 'x.tgz'); execFileSync('tar', ['-czf', f, '-C', src, 'sicherung.json', 'evil.sh']);
  const r = await fetch(B + '/api/backup/restore', { method: 'POST', headers: { cookie: c }, body: fs.readFileSync(f) });
  assert.equal(r.status, 400);
  const src2 = tmpDir(); fs.writeFileSync(path.join(src2, 'sicherung.json'), '{"kinderbox":1}'); fs.symlinkSync('/etc/passwd', path.join(src2, 'state.json'));
  const f2 = path.join(src2, 'x.tgz'); execFileSync('tar', ['-czf', f2, '-C', src2, 'sicherung.json', 'state.json']);
  assert.equal((await fetch(B + '/api/backup/restore', { method: 'POST', headers: { cookie: c }, body: fs.readFileSync(f2) })).status, 400);
  assert.ok(!fs.lstatSync(path.join(cfg.dataDir, 'state.json'), { throwIfNoEntry: false })?.isSymbolicLink?.());
});
