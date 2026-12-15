// The service worker (web/sw.js) run in a tiny harness: a fake `self`, an in-memory CacheStorage and a
// network the test switches off or slows down. Shared by test/offline-sw.test.mjs and test/cache-first-sw.test.mjs (R3).
// `stores` passed in again = the same device after the worker stopped and started (its memory gone, its caches kept).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';

export const SW_SRC = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
export const ORIGIN = 'https://node.test';
export const html = (s, status = 200) => new Response(s, { status, headers: { 'content-type': 'text/html; charset=utf-8', vary: 'accept-encoding' } });
export const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

// The worker as the browser would run it: listeners, caches, fetch. `net` answers a request or
// throws (offline); every call is logged so a test can prove what never reached the network.
export function swHarness({ stores = new Map() } = {}) {
  const log = { net: [], claimed: 0, skipped: 0 }, listeners = {};
  const state = { online: true, routes: {}, full: false, broken: false };   // broken: CacheStorage cannot be opened at all   // full: the device refuses every cache write (quota)
  // A route may answer later (a Promise): a slow or hung node. An init.signal is honoured as the browser does:
  // its abort rejects the fetch and is logged (no request left running).
  const fetchFn = async (req, init) => {
    const url = typeof req === 'string' ? req : req.url;
    log.net.push(url);
    if (!state.online) throw new TypeError('Load failed');
    const r = state.routes[new URL(url).pathname];
    const answer = Promise.resolve(r ? r(url) : new Response('not found', { status: 404 }));
    const sig = init && init.signal;
    if (!sig) return answer;
    return Promise.race([answer, new Promise((_, rej) => sig.addEventListener('abort', () => { (log.aborted ||= []).push(url); rej(new DOMException('aborted', 'AbortError')); }, { once: true }))]);
  };
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async (n) => stores.delete(n),
    open: async (n) => {
      if (state.broken) throw new Error('storage broken');
      if (!stores.has(n)) stores.set(n, new Map());
      const m = stores.get(n);
      return {
        match: async (k) => { const r = m.get(typeof k === 'string' ? k : k.url); return r ? r.clone() : undefined; },
        put: async (k, res) => { if (state.full) throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' }); m.set(typeof k === 'string' ? k : k.url, res); },
        keys: async () => [...m.keys()].map((url) => new Request(url)),
        delete: async (k) => m.delete(typeof k === 'string' ? k : k.url),
        addAll: async (urls) => { for (const u of urls) { const res = await fetchFn(ORIGIN + u); if (!res.ok) throw new TypeError('addAll: ' + u); m.set(ORIGIN + u, res); } },
      };
    },
  };
  const self = { addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); }, location: { origin: ORIGIN },
    clients: { claim: async () => { log.claimed++; } }, skipWaiting: async () => { log.skipped++; } };
  // eslint-disable-next-line no-new-func
  new Function('self', 'caches', 'fetch', 'Response', 'Request', 'URL', SW_SRC)(self, caches, fetchFn, Response, Request, URL);
  const request = async (p, init) => {
    let out; const e = { request: new Request(ORIGIN + p, init), respondWith: (x) => { out = x; } };
    for (const fn of listeners.fetch) fn(e);
    return out === undefined ? undefined : out;   // undefined: the worker left it to the browser
  };
  const message = async (data, source = { posted: [] }) => {
    const waits = [];
    for (const fn of listeners.message) fn({ data, source: { postMessage: (m) => source.posted.push(m) }, waitUntil: (p) => waits.push(p) });
    await Promise.all(waits); return source.posted;
  };
  const activate = async () => { const waits = []; for (const fn of listeners.activate) fn({ waitUntil: (p) => waits.push(p) }); await Promise.all(waits); };
  const cached = (name, p) => (stores.get(name) || new Map()).get(ORIGIN + p);
  return { state, log, request, message, activate, cached, names: () => [...stores.keys()], listeners, stores };
}
export const shellRoutes = { '/': () => html('<!doctype html><title>shell</title>'), '/manifest.webmanifest': () => json({ start_url: '/' }),
  '/app/u1/bible/': () => html('<!doctype html><title>bible</title>'), '/api/bible': (u) => json({ chapter: new URL(u).searchParams.get('chapter'), verses: [1] }),
  '/api/apps': () => json([{ name: 'bible' }]) };

