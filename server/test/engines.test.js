import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { MpvEngine, SpotifyEngine } from '../src/player.js';
import { tmpDir, fakeFetch } from './helpers.js';

test('mpv: Befehle über IPC und Status aus Eigenschaften', async () => {
  const sock = path.join(tmpDir(), 'mpv.sock');
  const got = [];
  const srv = net.createServer(c => {
    let buf = '';
    c.on('data', d => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); got.push(m.command);
        c.write(JSON.stringify({ request_id: m.request_id, error: 'success', data: null }) + '\n');
        if (m.command[0] === 'loadfile' && m.command[2] === 'replace') {
          c.write(JSON.stringify({ event: 'property-change', name: 'time-pos', data: 700 }) + '\n');
          c.write(JSON.stringify({ event: 'property-change', name: 'pause', data: false }) + '\n');
          c.write(JSON.stringify({ event: 'property-change', name: 'idle-active', data: false }) + '\n');
          c.write(JSON.stringify({ event: 'file-loaded' }) + '\n');
        }
      }
    });
  });
  await new Promise(r => srv.listen(sock, r));
  const e = new MpvEngine({ socket: sock, spawnMpv: false });
  await e.start();
  const item = { id: 'x', kind: 'youtube', url: 'https://www.youtube.com/watch?v=abc', chapterStarts: [0, 600] };
  await e.play(item, 1, 90);
  await new Promise(r => setTimeout(r, 100));
  assert.deepEqual(got.find(c => c[0] === 'set_property' && c[1] === 'start'), ['set_property', 'start', '+690']);
  assert.deepEqual(got.find(c => c[0] === 'loadfile'), ['loadfile', 'https://www.youtube.com/watch?v=abc', 'replace']);
  assert.deepEqual(e.status(item), { chapter: 1, pos: 100, playing: true });
  await e.pause();
  assert.ok(got.some(c => c[0] === 'set_property' && c[1] === 'pause' && c[2] === true)); assert.deepEqual(got.at(-1), ['set_property', 'aid', 'no'], 'Tonausgang beim Pausieren freigeben');
  e.conn.destroy(); srv.close();
});

test('Spotify: Kapitel aus der Trackliste, Wiedergabe an der richtigen Stelle', async () => {
  const f = fakeFetch({
    'http://sp/context/tracks': () => ({ body: [{ uri: 'spotify:track:a', duration: 300000 }, { uri: 'spotify:track:b', duration: 400000 }] }),
    'http://sp/player/play': () => ({ body: '' }),
    'http://sp/player/seek': () => ({ body: '' }),
    'http://sp/status': () => ({ body: { paused: false, stopped: false, track: { uri: 'spotify:track:b', position: 42000, duration: 400000 } } })
  });
  const e = new SpotifyEngine({ api: 'http://sp', fetchImpl: f });
  const item = { id: 's', kind: 'spotify', uri: 'spotify:album:Z' };
  await e.play(item, 1, 0);
  const play = f.calls.find(c => c.url === 'http://sp/player/play');
  assert.deepEqual(JSON.parse(play.opts.body), { uri: 'spotify:album:Z', paused: false, skip_to_uri: 'spotify:track:b' });
  assert.deepEqual(item.chapters, [300, 400]);
  await e.poll();
  assert.deepEqual(e.status(item), { chapter: 1, pos: 42, dur: 400, playing: true });
});

test('Spotify: ohne Trackliste geht es trotzdem', async () => {
  const f = fakeFetch({ 'http://sp/player/play': () => ({ body: '' }) });
  const e = new SpotifyEngine({ api: 'http://sp', fetchImpl: f });
  const item = { id: 's', kind: 'spotify', uri: 'spotify:episode:Q' };
  await e.play(item, 0, 0);
  assert.deepEqual(JSON.parse(f.calls.at(-1).opts.body), { uri: 'spotify:episode:Q', paused: false });
});
