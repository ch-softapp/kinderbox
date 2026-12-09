// Prüft mit echtem mpv und espeak-ng, wenn sie installiert sind (sonst übersprungen).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { MpvEngine } from '../src/player.js';
import { TTS } from '../src/services.js';
import { tmpDir } from './helpers.js';

const has = bin => { try { execFileSync('which', [bin]); return true; } catch { return false; } };

test('echtes mpv: Datei an Position starten, pausieren, Kapitel', { skip: !(has('mpv') && has('ffmpeg')) && 'mpv/ffmpeg fehlt' }, async t => {
  const dir = tmpDir();
  const files = [0, 1].map(i => { const f = path.join(dir, `k${i}.mp3`); execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=${440 + i * 100}:duration=30`, f]); return f; });
  const e = new MpvEngine({ socket: path.join(dir, 'mpv.sock'), extraArgs: ['--ao=null'] });
  t.after(() => { e.proc.removeAllListeners('exit'); e.proc.kill(); e.conn?.destroy(); });
  await e.start();
  const item = { id: 'f', kind: 'file', files };
  await e.play(item, 1, 10);
  await new Promise(r => setTimeout(r, 1500));
  const st = e.status(item);
  assert.equal(st.chapter, 1); assert.ok(st.pos >= 10 && st.pos < 14, 'Position ' + st.pos); assert.equal(st.playing, true);
  await e.pause(); await new Promise(r => setTimeout(r, 200));
  assert.equal(e.status(item).playing, false);
});

test('echtes espeak-ng: Sprachausgabe als WAV', { skip: !has('espeak-ng') && 'espeak-ng fehlt' }, async () => {
  const dir = tmpDir();
  const t = new TTS({ cmd: ['piper-gibt-es-nicht'], voices: {}, fallbackCmd: ['espeak-ng', '-v', '{lang}', '-w', '{out}', '--stdin'] }, dir);
  const f = await t.file('Hallo, ich bin die Kinderbox.', 'erzaehler');
  const head = fs.readFileSync(f).subarray(0, 4).toString();
  assert.equal(head, 'RIFF');
});
