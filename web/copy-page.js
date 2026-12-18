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
// A device still on the lost text (it has not read the page since) keeps typing on its page; the page it last sent or
// read (its base, on the node) is on that copy's line, so its save goes onto THAT copy (cpHome). Its history alone is
// no sign: a page's history also holds the versions it took in, so a device that typed on the page that stayed would
// look like an edit of the copy and replace the copy's text (fuzz seed 39927602, 4 devices).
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
const cpChain=(p)=>new Set(cpHist(p).concat([imHvOf(p||{})]));
// The page made for a lost text: text only (the ink and photos stay on the source), stamped with the source's time.
function cpMakeCopy(src,lost,id){
  const t=Number(src.updated)||Number(src.created)||1;
  return {id,created:t,updated:t,strokes:[],pageHtml:cpTitled(lost.pageHtml),images:[],[IM_HV]:lost.hv,[IM_HH]:lost.hh.slice()};
}
// The copy a device still on a lost text types into: one whose line holds the text version of the device's base page
// (bhv: what it last sent or read of the source page; null when the node no longer has that page). Of several, the
// closest: the fewest versions the device does not have.
function cpHome(copies,mine,nb,bhv){
  if(!bhv) return null;
  const mc=cpChain(mine); let best=null, bestN=Infinity;
  for(const id of copies){ const p=nb.get(id); if(!p) continue; const pc=cpChain(p);
    if(!pc.has(bhv)) continue;
    const n=[...pc].filter((v)=>!mc.has(v)).length; if(n<bestN){ best=id; bestN=n; } }
  return best;
}
// nb: the node's pages of this array {ids(), get(id) → page or null, taken(id) → true when a page of the node or of the
// sender has that id}. → {page, set:{id: page}, after:[{id, src}]}: the merged source page, the copy pages made or
// changed, and each new copy with the page it goes right after.
// bhv: the text version of the sender's base page of the ORIGINAL page (kept through a copy of a copy), or null.
function cpMerge(srcId,cur,mine,nb,o,depth,bhv){
  const r=imMergePageCopy(cur,mine,o), res={page:r.page,set:{},after:[]};
  if(!r.lost) return res;
  const copies=nb.ids().filter((id)=>id.startsWith(cpPrefix(srcId))).sort();
  const onCopy=(text)=>copies.some((c)=>{ const p=nb.get(c); return p&&p.pageHtml===text; });
  const home=(depth||0)<CP_DEPTH_MAX?cpHome(copies,mine,nb,bhv):null;
  if(home){
    // The page keeps the node's text and takes the device's version into its history (a retry of this save is older).
    res.page=imMergePageCopy(cur,{...mine,pageHtml:imTextOf(cur),[IM_HV]:imHvOf(cur),[IM_HH]:cpHist(cur).concat([imHvOf(mine)])},o).page;
    const text=cpTitled(mine.pageHtml);
    if(onCopy(text)) return res;   // that text is on a copy already
    const P=nb.get(home), incoming={...P,pageHtml:text,[IM_HV]:imHvOf(mine),[IM_HH]:cpHist(mine)};
    const sub=cpMerge(home,P,incoming,nb,o,(depth||0)+1,bhv);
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
// The node's mergeRef (lib/page-store.mjs): io = {read(hash) → page, store(page) → hash, has(hash) → stored, opts}; a
// base page the node has collected since gives no home (a new copy instead: one extra page, nothing lost). ctx: psMerge's
// {id, node:{id: hash}, base:{id: hash}, mine: Set of the sender's ids}. Answers {hash, set:{id: hash}, after:[{id, src}]}.
function cpMergeRef(ch,mh,ctx,io){
  const has=(id)=>Object.prototype.hasOwnProperty.call(ctx.node,id);
  const nb={ ids:()=>Object.keys(ctx.node), get:(id)=>has(id)?io.read(ctx.node[id]):null, taken:(id)=>has(id)||ctx.mine.has(id) };
  const bh=Object.prototype.hasOwnProperty.call(ctx.base,ctx.id)?ctx.base[ctx.id]:null, bp=bh&&io.has(bh)?io.read(bh):null;
  const r=cpMerge(ctx.id,io.read(ch),io.read(mh),nb,io.opts,0,imIsObj(bp)?imHvOf(bp):null), set={};
  for(const id of Object.keys(r.set)) set[id]=io.store(r.set[id]);
  return {hash:io.store(r.page),set,after:r.after};
}
/* ══ PA_COPY_PAGE_END ══ */
