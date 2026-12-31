// Pieces of the ONE app-page assembly (buildAppHtml in web.mjs).
// TODO(R4 seam): PA_COMPONENTS, the markers and buildAppHtml itself move here from web.mjs.

export const PAGE_TOO_LARGE = 'Preview too large';

// Replace every copy of `marker` with `text`, refusing BEFORE the big string is built when the page would pass
// `limit` (in characters). `text` may be a function, read only when the marker is present. Every expansion step of
// the assembly goes through here: the size check once covered the components alone, so a draft that repeated a
// later marker grew past the limit in memory (nightly review 2026-12-31). An installed app passes no limit.
export function expandMarker(html, marker, text, limit = Infinity) {
  const count = html.split(marker).length - 1;
  if (!count) return html;
  const value = typeof text === 'function' ? text() : text;
  if (html.length + count * (value.length - marker.length) > limit) throw new Error(PAGE_TOO_LARGE);
  return html.split(marker).join(value);
}
