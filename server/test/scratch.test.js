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
