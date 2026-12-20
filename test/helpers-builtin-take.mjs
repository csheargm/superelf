// 换成最新内置版 · Use the latest built-in version: the user's edit of a built-in page that FIXED its small text (review B1),
// shared by test/builtin-take-real-pages.test.mjs and test/builtin-take-e2e.test.mjs (R3).
import { LABEL_MIN_PX } from '../lib/app-phone-check.mjs';

// Every font-size under the label minimum raised to it: the page no longer trips 'text under 12px'.
export const fixSmallText = (html) => html.replace(/font-size\s*:\s*(\d+(?:\.\d+)?)px/gi,
  (m, v) => (Number(v) < LABEL_MIN_PX ? `font-size:${LABEL_MIN_PX}px` : m));
