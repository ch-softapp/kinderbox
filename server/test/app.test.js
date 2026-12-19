import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { tmpDir, testConfig, FakeMpv, fakeFetch } from './helpers.js';

async function setup(extra) {
  const dir = tmpDir();
  const cfg = testConfig(dir, extra);
  const mpv = new FakeMpv();
  const fetch = fakeFetch({
    'https://open.spotify.com/oembed': () => ({ body: { title: 'Spotify Folge' } }),
    'https://i.ytimg.com/': () => ({ body: 'IMG', type: 'image/jpeg' }),
    'https://api.anthropic.com/': (u, o) => ({ body: { content: [{ type: 'text', text: 'Antwort auf: ' + JSON.parse(o.body).messages[0].content.slice(0, 20) }] } }),
    'http://127.0.0.1:3678/': () => ({ body: { paused: false, track: { uri: 'spotify:track:a', position: 1000, duration: 2000 } } })
  });
  const app = createApp(cfg, { mpv, fetch });
  const { port } = await app.start();
  const base = `http://127.0.0.1:${port}`;
  let cookie = '';
  const req = async (p, o = {}) => {
    const r = await globalThis.fetch(base + p, { ...o, headers: { ...(o.headers || {}), ...(cookie ? { cookie } : {}), ...(o.json ? { 'content-type': 'application/json' } : {}) }, body: o.json ? JSON.stringify(o.json) : o.body });
    const sc = r.headers.get('set-cookie'); if (sc && sc.startsWith('kb_session=') && !sc.includes('Max-Age=0')) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || ''; return { status: r.status, body: ct.includes('json') ? await r.json() : await r.text(), headers: r.headers };
  };
  return { app, base, req, mpv, cfg, dir, fetch, port, login: () => req('/api/auth', { method: 'POST', json: { pin: '0000' } }) };
}

test('Seiten und Info', async t => {
  const s = await setup(); t.after(() => s.app.stop());
  const home = await s.req('/');
  assert.equal(home.status, 200); assert.match(home.body, /Kinder-Box/);
  const eltern = await s.req('/eltern');
  assert.match(eltern.body, /Elternbereich/);
  const info = await s.req('/api/info');
  assert.equal(info.body.kinderbox, true); assert.equal(info.body.authed, false); assert.equal(info.body.ai, false);
});

test('PIN-Anmeldung, Sperre nach falschen Versuchen, PIN ändern', async t => {
  const s = await setup(); t.after(() => s.app.stop());
  assert.equal((await s.req('/api/library', { method: 'POST', json: { url: 'https://youtu.be/dQw4w9WgXcQ' } })).status, 401);
  for (let i = 0; i < 3; i++) assert.equal((await s.req('/api/auth', { method: 'POST', json: { pin: '9999' } })).status, 403);
  assert.equal((await s.login()).status, 429, 'nach drei Fehlversuchen gesperrt');
  s.app.stateStore.data.pin = '0000';
});

test('Anmelden, PIN ändern, Zustand kann PIN nicht überschreiben', async t => {
  const s = await setup(); t.after(() => s.app.stop());
  assert.equal((await s.login()).status, 200);
  assert.equal((await s.req('/api/info')).body.authed, true);
  assert.equal((await s.req('/api/pin', { method: 'POST', json: { pin: '12a4' } })).status, 400);
  assert.equal((await s.req('/api/pin', { method: 'POST', json: { pin: '4711' } })).status, 200);
  await s.req('/api/state', { method: 'PUT', json: { state: { pin: '0000', kidName: 'Max', __proto__x: 1 }, from: 'kind' } });
  assert.equal(s.app.stateStore.data.pin, '4711');
  const st = await s.req('/api/state');
  assert.equal(st.body.kidName, 'Max'); assert.equal(st.body.pin, undefined, 'PIN wird nie ausgeliefert');
});

test('Bibliothek: anlegen, abspielen, Position merken, löschen', async t => {
  const s = await setup(); t.after(() => s.app.stop());
  await s.login();
  const add = await s.req('/api/library', { method: 'POST', json: { url: 'https://youtu.be/dQw4w9WgXcQ' } });
  assert.equal(add.status, 200);
  const lib = await s.req('/api/library');
  const it = lib.body.items[0];
  assert.equal(it.t, 'Ein Hörspiel'); assert.equal(it.src, 'YouTube'); assert.deepEqual(it.ch, [600, 1200]); assert.match(it.img, /^media\/covers\//);
  assert.equal((await s.req('/' + it.img)).body, 'IMG');
  assert.equal((await s.req('/api/player', { method: 'POST', json: { cmd: 'play', id: it.id } })).status, 200);
  assert.deepEqual(s.mpv.log[0], ['play', it.id, 0, 0]);
  s.mpv.t = 123; s.mpv.ch = 1;
  await s.req('/api/player', { method: 'POST', json: { cmd: 'pause' } });
  assert.deepEqual(s.app.libStore.data.pos[it.id], { chapter: 1, pos: 123 });
  await s.req('/api/player', { method: 'POST', json: { cmd: 'play', id: it.id } });
  assert.deepEqual(s.mpv.log.at(-1), ['play', it.id, 1, 123], 'macht dort weiter');
  assert.equal((await s.req('/api/player', { method: 'POST', json: { cmd: 'play', id: 'ffffffffff' } })).status, 404);
  assert.equal(s.mpv.item.localFile, undefined, 'ohne Offline-Kopie wird gestreamt');
  assert.equal((await s.req(`/api/library/${it.id}/offline`, { method: 'POST' })).status, 200);
  for (let i = 0; i < 100 && (await s.req('/api/library')).body.items[0].off !== 'ok'; i++) await new Promise(r => setTimeout(r, 50));
  const st = await s.req('/api/offline'); assert.equal(st.body.count, 1);
  await s.req('/api/player', { method: 'POST', json: { cmd: 'play', id: it.id } });
  assert.match(s.mpv.item.localFile, /offline\/dQw4w9WgXcQ\.m4a$/, 'mit Offline-Kopie spielt die Box die Datei');
  assert.equal((await s.req('/api/library/' + it.id, { method: 'DELETE' })).status, 200);
  assert.equal((await s.req('/api/library')).body.items.length, 0);
});

test('Teilen vom iPhone nur mit Token', async t => {
  const s = await setup(); t.after(() => s.app.stop());
  assert.equal((await s.req('/api/share', { method: 'POST', json: { url: 'https://open.spotify.com/album/AAA', token: 'falsch' } })).status, 403);
  const ok = await s.req('/api/share', { method: 'POST', json: { text: 'Hör mal: https://open.spotify.com/album/AAA?si=1', token: 'teiltoken' } });
  assert.equal(ok.status, 200); assert.deepEqual(ok.body.added, ['Spotify Folge']);
});

test('Zauberstab und Durchsage kommen per WebSocket an', async t => {
  const s = await setup(); t.after(() => s.app.stop());
  const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws`);
  await new Promise(r => ws.on('open', r));
  const got = [];
  ws.on('message', d => got.push(JSON.parse(d)));
  assert.equal((await s.req('/api/wand', { method: 'POST', json: { spell: 'kreis', token: 'nein' } })).status, 403);
  assert.equal((await s.req('/api/wand', { method: 'POST', json: { spell: 'feuerball', token: 'stab' } })).status, 400);
  assert.equal((await s.req('/api/wand', { method: 'POST', json: { spell: 'schuetteln', token: 'stab' } })).status, 200);
  assert.equal((await s.req('/api/event', { method: 'POST', json: { type: 'announce', text: 'Essen!', token: 'teiltoken' } })).status, 200);
  await new Promise(r => setTimeout(r, 150));
  assert.ok(got.some(e => e.type === 'wand' && e.spell === 'schuetteln'));
  assert.ok(got.some(e => e.type === 'announce' && e.text === 'Essen!'));
  ws.close();
});

test('Lautstärke wird auf das Maximum begrenzt', async t => {
  const s = await setup(); t.after(() => s.app.stop());
  await s.login();
  await s.req('/api/volume', { method: 'POST', json: { vol: 5, max: 6 } });
  const r = await s.req('/api/volume', { method: 'POST', json: { vol: 10 } });
  assert.equal(r.body.vol, 6);
});

test('Sprachausgabe erzeugt und speichert WAV', async t => {
  const s = await setup(); t.after(() => s.app.stop());
  const r = await s.req('/api/tts?voice=held&text=' + encodeURIComponent('Hallo Welt'));
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'audio/wav'); assert.equal(r.body, 'RIFFHallo Welt');
  const files = fs.readdirSync(path.join(s.cfg.dataDir, 'tts-cache')).filter(f => f.endsWith('.wav'));
  assert.equal(files.length, 1);
  assert.equal((await s.req('/api/tts?text=')).status, 400);
});

test('KI nur mit Schlüssel', async t => {
  const s = await setup(); t.after(() => s.app.stop());
  assert.equal((await s.req('/api/ai', { method: 'POST', json: { prompt: 'x' } })).status, 501);
  const s2 = await setup({ ai: { apiKey: 'sk-test', model: 'claude-haiku-5-5' } }); t.after(() => s2.app.stop());
  const r = await s2.req('/api/ai', { method: 'POST', json: { prompt: 'Warum ist der Himmel blau?' } });
  assert.equal(r.body.text, 'Antwort auf: Warum ist der Himmel');
  const call = s2.fetch.calls.find(c => c.url.startsWith('https://api.anthropic.com'));
  assert.equal(call.opts.headers['x-api-key'], 'sk-test');
});

test('Aufnahmen hochladen, abrufen, Pfade sind abgesichert', async t => {
  const s = await setup(); t.after(() => s.app.stop());
  const up = await s.req('/api/rec?title=Test&fx=1.6', { method: 'POST', headers: { 'content-type': 'audio/webm;codecs=opus' }, body: Buffer.from('WEBM') });
  assert.equal(up.status, 200);
  const list = (await s.req('/api/rec')).body.items;
  assert.equal(list[0].t, 'Test'); assert.equal(list[0].fx, 1.6);
  assert.equal((await s.req('/' + list[0].url)).body, 'WEBM');
  assert.equal((await s.req('/api/rec', { method: 'POST', headers: { 'content-type': 'text/html' }, body: 'x' })).status, 415);
  assert.equal((await s.req('/api/family?name=Oma', { method: 'POST', headers: { 'content-type': 'audio/mpeg' }, body: 'x' })).status, 401, 'Familie nur mit PIN');
  assert.equal((await s.req('/media/rec/..%2F..%2Fstate.json')).status, 404);
  assert.equal((await s.req('/media/../state.json')).status, 404);
});

test('Eltern: Hörspiel-Stellen zurücksetzen nur mit Anmeldung', async () => {
  const s = await setup();
  try {
    assert.equal((await s.req('/api/library/reset-pos', { method: 'POST', json: {} })).status, 401);
    await s.login();
    assert.equal((await s.req('/api/library/reset-pos', { method: 'POST', json: {} })).status, 200);
    assert.deepEqual((await s.req('/api/library')).body.pos, {});
  } finally { await s.app.stop(); }
});

test('Dateien: ungültige Byte-Bereiche bekommen 416 statt hängender Verbindung', async () => {
  const s = await setup();
  try {
    const f = '/tiere/airplane-1.ogg';
    assert.equal((await s.req(f, { headers: { range: 'bytes=999999999-' } })).status, 416);
    assert.equal((await s.req(f, { headers: { range: 'bytes=50-10' } })).status, 416);
    assert.equal((await s.req(f, { headers: { range: 'bytes=0-9' } })).status, 206);
  } finally { await s.app.stop(); }
});
