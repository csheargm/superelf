// 应用顺序 · The node's half of web/app-order.js: the SAME file the shell inlines, evaluated here (R3, the
// lib/reply-clean.mjs pattern), so PUT /api/profile {appOpened} moves an opened app exactly as the shell shows it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { slugOk } from './webutil.mjs';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'app-order.js');
const NAMES = ['mruOrder', 'applyOpened', 'applyMove', 'shownOrder', 'shelfShown', 'makeAppOpened', 'APP_OPENED_KEY', 'APP_OPENED_MAX', 'APP_FRESH_MAX'];
// eslint-disable-next-line no-new-func
const api = new Function(`${fs.readFileSync(SRC, 'utf8')}\nreturn { ${NAMES.join(', ')} };`)();
for (const n of NAMES) if (api[n] === undefined) throw new Error(`web/app-order.js no longer defines ${n}`);
export const { mruOrder, applyOpened, applyMove, shownOrder, shelfShown, makeAppOpened, APP_OPENED_KEY, APP_OPENED_MAX, APP_FRESH_MAX } = api;

// ── PUT /api/profile {appOrder, appOpened, appMove, appFresh}: checked and applied here, called by web.mjs ──
export const APP_ORDER_MAX = 200;   // the cap main always had on a whole {appOrder} list; the stored order is own apps only
if (APP_FRESH_MAX !== APP_ORDER_MAX) throw new Error('web/app-order.js APP_FRESH_MAX must equal APP_ORDER_MAX');
export const APP_ORDER_NO_OWN_APP = 'no_own_app';   // a well-formed change naming none of the member's own apps: nothing changed
const isSlug = (s) => typeof s === 'string' && slugOk(s);
const isSlugList = (v) => Array.isArray(v) && v.every(isSlug);
const bad = (code, error) => ({ code, error });
// b: the parsed PUT body, an object (web.mjs answers 400 to any other). Returns null when b names none of the three fields,
// {code, error} for a malformed or oversized one (the caller answers 400, nothing is saved), else {whole, opened, move} as
// sent. Untrusted input: only cheap checks (Array.isArray, typeof, the slug pattern, fixed lengths) and then the caps,
// never a walk or JSON.stringify of it; anything thrown inside is a 400 as well (R5 b: the caller shows it), never a 500.
export function appOrderChange(b) {
  try { return checkChange(b); } catch { return bad('app_order_malformed', 'app order change unreadable · 应用顺序数据无法读取'); }
}
function checkChange(b) {
  const w = b.appOrder, o = b.appOpened, m = b.appMove, f = b.appFresh;
  if (w === undefined && o === undefined && m === undefined && f === undefined) return null;
  if (w !== undefined && !isSlugList(w)) return bad('app_order_not_slugs', 'appOrder must be a list of app names · appOrder 须为应用名列表');
  if (o !== undefined && !isSlugList(o)) return bad('app_opened_not_slugs', 'appOpened must be a list of app names · appOpened 须为应用名列表');
  if (m !== undefined && !(Array.isArray(m) && m.length === 2 && isSlug(m[0]) && isSlug(m[1]))) {
    return bad('app_move_malformed', 'appMove must be [app, app] · appMove 须为 [应用, 应用]');
  }
  if (w !== undefined && w.length > APP_ORDER_MAX) return bad('app_order_too_long', `appOrder too long · appOrder 过长 (max ${APP_ORDER_MAX})`);
  if (f !== undefined && !isSlugList(f)) return bad('app_fresh_not_slugs', 'appFresh must be a list of app names · appFresh 须为应用名列表');
  if (f !== undefined && f.length > APP_FRESH_MAX) return bad('app_fresh_too_long', `appFresh too long · appFresh 过长 (max ${APP_FRESH_MAX})`);
  if (o !== undefined && o.length > APP_OPENED_MAX) return bad('app_opened_too_long', `appOpened too long · appOpened 过长 (max ${APP_OPENED_MAX})`);
  return { whole: w, opened: o || [], move: m || null, fresh: f || [] };
}
// The ONE normalising step of every appOrder write through PUT /api/profile. stored: the profile's appOrder (anything);
// ch: appOrderChange's result; own: the member's own app slugs in the node's listing order (lib/demo-app.mjs ownApps).
// A move applies to the order the device showed (web/app-order.js shownOrder: its fresh apps the node has not ordered
// first, the order, then the other own apps in listing order) and puts a directly before b; fresh is used by a move only.
// The order returned holds own apps only, each once, so it is never longer than own. changed: false when the change named
// none of the member's own apps.
export function nextAppOrder(stored, ch, own) {
  const mine = new Set(own), clean = (l) => [...new Set(Array.isArray(l) ? l : [])].filter((s) => mine.has(s));
  const [a, b] = ch.move || [];
  const moves = !!ch.move && a !== b && mine.has(a) && mine.has(b);
  let order = applyOpened(clean(ch.whole !== undefined ? ch.whole : stored), ch.opened);
  if (moves) order = applyMove(shownOrder(order, own, ch.fresh), ch.move);
  return { order: clean(order), changed: ch.whole !== undefined || ch.opened.some((s) => mine.has(s)) || moves };
}
