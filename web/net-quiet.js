// PANet — the ONE place that decides "a network failure is quiet"（网络失败不弹红色提示）.
// Owner, iPhone 2026-12-16, network off: a red notice stayed on over a note that opened fine, Settings could not
// save, and a note not on the device showed the same failure twice. Google Keep shows no error at all offline.
// Rule: a failure whose cause is the network (the shell said offline, the node could not be reached, or a read ran
// past its time limit) puts NO red notice on screen. The shell's small 离线 Offline pill (web/offline-client.js) is
// the one sign; a refusal the node really gave (signed out, a server error, too large, a save conflict, a full
// device) still shows. Writes stay blocked where they were: this decides only what is SAID, never what is saved.
// web.mjs puts this file on every app page ahead of the app's first script (PA_NET_MARKER); test/net-quiet.test.mjs
// runs it in Node, and its scan fails the build when an app shows a reply's error on a red surface without it.
//   PANet.isNetFail(reply)   → true for {ok:false, code:'offline'|'network'|'timeout'} (a LOAD outcome too)
//   PANet.quiet(reply)      → isNetFail, except a 'timeout' is quiet only while offline() (the pill is shown): a slow
//                            but reachable node is a real fault the user is told about (review 2026-12-16, item 7)
//   PANet.report(reply, show)→ calls show() and returns true, unless quiet(reply) (then false)
//   PANet.offline()          → the shell's last word on the network ({pa:'net'} / the prefs push), else the browser's
//   PANet.onBack(fn)         → fn() each time the network comes back; returns a function that stops it
// `var`, kept if present: one instance even if the marker appears twice.
var PANet = PANet || (function () {
  'use strict';
  // The codes the shell's broker answers for a network cause (web/index.html relayNetFail, web/offline-client.js
  // refuse and read, web/cache-first.js CF_TIMEOUT_CODE, app-prefs and the apps' own read and save time limits).
  const NET_CODES = Object.freeze(['offline', 'network', 'timeout']);
  // The calm in-page line for a note this device does not hold yet (PANote's curtain): grey, never red. 中文 first.
  const TXT = Object.freeze({
    notHere: '这则笔记还不在本设备上 · This note is not on this device yet',
    whenOnline: '联网后会自动打开 · It opens by itself when you are online',
    // A read that ran past its time limit while the shell still says online: the node is slow, not gone (review item 1).
    slow: '服务器响应慢 · The server is slow to answer',
    retrying: '稍后会自动再试 · It tries again by itself',
    // A write on a chapter (or note) whose saved notes could not be read for a network cause: refused, said calmly.
    writeLater: '本章笔记还不在本设备上，联网后可写 · This chapter\'s notes are not on this device yet; you can write once online',
  });
  // The calm curtain's own retry while online (web/note-ui.inline.html): a 'timeout' never flips the shell offline, so
  // onBack never fires for it. 15 s x 8 GUESSED: a slow link usually recovers within two minutes; after that Retry stays.
  const RETRY_MS = 15000, RETRY_MAX = 8;
  let off = typeof navigator !== 'undefined' && navigator.onLine === false;
  const backs = new Set();
  const isNetFail = (r) => !!r && typeof r === 'object' && r.ok !== true && NET_CODES.includes(String(r.code || ''));
  // A timeout is quiet only while the pill is on screen; otherwise nothing at all would tell the user (review item 7).
  const quiet = (r) => isNetFail(r) && (String(r.code) !== 'timeout' || off);
  function report(r, show) {
    // Silent on purpose: the shell's Offline pill already tells the user, and the failed read or write is retried
    // (the queue drains, PANote's curtain retries on onBack). A red line here is what the owner asked us to remove.
    if (quiet(r)) return false;
    if (typeof show === 'function') show();
    return true;
  }
  function set(o) {
    const was = off; off = !!o;
    // Each callback in its own task: one that throws is reported by the browser and never stops the others.
    if (was && !off) for (const f of [...backs]) setTimeout(f, 0);
  }
  function onBack(fn) { backs.add(fn); return () => backs.delete(fn); }
  if (typeof addEventListener === 'function') {
    addEventListener('message', (e) => {
      const m = e && e.data;
      if (!m || (typeof parent !== 'undefined' && e.source !== parent)) return;   // only the shell knows the node's state
      if ((m.pa === 'net' || m.pa === 'prefs') && typeof m.offline === 'boolean') set(m.offline);
    });
    addEventListener('offline', () => set(true));
  }
  return { isNetFail, quiet, report, offline: () => off, onBack, TXT, NET_CODES, RETRY_MS, RETRY_MAX, _set: set };
})();
