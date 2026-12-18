// Data tags（数据标签）: ETag and If-None-Match on GET /api/data, docs/adr/0060 phase P5, switch offline.data_etag.
// Tag / 标签 = a short name for the exact bytes an answer carries; equal tags mean equal bytes.
// The tag is the hash of the bytes the route sends: the assembled text of a paged note (lib/page-store.mjs), else the
// file's own bytes. Never a file time: the page store builds one note's text from several files, so a time on the
// skeleton could miss a write. Because the tag is a function of the bytes alone, EVERY write that changes what a
// reader gets changes the tag, whatever route made it (test/data-etag.test.mjs pins the write routes and tries each).
// Auth: web.mjs calls this only after userFor(), so an unauthorised caller gets its 401 before any tag is compared
// and a tag never says whether a path exists.
// The hash itself is web.mjs etagOf (the ONE tag function, shared with sendHtml, R3), passed in.

// A request's If-None-Match names this tag (a list is allowed, as the header allows). Weak comparison, as RFC 9110
// asks for If-None-Match: a proxy that compresses an answer may hand the client `W/"…"` for our `"…"`.
// `*` is the wildcard: it names whatever tag the answer has (RFC 9110 13.1.2). Both callers hold a body when they
// ask, so the answer exists and `*` is a 304; a missing file got its 404 before any tag was made.
// The list is read tag by tag, never cut at commas: a quoted tag may hold a comma, and `"a,*,b"` cut there left a bare
// `*` that read as the wildcard, a false 304 (nightly review 2026-12-18).
const strong = (t) => t.trim().replace(/^W\//, '');
// A header that is not a well-formed list names nothing (a 200, the safe answer): `"old"*` is not a wildcard.
function tagsOf(header) {
  const s = String(header).trim(), out = [], one = /\s*((?:W\/)?"[^"]*"|[^\s,"]+)\s*(?:,|$)/y;
  for (let at = 0; at < s.length; at = one.lastIndex) { one.lastIndex = at; const m = one.exec(s); if (!m) return []; out.push(m[1]); }
  return out;
}
export const noneMatchHas = (header, tag) => !!header && tagsOf(header).some((t) => t === '*' || strong(t) === strong(tag));

// The tagged answer: 304 with no body when the caller already holds these bytes, else 200 with the tag.
// res._paNoneMatch is the request's If-None-Match (GET only; web.mjs handleRequest). The 304 keeps no-store: the
// browser never keeps personal notes in its own cache (web.mjs send); the shell's copy is its own mirror.
export function sendTagged(res, send, { body, tag, type, extra = {} }) {
  if (noneMatchHas(res._paNoneMatch, tag)) {
    res.writeHead(304, { etag: tag, 'cache-control': 'no-store' });
    return res.end();
  }
  return send(res, 200, type, body, { ...extra, etag: tag });
}
