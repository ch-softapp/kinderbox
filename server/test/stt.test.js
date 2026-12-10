import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { STT } from '../src/services.js';
import { tmpDir } from './helpers.js';

test('Spracherkennung über Azure mit dem Stimmen-Schlüssel', async () => {
  const dir = tmpDir(), webm = path.join(dir, 'a.webm');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'libopus', webm]);
  const seen = [];
  const fetch = async (url, o) => { seen.push({ url, o }); return { ok: true, status: 200, json: async () => ({ RecognitionStatus: 'Success', DisplayText: 'Der Hase hoppelt.' }) }; };
  const azure = { key: 'abcdefgh12345678', region: 'germanywestcentral' };
  const stt = new STT({ cmd: [], openaiKey: '' }, dir, fetch, azure);
  assert.equal(stt.enabled, true);
  assert.equal(await stt.text(fs.readFileSync(webm)), 'Der Hase hoppelt.');
  assert.match(seen[0].url, /^https:\/\/germanywestcentral\.stt\.speech\.microsoft\.com\/.*language=de-DE/);
  assert.equal(seen[0].o.headers['Ocp-Apim-Subscription-Key'], 'abcdefgh12345678');
  const body = Buffer.from(seen[0].o.body);
  assert.equal(body.subarray(0, 4).toString(), 'RIFF', 'als WAV gesendet');
  assert.equal(body.readUInt32LE(24), 16000, '16 kHz');
  // Nichts erkannt -> leerer Text, kein Fehler
  const stt2 = new STT({}, dir, async () => ({ ok: true, json: async () => ({ RecognitionStatus: 'NoMatch' }) }), azure);
  assert.equal(await stt2.text(fs.readFileSync(webm)), '');
  // Schlüssel entfernt -> aus
  azure.key = ''; assert.equal(stt.enabled, false);
});
