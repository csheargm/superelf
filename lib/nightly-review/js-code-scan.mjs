// 代码与文字分开 · Splits JavaScript text into code and the rest, for the named-test-edit check (docs/adr/0058).
// codeOf(text, lits) → the code with comments blanked, every string and template emptied ('' "" ``), and regexes
// replaced by /r/; a template's ${ } code stays visible as ( code ) right after its ``. lits (out): one
// { at, text } per string or template, `at` its index in the result. null when the text cannot be split exactly
// (a string, comment, template or regex left open, a text over the cap): the caller fails closed.
// Known limits: whether `/` starts a regex is read from the code before it (the usual rule: after an operator, a
// bracket or a keyword); a guess the other way leaves a quote or bracket unbalanced, which mostly ends in null.

const MAX_CHARS = 400_000;   // guessed: above any test file in the repo (largest ~60 KB); bigger fails closed
const REGEX_AFTER = /(?:^|\.\.\.|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|in|of|delete|void|throw|new|else|do|yield|await))\s*$/;

export function codeOf(text, lits = []) {
  if (text.length > MAX_CHARS) return null;
  const r = scan(text, 0, lits, '', false);
  return r && r.end === text.length ? r.out : null;
}

// Scans from i; inside a ${ } (inner) it stops at the } that closes it. Returns { out, end } or null.
function scan(t, i, lits, base, inner) {
  let out = '', depth = 0;
  while (i < t.length) {
    const c = t[i], two = t.slice(i, i + 2);
    if (inner && c === '}' && depth === 0) return { out, end: i };
    if (two === '//') { const e = t.indexOf('\n', i); i = e < 0 ? t.length : e; out += ' '; continue; }
    if (two === '/*') { const e = t.indexOf('*/', i + 2); if (e < 0) return null; i = e + 2; out += ' '; continue; }
    if (c === "'" || c === '"') {
      const e = quoteEnd(t, i, c); if (e < 0) return null;
      lits.push({ at: base.length + out.length, text: t.slice(i + 1, e) }); out += c + c; i = e + 1; continue;
    }
    if (c === '`') { const r = template(t, i, lits, base + out); if (!r) return null; out += r.out; i = r.end; continue; }
    if (c === '/' && REGEX_AFTER.test(out.slice(-40))) {   // its text is a lit too: a frozen condition holds it (round 24)
      const e = regexEnd(t, i); if (e < 0) return null;
      lits.push({ at: base.length + out.length, text: t.slice(i, e + 1) }); out += '/r/'; i = e + 1; continue;
    }
    if (c === '{') depth++; else if (c === '}') depth--;
    out += c; i++;
  }
  return inner ? null : { out, end: i };
}

// The code with each string that stands where a module specifier goes (after from / import, first in import( or
// require() put back: what an import scan should read, never a fixture's text (GPT review round 4). null as codeOf.
const SPEC_PLACE = /(?:\b(?:from|import)\s*|\b(?:import|require)\s*\(\s*)$/;
export function codeWithSpecs(text) {
  const lits = [], code = codeOf(text, lits);
  if (code === null) return null;
  let out = '', at = 0;
  for (const l of lits) {
    if (l.at < at || !SPEC_PLACE.test(code.slice(at, l.at))) continue;
    out += code.slice(at, l.at + 1) + l.text; at = l.at + 1;
  }
  return out + code.slice(at);
}

function quoteEnd(t, i, q) {
  for (let e = i + 1; e < t.length; e++) { if (t[e] === '\\') { e++; continue; } if (t[e] === q) return e; if (t[e] === '\n') return -1; }
  return -1;
}

// A template: `` for its text, then ( code ) for each ${ }. Its raw text (interpolations included) is the lit.
function template(t, i, lits, base) {
  const lit = { at: base.length, text: '' };
  lits.push(lit);
  let out = '``';
  for (let e = i + 1; e < t.length; e++) {
    if (t[e] === '\\') { e++; continue; }
    if (t[e] === '`') { lit.text = t.slice(i + 1, e); return { out, end: e + 1 }; }
    if (t[e] === '$' && t[e + 1] === '{') {
      const r = scan(t, e + 2, lits, base + out + ' (', true);
      if (!r) return null;
      out += ` (${r.out}) `; e = r.end;
    }
  }
  return null;
}

function regexEnd(t, i) {
  let cls = false;
  for (let e = i + 1; e < t.length; e++) {
    const c = t[e];
    if (c === '\\') { e++; continue; }
    if (c === '\n') return -1;
    if (c === '[') cls = true; else if (c === ']') cls = false; else if (c === '/' && !cls) { while (/[a-z]/.test(t[e + 1] || '')) e++; return e; }
  }
  return -1;
}
