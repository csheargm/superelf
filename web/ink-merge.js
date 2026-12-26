/* ══ PA_INK_MERGE_BEGIN ══ */
// Ink merge（笔画合并）, docs/adr/0057 — two tabs or two devices editing one page keep BOTH edits.
// Pure: no DOM, no storage, no network. ONE source for three places (R3): the shell (web/shell-parts.json,
// before web/page-store.js), PANote (web.mjs inlines it where note-ui carries PA_INK_MERGE_JS) and the node
// (lib/page-store.mjs evaluates it with web/page-store.js).
//
// THE MODEL. Every stroke and image on a page carries a stable `id`. A page also carries `del`, its
// tombstones {id: day erased}. An erase, a delete, a cut, or the old place of a moved item writes a
// tombstone; nothing else ever removes an item. A merge of two copies of a page is then:
//   items  = every item of either copy whose id has no tombstone in either copy (union; delete wins);
//   del    = both tombstone sets (a tombstone older than keepDays, whose id is in neither copy, is dropped);
//   text   = pageHtml by its version `hv` and history `hh`: a copy whose history holds the other's version
//            is newer and wins; two edits from one version keep the newer and add the other's paragraphs (with
//            offline.text_copy, docs/adr/0065: one stays, the other is answered as `lost` for a copy page).
// A move or resize is a delete + an add: the moved item gets a new id, its old id a tombstone. So an item
// never changes under its id, and the merge never has to choose between two versions of one item.
// The merge is commutative and idempotent: sending the same adds twice, in any order, after any erase,
// gives the same page — which is what makes held ink, retries and a second device safe.
// LEGACY: an item saved before ids gets one from its content (imAssignIds): the same stroke on two devices
// gets the same id, and two identical strokes on one page get .0 and .1, so neither is lost or doubled.
const IM_KINDS=['strokes','images'];
const IM_DEL='del', IM_HV='hv', IM_HH='hh';
const IM_DAY_MS=864e5;
// Text history kept per page: a copy more than this many text versions ahead of another looks concurrent
// (its paragraphs are kept twice, never lost). GUESSED: a text version is made per committed edit (a page
// turn, a save), not per keystroke; 50 covers a long offline day on one page.
const IM_HIST_MAX=50;
const imIsObj=(v)=>!!v&&typeof v==='object'&&!Array.isArray(v);
const imNewId=()=>Date.now().toString(36).slice(-5)+Math.random().toString(36).slice(2,9);
// cyrb53: a 53-bit string hash, the legacy ids' source. Not for security: a collision only matters between two
// items of one page, and the occurrence suffix keeps identical items apart.
function imHash(str){
  let h1=0xdeadbeef, h2=0x41c6ce57;
  for(let i=0;i<str.length;i++){ const c=str.charCodeAt(i); h1=Math.imul(h1^c,2654435761); h2=Math.imul(h2^c,1597334677); }
  h1=Math.imul(h1^(h1>>>16),2246822507)^Math.imul(h2^(h2>>>13),3266489909);
  h2=Math.imul(h2^(h2>>>16),2246822507)^Math.imul(h1^(h1>>>13),3266489909);
  return (4294967296*(2097151&h2)+(h1>>>0)).toString(36);
}
const imValidId=(id)=>typeof id==='string'&&id.length>0&&id.length<=64;
// Give every item of the page with no id a content id; answers how many it gave. Mutates the page (a
// sanitized copy at every caller). The key is the item without an id, so the id never feeds itself.
function imAssignIds(pg){
  if(!imIsObj(pg)) return 0;
  let n=0;
  for(const kind of IM_KINDS){
    const list=pg[kind]; if(!Array.isArray(list)) continue;
    const seen=new Map(), used=new Set(list.map((it)=>imIsObj(it)&&it.id));
    for(const it of list){
      if(!imIsObj(it)||imValidId(it.id)) continue;
      const h=imHash(kind+JSON.stringify(it)); let k=seen.get(h)||0;
      while(used.has('L'+h+'.'+k)) k++;   // an identical item already given this id elsewhere stays a separate item (GPT r1)
      seen.set(h,k+1); it.id='L'+h+'.'+k; used.add(it.id); n++;
    }
  }
  return n;
}
const imDelOf=(pg)=>imIsObj(pg)&&imIsObj(pg[IM_DEL])?pg[IM_DEL]:{};
const imToday=(now)=>Math.floor((now==null?Date.now():now)/IM_DAY_MS);
// Tombstone an id on a page (an erase, a delete, a move's old place).
// imOwnSet: an OWN property whatever the id is. A plain `o[id]=v` loses the id '__proto__' (it sets the prototype instead).
const imOwnSet=(o,id,v)=>{ Object.defineProperty(o,id,{value:v,enumerable:true,writable:true,configurable:true}); };
function imTombstone(pg,id,now){ if(!imValidId(id)) return; if(!imIsObj(pg[IM_DEL])) pg[IM_DEL]={}; imOwnSet(pg[IM_DEL],id,imToday(now)); }
const imIsDead=(pg,id)=>Object.prototype.hasOwnProperty.call(imDelOf(pg),id);
// A text edit: a new version, the old one into the history.
// A page with no version (saved before ids, or by an older shell) has its CONTENT as its version: 'h'+hash of its text.
// So an untouched old page is an ancestor of an edit made on it, and an old shell's edit (new text) never is (GPT r3/r4).
const imTextVersion=(html)=>'h'+imHash(String(html||''));
const imHvOf=(p)=>typeof p[IM_HV]==='string'&&p[IM_HV]?p[IM_HV]:imTextVersion(p.pageHtml);
// A text edit: a new version, the old one (prevHtml's, when the page had none) into the history.
function imTextEdited(pg,prevHtml){ const h=Array.isArray(pg[IM_HH])?pg[IM_HH]:[]; const was=typeof pg[IM_HV]==='string'&&pg[IM_HV]?pg[IM_HV]:imTextVersion(prevHtml);
  pg[IM_HH]=h.concat([was]).slice(-IM_HIST_MAX); pg[IM_HV]=imNewId(); }

// Add items to a page (pending adds, held ink): one already there or tombstoned is skipped; {id, del:true} tombstones
// its id instead. Answers how many changed the page. Note `del` items must follow the add they undo (they do: one record per id).
function imApplyAdds(pg,kind,items){
  if(!Array.isArray(pg[kind])) pg[kind]=[];
  imAssignIds(pg);
  const have=new Set(pg[kind].map((it)=>it&&it.id)); let n=0;
  for(const it of items){
    if(imIsObj(it)&&it.del===true&&imValidId(it.id)){ imTombstone(pg,it.id); pg[kind]=pg[kind].filter((x)=>!x||x.id!==it.id); have.delete(it.id); n++; continue; }   // a held stroke undone before its read landed
    if(!imIsObj(it)||!imValidId(it.id)||have.has(it.id)||imIsDead(pg,it.id)) continue;   // read each time: a tombstone earlier in this batch counts (GPT r3)
    pg[kind].push(it); have.add(it.id); n++; }
  return n;
}

// Two edits of one page's text from one version: the newer text, then each paragraph of the other not in it.
// A block is a TOP-LEVEL paragraph, list, heading or quote with everything nested in it: a cut is made only at depth 0,
// so a list's items or a quote's inner paragraphs are never split off, re-ordered or repeated on their own (nightly
// review 2026-12-13). Markup whose tags do not balance stays one block: kept whole, never cut in the middle.
const IM_BLOCK_TAG=/^(?:div|p|ul|ol|h[1-6]|blockquote)$/;
const IM_VOID_TAG=/^(?:br|hr|img|input|wbr|col|area|base|embed|link|meta|source|track)$/;
function imBlocks(html){
  const s=String(html||''), out=[], re=/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*?(\/?)>/g; let depth=0, start=0, m;
  while((m=re.exec(s))){
    const name=m[2].toLowerCase();
    if(IM_VOID_TAG.test(name)||m[3]) continue;
    if(m[1]){ if(depth>0) depth--; continue; }
    if(depth===0&&IM_BLOCK_TAG.test(name)&&m.index>start){ out.push(s.slice(start,m.index)); start=m.index; }
    depth++;
  }
  out.push(s.slice(start));
  return out.filter((b)=>b.trim());
}
// copy (offline.text_copy, docs/adr/0065): two concurrent edits are NOT joined. The text whose hash is larger stays (so
// both merge orders, and every device, pick the same one) with its own version and history; the other is answered as
// `lost` {pageHtml,hv,hh}, for the caller to keep on a Conflict copy page (web/copy-page.js). Off: the paragraph join below.
// The lost version goes into the kept page's history as SETTLED (below), with the loser's line: the node has decided
// its fate (kept on a copy), so the same version
// sent again (a device still showing it that only drew ink, or a retried save whose answer never arrived) is OLDER than
// the page, never a new conflict. Without it a deleted copy came back from such a re-send (review r1, BLOCKING 1, B2, B3).
// A pageHtml that is not a string is no text (PANote's pageTextHtml reads it as ''): never hashed or joined as one.
const imTextOf=(p)=>typeof p.pageHtml==='string'?p.pageHtml:'';
// A SETTLED version（已安置的版本）: IM_SETTLED+hv in a page's history says the node placed that version's text elsewhere
// (a copy page) or kept the page's own text over it. It is NOT an ancestor: a device that typed on the page that stayed
// carries the mark but never descended from that text, so it is never read as an edit of the copy (review r2 B3: a
// taken-in version read as an ancestor replaced a copy's text and lost it). The mark travels with every later version,
// the loser's too, so a re-send of that version stays old after the page loses a later conflict (review r2 B2).
const IM_SETTLED='~';
// TWO TEXTS UNDER ONE VERSION（同一版本号的两段文字）: the version mark alone cannot name the one that went to a copy (it is the
// page's own version too), so that copy is marked by version AND text. Only a re-send of exactly that text is older; any
// other text under the same version is still a new conflict and gets its own copy.
const imSameMark=(hv,text)=>hv+'='+imHash(text);
const imHistOf=(p)=>Array.isArray(p[IM_HH])?p[IM_HH]:[];
const imAncOf=(p)=>imHistOf(p).filter((x)=>typeof x==='string'&&x[0]!==IM_SETTLED);
const imSettledOf=(p)=>new Set(imHistOf(p).filter((x)=>typeof x==='string'&&x[0]===IM_SETTLED).map((x)=>x.slice(1)));
function imMergeText(a,b,copy){
  const ha=imHvOf(a), hb=imHvOf(b), ta=imTextOf(a), tb=imTextOf(b);
  const hist=imHistOf;
  const [older,newer]=ha<=hb?[a,b]:[b,a];   // by version, not by argument: the same history in both merge orders
  const cap=(list)=>[...new Set(list)].slice(-IM_HIST_MAX);
  const both=()=>cap(hist(older).concat(hist(newer)));
  // An edit on top of the other wins, equal text or not (so a merge result met again with one of its own inputs stays
  // itself). The history is the ancestor's, then the descendant's: the cap cuts the oldest, never the ancestor's version.
  if(ha!==hb&&imAncOf(a).includes(hb)) return {pageHtml:ta,hv:ha,hh:cap(hist(b).concat(hist(a)))};   // a was edited on top of b
  if(ha!==hb&&imAncOf(b).includes(ha)) return {pageHtml:tb,hv:hb,hh:cap(hist(a).concat(hist(b)))};
  // A version the other side settled is older than it: its text already has its place (a re-send, an ink-only save).
  const sa=ha!==hb?imSettledOf(a).has(hb):ta!==tb&&imSettledOf(a).has(imSameMark(hb,tb));
  const sb=ha!==hb?imSettledOf(b).has(ha):ta!==tb&&imSettledOf(b).has(imSameMark(ha,ta));
  if(sa!==sb) return sa?{pageHtml:ta,hv:ha,hh:cap(hist(b).concat(hist(a)))}:{pageHtml:tb,hv:hb,hh:cap(hist(a).concat(hist(b)))};
  if(ta===tb) return ha===hb?{pageHtml:ta,hv:ha,hh:both()}:{pageHtml:ta,hv:ha>hb?ha:hb,hh:cap(both().concat([ha>hb?hb:ha]))};   // the same text reached twice: the other version is history
  // One copy is the merge of two versions the other already descends from: the other was edited on top of that merge.
  // The merge id has had three formulas (argument order, with the text, lo|hi), so a merge made before an update and
  // the same merge made after it carry different ids; an edit on the first read as concurrent with the second and a
  // paragraph the user deleted came back (nightly review 2026-12-14). True in both directions: concurrent, as before.
  // ALL three are tried (nightly review 2026-12-15: only lo|hi was, so a copy still carrying an argument-order or
  // with-the-text id, met by an edit made on the same merge under today's id, brought the deleted paragraph back):
  // x|y in either order, and lo|hi|<the merge's own text>, which is the text of the copy that carries the id.
  // x may equal y: two copies of ONE version with different text merge under the id of v|v.
  const atop=(p,q,hv)=>{ if(hv[0]!=='m') return false; const h=hist(p), tq=imTextOf(q);
    return h.some((x)=>h.some((y)=>'m'+imHash(x+'|'+y)===hv||(x<=y&&'m'+imHash(x+'|'+y+'|'+tq)===hv))); };
  const aTop=atop(a,b,hb), bTop=atop(b,a,ha);
  if(aTop!==bTop) return aTop?{pageHtml:ta,hv:ha,hh:cap(hist(b).concat([hb],hist(a)))}:{pageHtml:tb,hv:hb,hh:cap(hist(a).concat([ha],hist(b)))};
  // Concurrent: the larger version leads (equal versions: the larger text), whichever copy is `a` — so both orders
  // of one merge give the same text AND the same version id (nightly review 2026-12-13: 'm'+hash(ha|hb) differed by
  // order, the two results looked concurrent again, and a paragraph the user deleted came back).
  if(copy){ const xa=imHash(ta), xb=imHash(tb), aStays=xa!==xb?xa>xb:ta>tb, [w,l]=aStays?[a,b]:[b,a];
    // The loser's line goes in as SETTLED marks, never as ancestors: its own marks, and each of its ancestors the winner
    // does not descend from (a device that types on the page that stayed must not look like it typed on the copy).
    const wa=new Set(imAncOf(w).concat([imHvOf(w)])), marks=[...imSettledOf(l)].concat(imAncOf(l).filter((v)=>!wa.has(v)),[imHvOf(l)],
      imHvOf(l)===imHvOf(w)?[imSameMark(imHvOf(l),imTextOf(l))]:[]).map((v)=>IM_SETTLED+v);   // one version, two texts: imSameMark
    return {pageHtml:imTextOf(w),hv:imHvOf(w),hh:cap(marks.slice(0,-1).concat(hist(w),marks.slice(-1))),lost:{pageHtml:imTextOf(l),hv:imHvOf(l),hh:cap(hist(l))}}; }
  const aLeads=ha!==hb?ha>hb:ta>=tb, [win,lose]=aLeads?[ta,tb]:[tb,ta], [hi,lo]=ha>=hb?[ha,hb]:[hb,ha];
  const have=new Set(imBlocks(win).map((blk)=>blk.trim()));
  const extra=imBlocks(lose).filter((blk)=>!have.has(blk.trim()));   // whole paragraphs, never a substring (GPT r2)
  const hh=[...new Set(both().concat([lo,hi]))].slice(-IM_HIST_MAX);
  // The id names the two versions only, NOT the merged text, on purpose: every copy that merges these two versions
  // (the node, each device, a tab still on the last release) must get the same id, or an edit made on one copy reads
  // as concurrent on another and a paragraph the user deleted comes back (GPT review 2026-12-13, round 2).
  return {pageHtml:win+(extra.length?extra.join(''):''),hv:'m'+imHash(lo+'|'+hi),hh};
}

// A stroke updates the page clock too, so only a paper edit may decide the paper. An explicit
// reset carries the same clock, with no override. Equal stamps converge in either arrival order.
const imPaperAt=p=>Number.isSafeInteger(p.paperAt)&&p.paperAt>0?p.paperAt:0;
function imMergePaper(a,b,out){
  const ta=imPaperAt(a), tb=imPaperAt(b);
  if(!ta&&!tb&&!a.paper&&!b.paper) return;
  const source=ta===tb?(JSON.stringify(a.paper||null)>JSON.stringify(b.paper||null)?a:b):(ta>tb?a:b);
  if(source.paper) out.paper=source.paper; else delete out.paper;
  if(ta||tb) out.paperAt=Math.max(ta,tb); else delete out.paperAt;
}

// Merge two copies of one page (objects as the app wrote them). `mine` leads the order; items only `cur` has
// follow. o.keepDays: tombstones older than this whose id is in neither copy are dropped (the node passes its
// config; the pad passes none and keeps them all). Answers a new page; the inputs are not changed.
const imMergePage=(cur,mine,o)=>imMergePageCopy(cur,mine,o).page;
// The same, as {page, lost}: with o.copyText, `lost` is the typed text that did not stay (imMergeText), else null.
function imMergePageCopy(cur,mine,o){
  if(!imIsObj(cur)) return {page:mine,lost:null};
  if(!imIsObj(mine)) return {page:cur,lost:null};
  const a=JSON.parse(JSON.stringify(cur)), b=JSON.parse(JSON.stringify(mine));
  imAssignIds(a); imAssignIds(b);
  // No prototype: an id such as 'constructor' or '__proto__' is a tombstone like any other, never an inherited
  // property that hides it (nightly review 2026-12-13: `id in del` was true for those, so the erased item came back).
  const del=Object.create(null), da=imDelOf(a), db=imDelOf(b);
  for(const d of [da,db]) for(const id of Object.keys(d)) if(imValidId(id)){ const v=Number(d[id])||0; if(!(id in del)||v>del[id]) del[id]=v; }
  const out={...a,...b};
  imMergePaper(a,b,out);
  const live=new Set();   // every id either copy holds, dead or not: a tombstone it still answers is never dropped (GPT r1)
  for(const kind of IM_KINDS) for(const it of (a[kind]||[]).concat(b[kind]||[])) if(imIsObj(it)) live.add(it.id);
  for(const kind of IM_KINDS){
    if(!Array.isArray(a[kind])&&!Array.isArray(b[kind])) continue;
    const list=[], seen=new Set();
    for(const it of (b[kind]||[]).concat(a[kind]||[])){
      if(!imIsObj(it)) continue;
      if(seen.has(it.id)||(it.id in del)) continue;
      seen.add(it.id); list.push(it);
    }
    out[kind]=list;
  }
  const keep=o&&Number.isFinite(o.keepDays)?o.keepDays:Infinity, today=imToday(o&&o.now);
  for(const id of Object.keys(del)) if(today-del[id]>keep&&!live.has(id)) delete del[id];
  if(Object.keys(del).length){ out[IM_DEL]={}; for(const id of Object.keys(del)) imOwnSet(out[IM_DEL],id,del[id]); } else delete out[IM_DEL];
  let lost=null;
  if('pageHtml' in a||'pageHtml' in b){ const t=imMergeText(a,b,!!(o&&o.copyText)); out.pageHtml=t.pageHtml;
    out[IM_HV]=t.hv; lost=t.lost||null;
    if(t.hh.length) out[IM_HH]=t.hh; else delete out[IM_HH]; }
  if(Number.isFinite(a.updated)&&Number.isFinite(b.updated)) out.updated=Math.max(a.updated,b.updated);
  return {page:out,lost};
}
/* ══ PA_INK_MERGE_END ══ */
