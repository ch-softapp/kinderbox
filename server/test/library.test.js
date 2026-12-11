import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { classify, Library } from '../src/library.js';
import { JsonStore } from '../src/store.js';
import { tmpDir, fakeYtDlp, fakeFetch } from './helpers.js';

test('Links werden richtig erkannt', () => {
  assert.deepEqual(classify('https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy?si=x'), { kind: 'spotify', type: 'album', id: '4aawyAB9vmqN3uQ7FjRGTy', uri: 'spotify:album:4aawyAB9vmqN3uQ7FjRGTy', url: 'https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy' });
  assert.equal(classify('https://open.spotify.com/intl-de/playlist/37i9dQZF1DX').uri, 'spotify:playlist:37i9dQZF1DX');
  assert.equal(classify('https://youtu.be/dQw4w9WgXcQ').id, 'dQw4w9WgXcQ');
  assert.equal(classify('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123').type, 'video');
  assert.equal(classify('https://www.youtube.com/playlist?list=PL123').type, 'playlist');
  assert.equal(classify('https://m.youtube.com/@bibiundtina').type, 'channel');
  assert.equal(classify('https://example.com/x'), null);
  assert.equal(classify('kein link'), null);
});

function lib(dir, fetchImpl) {
  const store = new JsonStore(path.join(dir, 'library.json'), { items: [] });
  return new Library({ store, dataDir: dir, ytdlp: fakeYtDlp(dir), fetchImpl, autoOffline: false });
}

test('Spotify-Link: Titel und Cover kommen aus oEmbed', async () => {
  const dir = tmpDir();
  const f = fakeFetch({
    'https://open.spotify.com/oembed': () => ({ body: { title: 'Folge 1: Der Ausritt', thumbnail_url: 'https://i.scdn.co/image/abc' } }),
    'https://i.scdn.co/': () => ({ body: Buffer.from('JPEGDATA'), type: 'image/jpeg' })
  });
  const l = lib(dir, f);
  const [it] = await l.add('https://open.spotify.com/album/ABC123');
  assert.equal(it.title, 'Folge 1: Der Ausritt');
  assert.equal(it.uri, 'spotify:album:ABC123');
  assert.equal(fs.readFileSync(path.join(dir, 'covers', it.cover), 'utf8'), 'JPEGDATA');
  await assert.rejects(l.add('https://open.spotify.com/album/ABC123'), /schon/);
  assert.equal(l.publicList()[0].src, 'Spotify');
});

test('Spotify ohne Internet: Eintrag wird trotzdem angelegt', async () => {
  const dir = tmpDir();
  const l = lib(dir, async () => { throw new Error('offline'); });
  const [it] = await l.add('https://open.spotify.com/episode/XYZ');
  assert.equal(it.title, 'Spotify-Hörspiel');
  assert.equal(it.cover, '');
});

test('YouTube-Video mit Kapiteln und Playlist mit mehreren Folgen', async () => {
  const dir = tmpDir();
  const l = lib(dir, fakeFetch({ 'https://i.ytimg.com/': () => ({ body: 'IMG', type: 'image/jpeg' }) }));
  const [v] = await l.add('https://youtu.be/dQw4w9WgXcQ');
  assert.deepEqual(v.chapters, [600, 1200]);
  assert.deepEqual(v.chapterStarts, [0, 600]);
  const list = await l.add('https://www.youtube.com/playlist?list=PLx');
  assert.equal(list.length, 2);
  assert.deepEqual(l.items.map(i => i.title), ['Ein Hörspiel', 'Folge 1', 'Folge 2']);
  const again = await l.add('https://www.youtube.com/playlist?list=PLx');
  assert.equal(again.length, 0, 'keine Doppelten');
  assert.ok(l.move(l.items[2].id, -1));
  assert.equal(l.items[1].title, 'Folge 2');
  assert.ok(l.remove(v.id));
  assert.equal(l.items.length, 2);
});

test('YouTube-Fehler wird gemeldet', async () => {
  const dir = tmpDir();
  const l = lib(dir, fakeFetch({}));
  await assert.rejects(l.add('https://www.youtube.com/watch?v=failfailfail'), /kaputt/);
  await assert.rejects(l.add('https://example.com'), /kein Spotify- oder YouTube-Link/);
});

test('YouTube-Suche', async () => {
  const l = lib(tmpDir(), fakeFetch({}));
  const r = await l.search('bibi');
  assert.equal(r[0].url, 'https://www.youtube.com/watch?v=abcdefghijk');
});

test('YouTube offline speichern: Warteschlange, Datei, Abspielen lokal, Löschen', async () => {
  const dir = tmpDir();
  const l = lib(dir, fakeFetch({ 'https://i.ytimg.com/': () => ({ body: 'IMG', type: 'image/jpeg' }) }));
  const [it] = await l.add('https://youtu.be/dQw4w9WgXcQ');
  assert.equal(l.publicList()[0].off, '');
  let changes = 0; l.onChange = () => changes++;
  l.queueOffline(it.id);
  for (let i = 0; i < 100 && !l.offlineFile(it); i++) await new Promise(r => setTimeout(r, 50));
  const f = l.offlineFile(it);
  assert.ok(f && f.endsWith('dQw4w9WgXcQ.m4a') && fs.existsSync(f), 'Datei liegt im Offline-Ordner');
  assert.equal(l.publicList()[0].off, 'ok'); assert.ok(changes >= 2);
  assert.equal(l.offlineStats().count, 1);
  assert.equal(l.queueAllOffline(), 0, 'nichts doppelt');
  l.dropOffline(it.id); await new Promise(r => setTimeout(r, 50));
  assert.equal(fs.existsSync(f), false); assert.equal(l.publicList()[0].off, '');
  // Automatisch: neue Hörspiele werden gleich gespeichert
  l.autoOffline = true; l.remove(it.id);
  const [it2] = await l.add('https://youtu.be/dQw4w9WgXcQ');
  for (let i = 0; i < 100 && !l.offlineFile(it2); i++) await new Promise(r => setTimeout(r, 50));
  assert.ok(l.offlineFile(it2));
  l.remove(it2.id); await new Promise(r => setTimeout(r, 50));
  assert.equal(fs.readdirSync(path.join(dir, 'offline')).length, 0, 'Löschen räumt die Offline-Datei mit weg');
  assert.throws(() => l.addFile({ file: 'x.mp3' }) && l.queueOffline(l.items[0].id), /Nur YouTube/);
});

test('Aus der Suche hinzufügen geht sofort, ohne yt-dlp', async () => {
  const l = lib(tmpDir(), async () => ({ ok: false })); l.ytdlp = '/nonexistent/yt-dlp'; const L = l;
  const [it] = await L.add('https://www.youtube.com/watch?v=abcdefghijk', { title: 'Bibi & Tina – Folge 1', duration: 2520 });
  assert.equal(it.ytid, 'abcdefghijk'); assert.equal(it.title, 'Bibi & Tina – Folge 1'); assert.deepEqual(it.chapters, [2520]);
  await assert.rejects(L.add('https://youtu.be/abcdefghijk', { title: 'x', duration: 5 }), /schon/);
});
