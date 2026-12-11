import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { tmpDir, testConfig, FakeMpv } from './helpers.js';

test('Mehrere Kinder: anlegen, wechseln, eigener Stand, gemeinsame Einstellungen; Ausschalten', async t => {
  const dir = tmpDir(), cfg = testConfig(dir); const power = [];
  const app = createApp(cfg, { mpv: new FakeMpv(), power: async a => { power.push(a); } });
  const { port } = await app.start(); t.after(() => app.stop());
  const B = `http://127.0.0.1:${port}`;
  const j = (p, o = {}) => fetch(B + p, { ...o, headers: { 'content-type': 'application/json', ...(o.cookie ? { cookie: o.cookie } : {}) } }).then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const r1 = await fetch(B + '/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"pin":"0000"}' });
  const cookie = r1.headers.get('set-cookie').split(';')[0];
  let p = (await j('/api/profiles')).body; assert.equal(p.list.length, 1); const a = p.cur;
  await j('/api/state', { method: 'PUT', body: JSON.stringify({ state: { stars: 12, alb: { own: { x: 1 } }, lat: 47.7 } }) });
  assert.equal((await j('/api/profiles', { method: 'POST', body: '{"name":"Pius","ico":"🐻"}' })).status, 401);
  const kid = (await j('/api/profiles', { method: 'POST', cookie, body: '{"name":"Pius","ico":"🐻"}' })).body;
  await j('/api/profiles/switch', { method: 'POST', body: JSON.stringify({ id: kid.id }) });
  let st = (await j('/api/state')).body; assert.equal(st.stars, undefined); assert.equal(st.kidName, 'Pius'); assert.equal(st.lat, 47.7, 'gemeinsam'); assert.equal(st.__prof, kid.id);
  // verspätetes Speichern des vorigen Kindes wird ignoriert
  assert.equal((await j('/api/state', { method: 'PUT', body: JSON.stringify({ state: { stars: 99, __prof: a } }) })).body.ignored, true);
  await j('/api/state', { method: 'PUT', body: JSON.stringify({ state: { stars: 3, __prof: kid.id } }) });
  await j('/api/profiles/switch', { method: 'POST', body: JSON.stringify({ id: a }) });
  st = (await j('/api/state')).body; assert.equal(st.stars, 12); assert.deepEqual(st.alb, { own: { x: 1 } });
  assert.equal((await j('/api/profiles/' + a, { method: 'DELETE', cookie })).status, 400, 'aktives Kind nicht löschbar');
  await j('/api/profiles/switch', { method: 'POST', body: JSON.stringify({ id: kid.id }) });
  assert.equal((await j('/api/state')).body.stars, 3);
  // Ausschalten nur mit PIN oder von der Box selbst (Test läuft lokal → erlaubt)
  const off = await j('/api/system/poweroff', { method: 'POST', body: '{}' }); assert.equal(off.status, 200);
  await new Promise(r => setTimeout(r, 1700)); assert.deepEqual(power, ['poweroff']);
});

test('QR-Code-Adresse: WLAN-Adresse statt localhost', async () => {
  const { lanAddr } = await import('../src/app.js');
  assert.equal(lanAddr({ lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }], wlan0: [{ family: 'IPv4', address: '192.168.0.42', internal: false }] }), '192.168.0.42');
  assert.equal(lanAddr({ lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }] }), '');
});
