// Throwaway node for the owner to try the scroll view (not a test: no .test. in the name). Seeds four days of notes.
import fs from 'node:fs'; import path from 'node:path';
import { mkWebRoot, startWeb, waitReady, OWNER_TOKEN } from './helpers-web.mjs';
const port = Number(process.argv[2] || 18877);
const root = mkWebRoot({ port });
const app = path.join(root, 'workspace', 'apps', 'notes'); fs.mkdirSync(app, { recursive: true });
for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join('workspace', 'apps', 'notes', f), path.join(app, f));
const d = path.join(root, 'workspace', 'data', 'notes'); fs.mkdirSync(d, { recursive: true });
const wave = (y) => ({ c: '#1a1a1a', w: 0.003, t: 'pen', p: Array.from({ length: 30 }, (_, i) => [0.1 + i * 0.027, y + 0.02 * Math.sin(i / 2)]) });
const page = (id, txt, ys) => ({ id, strokes: ys.map(wave), images: [], pageHtml: `<div>${txt}</div>` });
const day = (n) => { const t = new Date(); t.setHours(9, 0, 0, 0); t.setDate(t.getDate() - n); return t.getTime(); };
const NOTES = [3, 2, 1, 0].map((n, k) => ({ id: `day${k}`, created: day(n), updated: day(n) + 3600e3,
  pages: [page(`p${k}a`, `Day ${k + 1}, page 1`, [0.3, 0.5]), page(`p${k}b`, `Day ${k + 1}, page 2`, [0.4]), ...(k % 2 ? [page(`p${k}c`, `Day ${k + 1}, page 3`, [0.6])] : [])] }));
for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) }));
startWeb(root); await waitReady(port);
console.log(`READY http://127.0.0.1:${port}/  root=${root}  session token (test fixture): ${OWNER_TOKEN.length} chars`);
setInterval(() => {}, 1 << 30);
