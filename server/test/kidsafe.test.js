import test from 'node:test';
import assert from 'node:assert/strict';
import { AI, kidSafe, SAFE_FALLBACK, KID_SYSTEM } from '../src/services.js';

test('KI: Kinderschutz-Regeln werden immer als System-Anweisung mitgeschickt', async () => {
  let body;
  const ai = new AI({ apiKey: 'k', model: 'm' }, async (u, o) => { body = JSON.parse(o.body); return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'Der kleine Igel fand einen Apfel.' }] }) }; });
  assert.equal(await ai.text('Erzähl was'), 'Der kleine Igel fand einen Apfel.');
  assert.equal(body.system, KID_SYSTEM);
  assert.match(KID_SYSTEM, /Keine Gewalt/);
});

test('KI: ungeeignete Antworten werden ersetzt, harmlose Wörter nicht', () => {
  assert.equal(kidSafe('Da war überall Blut.'), SAFE_FALLBACK);
  assert.equal(kidSafe('Er hatte eine Pistole.'), SAFE_FALLBACK);
  for (const ok of ['Die Nacktschnecke kroch zur Drogerie.', 'Im Garten blühten Blumen.', 'Sechs Sterne leuchteten.', 'Das Brot war leicht.']) assert.equal(kidSafe(ok), ok);
});

test('KI-Anfragen nur von der Box selbst oder mit Eltern-PIN', async t => {
  const { createApp } = await import('../src/app.js');
  const { tmpDir, testConfig, FakeMpv } = await import('./helpers.js');
  const app = createApp(testConfig(tmpDir()), { mpv: new FakeMpv(), ai: { enabled: true, text: async () => 'ok' } });
  const { port } = await app.start(); t.after(() => app.stop());
  const r = await fetch(`http://127.0.0.1:${port}/api/ai`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"prompt":"x"}' });
  assert.equal(r.status, 200, 'lokal erlaubt');
});
