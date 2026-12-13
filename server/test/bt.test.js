import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Bluetooth } from '../src/bt.js';
import { Audio } from '../src/audio.js';
import { tmpDir } from './helpers.js';

function fakeCtl(dir) {
  const st = path.join(dir, 'connected'), bin = path.join(dir, 'bluetoothctl');
  fs.writeFileSync(bin, `#!/bin/sh
ST=${st}
case "$*" in
  *"scan on"*) exit 0;;
  "devices Paired") [ -f $ST.paired ] && echo "Device AA:BB:CC:DD:EE:FF Kinder-Kopfhörer"; exit 0;;
  "devices") echo "Device AA:BB:CC:DD:EE:FF Kinder-Kopfhörer"; echo "Device 11:22:33:44:55:66 Fernseher"; echo "Device 12:34:56:78:9A:BC 12-34-56-78-9A-BC"; exit 0;;
  "info AA:BB:CC:DD:EE:FF") echo "Device AA:BB:CC:DD:EE:FF"; echo "	Alias: Kinder-Kopfhörer"; echo "	Icon: audio-headphones"; [ -f $ST.paired ] && echo "	Paired: yes" || echo "	Paired: no"; [ -f $ST ] && echo "	Connected: yes" || echo "	Connected: no"; exit 0;;
  "info 11:22:33:44:55:66") echo "	Alias: Fernseher"; echo "	Icon: video-display"; exit 0;;
  "info "*) echo "	Alias: $2"; exit 0;;
  *"pair AA:BB:CC:DD:EE:FF") touch $ST.paired; exit 0;;
  "connect AA:BB:CC:DD:EE:FF") touch $ST; exit 0;;
  "disconnect AA:BB:CC:DD:EE:FF") rm -f $ST; exit 0;;
  "remove AA:BB:CC:DD:EE:FF") rm -f $ST $ST.paired; exit 0;;
  *) exit 0;;
esac
`); fs.chmodSync(bin, 0o755); return bin;
}

test('Bluetooth-Kopfhörer: suchen, koppeln, Ton-Ziel wechselt, trennen', async () => {
  const dir = tmpDir(); const changes = [];
  const bt = new Bluetooth({ file: path.join(dir, 'bt.json'), bin: fakeCtl(dir), onChange: c => changes.push(c) });
  const found = await bt.scan(1);
  assert.deepEqual(found.map(f => f.name), ['Kinder-Kopfhörer'], 'nur Audiogeräte mit Namen');
  await assert.rejects(bt.pair('kaputt'), /Ungültige/);
  const c = await bt.pair('aa:bb:cc:dd:ee:ff', 'Kinder-Kopfhörer');
  assert.equal(c.mac, 'AA:BB:CC:DD:EE:FF'); assert.equal(changes.length, 1);
  assert.equal((await bt.paired())[0].connected, true);
  // Ton-Ziel: mit Brücke → BlueALSA
  const proc = path.join(dir, 'asound');
  for (const [i, id] of ['Headphones', 'vc4hdmi', 'Loopback'].entries()) { const d = path.join(proc, 'card' + i); fs.mkdirSync(path.join(d, 'pcm0p'), { recursive: true }); fs.writeFileSync(path.join(d, 'id'), id); }
  const a = new Audio({ file: path.join(dir, 'audio.json'), proc, rc: path.join(dir, 'rc') });
  a.bridgeCheck = () => true; a.btMac = () => bt.connected?.mac; a.set('hdmi');
  assert.match(fs.readFileSync(path.join(dir, 'audio-target.conf'), 'utf8'), /bluealsa:DEV=AA:BB:CC:DD:EE:FF,PROFILE=a2dp/);
  assert.match(fs.readFileSync(path.join(dir, 'rc'), 'utf8'), /Loopback/);
  await bt.disconnect('AA:BB:CC:DD:EE:FF'); assert.equal(bt.connected, null); a.apply();
  assert.match(fs.readFileSync(path.join(dir, 'audio-target.conf'), 'utf8'), /hdmi:CARD=vc4hdmi,DEV=0/, 'zurück aufs Display');
  a.set('klinke'); assert.match(fs.readFileSync(path.join(dir, 'audio-target.conf'), 'utf8'), /hw:CARD=Headphones,DEV=0/);
  await bt.remove('AA:BB:CC:DD:EE:FF'); assert.equal(bt.cfg.dev, null);
});
