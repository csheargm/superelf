/* ══ PA_COPY_PAGE_BEGIN ══ */
// Copy page（冲突副本页）, docs/adr/0065 — when one page's typed text was changed on two devices, the node keeps ONE
// text on the page and the other on a new page right after it, headed OFF_CONFLICT_TITLE (web/offline-merge.js, the
// ONE title). No question, no answer state, no new tombstone kind: the user deletes the page they do not want, with
// the ordinary page delete (psMerge's base). Ink and photos still merge item by item (web/ink-merge.js).
// Pure. Evaluated on the node only, after ink-merge.js and offline-merge.js (lib/page-store.mjs): the node is the one
// place two copies of a page are merged, so every device reads the same result.
//
// THE COPY PAGE: id 'cc'+hash(source id)+'.'+hash(source id|lost text) — the same conflict gives the same page on any
// node run, a repeat is a no-op, and every copy of one source shares the prefix. It carries the lost text's version
// and history (so a later edit on top of it is an edit of the copy). A device still showing the lost text (it has not
// read the note since) keeps typing on its page; its next save descends from a version only that copy's history holds
// (the page that stayed does not), so it goes onto THAT copy, never a new one.
// SHAPE: exactly the fields PANote keeps, in its order (note-ui sanitize: id, created, updated, strokes, pageHtml,
// images, hv, hh). A device that opens the note and saves it untouched sends the copy back byte for byte, so the
// ordinary page delete (psMerge: "untouched here, gone on the node") holds; an extra field PANote drops would make
// every device's copy look edited and bring a deleted copy back (seen in test/copy-page-e2e.test.mjs).
const CP_ID_RE=/^cc[0-9a-z]+\.[0-9a-z]+$/;
// How deep a copy of a copy of a copy is followed in ONE merge. GUESSED: each level needs a new concurrent edit of the
// level above, so 3 is far past a real case; past it the copy is still made, just not routed further this merge.
const CP_DEPTH_MAX=3;
const cpIsCopyId=(id)=>typeof id==='string'&&CP_ID_RE.test(id);
const cpPrefix=(src)=>'cc'+imHash(String(src))+'.';
const cpCopyId=(src,text)=>cpPrefix(src)+imHash(String(src)+'|'+String(text));
const cpHead=()=>'<div><b>'+OFF_CONFLICT_TITLE+'</b></div>';
const cpChain=(p)=>new Set((Array.isArray(p&&p[IM_HH])?p[IM_HH]:[]).concat([imHvOf(p||{})]));
// The page made for a lost text: text only (the ink and photos stay on the source), stamped with the source's time.
function cpMakeCopy(src,lost,id){
  const t=Number(src.updated)||Number(src.created)||1;
  return {id,created:t,updated:t,strokes:[],pageHtml:cpHead()+lost.pageHtml,images:[],[IM_HV]:lost.hv,[IM_HH]:lost.hh.slice()};
}
// nb: the node's pages of this array {ids(), get(id) → page or null, gone(id) → true when the sender deleted it}.
// → {page, set:{id: page}, after:[{id, src}]}: the merged source page, the copy pages made or changed, and each new
// copy with the page it goes right after.
function cpMerge(srcId,cur,mine,nb,o,depth){
  const r=imMergePageCopy(cur,mine,o), res={page:r.page,set:{},after:[]};
  if(!r.lost) return res;
  const copies=nb.ids().filter((id)=>id.startsWith(cpPrefix(srcId))).sort();
  const mineChain=cpChain(mine), curChain=cpChain(cur);
  // A device still on the lost text: its edit goes on the copy that holds that text, the page keeps the node's text.
  // It descends from a version in that copy's history that the node's page does not hold NOW (a version both share
  // is no sign: the device may have read the page since).
  const home=copies.find((id)=>{ const p=nb.get(id); return p&&[...cpChain(p)].some((v)=>mineChain.has(v)&&!curChain.has(v)); });
  if(home&&(depth||0)<CP_DEPTH_MAX){
    res.page=imMergePageCopy(cur,{...mine,pageHtml:cur.pageHtml||'',[IM_HV]:imHvOf(cur),[IM_HH]:Array.isArray(cur[IM_HH])?cur[IM_HH]:[]},o).page;
    if(copies.some((c)=>{ const p=nb.get(c); return p&&p.pageHtml===cpHead()+(mine.pageHtml||''); })) return res;   // that text is on a copy already
    const P=nb.get(home), incoming={...P,pageHtml:cpHead()+(mine.pageHtml||''),[IM_HV]:imHvOf(mine),[IM_HH]:Array.isArray(mine[IM_HH])?mine[IM_HH]:[]};
    const sub=cpMerge(home,P,incoming,nb,o,(depth||0)+1);
    res.set[home]=sub.page; Object.assign(res.set,sub.set); res.after.push(...sub.after);
    return res;
  }
  const id=cpCopyId(srcId,r.lost.pageHtml), text=cpHead()+r.lost.pageHtml;
  // The same text already on a copy of this page, this id already a copy (edited since), or deleted by the sender after
  // it saw it: never a second copy.
  if(copies.includes(id)||nb.gone(id)||copies.some((c)=>{ const p=nb.get(c); return p&&p.pageHtml===text; })) return res;
  res.set[id]=cpMakeCopy(res.page,r.lost,id); res.after.push({id,src:srcId});
  return res;
}
// The node's mergeRef (lib/page-store.mjs): io = {read(hash) → page, store(page) → hash, opts}. ctx comes from psMerge:
// {id, node:{id: hash}, base:{id: hash}, mine: Set of the sender's ids}. Answers {hash, set:{id: hash}, after:[{id, src}]}.
function cpMergeRef(ch,mh,ctx,io){
  const nb={ ids:()=>Object.keys(ctx.node),
    get:(id)=>Object.prototype.hasOwnProperty.call(ctx.node,id)?io.read(ctx.node[id]):null,
    gone:(id)=>Object.prototype.hasOwnProperty.call(ctx.base,id)||ctx.mine.has(id) };
  const r=cpMerge(ctx.id,io.read(ch),io.read(mh),nb,io.opts,0), set={};
  for(const id of Object.keys(r.set)) set[id]=io.store(r.set[id]);
  return {hash:io.store(r.page),set,after:r.after};
}
/* ══ PA_COPY_PAGE_END ══ */
