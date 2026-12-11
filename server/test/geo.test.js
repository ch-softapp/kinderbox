import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { tmpDir, testConfig, FakeMpv } from './helpers.js';

test('Ort für das Wetter suchen (Eltern-Seite)', async t => {
  const fetch = async u => u.startsWith('https://geocoding-api.open-meteo.com/') ? { ok: true, json: async () => ({ results: [{ name: 'Taldorf', admin3: 'Ravensburg', admin1: 'Baden-Württemberg', country_code: 'DE', country: 'Deutschland', latitude: 47.7712345, longitude: 9.6398765 }] }) } : { ok: false, status: 404 };
  const app = createApp(testConfig(tmpDir()), { mpv: new FakeMpv(), fetch });
  const { port } = await app.start(); t.after(() => app.stop());
  const base = `http://127.0.0.1:${port}`;
  assert.equal((await globalThis.fetch(base + '/api/geocode?q=Taldorf')).status, 401);
  const r1 = await globalThis.fetch(base + '/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"pin":"0000"}' });
  const cookie = r1.headers.get('set-cookie').split(';')[0];
  const j = await (await globalThis.fetch(base + '/api/geocode?q=Taldorf', { headers: { cookie } })).json();
  assert.deepEqual(j.results[0], { name: 'Taldorf', region: 'Ravensburg, Baden-Württemberg', lat: 47.7712, lon: 9.6399 });
});
