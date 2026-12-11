import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { tmpDir, testConfig, FakeMpv, fakeFetch } from './helpers.js';

test('Schlüssel im Eltern-Menü: speichern, maskiert anzeigen, testen, entfernen', async t => {
  const dir = tmpDir(), cfg = testConfig(dir);
  const seen = [];
  const fetch = fakeFetch({
    'https://germanywestcentral.api.cognitive.microsoft.com/': (u, o) => { seen.push(u); return o.headers['Ocp-Apim-Subscription-Key'] === 'abcdefgh12345678' ? { body: 'token' } : { status: 401, body: {} }; }
  });
  const app = createApp(cfg, { mpv: new FakeMpv(), fetch });
  const { port } = await app.start(); t.after(() => app.stop());
  const base = `http://127.0.0.1:${port}`; let cookie = '';
  const req = async (p, o = {}) => {
    const r = await globalThis.fetch(base + p, { method: o.method, headers: { ...(cookie ? { cookie } : {}), ...(o.json ? { 'content-type': 'application/json' } : {}) }, body: o.json ? JSON.stringify(o.json) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc && sc.startsWith('kb_session=')) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  assert.equal((await req('/api/keys')).status, 401, 'nur mit PIN');
  await req('/api/auth', { method: 'POST', json: { pin: '0000' } });
  assert.equal((await req('/api/keys')).body.azure.set, false);
  let r = await req('/api/keys', { method: 'PUT', json: { azure: 'abcdefgh12345678', region: 'germanywestcentral' } });
  assert.equal(r.body.azure.set, true); assert.equal(r.body.azure.hint, '…5678'); assert.equal(r.body.region, 'germanywestcentral');
  assert.ok(!JSON.stringify(r.body).includes('abcdefgh'), 'Schlüssel wird nie komplett zurückgegeben');
  assert.equal(cfg.tts.azure.key, 'abcdefgh12345678', 'sofort aktiv, ohne Neustart');
  assert.equal(fs.statSync(path.join(cfg.dataDir, 'keys.json')).mode & 0o777, 0o600);
  r = await req('/api/keys/test', { method: 'POST', json: { which: 'azure' } });
  assert.equal(r.body.ok, true, r.body.msg); assert.equal(seen.length, 1);
  assert.equal((await req('/api/info')).body.tts, true);
  assert.equal((await req('/api/keys', { method: 'PUT', json: { ai: 'bad key <script>' } })).status, 400);
  r = await req('/api/keys', { method: 'PUT', json: { ai: 'sk-ant-test-123456' } });
  assert.equal(r.body.ai.set, true); assert.equal((await req('/api/info')).body.ai, true);
  r = await req('/api/keys', { method: 'PUT', json: { azure: '' } });
  assert.equal(r.body.azure.set, false); assert.equal(cfg.tts.azure.key, '');
  // nach Neustart noch da
  const app2 = createApp(testConfig(dir), { mpv: new FakeMpv(), fetch });
  const p2 = (await app2.start()).port; t.after(() => app2.stop());
  assert.equal((await (await globalThis.fetch(`http://127.0.0.1:${p2}/api/info`)).json()).ai, true);
});

test('Notfall-WLAN-Passwort: pro Box zufällig und bleibt nach Neustart gleich', async t => {
  const dir = tmpDir();
  const a = createApp(testConfig(dir), { mpv: new FakeMpv() }); await a.start(); t.after(() => a.stop());
  await new Promise(r => setTimeout(r, 20));
  const k1 = JSON.parse(fs.readFileSync(path.join(testConfig(dir).dataDir, 'keys.json'), 'utf8')).hotspot;
  assert.match(k1, /^\d{8}$/);
  const b = createApp(testConfig(dir), { mpv: new FakeMpv() }); await b.start(); t.after(() => b.stop());
  await new Promise(r => setTimeout(r, 20));
  assert.equal(JSON.parse(fs.readFileSync(path.join(testConfig(dir).dataDir, 'keys.json'), 'utf8')).hotspot, k1);
  const other = tmpDir(), c = createApp(testConfig(other), { mpv: new FakeMpv() }); await c.start(); t.after(() => c.stop());
  await new Promise(r => setTimeout(r, 20));
  assert.notEqual(JSON.parse(fs.readFileSync(path.join(testConfig(other).dataDir, 'keys.json'), 'utf8')).hotspot, k1);
});

test('GitHub-Token aus dem Eltern-Menü wird vom Updater sofort genutzt', async t => {
  const dir = tmpDir(), cfg = testConfig(dir); const auth = [];
  const fetch = async (u, o) => { auth.push(o?.headers?.authorization || ''); return { status: 200, ok: true, json: async () => ({ sha: 'abcdef1234567', commit: { message: 'x' } }) }; };
  const app = createApp(cfg, { mpv: new FakeMpv(), fetch });
  const { port } = await app.start(); t.after(() => app.stop());
  const base = `http://127.0.0.1:${port}`; let cookie = '';
  const r1 = await globalThis.fetch(base + '/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: '0000' }) });
  cookie = r1.headers.get('set-cookie').split(';')[0];
  await globalThis.fetch(base + '/api/keys', { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ github: 'github_pat_abc123456789' }) });
  const r = await (await globalThis.fetch(base + '/api/keys/test', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ which: 'github' }) })).json();
  assert.equal(r.ok, true, r.msg);
  assert.equal(auth.at(-1), 'Bearer github_pat_abc123456789');
});

test('Automatische Updates im Eltern-Menü an/aus, bleibt nach Neustart', async t => {
  const dir = tmpDir(), cfg = testConfig(dir);
  const fetch = async () => ({ status: 200, ok: true, json: async () => ({ sha: 'abcdef1234567', commit: { message: 'x' } }) });
  const app = createApp(cfg, { mpv: new FakeMpv(), fetch });
  const { port } = await app.start(); t.after(() => app.stop());
  const base = `http://127.0.0.1:${port}`;
  const r1 = await globalThis.fetch(base + '/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: '0000' }) });
  const cookie = r1.headers.get('set-cookie').split(';')[0];
  assert.equal((await globalThis.fetch(base + '/api/update/auto', { method: 'PUT', body: '{"auto":true}' })).status, 401);
  const r = await (await globalThis.fetch(base + '/api/update/auto', { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: '{"auto":true}' })).json();
  assert.equal(r.auto, true);
  assert.equal((await (await globalThis.fetch(base + '/api/update', { headers: { cookie } })).json()).auto, true);
  const cfg2 = testConfig(dir); const app2 = createApp(cfg2, { mpv: new FakeMpv(), fetch }); t.after(() => app2.stop?.());
  assert.equal(cfg2.update.auto, true);
});
