import { spawn } from 'node:child_process';

/** Startet ein Programm und gibt stdout zurück. Wirft bei Fehlercode oder Zeitüberschreitung. */
export function run(bin, args, { timeout = 30000, input, cwd } = {}) {
  return new Promise((resolve, reject) => {
    let out = '', err = '';
    let p;
    try { p = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'], cwd }); } catch (e) { reject(e); return; }
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`${bin}: Zeitüberschreitung`)); }, timeout);
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => { clearTimeout(t); reject(e); });
    p.on('close', code => { clearTimeout(t); code === 0 ? resolve(out) : reject(new Error(`${bin} beendet mit ${code}: ${err.slice(-400)}`)); });
    if (input != null) p.stdin.end(input); else p.stdin.end();
  });
}

export const fill = (arr, vars) => arr.map(a => a.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : _)));

export function readBody(req, limit = 1e6) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > limit) { reject(Object.assign(new Error('Zu groß'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function readJson(req, limit) {
  const b = await readBody(req, limit);
  if (!b.length) return {};
  try { return JSON.parse(b.toString('utf8')); } catch { throw Object.assign(new Error('Ungültiges JSON'), { status: 400 }); }
}
