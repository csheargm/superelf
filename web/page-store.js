/* ══ PA_PAGE_STORE_BEGIN ══ */
// Page store（分页存储）, docs/adr/0056 — a notebook kept as ONE small skeleton plus one file per page.
// Pure: no DOM, no storage, no clock. One source for the shell (inlined, web/shell-parts.json) and
// for Node (lib/page-store.mjs evaluates this same file), so the packer and the reader cannot drift (R3).
//
// SPLIT: every element of an array named `pages` that is a plain object with a unique string `id`
// becomes a page. The skeleton keeps the document with each such page replaced by a ref
// {$pg:<sha-256 of the page text>, id}, and a top-level `$ps` marking the version. A document with
// no pages is left whole (no marker), so it is stored exactly as before.
// PACK (versioned): a stroke {…, p:[[x,y,pressure],…]} whose numbers are exactly round4/round4/round2
// (what PANote writes) is stored as {…, k:'1:<dims>:<base-36 deltas>'} — LOSSLESS: a stroke that
// would not come back byte-equal is left as it was. An old page (plain `p`) reads unchanged.
// MERGE (per page, then per item): a page the sender did not change since its base keeps the node's
// current version (another tab or device); a page only the node has is kept unless the sender's base had
// it (then the sender deleted it); a page BOTH changed is merged stroke by stroke (mergeRef, web/ink-merge.js,
// docs/adr/0057) — before that release the sender's copy replaced it whole. Typed text changed on both: a copy page
// right after it (docs/adr/0065, web/copy-page.js through mergeRef).
const PS_MARK='$ps', PS_VERSION=1, PS_REF='$pg', PS_PAGES_KEY='pages';
const PK_KEY='k', PK_VERSION='1';
const PS_HASH_RE=/^[0-9a-f]{64}$/;
const PS_REDO_MAX=16;
const psIsObj=(v)=>!!v&&typeof v==='object'&&!Array.isArray(v);
const psIsRef=(v)=>psIsObj(v)&&typeof v[PS_REF]==='string';
// A `pages` array is split only when every object page has a unique string id (a merge keys on it).
function psSplittable(arr){
  const ids=new Set();
  for(const pg of arr){ if(!psIsObj(pg)) continue; if(typeof pg.id!=='string'||!pg.id||ids.has(pg.id)) return false; ids.add(pg.id); }
  return ids.size>0;
}
const psPath=(parent,key)=>parent+'/'+String(key).replace(/~/g,'~0').replace(/\//g,'~1');

// ── Stroke packing ──────────────────────────────────────────────────────────────────────────────
const PK_SCALE=[1e4,1e4,100];   // round4 x, round4 y, round2 pressure (web/note-ui.inline.html)
function packStroke(s){
  if(!psIsObj(s)||!Array.isArray(s.p)||!s.p.length||PK_KEY in s) return s;
  const dims=Array.isArray(s.p[0])?s.p[0].length:0;
  if(dims<2||dims>3) return s;
  const out=[], prev=[0,0,0];
  for(const pt of s.p){
    if(!Array.isArray(pt)||pt.length!==dims) return s;
    for(let i=0;i<dims;i++){
      const v=pt[i], n=Math.round(v*PK_SCALE[i]);
      if(typeof v!=='number'||!Number.isFinite(v)||n/PK_SCALE[i]!==v||!Number.isSafeInteger(n)) return s;   // not exactly representable: kept as it was
      out.push((n-prev[i]).toString(36)); prev[i]=n;
    }
  }
  const r={}; for(const key of Object.keys(s)) r[key==='p'?PK_KEY:key]=key==='p'?PK_VERSION+':'+dims+':'+out.join(','):s[key];
  return r;
}
// Only a `k` shaped like a packing (<version>:<dims>:…) is one. A record with its own string `k` and no `p` (an
// app's field, never packed: packStroke leaves it) reads back as it was; before, it threw and the whole notebook
// would not open (nightly review 2026-12-12). Known limit: an app `k` that itself has that shape is read as packed.
const PK_SHAPE=/^\d+:[23]:/;
function unpackStroke(s){
  if(!psIsObj(s)||typeof s[PK_KEY]!=='string'||'p' in s||!PK_SHAPE.test(s[PK_KEY])) return s;
  const m=/^1:([23]):(.*)$/.exec(s[PK_KEY]);
  if(!m) throw new Error('未知笔迹格式 · unknown stroke packing: '+s[PK_KEY].slice(0,12));
  const dims=Number(m[1]), toks=m[2]?m[2].split(','):[], pts=[], acc=[0,0,0];
  if(toks.length%dims) throw new Error('笔迹数据损坏 · damaged stroke packing');
  for(let i=0;i<toks.length;i+=dims){
    const pt=[]; for(let j=0;j<dims;j++){ const d=parseInt(toks[i+j],36); if(!Number.isFinite(d)) throw new Error('笔迹数据损坏 · damaged stroke packing'); acc[j]+=d; pt.push(acc[j]/PK_SCALE[j]); }
    pts.push(pt);
  }
  const r={}; for(const key of Object.keys(s)) r[key===PK_KEY?'p':key]=key===PK_KEY?pts:s[key];
  return r;
}
const packPage=(pg)=>Array.isArray(pg.strokes)?{...pg,strokes:pg.strokes.map(packStroke)}:pg;
const unpackPage=(pg)=>psIsObj(pg)&&Array.isArray(pg.strokes)?{...pg,strokes:pg.strokes.map(unpackStroke)}:pg;

// ── Split / assemble ────────────────────────────────────────────────────────────────────────────
// doc → {skel, pages:[{at,id,text}], split:bool, refs}. skel holds refs whose $pg is the page's index in
// `pages`; psSkeletonText fills in the hashes. `at` is the array's path (psPath), `text` the packed page.
// `refs` is the set of those ref objects: an app's own object with a numeric `$pg` is data, never a ref.
function psSplit(doc){
  const pages=[], refs=new Set(); let arrays=0;
  const walk=(v,at)=>{
    if(Array.isArray(v)) return v.map((x,i)=>walk(x,psPath(at,i)));
    if(!psIsObj(v)) return v;
    const o={};
    for(const key of Object.keys(v)){
      const x=v[key], here=psPath(at,key);
      if(key===PS_PAGES_KEY&&Array.isArray(x)&&(!x.length||psSplittable(x))){
        arrays++;
        o[key]=x.map((pg,i)=>{ if(!psIsObj(pg)) return walk(pg,psPath(here,i)); pages.push({at:here,id:pg.id,text:JSON.stringify(packPage(pg))}); const ref={[PS_REF]:pages.length-1,id:pg.id}; refs.add(ref); return ref; });
      } else o[key]=walk(x,here);
    }
    return o;
  };
  const skel=walk(doc,'');
  return {skel,pages,refs,split:arrays>0&&psIsObj(doc)};   // an EMPTY pages array counts: emptying a notebook must still merge
}
// The skeleton text with every ref's index replaced by its hash; `hashes[i]` is pages[i]'s.
function psSkeletonText(split,hashes){
  const fill=(v)=>{ if(Array.isArray(v)) return v.map(fill); if(!psIsObj(v)) return v;
    if(split.refs.has(v)) return {[PS_REF]:hashes[v[PS_REF]],id:v.id};   // only psSplit's own refs (nightly review 2026-12-12)
    const o={}; for(const key of Object.keys(v)) o[key]=fill(v[key]); return o; };
  return JSON.stringify({...fill(split.skel),[PS_MARK]:PS_VERSION});
}
const psIsSkeleton=(v)=>psIsObj(v)&&v[PS_MARK]===PS_VERSION;
// Every ref in a skeleton: [{at,id,hash}].
function psRefs(skel){
  const out=[];
  const walk=(v,at)=>{ if(Array.isArray(v)){ v.forEach((x,i)=>walk(x,psPath(at,i))); return; } if(!psIsObj(v)) return;
    for(const key of Object.keys(v)){ const x=v[key], here=psPath(at,key);
      if(key===PS_PAGES_KEY&&Array.isArray(x)) x.forEach((pg,i)=>{ if(psIsRef(pg)) out.push({at:here,id:pg.id,hash:pg[PS_REF]}); else walk(pg,psPath(here,i)); });
      else walk(x,here); } };
  walk(skel,'');
  return out;
}
// {at:{id:hash}} — the base a sender reports with a commit.
function psRefMap(skel){ const m={}; for(const r of psRefs(skel)) (m[r.at]||(m[r.at]={}))[r.id]=r.hash; return m; }
// skeleton object + page(hash) → text  →  the document as the app wrote it.
function psAssemble(skel,pageText){
  const walk=(v)=>{ if(Array.isArray(v)) return v.map(walk); if(!psIsObj(v)) return v;
    const o={}; for(const key of Object.keys(v)){ const x=v[key];
      o[key]=key===PS_PAGES_KEY&&Array.isArray(x)?x.map((pg)=>psIsRef(pg)?unpackPage(JSON.parse(pageText(pg[PS_REF]))):walk(pg)):walk(x); }
    return o; };
  const o=walk(skel); delete o[PS_MARK]; return o;
}
// cur: the node's skeleton (or null), mine: the sender's, base: its {at:{id:hash}} (null: it read nothing, so it
// deleted nothing). mergeRef(curHash,mineHash,ctx) → the hash of the two pages merged; absent: the sender's page.
// It may answer {hash, set:{id:hash}, after:[{id,src}]} instead (a copy page, docs/adr/0065): `set` are pages of the same
// array it made or changed, `after` the new ones, each placed right after its `src`. ctx = {id, at, node, base, mine, sent}.
// keepPlace(id) → true: a page only the node has goes right after the page before it on the node, not at the end.
function psMerge(cur,mine,base,mergeRef,keepPlace){
  if(!psIsSkeleton(cur)||!psIsSkeleton(mine)) return mine;   // nothing to keep from the node: the sender's text stands
  if(!base) base={};
  const curMap=psRefMap(cur), curOrder={};
  for(const r of psRefs(cur)) (curOrder[r.at]||(curOrder[r.at]=[])).push(r.id);
  const walk=(v,at)=>{ if(Array.isArray(v)) return v.map((x,i)=>walk(x,psPath(at,i))); if(!psIsObj(v)) return v;
    const o={};
    for(const key of Object.keys(v)){ const x=v[key], here=psPath(at,key);
      if(key!==PS_PAGES_KEY||!Array.isArray(x)||!(x.some(psIsRef)||here in base||here in curMap)){ o[key]=walk(x,here); continue; }
      const b=base[here]||{}, c={...(curMap[here]||{})}, seen=new Set(), out=[], place=[], slot=new Map(), mineById=new Map(), sent={};
      for(const pg of x) if(psIsRef(pg)){ mineById.set(pg.id,pg); sent[pg.id]=pg[PS_REF]; }
      const mineIds=new Set(mineById.keys()), redo=[];
      const decide=(pg)=>{
        const untouched=b[pg.id]===pg[PS_REF];
        if(untouched&&!(pg.id in c)) return null;                   // another writer deleted a page this sender never touched
        if(untouched) return {[PS_REF]:c[pg.id],id:pg.id};          // untouched here: the node's current version
        const both=mergeRef&&(pg.id in c)&&c[pg.id]!==pg[PS_REF]&&c[pg.id]!==b[pg.id];   // changed here AND on the node since the base: both kept
        if(!both) return pg;
        const m=mergeRef(c[pg.id],pg[PS_REF],{id:pg.id,at:here,node:c,base:b,mine:mineIds,sent});
        if(!psIsObj(m)) return {[PS_REF]:m,id:pg.id};
        for(const id of Object.keys(m.set||{})){ c[id]=m.set[id]; if(slot.has(id)) redo.push(id); }   // a copy page made or changed: the node's version from now on
        for(const a of m.after||[]) if(!seen.has(a.id)&&!mineIds.has(a.id)){ seen.add(a.id); place.push({id:a.id,after:a.src}); }
        return {[PS_REF]:m.hash,id:pg.id};
      };
      // A copy page this sender sent BEFORE the page that changed it is decided again against the node's new version.
      // PS_REDO_MAX bounds a chain of copies of copies; GUESSED far past one (web/copy-page.js CP_DEPTH_MAX is 3).
      const settle=()=>{ for(let k=0;redo.length&&k<PS_REDO_MAX;k++){ const id=redo.shift(); out[slot.get(id)]=decide(mineById.get(id)); } };
      for(const pg of x){
        if(!psIsRef(pg)){ out.push(pg); continue; }
        seen.add(pg.id); slot.set(pg.id,out.length); out.push(decide(pg)); settle();
      }
      const ord=(curOrder[here]||[]).concat(Object.keys(c));
      for(const id of [...new Set(ord)]) if(!seen.has(id)&&(!(id in b)||c[id]!==b[id])){   // added by another writer, or changed there since this sender deleted it (its edits are kept; GPT r1)
        seen.add(id); const i=ord.indexOf(id);
        if(keepPlace&&keepPlace(id)) place.push({id,after:ord.slice(0,i).reverse()}); else out.push({[PS_REF]:c[id],id}); }   // the nearest page before it that stays
      for(let i=out.length-1;i>=0;i--) if(out[i]===null) out.splice(i,1);
      // In passes: a copy of a copy whose parent is itself placed here (a node-only copy the sender does not hold) waits for
      // its parent, so it sits right after it, never at the end (review r2 BLOCKING 1, B4). What finds no page is appended.
      const anchor=(p)=>{ for(const a of [].concat(p.after)){ const i=out.findIndex((r)=>psIsObj(r)&&r.id===a); if(i>=0) return i; } return -1; };
      const ref=(p)=>({[PS_REF]:c[p.id],id:p.id});   // its version now: a later page of this save may have changed it
      for(let left=place;left.length;){ const wait=[];
        for(const p of left){ const i=anchor(p); if(i<0) wait.push(p); else out.splice(i+1,0,ref(p)); }
        if(wait.length===left.length){ for(const p of wait) out.push(ref(p)); break; }
        left=wait; }
      o[key]=out;
    }
    return o; };
  return walk(mine,'');
}

// ── SHA-256 (sync, pure JS) — the page address. The node re-hashes with its own crypto and refuses a
// mismatch, so this implementation is checked against Node's on every page it receives. Pure JS, not
// crypto.subtle: subtle exists only in a secure context, and the home-node name may be plain http.
const PS_K=new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
function psSha256(text){
  const msg=new TextEncoder().encode(text), len=msg.length, n=((len+9+63)>>6)<<6, buf=new Uint8Array(n);
  buf.set(msg); buf[len]=0x80; const dv=new DataView(buf.buffer);
  dv.setUint32(n-8,Math.floor(len/0x20000000)); dv.setUint32(n-4,(len<<3)>>>0);
  const h=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]), w=new Uint32Array(64);
  const rot=(x,r)=>(x>>>r)|(x<<(32-r));
  for(let off=0;off<n;off+=64){
    for(let i=0;i<16;i++) w[i]=dv.getUint32(off+i*4);
    for(let i=16;i<64;i++){ const a=w[i-15], b=w[i-2]; w[i]=(w[i-16]+(rot(a,7)^rot(a,18)^(a>>>3))+w[i-7]+(rot(b,17)^rot(b,19)^(b>>>10)))>>>0; }
    let [a,b,c,d,e,f,g,k]=h;
    for(let i=0;i<64;i++){
      const t1=(k+(rot(e,6)^rot(e,11)^rot(e,25))+((e&f)^(~e&g))+PS_K[i]+w[i])>>>0, t2=((rot(a,2)^rot(a,13)^rot(a,22))+((a&b)^(a&c)^(b&c)))>>>0;
      k=g; g=f; f=e; e=(d+t1)>>>0; d=c; c=b; b=a; a=(t1+t2)>>>0;
    }
    h[0]+=a; h[1]+=b; h[2]+=c; h[3]+=d; h[4]+=e; h[5]+=f; h[6]+=g; h[7]+=k;
  }
  return Array.from(h,(x)=>x.toString(16).padStart(8,'0')).join('');
}
/* ══ PA_PAGE_STORE_END ══ */
