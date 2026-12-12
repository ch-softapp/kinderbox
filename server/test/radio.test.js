import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { tmpDir, testConfig, FakeMpv } from './helpers.js';

test('Radio: suchen, hinzufügen, abspielen mit frischer Stream-Adresse, Schlaf-Timer', async t => {
  const seen = [];
  const fetch = async u => {
    seen.push(u);
    if (u.includes('/json/stations/search')) return { ok: true, json: async () => ([{ stationuuid: 'uuid-1', name: 'Radio TEDDY', url: 'http://x/old', url_resolved: 'https://stream.example/teddy.mp3', favicon: '', countrycode: 'DE', tags: 'kinder', bitrate: 128 }, { stationuuid: 'bad', name: 'Kaputt', url: 'javascript:alert(1)' }]) };
    if (u.includes('/json/url/uuid-1')) return { ok: true, json: async () => ({ ok: 'true', url: 'https://stream.example/teddy-neu.mp3' }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const mpv = new FakeMpv();
  const app = createApp(testConfig(tmpDir()), { mpv, fetch });
  const { port } = await app.start(); t.after(() => app.stop());
  const B = `http://127.0.0.1:${port}`;
  const r1 = await globalThis.fetch(B + '/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"pin":"0000"}' });
  const cookie = r1.headers.get('set-cookie').split(';')[0];
  const H = { cookie, 'content-type': 'application/json' };
  assert.equal((await globalThis.fetch(B + '/api/radio/search?q=teddy')).status, 401);
  const res = (await (await globalThis.fetch(B + '/api/radio/search?q=teddy', { headers: H })).json()).results;
  assert.equal(res.length, 1, 'unsichere Adresse aussortiert'); assert.equal(res[0].url, 'https://stream.example/teddy.mp3');
  const { id } = await (await globalThis.fetch(B + '/api/radio', { method: 'POST', headers: H, body: JSON.stringify(res[0]) })).json();
  assert.equal((await globalThis.fetch(B + '/api/radio', { method: 'POST', headers: H, body: JSON.stringify(res[0]) })).status, 409);
  const lib = await (await globalThis.fetch(B + '/api/library')).json();
  const it = lib.items.find(x => x.id === id); assert.equal(it.src, 'Radio'); assert.equal(it.radio, true);
  await globalThis.fetch(B + '/api/player', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd: 'play', id }) });
  assert.equal(mpv.item.url, 'https://stream.example/teddy-neu.mp3', 'spielt die aktuelle Adresse');
  assert.deepEqual(mpv.log.at(-1), ['play', id, 0, 0], 'Livestream ohne Position');
  const st = await (await globalThis.fetch(B + '/api/player', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"cmd":"sleep","min":20}' })).json();
  assert.ok(st);
});
