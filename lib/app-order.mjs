// 应用顺序 · The node's half of web/app-order.js: the SAME file the shell inlines, evaluated here (R3, the
// lib/reply-clean.mjs pattern), so PUT /api/profile {appOpened} moves an opened app exactly as the shell shows it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'app-order.js');
const NAMES = ['mruOrder', 'applyOpened', 'applyMove', 'makeAppOpened', 'APP_OPENED_KEY', 'APP_OPENED_MAX'];
// eslint-disable-next-line no-new-func
const api = new Function(`${fs.readFileSync(SRC, 'utf8')}\nreturn { ${NAMES.join(', ')} };`)();
for (const n of NAMES) if (api[n] === undefined) throw new Error(`web/app-order.js no longer defines ${n}`);
export const { mruOrder, applyOpened, applyMove, makeAppOpened, APP_OPENED_KEY, APP_OPENED_MAX } = api;
