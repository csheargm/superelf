// 应用顺序 · The node's half of web/app-order.js: the SAME file the shell inlines, evaluated here (R3, the
// lib/reply-clean.mjs pattern), so PUT /api/profile {appOpened} moves an opened app exactly as the shell shows it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { slugOk } from './webutil.mjs';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'app-order.js');
const NAMES = ['mruOrder', 'applyOpened', 'applyMove', 'makeAppOpened', 'APP_OPENED_KEY', 'APP_OPENED_MAX'];
// eslint-disable-next-line no-new-func
const api = new Function(`${fs.readFileSync(SRC, 'utf8')}\nreturn { ${NAMES.join(', ')} };`)();
for (const n of NAMES) if (api[n] === undefined) throw new Error(`web/app-order.js no longer defines ${n}`);
export const { mruOrder, applyOpened, applyMove, makeAppOpened, APP_OPENED_KEY, APP_OPENED_MAX } = api;

// ── PUT /api/profile {appOpened, appMove}: checked here, applied by web.mjs ──
export const APP_ORDER_MAX = 200;   // slugs the node keeps in appOrder (the cap main always had); older entries change nothing seen
// GUESSED: far above the own apps one member keeps (tens); a ▲/▼ 'shown' list (the drawer's own apps) this long is not a drawer.
export const APP_MOVE_SHOWN_MAX = 500;
// Fail-closed backstop, checked FIRST: (APP_OPENED_MAX + 2 + APP_MOVE_SHOWN_MAX) slugs of 40 chars, quoted, is about 22 KB.
export const APP_ORDER_CHANGE_BYTES = 24 * 1024;
export const APP_ORDER_NO_OWN_APP = 'no_own_app';   // a well-formed change naming none of the member's own apps: nothing changed
const isSlug = (s) => typeof s === 'string' && slugOk(s);
const bad = (code, error) => ({ code, error });
// b: the PUT body; own: the member's own app slugs (lib/demo-app.mjs ownApps). Returns null when b names neither field,
// {code, error} for a malformed or oversized change (the caller answers 400, nothing is saved), else {opened, move,
// changed} holding only the member's own apps: a foreign or deleted slug never reaches appOrder.
export function appOrderChange(b, own) {
  const o = b.appOpened, m = b.appMove;
  if (o === undefined && m === undefined) return null;
  if (JSON.stringify([o ?? null, m ?? null]).length > APP_ORDER_CHANGE_BYTES) return bad('app_order_too_large', `app order change too large · 应用顺序数据过大 (max ${APP_ORDER_CHANGE_BYTES} bytes)`);
  if (o !== undefined && !(Array.isArray(o) && o.every(isSlug))) return bad('app_opened_not_slugs', 'appOpened must be a list of app names · appOpened 须为应用名列表');
  if (o !== undefined && o.length > APP_OPENED_MAX) return bad('app_opened_too_long', `appOpened too long · appOpened 过长 (max ${APP_OPENED_MAX})`);
  if (m !== undefined && !(Array.isArray(m) && m.length === 3 && isSlug(m[0]) && isSlug(m[1]) && Array.isArray(m[2]) && m[2].every(isSlug))) {
    return bad('app_move_malformed', 'appMove must be [app, app, [apps]] · appMove 须为 [应用, 应用, [应用列表]]');
  }
  if (m !== undefined && m[2].length > APP_MOVE_SHOWN_MAX) return bad('app_move_too_long', `appMove list too long · appMove 列表过长 (max ${APP_MOVE_SHOWN_MAX})`);
  const mine = new Set(own);
  const opened = (o || []).filter((s) => mine.has(s));
  const move = m && m[0] !== m[1] && mine.has(m[0]) && mine.has(m[1]) ? [m[0], m[1], m[2].filter((s) => mine.has(s))] : null;
  return { opened, move, changed: opened.length > 0 || !!move };
}
