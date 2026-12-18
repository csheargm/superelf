/* ══ PA_COPY_PAGE_BEGIN ══ */
// Copy page（冲突副本页）, docs/adr/0065 — when one page's typed text was changed on two devices, the node keeps ONE
// text on the page and the other on a new page right after it, headed OFF_CONFLICT_TITLE (web/offline-merge.js, the
// ONE title). No question, no answer state, no new tombstone kind: the user deletes the page they do not want, with
// the ordinary page delete (psMerge's base). Ink and photos still merge item by item (web/ink-merge.js).
// Pure. Evaluated on the node only, after ink-merge.js and offline-merge.js (lib/page-store.mjs): the node is the one
// place two copies of a page are merged, so every device reads the same result.
//
// THE COPY PAGE: id 'cc'+hash(source id)+'.'+hash(source id|lost text) — the same conflict gives the same page on any
// node run, a repeat is a no-op, and every copy of one source shares the prefix. An id already held by another page
// (that copy edited since, or a page the sender sends) gives the next alternate id, never a skipped copy (review r1 B1).
// It carries the lost text's version and history (so a later edit on top of it is an edit of the copy), and the page
// that stayed takes the lost version into its history (web/ink-merge.js imMergeText): the same version sent again is
// older than the page, so a deleted copy never comes back from a device that only drew ink or a retried save.
// A device still on the lost text (it has not read the page since) keeps typing on its page; its history holds the lost
// version as an ancestor and the page holds it as SETTLED, so its save goes onto THAT copy (cpHome). A settled mark is
// never an ancestor: a device that typed on the page that stayed carries the mark only, so it is never read as an edit
// of the copy (fuzz seed 39927602, 4 devices; review r2 B3).
// SHAPE: exactly the fields PANote keeps, in its order (note-ui sanitize: id, created, updated, strokes, pageHtml,
// images, hv, hh). A device that opens the note and saves it untouched sends the copy back byte for byte, so the
// ordinary page delete (psMerge: "untouched here, gone on the node") holds; an extra field PANote drops would make
// every device's copy look edited and bring a deleted copy back (seen in test/copy-page-e2e.test.mjs).
const CP_ID_RE=/^cc[0-9a-z]+\.[0-9a-z]+$/;
// How deep a copy of a copy of a copy is followed in ONE merge. GUESSED: each level needs a new concurrent edit of the
// level above, so 3 is far past a real case; past it the copy is still made, just not routed further this merge.
const CP_DEPTH_MAX=3;
// Alternate ids tried when a copy id is taken. GUESSED: each needs another page already on that exact id; past it the
// copy is still made, on the last id tried (psMerge then merges it with the page there, never drops it).
const CP_ALT_MAX=8;
const cpIsCopyId=(id)=>typeof id==='string'&&CP_ID_RE.test(id);
const cpPrefix=(src)=>'cc'+imHash(String(src))+'.';
const cpCopyId=(src,text)=>cpPrefix(src)+imHash(String(src)+'|'+String(text));
const cpHead=()=>'<div><b>'+OFF_CONFLICT_TITLE+'</b></div>';
// The text a copy page shows: the title once (a copy of a copy already starts with it; review r1 B5).
const cpTitled=(t)=>{ const s=typeof t==='string'?t:''; return s.startsWith(cpHead())?s:cpHead()+s; };
const cpHist=(p)=>Array.isArray(p&&p[IM_HH])?p[IM_HH]:[];
const cpChain=(p)=>new Set(imAncOf(p||{}).concat([imHvOf(p||{})]));   // ancestors and itself: never a settled mark
// The page made for a lost text: text only (the ink and photos stay on the source), stamped with the source's time.
function cpMakeCopy(src,lost,id){
  const t=Number(src.updated)||Number(src.created)||1;
  return {id,created:t,updated:t,strokes:[],pageHtml:cpTitled(lost.pageHtml),images:[],[IM_HV]:lost.hv,[IM_HH]:lost.hh.slice()};
}
// The copy a device still on a lost text types into. The device's line holds a version the page SETTLED (its text went
// to a copy: web/ink-merge.js IM_SETTLED) as a true ancestor, so it typed on that text, not on the page; the copy whose
// line holds that version is its home. Of several, the closest: the fewest versions the device does not have. Read from
// the two pages only, never from the sender's base page, which the node may have collected (review r2 B2, GPT #5: a
// stale device made one new copy per collection).
function cpHome(copies,cur,mine,nb){
  const anc=new Set(imAncOf(mine)), gone=[...imSettledOf(cur)].filter((v)=>anc.has(v));
  if(!gone.length) return null;
  const mc=cpChain(mine); let best=null, bestN=Infinity;
  for(const id of copies){ const p=nb.get(id); if(!p) continue; const pc=cpChain(p);
    if(!gone.some((v)=>pc.has(v))) continue;
    const n=[...pc].filter((v)=>!mc.has(v)).length; if(n<bestN){ best=id; bestN=n; } }
  return best;
}
// nb: the node's pages of this array {ids(), get(id) → page or null, taken(id) → true when a page of the node or of the
// sender has that id, stays(id) → true when this save leaves the node's page under that id as it is}. → {page,
// set:{id: page}, after:[{id, src}]}: the merged source page, the copy pages made or changed, and each new copy with
// the page it goes right after.
function cpMerge(srcId,cur,mine,nb,o,depth){
  const r=imMergePageCopy(cur,mine,o), res={page:r.page,set:{},after:[]};
  if(!r.lost) return res;
  const copies=nb.ids().filter((id)=>id.startsWith(cpPrefix(srcId))).sort();
  // A copy that already holds the text counts only if this same save leaves it as it is: a copy the sender deletes or
  // changes in this save is no place for it (GPT r2 #1: the text was dropped and the copy then deleted).
  const onCopy=(text)=>copies.some((c)=>{ const p=nb.get(c); return p&&nb.stays(c)&&p.pageHtml===text; });
  const home=(depth||0)<CP_DEPTH_MAX?cpHome(copies,cur,mine,nb):null;
  if(home){
    // The page keeps the node's text and settles the device's version (a retry of this save is older than the page).
    res.page=imMergePageCopy(cur,{...mine,pageHtml:imTextOf(cur),[IM_HV]:imHvOf(cur),[IM_HH]:cpHist(cur).concat([IM_SETTLED+imHvOf(mine)])},o).page;
    const text=cpTitled(mine.pageHtml);
    if(onCopy(text)) return res;   // that text is on a copy already
    // Its ancestors only: a settled mark it carries from the source page may name the very version this copy holds, and
    // would read as "that text has its place elsewhere" and replace it (seed 647 of the review model, 3 devices).
    const P=nb.get(home), incoming={...P,pageHtml:text,[IM_HV]:imHvOf(mine),[IM_HH]:imAncOf(mine)};
    const sub=cpMerge(home,P,incoming,nb,o,(depth||0)+1);
    res.set[home]=sub.page; Object.assign(res.set,sub.set); res.after.push(...sub.after);
    return res;
  }
  const text=cpTitled(r.lost.pageHtml);
  if(onCopy(text)) return res;   // the same text already on a copy of this page: never a second copy
  let id=cpCopyId(srcId,r.lost.pageHtml);
  for(let k=0;nb.taken(id)&&k<CP_ALT_MAX;k++) id=cpCopyId(srcId,r.lost.pageHtml+'|'+r.lost.hv+'|'+k);
  res.set[id]=cpMakeCopy(res.page,r.lost,id); res.after.push({id,src:srcId});
  return res;
}
// The node's mergeRef (lib/page-store.mjs): io = {read(hash) → page, store(page) → hash, has(hash) → stored, opts}. ctx:
// psMerge's {id, node:{id: hash}, base:{id: hash}, mine: Set of the sender's ids, sent:{id: hash}}. Answers {hash,
// set:{id: hash}, after:[{id, src}]}.
// THREE-WAY TEXT: a sender whose text is still its base page's text (it only drew ink since) typed nothing; the node's
// text stands. Without it, a page deleted and brought back by a device that never saw the copy lost the settled mark,
// and a stale device's ink-only save put the deleted copy's text back on the page (review r2 B1). The base page's version
// is read from the base page on the node, else from the one the sender reports (ctx.bhv, web/local-save.js hvMapOf: the
// node collects a base page PAGE_GC_GRACE_MS after nothing names it); with neither, the two-way merge (ADR 0065 limits).
function cpMergeRef(ch,mh,ctx,io){
  const own=(m,id)=>!!m&&Object.prototype.hasOwnProperty.call(m,id), has=(id)=>own(ctx.node,id);
  const stays=(id)=>{ if(ctx.mine.has(id)){ const s=own(ctx.sent,id)?ctx.sent[id]:null; return !s||s===ctx.base[id]||s===ctx.node[id]; }
    return !own(ctx.base,id)||ctx.base[id]!==ctx.node[id]; };   // not sent: kept unless the sender deletes it untouched
  const nb={ ids:()=>Object.keys(ctx.node), get:(id)=>has(id)?io.read(ctx.node[id]):null, taken:(id)=>has(id)||ctx.mine.has(id), stays };
  const bh=own(ctx.base,ctx.id)?ctx.base[ctx.id]:null, bp=bh&&io.has(bh)?io.read(bh):null;
  const cur=io.read(ch); let mine=io.read(mh);
  const bv=imIsObj(bp)?imHvOf(bp):imValidId(ctx.bhv)?ctx.bhv:null;
  if(bv&&imIsObj(mine)&&imIsObj(cur)&&bv===imHvOf(mine)&&imHvOf(cur)!==imHvOf(mine))
    mine={...mine,pageHtml:cur.pageHtml,[IM_HV]:imHvOf(cur),[IM_HH]:cpHist(cur)};
  const r=cpMerge(ctx.id,cur,mine,nb,io.opts,0), set={};
  for(const id of Object.keys(r.set)) set[id]=io.store(r.set[id]);
  return {hash:io.store(r.page),set,after:r.after};
}
/* ══ PA_COPY_PAGE_END ══ */
