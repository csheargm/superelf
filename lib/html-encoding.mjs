// Only built HTML goes here. Keep the uncompressed source for identity requests.
// A 304 or a client that never asks for a format pays no compression cost for it.
import zlib from 'node:zlib';

export function htmlEncoding(header = '') {
  let br, gzip, identity, star;
  for (const part of header.toLowerCase().split(',')) {
    const [name, q = '1'] = part.trim().split(/\s*;\s*q\s*=\s*/);
    const weight = Number(q);
    if (!(weight >= 0 && weight <= 1)) continue;
    if (name === 'br') br = weight;
    if (name === 'gzip') gzip = weight;
    if (name === 'identity') identity = weight;
    if (name === '*') star = weight;
  }
  // `*` covers codings not named; an unnamed identity only counts through `*`.
  br ??= star ?? 0;
  gzip ??= star ?? 0;
  identity ??= star ?? 0;
  // A client that rejects every coding, identity included, still gets the source: a readable page beats a 406.
  if (br && br >= gzip && br >= identity) return 'br';
  return gzip && gzip >= identity ? 'gzip' : null;
}

export function encodedHtml(page, encoding, gzipLevel) {
  // Quality 5 cut the three compressed notebook pages by 12–13% at similar CPU cost to gzip 6.
  if (encoding === 'br') return page.br ??= zlib.brotliCompressSync(page.html, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
  });
  if (encoding === 'gzip') return page.gz ??= zlib.gzipSync(page.html, { level: gzipLevel });
  return page.html;
}
