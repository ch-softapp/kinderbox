import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { Updater } from '../src/updater.js';
import { Weather } from '../src/memories.js';
import { tmpDir, testConfig, FakeMpv, fakeFetch } from './helpers.js';
import { TTS } from '../src/services.js';

function releaseTarball(dir, marker) {
  const src = path.join(dir, 'src-' + marker, 'ch-softapp-kinderbox-abc');
  fs.mkdirSync(path.join(src, 'server', 'src'), { recursive: true });
  fs.writeFileSync(path.join(src, 'server', 'src', 'app.js'), `export const marker = '${marker}';\n`);
  fs.writeFileSync(path.join(src, 'server', 'package.json'), '{}');
  const out = path.join(dir, marker + '.tgz');
  execFileSync('tar', ['-czf', out, '-C', path.dirname(src), path.basename(src)]);
  return fs.readFileSync(out);
}

test('Update übers Netz: neue Version holen, umschalten, zurückrollen', async () => {
  const dir = tmpDir(), base = path.join(dir, 'opt');
  const old = path.join(base, 'releases', 'alt'); fs.mkdirSync(old, { recursive: true }); fs.writeFileSync(path.join(old, 'VERSION'), 'aaaa\n');
  fs.symlinkSync(old, path.join(base, 'app'));
  const sha = 'b'.repeat(40);
  const f = fakeFetch({
    'https://api.github.com/repos/x/y/commits/release': (u, o) => ({ body: { sha, commit: { message: 'Neue Spiele\n\nDetails', committer: { date: '2026-12-10T10:00:00Z' } } } }),
    'https://api.github.com/repos/x/y/tarball/': () => ({ body: releaseTarball(dir, 'neu'), type: 'application/gzip' })
  });
  let exits = 0, installed = '';
  const u = new Updater({ repo: 'x/y', base, token: 'geheim' }, { fetchImpl: f, root: old, exit: () => exits++, install: async d => { installed = d; } });
  const c = await u.check();
  assert.equal(c.available, true); assert.equal(c.message, 'Neue Spiele'); assert.equal(u.current, 'aaaa');
  assert.equal(f.calls[0].opts.headers.authorization, 'Bearer geheim');
  const r = await u.apply();
  assert.equal(r.updated, true);
  const now = fs.realpathSync(path.join(base, 'app'));
  assert.match(now, /releases\/bbbbbbbbbbbb$/);
  assert.equal(fs.readFileSync(path.join(now, 'VERSION'), 'utf8').trim(), sha);
  assert.match(fs.readFileSync(path.join(now, 'server', 'src', 'app.js'), 'utf8'), /neu/);
  assert.equal(installed, path.join(now, 'server'));
  await new Promise(r => setTimeout(r, 900)); assert.equal(exits, 1, 'Server startet neu');
  u.rollback(); assert.equal(fs.realpathSync(path.join(base, 'app')), fs.realpathSync(old));
});

test('Update: ohne installierte Box wird abgelehnt, privates Repo meldet Hinweis', async () => {
  const u = new Updater({ repo: 'x/y', base: tmpDir() }, { fetchImpl: fakeFetch({ 'https://api.github.com/': () => ({ status: 404, body: {} }) }) });
  await assert.rejects(u.check(), /Token/);
  await assert.rejects(u.apply(), /installierten Box/);
});

test('Wetter von Open-Meteo wird umgerechnet und zwischengespeichert', async () => {
  const f = fakeFetch({ 'https://api.open-meteo.com/': () => ({ body: { current: { temperature_2m: 2.6, precipitation: 0.4, weather_code: 61, wind_speed_10m: 11.2 }, daily: { temperature_2m_max: [5.1], temperature_2m_min: [-1], precipitation_probability_max: [80], precipitation_sum: [3] } } }) });
  const w = new Weather(f);
  const a = await w.get(47.78, 9.61);
  assert.deepEqual({ t: a.t, rain: a.rain, snow: a.snow, tmax: a.tmax }, { t: 3, rain: true, snow: false, tmax: 5 });
  await w.get(47.78, 9.61); assert.equal(f.calls.length, 1);
});

async function setup(extra) {
  const dir = tmpDir();
  const cfg = testConfig(dir, extra);
  const app = createApp(cfg, { mpv: new FakeMpv(), fetch: fakeFetch({}) });
  const { port } = await app.start();
  let cookie = '';
  const req = async (p, o = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}` + p, { redirect: 'manual', ...o, headers: { ...(o.headers || {}), ...(cookie ? { cookie } : {}), ...(o.json ? { 'content-type': 'application/json' } : {}) }, body: o.json ? JSON.stringify(o.json) : o.body });
    const sc = r.headers.get('set-cookie'); if (sc && sc.startsWith('kb_session=')) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || ''; return { status: r.status, headers: r.headers, body: ct.includes('json') ? await r.json() : await r.text() };
  };
  return { app, req, port, dir, cfg, login: () => req('/api/auth', { method: 'POST', json: { pin: '0000' } }) };
}

test('Erinnerungen: Bilder, Aufnahmen, Jahrbuch mit QR-Codes, Sicherung', async t => {
  const nas = tmpDir();
  const s = await setup({ backup: { dir: nas } }); t.after(() => s.app.stop());
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  assert.equal((await s.req('/api/drawings', { method: 'POST', headers: { 'content-type': 'image/png' }, body: png })).status, 200);
  assert.equal((await s.req('/api/drawings', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' })).status, 415);
  await s.req('/api/rec?kind=abenteuer&title=Pf%C3%BCtzen', { method: 'POST', headers: { 'content-type': 'audio/webm' }, body: 'WEBM' });
  await s.req('/api/state', { method: 'PUT', json: { state: { kidName: 'Max', qlog: [[new Date().toLocaleString('de-DE'), 'Warum ist Schnee weiß?', '❄️ Weil …']], adv: { done: [{ t: 'Spring in Pfützen', at: Date.now() }] } } } });
  assert.equal((await s.req('/jahrbuch')).status, 302, 'Jahrbuch nur mit PIN');
  assert.equal((await s.req('/api/memories')).status, 401);
  await s.login();
  const m = (await s.req('/api/memories?year=' + new Date().getFullYear())).body;
  assert.equal(m.drawings.length, 1); assert.equal(m.recordings[0].kind, 'abenteuer'); assert.equal(m.questions.length, 1); assert.equal(m.adventures.length, 1);
  const yb = await s.req('/jahrbuch?year=' + new Date().getFullYear());
  assert.equal(yb.status, 200); assert.match(yb.body, /Max&#39;s Jahr|Maxs Jahr/); assert.match(yb.body, /<svg/); assert.match(yb.body, /Warum ist Schnee weiß\?/);
  const b = await s.req('/api/backup', { method: 'POST' });
  assert.equal(b.status, 200); assert.ok(b.body.files >= 3);
  assert.ok(fs.existsSync(path.join(nas, 'kinderbox', 'state.json')));
  assert.equal(fs.readdirSync(path.join(nas, 'kinderbox', 'media', 'drawings')).length, 1);
  assert.ok((await s.req('/api/backup')).body.last.at);
});

test('QR-Code, Update-Status und Familienmodus über WebSocket', async t => {
  const s = await setup(); t.after(() => s.app.stop());
  const qr = await s.req('/api/qr?text=' + encodeURIComponent('http://kinderbox.local/mitspielen'));
  assert.equal(qr.headers.get('content-type'), 'image/svg+xml'); assert.match(qr.body, /^<svg/);
  assert.match((await s.req('/mitspielen')).body, /Mitspielen/);
  const open = () => new Promise(r => { const w = new WebSocket(`ws://127.0.0.1:${s.port}/ws`); w.got = []; w.on('message', d => w.got.push(JSON.parse(d))); w.on('open', () => r(w)); });
  const box = await open(), phone = await open();
  phone.send(JSON.stringify({ type: 'duo', act: 'hello', name: 'Papa' }));
  box.send(JSON.stringify({ type: 'duo', act: 'q', id: '1', text: 'Wer macht Muh?', opts: ['🐄', '🐶'] }));
  await new Promise(r => setTimeout(r, 150));
  assert.deepEqual(box.got.map(m => m.act), ['hello'], 'Box bekommt nur fremde Nachrichten');
  assert.deepEqual(phone.got.map(m => m.act), ['q']);
  box.close(); phone.close();
  await s.login();
  const u = (await s.req('/api/update')).body;
  assert.equal(u.supported, false); assert.equal(u.current.length > 0, true);
});

test('Natürliche Azure-Stimme: SSML, gewählte Stimme, Zwischenspeicher', async t => {
  const { TTS } = await import('../src/services.js');
  const calls = [];
  const f = async (url, o) => { calls.push({ url, o }); return { ok: true, status: 200, arrayBuffer: async () => Buffer.from('RIFFazure') }; };
  const tts = new TTS({ azure: { key: 'k', region: 'westeurope', rate: '-8%' }, cmd: [], fallbackCmd: [] }, tmpDir(), { fetchImpl: f, voicesFor: () => ({ erzaehler: 'de-DE-ElkeNeural' }) });
  const file = await tts.file('Hallo <Kind> & Freunde', 'erzaehler');
  assert.equal(fs.readFileSync(file, 'utf8'), 'RIFFazure');
  assert.match(calls[0].url, /westeurope\.tts\.speech\.microsoft\.com/);
  assert.match(calls[0].o.body, /name="de-DE-ElkeNeural"/); assert.match(calls[0].o.body, /Hallo &lt;Kind&gt; &amp; Freunde/);
  await tts.file('Hallo <Kind> & Freunde', 'erzaehler'); assert.equal(calls.length, 1, 'zweites Mal aus dem Speicher');
  await tts.file('Test', 'az:de-DE-GiselaNeural'); assert.match(calls[1].o.body, /de-DE-GiselaNeural/);
  await tts.file('Test2', 'az:boese<voice>'); assert.match(calls[2].o.body, /de-DE-ElkeNeural/, 'unbekannte Stimme fällt zurück');
});

test('Ohne Azure und ohne Piper gibt es keine Roboterstimme', async () => {
  const { TTS } = await import('../src/services.js');
  const tts = new TTS({ cmd: ['gibt-es-nicht'], voices: {}, fallbackCmd: [] }, tmpDir());
  await assert.rejects(tts.file('Hallo', 'erzaehler'));
});

const fakePiper = dir => { const piper = path.join(dir, 'piper.sh'); fs.writeFileSync(piper, '#!/bin/sh\ncat >/dev/null\necho "$2" > "$4"\n', { mode: 0o755 });
  const voices = { erzaehler: path.join(dir, 'thorsten.onnx') }; fs.writeFileSync(voices.erzaehler, 'x'); return { cmd: ['sh', piper, '-m', '{model}', '-f', '{out}'], voices, fallbackCmd: [] }; };

test('Sprachausgabe: Azure gesperrt (zu viele Anfragen) – sofort Pi-Stimme, nicht unter dem Azure-Namen gespeichert', async () => {
  const dir = tmpDir(); let n = 0, ok = false;
  const f = async () => { n++; return ok ? { ok: true, status: 200, arrayBuffer: async () => Buffer.from('RIFFazure') } : { ok: false, status: 429, headers: { get: () => '5' } }; };
  const tts = new TTS({ azure: { key: 'k' }, ...fakePiper(dir) }, dir, { fetchImpl: f });
  const a = await tts.file('Hallo Welt');
  assert.match(a, /\.ersatz\.wav$/); assert.match(fs.readFileSync(a, 'utf8'), /thorsten/);
  assert.equal(await tts.file('Hallo Welt'), a); assert.equal(n, 1);   // während der Pause kein neuer Azure-Versuch
  tts.azPause = 0; ok = true;
  const b = await tts.file('Hallo Welt'); assert.equal(fs.readFileSync(b, 'utf8'), 'RIFFazure'); // danach wieder Azure
});

test('Sprachausgabe: höchstens 18 Azure-Anfragen pro Minute, danach sofort Pi-Stimme statt warten', async () => {
  const dir = tmpDir(); let n = 0;
  const tts = new TTS({ azure: { key: 'k' }, ...fakePiper(dir) }, dir, { fetchImpl: async () => { n++; return { ok: true, status: 200, arrayBuffer: async () => Buffer.from('RIFF') }; } });
  for (let i = 0; i < 18; i++) await tts.file('Satz ' + i);
  const x = await tts.file('Satz 18');
  assert.equal(n, 18); assert.match(x, /ersatz/);
});

test('Sprachausgabe: Menü-Ansagen immer mit der Pi-Stimme, auch wenn Azure eingerichtet ist', async () => {
  const dir = tmpDir(); let n = 0;
  const tts = new TTS({ azure: { key: 'k' }, ...fakePiper(dir) }, dir, { fetchImpl: async () => { n++; return { ok: true, status: 200, arrayBuffer: async () => Buffer.from('RIFF') }; } });
  const m = await tts.file('Spielen', 'menu');
  assert.equal(n, 0); assert.match(fs.readFileSync(m, 'utf8'), /thorsten/); assert.doesNotMatch(m, /ersatz/);
});

test('Sprachausgabe: ohne Internet Pi-Stimme, aber nicht unter dem Azure-Namen gespeichert; abgebrochene Anfragen kosten nichts', async () => {
  const dir = tmpDir(); let n = 0, online = false;
  const f = async () => { n++; if (!online) throw new Error('offline'); return { ok: true, status: 200, arrayBuffer: async () => Buffer.from('RIFFazure') }; };
  const piper = path.join(dir, 'piper.sh'); fs.writeFileSync(piper, '#!/bin/sh\ncat >/dev/null\necho "$2" > "$4"\n', { mode: 0o755 });
  const voices = { erzaehler: path.join(dir, 'thorsten.onnx') }; fs.writeFileSync(voices.erzaehler, 'x');
  const tts = new TTS({ azure: { key: 'k' }, cmd: ['sh', piper, '-m', '{model}', '-f', '{out}'], voices, fallbackCmd: [] }, dir, { fetchImpl: f });
  const a = await tts.file('Hallo'); assert.match(a, /\.ersatz\.wav$/);
  online = true; tts.azPause = 0;
  assert.equal(fs.readFileSync(await tts.file('Hallo'), 'utf8'), 'RIFFazure');
  const before = n; await assert.rejects(tts.file('Schon weiter', 'erzaehler', { aborted: () => true })); assert.equal(n, before);
});

test('Sprachausgabe: alter Zwischenspeicher mit falscher Stimme wird einmalig aufgeräumt', () => {
  const dir = tmpDir(), c = path.join(dir, 'tts-cache'); fs.mkdirSync(c);
  const wav = rate => { const b = Buffer.alloc(44); b.write('RIFF', 0); b.writeUInt32LE(rate, 24); return b; };
  fs.writeFileSync(path.join(c, 'alt.wav'), wav(22050)); fs.writeFileSync(path.join(c, 'gut.wav'), wav(24000));
  new TTS({ azure: { key: 'k' }, cmd: [], fallbackCmd: [] }, dir, {});
  assert.ok(!fs.existsSync(path.join(c, 'alt.wav'))); assert.ok(fs.existsSync(path.join(c, 'gut.wav')));
});
