// iPhone fit-width page + Read view + per-device text size · 手机适配宽度、阅读视图、按设备字号
//
// Plan journal-iphone step 2 (rules 2 + 4). Real web.mjs on a throwaway root, the shipped Journal, an
// iPhone viewport with touch (WebKit in CI's iPhone job via PA_E2E_ENGINE) and an iPad viewport as the
// control: at 820px the page scale and every control must be what they were before this step.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { skip, setup, teardown, newContext, openJournal, port } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)

const serverRoot = () => { const pid = execSync(`lsof -nP -iTCP:${port} -sTCP:LISTEN -Fp | head -1`).toString().trim().slice(1);
  return execSync(`lsof -a -p ${pid} -d cwd -Fn | tail -1`).toString().trim().slice(1); };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const IPAD = { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const PAGE_W = 816, MIN_PAGE_W = 700;
// Written on an iPad: a stroke across the page and one at its far right edge (x 0.6 → 0.98).
const IPAD_INK = [{ p: [[0.05, 0.05, 0.5], [0.5, 0.06, 0.5]], c: '#1c1e1d', w: 0.004, t: 'pen' },
  { p: [[0.6, 0.12, 0.5], [0.98, 0.14, 0.5]], c: '#1c1e1d', w: 0.004, t: 'pen' }];
const WORDS = 'In the beginning was the Word and the Word was with God and the Word was God. ';
const HTML = '<div>' + WORDS.repeat(6) + '</div><div>起初有道，道与神同在，道就是神。</div><div><a href="https://example.com/read">a link</a></div>';
let root;
const notePath = (id) => path.join(root, 'workspace', 'data', 'notes', `entry-${id}.json`);
const readNote = (id) => { try { return readNoteJson(notePath(id)); } catch { return null; /* mid-write: read again */ } };

function seed() {
  const d = path.join(root, 'workspace', 'data', 'notes'); fs.mkdirSync(d, { recursive: true });
  const t = Date.now();
  const notes = { ipadInk: { strokes: IPAD_INK, pageHtml: HTML }, plainText: { strokes: [], pageHtml: HTML }, longText: { strokes: [], pageHtml: ('<div>' + WORDS.repeat(4) + '</div>').repeat(30) } };
  for (const [id, pg] of Object.entries(notes)) fs.writeFileSync(notePath(id), JSON.stringify({ v: 2, id, created: t, updated: t, template: 'plain',
    pages: [{ id: 'p' + id, created: t, updated: t, images: [], ...pg }] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: Object.keys(notes).map((id, i) => ({ id, title: id, created: t - i, updated: t - i, preview: '' })) }));
}
const open = async (page, frame, id) => { await frame.evaluate((i) => openEntry(i), id); await page.waitForTimeout(600); };
const touches = (frame, steps) => frame.evaluate(async (ss) => {
  const ink = document.querySelector('.pan-ink');
  for (const [type, id, x, y, prim] of ss) {
    ink.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: id, isPrimary: !!prim, clientX: x, clientY: y, pressure: type === 'pointerup' ? 0 : 0.5, buttons: type === 'pointerup' ? 0 : 1 }));
    await new Promise((r) => requestAnimationFrame(r));
  }
}, steps);
const geom = (frame) => frame.evaluate(() => { const st = document.querySelector('.pan-stage'), pi = document.querySelector('.pan-pageInner'), ink = document.querySelector('.pan-ink');
  const r = ink.getBoundingClientRect(), sr = st.getBoundingClientRect(), b = document.querySelector('.pan-ovfread'), br = b.getBoundingClientRect();
  return { zoom: Number(pi.style.zoom), stageW: sr.width, inkL: r.left, inkR: r.right, stageL: sr.left, stageR: sr.right,
    sideScroll: st.scrollWidth - st.clientWidth, readBtn: getComputedStyle(b).display !== 'none', readW: br.width, readH: br.height }; });
const SAVE_BUDGET_MS = 15000;
async function until(fn) { const end = Date.now() + SAVE_BUDGET_MS; let v; while (!(v = fn()) && Date.now() < end) await new Promise((r) => setTimeout(r, 100)); return v; }

before(async () => { await setup({ slugs: ['notes'] }); if (!skip) { root = serverRoot(); seed(); } });
after(teardown);

// FIRST: tips are stored on the account, and any later press dismisses the one on screen for good.
test('iPhone: Read view has its one-time bilingual tip, 中文 first, and it shows', { skip }, async () => {
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  let frame = await openJournal(page, { touch: true });
  await open(page, frame, 'ipadInk');
  let shown = false;
  for (let i = 0; i < 12 && !shown; i++) {   // one try per tip ahead of it in the queue (+1 for the text-colour tip, v5.60.5), plus reloads
    await frame.evaluate(() => PATips.check()); await page.waitForTimeout(400);
    const cur = await frame.evaluate(() => PATips.current());
    if (cur === 'note-read-view') { shown = true; break; }
    if (cur) await frame.evaluate(() => document.querySelector('.pat-x').click());
    else { await frame.evaluate(() => location.reload()).catch(() => { /* the frame navigated away mid-call */ });
      await page.waitForTimeout(1500); frame = page.frames().find((f) => f.url().includes('/app/owner/notes/'));
      await frame.waitForFunction(() => window.PATips && window.PANote && document.querySelector('.pan-readbtn'));
      await open(page, frame, 'ipadInk'); }
    await page.waitForTimeout(600);
  }
  assert.ok(shown, 'the Read view tip shows on the phone');
  const text = await frame.evaluate(() => document.querySelector('.pat-tip, [class*=pat-]') && PATips.registered().find((r) => r.id === 'note-read-view').text);
  assert.match(text, /^阅读视图/, 'Chinese first'); assert.match(text, / · Read view/, 'then English');
  await ctx.close();
});

test('iPhone: an iPad ink note fits the screen width — every stroke shows, no sideways cut-off', { skip }, async () => {
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  const frame = await openJournal(page, { touch: true });
  await open(page, frame, 'ipadInk');
  const g = await geom(frame);
  assert.ok(Math.abs(g.zoom - g.stageW / PAGE_W) < 0.01, `the page fits the width: zoom ${g.zoom} = ${g.stageW}/${PAGE_W}`);
  assert.ok(g.zoom < MIN_PAGE_W / PAGE_W, 'below the old 700px floor (phone only)');
  assert.ok(g.inkL >= g.stageL - 1 && g.inkR <= g.stageR + 1, `the whole page (x 0→1, the 0.98 stroke too) is on screen (${g.inkL}-${g.inkR} in ${g.stageL}-${g.stageR})`);
  assert.ok(g.sideScroll <= 1, `no sideways scroll (${g.sideScroll}px)`);
  // A text-only page keeps the reflowed text it had (the floor stays there: nothing on it is placed against the page).
  await open(page, frame, 'plainText');
  const t = await geom(frame);
  assert.ok(Math.abs(t.zoom - MIN_PAGE_W / PAGE_W) < 0.01, `a page with no ink keeps its old scale (${t.zoom})`);
  await ctx.close();
});

test('iPhone: editing on the phone leaves the stored ink coordinates unchanged', { skip }, async () => {
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  const frame = await openJournal(page, { touch: true });
  await open(page, frame, 'ipadInk');
  // In the Journal a phone keeps the finger for turning pages until the pen toggle is on (owner iPhone report 2026-12-09).
  const pressed = () => frame.locator('.pan-fingerbtn').getAttribute('aria-pressed');
  if ((await pressed()) !== 'true') await frame.evaluate(() => document.querySelector('.pan-fingerbtn').click());   // the toolbar may be folded away on this note; the tap's handler is what matters
  assert.equal(await pressed(), 'true', 'finger ink is on');
  const before = JSON.stringify(readNote('ipadInk').pages[0].strokes);
  // One finger at the middle of the screen → page x ≈ 0.5 in page units, whatever the scale.
  const g = await geom(frame); const x0 = g.stageL + g.stageW * 0.4, x1 = g.stageL + g.stageW * 0.6;
  await touches(frame, [['pointerdown', 81, x0, 500, true], ['pointermove', 81, (x0 + x1) / 2, 510], ['pointermove', 81, x1, 520], ['pointerup', 81, x1, 520]]);
  const saved = await until(() => { const n = readNote('ipadInk'); return n && n.pages[0].strokes.length === 3 ? n : null; });
  assert.ok(saved, 'the phone stroke saved');
  const strokes = saved.pages[0].strokes;
  const noId = (k, v) => (k === 'id' ? undefined : v);   // an old stroke gains its content id on save (docs/adr/0057); its ink is unchanged
  assert.equal(JSON.stringify(strokes.slice(0, 2), noId), before, 'the iPad strokes are byte-for-byte unchanged (ids aside)');
  const xs = strokes[2].p.map((p) => p[0]);
  assert.ok(Math.min(...xs) > 0.35 && Math.max(...xs) < 0.65, `the new stroke is in 816px page units (x ${Math.min(...xs)}–${Math.max(...xs)})`);
  await ctx.close();
});

test('iPhone: Read view — reflowed text ≥18px, ink hidden and labelled; A+ is per device, never in the note', { skip }, async () => {
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  let frame = await openJournal(page, { touch: true });
  await open(page, frame, 'ipadInk');
  const g = await geom(frame);
  await frame.locator('.pan-hmore').click();
  const m = await geom(frame);
  assert.ok(m.readBtn && m.readH >= 44, `Read view heads the phone ⋯ menu, 44px tall (${m.readW}x${m.readH})`);
  const reg = await frame.evaluate(() => (window.PATips ? PATips.registered() : []).find((r) => r.id === 'note-read-view'));
  assert.ok(reg, 'its first-use tip is registered'); assert.match(reg.text, /^[一-鿿]/, 'Chinese first'); assert.match(reg.text, / · [A-Z]/, 'then English');
  const fileBefore = fs.readFileSync(notePath('ipadInk'), 'utf8');
  await frame.locator('.pan-ovfread').click();
  const rv = () => frame.evaluate(() => { const v = document.querySelector('.pnp-read'), b = v.querySelector('.pnp-rbody'), p = b.querySelector('div');
    return { shown: !v.hidden && v.getBoundingClientRect().width > 0, title: v.querySelector('.pnp-rtitle').textContent, inkNote: !v.querySelector('.pnp-rnote').hidden,
      font: parseFloat(getComputedStyle(p).fontSize), lines: p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight),
      wrap: b.scrollWidth <= b.clientWidth + 1, text: b.textContent, width: v.getBoundingClientRect().width,
      editable: !!b.querySelector('[contenteditable]') }; });
  let s = await rv();
  assert.ok(s.shown, 'Read view opens'); assert.match(s.title, /^阅读视图/, 'clearly labelled, 中文 first');
  assert.ok(s.inkNote, 'it says the ink is hidden, not deleted');
  assert.ok(s.font >= 18, `text is at least 18px (${s.font})`);
  assert.ok(s.wrap && s.lines > 3, `the text wraps to the phone width (${s.lines.toFixed(1)} lines, no sideways scroll)`);
  assert.ok(s.text.includes('In the beginning') && s.text.includes('起初有道'), 'the page text is all there');
  assert.ok(!s.editable, 'read only');
  // The pad under it is inert, and editing keys never reach it (a hardware keyboard on a phone).
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-stage').inert), true, 'the page under Read view is inert');
  for (const k of ['Delete', 'Backspace', 'Meta+z', 'x']) await page.keyboard.press(k);
  await frame.locator('.pnp-rmore').focus(); await page.keyboard.press('Enter');
  s = await rv(); assert.equal(s.font, 20, 'A+ grows the text (Enter on it works: its own keys pass)');
  await page.waitForFunction(() => localStorage.getItem('pa_notereadsize') === '20', null, { timeout: 5000 });
  await page.waitForTimeout(1500);                         // a save, had one been triggered, would be on disk now
  assert.equal(fs.readFileSync(notePath('ipadInk'), 'utf8'), fileBefore, 'A+ changed nothing in the saved note');
  // A link goes through the pad's own opener (here spied at its first hop), not the browser's default.
  await frame.evaluate(() => { window.__opened = []; const P = window.PASummaryRefs || (window.PASummaryRefs = { parseLink: () => null });
    const o = P.open; P.open = (raw) => { window.__opened.push(raw); return true; }; window.__restore = () => { P.open = o; }; });
  await frame.locator('.pnp-rbody a').click();
  assert.deepEqual(await frame.evaluate(() => window.__opened), ['https://example.com/read'], 'the link is routed through the pad');
  assert.equal(await frame.evaluate(() => document.querySelector('.pnp-read').hidden), true, 'and the view closed for it');
  await frame.evaluate(() => window.__restore());
  await frame.locator('.pan-hmore').click(); await frame.locator('.pan-ovfread').click();
  await frame.locator('.pnp-rclose').click();
  assert.equal(await frame.evaluate(() => document.querySelector('.pnp-read').hidden), true, 'closes');
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-stage').inert), false, 'and gives the page back');
  // The size is this device's: a fresh load gets it back from the shell.
  await page.reload(); frame = await openJournal(page, { touch: true });
  await open(page, frame, 'ipadInk');
  await frame.locator('.pan-hmore').click(); await frame.locator('.pan-ovfread').click();
  s = await rv(); assert.equal(s.font, 20, 'the device keeps its size');
  await frame.locator('.pnp-rless').click();
  s = await rv(); assert.equal(s.font, 18, 'A− back to 18px');
  assert.equal(await frame.evaluate(() => document.querySelector('.pnp-rless').disabled), true, 'A− stops at 18px: never under');
  await ctx.close();
});

// Nightly review 2026-11-27: the key guard held EVERY key, so a hardware keyboard could not scroll a long note.
test('iPhone: Read view scrolls from the keyboard (arrows, Page Down, End, Space) and the note stays unchanged', { skip }, async () => {
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  const frame = await openJournal(page, { touch: true });
  await open(page, frame, 'longText');
  const fileBefore = fs.readFileSync(notePath('longText'), 'utf8');
  await frame.locator('.pan-hmore').click(); await frame.locator('.pan-ovfread').click();
  const top = () => frame.evaluate(() => document.querySelector('.pnp-rbody').scrollTop);
  assert.ok(await frame.evaluate(() => { const b = document.querySelector('.pnp-rbody'); return b.scrollHeight > b.clientHeight * 2; }), 'CONTROL: the note is long');
  await page.keyboard.press('ArrowDown'); await page.waitForTimeout(300);
  const a = await top(); assert.ok(a > 0, `ArrowDown scrolls (${a})`);
  await page.keyboard.press('PageDown'); await page.waitForTimeout(300);
  const b = await top(); assert.ok(b > a, `Page Down scrolls further (${b})`);
  await page.keyboard.press('Space'); await page.waitForTimeout(300);
  const c = await top(); assert.ok(c > b, `Space scrolls further (${c})`);
  await page.keyboard.press('End'); await page.waitForTimeout(300);
  assert.ok(await top() > c, 'End goes to the bottom');
  await page.keyboard.press('Home'); await page.waitForTimeout(300);
  assert.equal(await top(), 0, 'Home goes back to the top');
  await page.waitForTimeout(1500);
  assert.equal(fs.readFileSync(notePath('longText'), 'utf8'), fileBefore, 'scroll keys never edit the note');
  await ctx.close();
});

test('iPad 820: the page scale is the old one and the Read view button is hidden', { skip }, async () => {
  const ctx = await newContext(IPAD); const page = await ctx.newPage();
  const frame = await openJournal(page);
  await open(page, frame, 'ipadInk');
  const g = await geom(frame);
  assert.ok(!g.readBtn, 'no Read view entry off a phone');
  assert.equal(await frame.evaluate(() => getComputedStyle(document.querySelector('.pan-readbtn')).display), 'none', 'nor a header button');
  const want = Math.max(MIN_PAGE_W / PAGE_W, g.stageW / PAGE_W);
  assert.ok(Math.abs(g.zoom - want) < 1e-3, `zoom is max(700, width)/816 as before (${g.zoom} vs ${want})`);
  assert.equal(await frame.evaluate(() => document.querySelector('.pnp-read').hidden), true, 'Read view stays closed');
  await ctx.close();
});

test('coarse 650px (phone mode, but the header ⋯ is not a menu): Read view is a header button', { skip }, async () => {
  const ctx = await newContext({ ...PHONE, viewport: { width: 650, height: 900 } }); const page = await ctx.newPage();
  const frame = await openJournal(page, { touch: true });
  await open(page, frame, 'ipadInk');
  const b = await frame.evaluate(() => { const e = document.querySelector('.pan-top .pan-readbtn'), r = e.getBoundingClientRect();
    return { shown: getComputedStyle(e).display !== 'none', w: r.width, h: r.height, inView: r.right <= innerWidth }; });
  assert.ok(b.shown && b.inView && b.w >= 44, `the header Read button shows (${b.w}x${b.h})`);
  await frame.locator('.pan-top .pan-readbtn').click();
  assert.equal(await frame.evaluate(() => document.querySelector('.pnp-read').hidden), false, 'and opens Read view');
  await ctx.close();
});
