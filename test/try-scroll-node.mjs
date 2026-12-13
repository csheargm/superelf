// Throwaway node for the owner to try the scroll view (not a test: no .test. in the name). Seeds four days of notes, or TRY_DAYS days.
import fs from 'node:fs'; import path from 'node:path';
import { mkWebRoot, startWeb, waitReady, OWNER_TOKEN } from './helpers-web.mjs';
const port = Number(process.argv[2] || 18877);
const root = mkWebRoot({ port });
const app = path.join(root, 'workspace', 'apps', 'notes'); fs.mkdirSync(app, { recursive: true });
for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join('workspace', 'apps', 'notes', f), path.join(app, f));
const INDEX = path.join(app, 'index.html');   // filled in below, once HUD is defined
const d = path.join(root, 'workspace', 'data', 'notes'); fs.mkdirSync(d, { recursive: true });
const wave = (y) => ({ c: '#1a1a1a', w: 0.003, t: 'pen', p: Array.from({ length: 30 }, (_, i) => [0.1 + i * 0.027, y + 0.02 * Math.sin(i / 2)]) });
const page = (id, txt, ys) => ({ id, strokes: ys.map(wave), images: [], pageHtml: `<div>${txt}</div>` });
const day = (n) => { const t = new Date(); t.setHours(9, 0, 0, 0); t.setDate(t.getDate() - n); return t.getTime(); };
// TRY_DAYS=n: a journal shaped like the owner's instead (n days, 1 to 4 pages each, some pages longer than a sheet).
const N = Number(process.env.TRY_DAYS || 0); let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const NOTES = N ? Array.from({ length: N }, (_, k) => ({ id: `day${k}`, created: day(N - k), updated: day(N - k) + 3600e3,
  pages: Array.from({ length: 1 + Math.floor(rnd() * 4) }, (_, j) => page(`p${k}_${j}`, `Day ${k + 1}, page ${j + 1}`, [0.1, 0.4, rnd() < 0.3 ? 1.35 : 0.8])) }))
  : [3, 2, 1, 0].map((n, k) => ({ id: `day${k}`, created: day(n), updated: day(n) + 3600e3,
  pages: [page(`p${k}a`, `Day ${k + 1}, page 1`, [0.3, 0.5]), page(`p${k}b`, `Day ${k + 1}, page 2`, [0.4]), ...(k % 2 ? [page(`p${k}c`, `Day ${k + 1}, page 3`, [0.6])] : [])] }));
// TRY_HUD=1: this throwaway copy of the Journal (never the repo's) carries the on-screen counter of test/try-scroll-hud.js,
// whose lines also go to <root>/try-hud.log (a second listener, on port+1). TRY_CACHE_KB=n: the visited-note cache holds only n KB.
const HUD = `<script>(function(){ const kb=${Number(process.env.TRY_CACHE_KB || 0)};
  if(kb){ const wrap=(x)=>{ const c=x.create; x.create=(o)=>c(Object.assign({},o,{maxBytes:kb*1024})); return x; };
    if(window.PANoteVisits) wrap(PANoteVisits); else { let v; Object.defineProperty(window,'PANoteVisits',{configurable:true,get:()=>v,set:(x)=>{ v=wrap(x); }}); } }
})();</`+`script>` + (process.env.TRY_HUD ? `<script>window.TRY_LOG_URL='http://127.0.0.1:${port + 1}/';</`+`script><script>${fs.readFileSync(path.join('test', 'try-scroll-hud.js'), 'utf8')}</`+`script>` : '');
// TRY_DAYS: every third day is on stationery (mixed paper, as the owner's journal).
NOTES.forEach((n, k) => fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ ...(N && k % 3 === 0 ? { template: 'plain', stationery: { id: 'cream-letter', source: 'bundled' } } : {}), pages: n.pages })));
fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '', ...(N ? { pc: n.pages.length } : {}) })) }));
if (process.env.TRY_HUD || process.env.TRY_CACHE_KB) fs.writeFileSync(INDEX, fs.readFileSync(INDEX, 'utf8').replace('<!--PA_NOTE_UI-->', '<!--PA_NOTE_UI-->' + HUD));
if (process.env.TRY_HUD) (await import('node:http')).createServer((q, r) => { let b = ''; q.on('data', (c) => { if (b.length < 4096) b += c; });   // 4 KB: one counter line is under 300 bytes
  q.on('end', () => { fs.appendFileSync(path.join(root, 'try-hud.log'), b + '\n'); r.end(); }); }).listen(port + 1, '127.0.0.1');
startWeb(root); await waitReady(port);
console.log(`READY http://127.0.0.1:${port}/  root=${root}  session token (test fixture): ${OWNER_TOKEN.length} chars`);
setInterval(() => {}, 1 << 30);
