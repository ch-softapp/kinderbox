import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Photos } from '../src/photos.js';
import { tmpDir } from './helpers.js';

test('Bilderrahmen: Ordner durchsuchen, HEIC umwandeln, versteckte Ordner auslassen', async () => {
  const dir = tmpDir(), pics = path.join(dir, 'Fotos');
  fs.mkdirSync(path.join(pics, '2025', 'Urlaub'), { recursive: true }); fs.mkdirSync(path.join(pics, '@eaDir'), { recursive: true });
  fs.writeFileSync(path.join(pics, 'a.jpg'), 'J'); fs.writeFileSync(path.join(pics, '2025', 'Urlaub', 'b.HEIC'), 'H');
  fs.writeFileSync(path.join(pics, '@eaDir', 'thumb.jpg'), 'X'); fs.writeFileSync(path.join(pics, 'notiz.txt'), 'T');
  const conv = path.join(dir, 'conv.sh'); fs.writeFileSync(conv, '#!/bin/sh\ncp "$3" "$4"\n'); fs.chmodSync(conv, 0o755);
  const ph = new Photos(path.join(dir, 'data'), { convert: conv });
  assert.deepEqual(ph.info(pics), { dir: pics, exists: true, count: 2 });
  assert.deepEqual(ph.info(path.join(dir, 'gibtsnicht')).exists, false);
  const files = [await ph.file(pics, 0), await ph.file(pics, 1)].sort();
  assert.ok(files.some(f => f.endsWith('a.jpg')));
  const heic = files.find(f => f.includes('photocache'));
  assert.ok(heic && heic.endsWith('.jpg') && fs.readFileSync(heic, 'utf8') === 'H', 'HEIC als JPEG im Cache');
  assert.ok(await ph.file(pics, 7), 'jede Zahl ergibt ein Bild');
});
