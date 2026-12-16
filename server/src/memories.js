import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const yearOf = t => new Date(t).getFullYear();

/** Sammelt alles, was das Kind gemacht hat, aus Aufnahmen, Bildern und Zustand. */
export function collectMemories({ state, rec, year }) {
  const inYear = t => !year || (t && yearOf(t) === year);
  const m = {
    recordings: (rec.rec || []).filter(r => inYear(r.added)).map(r => ({ t: r.title, at: r.added, url: `media/rec/${r.file}`, kind: r.kind || 'geschichte' })),
    drawings: (rec.drawings || []).filter(d => inYear(d.added)).map(d => ({ at: d.added, url: `media/drawings/${d.file}` })),
    questions: (state.qlog || []).filter(q => !year || String(q[0]).includes(String(year))).map(q => ({ when: q[0], q: q[1], a: q[2] })),
    stories: (state.ai?.saved || []).map(s => ({ t: s.t, body: s.body, at: s.at })).filter(s => inYear(s.at || Date.now())),
    episodes: (state.series?.eps || []).map(e => ({ n: e.n, t: e.t, sum: e.sum, at: e.at })).filter(e => inYear(e.at || Date.now())),
    adventures: (state.adv?.done || []).filter(a => inYear(a.at)).map(a => ({ t: a.t, at: a.at })),
    pet: state.pet ? { name: state.pet.name, earned: state.pet.earned } : null,
    kid: state.kidName || ''
  };
  m.count = m.recordings.length + m.drawings.length + m.questions.length + m.stories.length + m.episodes.length + m.adventures.length;
  return m;
}

/** Druckbares Jahrbuch (im Browser „Als PDF drucken“). QR-Codes führen zu den Aufnahmen auf der Box. */
export async function renderYearbook({ memories: m, year, host }) {
  const qr = async url => QRCode.toString(`http://${host}/${url}`, { type: 'svg', margin: 0, width: 90 });
  const date = t => t ? new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' }) : '';
  const recs = [];
  for (const r of m.recordings) recs.push(`<div class="rec"><div class="qr">${await qr(r.url)}</div><div><b>${esc(r.t)}</b><br><small>${esc(date(r.at))}</small></div></div>`);
  const title = m.kid ? `${esc(m.kid)}s Jahr ${year}` : `Mein Jahr ${year}`;
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>
@page{size:A4;margin:16mm}
body{font:12pt/1.45 Georgia,"Times New Roman",serif;color:#222;max-width:180mm;margin:0 auto;padding:10mm 0}
h1{font-size:34pt;margin:0 0 4mm;text-align:center}h2{font-size:18pt;border-bottom:1px solid #ccc;padding-bottom:2mm;margin-top:12mm;break-after:avoid}
.lead{text-align:center;color:#666;margin-bottom:10mm}
.pics{display:grid;grid-template-columns:repeat(3,1fr);gap:4mm}.pics figure{margin:0;break-inside:avoid}.pics img{width:100%;border-radius:3mm;border:1px solid #ddd}.pics figcaption{font-size:9pt;color:#777;text-align:center}
.rec{display:flex;gap:5mm;align-items:center;break-inside:avoid;margin:3mm 0}.qr svg{width:24mm;height:24mm}
.q{break-inside:avoid;margin:3mm 0}.q b{display:block}.q span{color:#555}
.story{break-inside:avoid-page;margin:4mm 0}.story p{white-space:pre-wrap;margin:1mm 0}
.noprint{position:fixed;top:8px;right:8px;font:14px system-ui;background:#2e2477;color:#fff;border:0;border-radius:8px;padding:10px 14px;cursor:pointer}
@media print{.noprint{display:none}}
</style></head><body>
<button class="noprint" onclick="print()">Als PDF speichern / drucken</button>
<h1>${title}</h1>
<p class="lead">${m.count} Erinnerungen aus der Kinderbox${m.pet && m.pet.name ? ` – zusammen mit ${esc(m.pet.name)}` : ''}</p>
${m.drawings.length ? `<h2>Meine Bilder</h2><div class="pics">${m.drawings.map(d => `<figure><img src="/${esc(d.url)}" alt=""><figcaption>${esc(date(d.at))}</figcaption></figure>`).join('')}</div>` : ''}
${recs.length ? `<h2>Meine Aufnahmen</h2><p><small>Mit dem Handy im WLAN zu Hause scannen und anhören.</small></p>${recs.join('')}` : ''}
${m.adventures.length ? `<h2>Meine Abenteuer</h2><ul>${m.adventures.map(a => `<li>${esc(a.t)} <small>(${esc(date(a.at))})</small></li>`).join('')}</ul>` : ''}
${m.episodes.length ? `<h2>Meine Hörspiel-Serie</h2>${m.episodes.map(e => `<div class="story"><b>Folge ${e.n}: ${esc(e.t)}</b><p>${esc(e.sum)}</p></div>`).join('')}` : ''}
${m.stories.length ? `<h2>Meine Geschichten</h2>${m.stories.map(s => `<div class="story"><b>${esc(s.t)}</b><p>${esc(s.body)}</p></div>`).join('')}` : ''}
${m.questions.length ? `<h2>Was ich wissen wollte</h2>${m.questions.map(q => `<div class="q"><b>${esc(q.q)}</b><span>${esc(q.a)}</span></div>`).join('')}` : ''}
</body></html>`;
}

/** Sicherung aufs NAS: kopiert Daten und Medien (ohne Zwischenspeicher) in einen Ordner. */
export function backup(dataDir, dest) {
  if (!dest) throw Object.assign(new Error('Kein Sicherungsordner eingerichtet (backup.dir)'), { status: 501 });
  if (!fs.existsSync(dest)) throw Object.assign(new Error('Sicherungsordner nicht erreichbar: ' + dest), { status: 503 });
  const target = path.join(dest, 'kinderbox');
  fs.mkdirSync(target, { recursive: true });
  let files = 0;
  for (const f of ['state.json', 'library.json', 'recordings.json']) {
    const src = path.join(dataDir, f); if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(target, f)); files++; }
  }
  for (const d of ['media', 'covers']) {
    const src = path.join(dataDir, d); if (!fs.existsSync(src)) continue;
    fs.cpSync(src, path.join(target, d), { recursive: true, force: false, errorOnExist: false, filter: s => { if (fs.statSync(s).isFile()) files++; return true; } });
  }
  const info = { at: Date.now(), files };
  fs.writeFileSync(path.join(target, 'letzte-sicherung.json'), JSON.stringify(info));
  return info;
}

/** Wetter von Open-Meteo (ohne Schlüssel), 30 Minuten zwischengespeichert. */
export class Weather {
  constructor(fetchImpl = fetch) { this.fetch = fetchImpl; this.cache = null; }
  async get(lat, lon) {
    const key = `${(+lat).toFixed(2)},${(+lon).toFixed(2)}`;
    if (this.cache && this.cache.key === key && Date.now() - this.cache.at < 30 * 60e3) return this.cache.data;
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${+lat}&longitude=${+lon}&current=temperature_2m,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,uv_index_max&timezone=Europe%2FBerlin&forecast_days=1`;
    const r = await this.fetch(u);
    if (!r.ok) throw Object.assign(new Error('Wetter nicht erreichbar'), { status: 502 });
    const j = await r.json();
    const c = j.current || {}, d = j.daily || {};
    const code = Number(c.weather_code) || 0;
    const data = {
      t: Math.round(c.temperature_2m), tmax: Math.round(d.temperature_2m_max?.[0]), tmin: Math.round(d.temperature_2m_min?.[0]),
      rainProb: d.precipitation_probability_max?.[0] ?? 0, rainSum: d.precipitation_sum?.[0] ?? 0, wind: Math.round(c.wind_speed_10m || 0), code,
      snow: [71, 73, 75, 77, 85, 86].includes(code), rain: (c.precipitation || 0) > 0 || (d.precipitation_probability_max?.[0] ?? 0) >= 60 || [51, 53, 55, 61, 63, 65, 80, 81, 82, 95].includes(code),
      sun: code <= 1,
      uv: d.uv_index_max?.[0] != null ? Math.round(d.uv_index_max[0]) : null
    };
    this.cache = { key, at: Date.now(), data };
    return data;
  }
}
