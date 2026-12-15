import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createApp } from '../src/app.js';
import { tmpDir, testConfig, FakeMpv } from './helpers.js';

test('Scratch-Werkstatt: installieren, ausliefern, Projekte speichern', async t => {
  const src = tmpDir(); fs.mkdirSync(path.join(src, 'js')); fs.writeFileSync(path.join(src, 'editor.html'), '<!doctype html>TurboWarp'); fs.writeFileSync(path.join(src, 'js', 'a.js'), 'x=1');
  const tgz = path.join(src, 'scratch.tar.gz'); execFileSync('tar', ['-czf', tgz, '-C', src, 'editor.html', 'js']);
  const fetch = async (u, o) => {
    if (u.endsWith('/releases/tags/scratch')) return { ok: true, json: async () => ({ tag_name: 'scratch', name: 'Scratch', assets: [{ name: 'scratch.tar.gz', size: 1000, url: 'https://api.github.com/asset/1', updated_at: '2026-12-13' }] }) };
    if (u === 'https://api.github.com/asset/1') { assert.equal(o.headers.accept, 'application/octet-stream'); return { ok: true, arrayBuffer: async () => fs.readFileSync(tgz) }; }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const app = createApp(testConfig(tmpDir()), { mpv: new FakeMpv(), fetch });
  const { port } = await app.start(); t.after(() => app.stop());
  const B = `http://127.0.0.1:${port}`;
  assert.equal((await globalThis.fetch(B + '/scratch/')).status, 404);
  const cookie = (await globalThis.fetch(B + '/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"pin":"0000"}' })).headers.get('set-cookie').split(';')[0];
  assert.equal((await globalThis.fetch(B + '/api/scratch/install', { method: 'POST' })).status, 401);
  await globalThis.fetch(B + '/api/scratch/install', { method: 'POST', headers: { cookie } });
  for (let i = 0; i < 50 && !(await (await globalThis.fetch(B + '/api/scratch')).json()).installed; i++) await new Promise(r => setTimeout(r, 100));
  const info = await (await globalThis.fetch(B + '/api/scratch')).json();
  assert.equal(info.installed, true); assert.equal(info.entry, 'editor.html');
  assert.match(await (await globalThis.fetch(B + '/scratch/')).text(), /TurboWarp/);
  assert.equal(await (await globalThis.fetch(B + '/scratch/js/a.js')).text(), 'x=1');
  assert.equal((await globalThis.fetch(B + '/scratch/..%2F..%2Fstate.json')).status, 404);
  // Projekt (sb3 ist ein ZIP: beginnt mit PK)
  const sb3 = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(100)]);
  assert.equal((await globalThis.fetch(B + '/api/scratch/projects/Mein%20Spiel', { method: 'PUT', body: sb3 })).status, 200);
  assert.equal((await globalThis.fetch(B + '/api/scratch/projects/Kaputt', { method: 'PUT', body: 'kein zip' })).status, 400);
  const list = (await (await globalThis.fetch(B + '/api/scratch/projects')).json()).projects;
  assert.deepEqual(list.map(p => p.name), ['Mein Spiel']);
  assert.equal((await (await globalThis.fetch(B + '/api/scratch/projects/Mein%20Spiel')).arrayBuffer()).byteLength, sb3.length);
});

test('Scratch-Aufgaben: Startprojekte werden ausgeliefert und sind gültige sb3', async t => {
  const app = createApp(testConfig(tmpDir()), { mpv: new FakeMpv() });
  const { port } = await app.start(); t.after(() => app.stop());
  const B = `http://127.0.0.1:${port}`;
  for (const n of ['robo', 'fisch', 'malen', 'rakete', 'apfel', 'apfel2', 'ballon', 'geschichte']) {
    const r = await globalThis.fetch(`${B}/scratch-aufgaben/${n}.sb3`); assert.equal(r.status, 200, n);
    const buf = Buffer.from(await r.arrayBuffer()); assert.equal(buf.subarray(0, 4).toString('binary'), 'PK\x03\x04');
    const i = buf.indexOf('project.json'); assert.ok(i > 0); const pj = JSON.parse(buf.subarray(i + 12, buf.indexOf('}}', buf.indexOf('"meta"')) + 2).toString());
    assert.ok(pj.targets.length >= 2 && pj.meta.semver === '3.0.0', n);
    for (const tg of pj.targets) for (const c of tg.costumes) assert.ok(buf.includes(c.md5ext), n + ' ' + c.md5ext);
  }
  assert.equal((await globalThis.fetch(`${B}/scratch-aufgaben/gibtsnicht.sb3`)).status, 404);
  assert.equal((await globalThis.fetch(`${B}/scratch-aufgaben/..%2Fmitspielen.sb3`)).status, 404);
});

test('Hör-Detektiv: Geräusche werden ausgeliefert, nur gültige Namen', async t => {
  const app = createApp(testConfig(tmpDir()), { mpv: new FakeMpv() });
  const { port } = await app.start(); t.after(() => app.stop());
  const B = `http://127.0.0.1:${port}`;
  const r = await globalThis.fetch(`${B}/tiere/cow-1.ogg`); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /audio\/ogg/);
  assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 4).toString(), 'OggS');
  assert.equal((await globalThis.fetch(`${B}/tiere/cow-99.ogg`)).status, 404);
  assert.equal((await globalThis.fetch(`${B}/tiere/..%2Fapp-1.ogg`)).status, 404);
});
