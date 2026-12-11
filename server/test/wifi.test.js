import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Wifi, HOTSPOT } from '../src/wifi.js';
import { tmpDir } from './helpers.js';

// Ersatz für nmcli: merkt sich Verbindungen in einer JSON-Datei, schreibt jeden Aufruf mit
function fakeNmcli(dir) {
  const st = path.join(dir, 'nm.json'), log = path.join(dir, 'nm.log'), f = path.join(dir, 'nmcli');
  fs.writeFileSync(st, JSON.stringify({ cons: [{ name: 'Zuhause', uuid: '11111111-1111-1111-1111-111111111111', ssid: 'Hohers', prio: 10, active: false }], dev: '--', wired: false }));
  fs.writeFileSync(f, `#!/usr/bin/env node
const fs=require('fs');const a=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(a)+'\\n');
const S=JSON.parse(fs.readFileSync(${JSON.stringify(st)},'utf8'));const save=()=>fs.writeFileSync(${JSON.stringify(st)},JSON.stringify(S));const j=a.join(' ');
const esc=x=>String(x).replace(/:/g,'\\\\:');
if(j.startsWith('-t -f NAME,UUID,TYPE')){for(const c of S.cons)console.log([esc(c.name),c.uuid,'802-11-wireless',c.prio,c.active?'yes':'no'].join(':'));}
else if(j.startsWith('-t -g 802-11-wireless.ssid')){const c=S.cons.find(c=>c.uuid===a.at(-1));console.log(c?c.ssid:'')}
else if(j.startsWith('-t -f IN-USE,SSID')){console.log(':Oma\\\\:Opa WLAN:70:WPA2');console.log(':Hohers:40:WPA2');console.log(':Oma\\\\:Opa WLAN:30:WPA2');console.log(':Cafe:20:--')}
else if(j.startsWith('-t -f GENERAL.CONNECTION')){console.log('GENERAL.CONNECTION:'+esc(S.dev));if(S.dev!=='--')console.log('IP4.ADDRESS[1]:10.42.0.1/24')}
else if(j.startsWith('-t -f DEVICE,TYPE,STATE')){console.log('eth0:ethernet:'+(S.wired?'connected':'unavailable'))}
else if(a[0]==='connection'&&a[1]==='add'){const g=k=>a[a.indexOf(k)+1];S.cons.push({name:g('con-name'),uuid:'22222222-2222-2222-2222-22222222222'+S.cons.length,ssid:g('ssid'),prio:+g('connection.autoconnect-priority'),active:false});save()}
else if(a[0]==='connection'&&a[1]==='delete'){S.cons=S.cons.filter(c=>c.uuid!==a.at(-1));save()}
else if(a[0]==='device'&&a[2]==='hotspot'){S.dev='${HOTSPOT}';save()}
else if(a[0]==='connection'&&a[1]==='down'){S.dev='--';save()}
`); fs.chmodSync(f, 0o755);
  return { f, calls: () => fs.readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l)), state: () => JSON.parse(fs.readFileSync(st, 'utf8')), set: o => fs.writeFileSync(st, JSON.stringify({ ...JSON.parse(fs.readFileSync(st, 'utf8')), ...o })) };
}

test('WLAN: Liste, Suche, Oma-WLAN vorab eintragen, Notfall-Hotspot', async () => {
  const dir = tmpDir(), nm = fakeNmcli(dir);
  const w = new Wifi({ ifname: 'wlan0', hotspotPassword: '12345678' }, { nmcli: nm.f });
  assert.deepEqual((await w.list()).map(n => [n.name, n.ssid, n.prio]), [['Zuhause', 'Hohers', 10]]);
  const sc = await w.scan();
  assert.deepEqual(sc.map(x => x.ssid), ['Oma:Opa WLAN', 'Hohers', 'Cafe'], 'Doppelpunkt im Namen, Doppelte zusammengefasst, stärkstes zuerst');
  assert.equal(sc[2].secure, false);
  await w.add({ ssid: 'Oma:Opa WLAN', password: 'geheim123', label: 'Oma & Opa', prio: 5 });
  const add = nm.calls().find(c => c[1] === 'add');
  assert.deepEqual(add.slice(add.indexOf('ssid'), add.indexOf('ssid') + 2), ['ssid', 'Oma:Opa WLAN']);
  assert.ok(add.includes('wifi-sec.psk') && add.includes('geheim123') && add.includes('Kinderbox: Oma & Opa'));
  const nets = await w.list();
  assert.equal(nets.length, 2); assert.ok(!JSON.stringify(nets).includes('geheim123'), 'Passwort wird nie zurückgegeben');
  await assert.rejects(w.add({ ssid: 'X', password: 'kurz' }), /8 bis 63/);
  await assert.rejects(w.remove('nicht-gültig'), /Unbekannt/);
  // offline: nach 2 Minuten Hotspot
  let t = 1e6; await w.tick(t); assert.equal(w.hotspotOn, false);
  await w.tick(t + 130000); assert.equal(w.hotspotOn, true);
  const st = await w.status(); assert.equal(st.mode, 'hotspot'); assert.deepEqual(st.hotspot, { ssid: HOTSPOT, password: '12345678', url: 'http://10.42.0.1/wlan' });
  // neues WLAN im Hotspot eingetragen -> Hotspot geht aus, damit die Box sich verbindet
  await w.add({ ssid: 'Cafe' }); assert.equal(w.hotspotOn, false); assert.equal(nm.state().dev, '--');
  // mit Kabel: kein Hotspot
  nm.set({ wired: true }); const w2 = new Wifi({ hotspotPassword: '12345678' }, { nmcli: nm.f }); await w2.tick(0); await w2.tick(999999); assert.equal(w2.hotspotOn, false);
});
