// PASelfPub — 试用 · Try it, then 发布 · Publish, under a 改 superelf reply (docs/adr/0044, 0049 §5). Owner only: the
// server sends the 'selfpub' event only on the owner's composer turns and refuses everyone else (lib/selfpub/routes.mjs).
// Flow: 试用 · Try it → the change full screen (web/selfpub-try.js; a change built on an older base gets the
// Update step first, docs/adr/0050) → the preview's 发布 · Publish → PR → CI → merge → release → deploy, each step
// said on the line under the reply. 详情 · Details (in the preview) = the sheet: checks, files, the diff, shots,
// Discard. A server-only change has nothing to try: its details sheet says so and offers Publish there.
// The sheet, the scan list and the token steps are PAPublish's own (web/publish.js, R3).
const PASelfPub=(()=>{
  const POLL_MS=5000, TIP_KEY='tip:selfpub-tryfirst';   // a new key: an owner who saw the old Publish tip sees this one
  const TIP='新：先试用，满意再在预览里发布 · New: try it first, then Publish from the preview';   // one line at 390: it fits between the reply's actions and the button
  const url=(id,a)=>'/api/selfpub/'+encodeURIComponent(id)+(a?'/'+a:'');
  const post=(id,a,body)=>api(url(id,a),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body||{})});
  const DONE=new Set(['live','failed','blocked','waiting']);
  // One line per state, said plainly: what happened, never more.
  function stateLine(st){
    if(!st) return '';
    const v=esc(st.version||''), pr=/^https:\/\//.test(st.pr||'')?` <a href="${esc(st.pr)}" target="_blank" rel="noopener">PR</a>`:'';   // https only: never a javascript: link (GPT review)
    const t={ opening:'正在开 PR · Opening the PR', checking:'PR 已开，CI 检查中（约 5–10 分钟） · PR opened — CI is running (about 5–10 min)',
      merging:'CI 通过，正在合并 · CI green — merging', releasing:'已合并，正在发版 · Merged — cutting the release',
      deploying:`已发版 ${v}，等待部署（约 10 分钟） · Released ${v} — waiting for deploy (about 10 min)`, live:`已上线 ${v} · Live`,
      waiting:esc(st.error||''), blocked:'隐私检查未通过，未发送 · Privacy scan found something; nothing was sent',
      failed:`发布失败（${esc(st.step||'')}） · Publish failed: ${esc(st.error||'')}` }[st.state];
    return (t||esc(st.state))+pr;
  }
  const GONE={ discarded:'已丢弃 · Discarded', superseded:'已并入下面较新的改动 · Folded into the newer change below' };
  function gone(id,text){ const r=rowOf(id); if(!r) return; r.querySelectorAll('.sp-go,.sp-drop,.sp-why').forEach(b=>b.remove()); const l=r.querySelector('.sp-state'); if(l) l.textContent=text; }
  async function discard(id){ try{ const r=await post(id,'discard'); if(r.ok) gone(id,GONE.discarded); }catch{ /* offline: the change stays; try again */ } }
  const rowOf=(id)=>document.querySelector('.sp-row[data-id="'+CSS.escape(id)+'"]');
  function paint(id,st,shown){ const r=rowOf(id); if(!r) return; const l=r.querySelector('.sp-state'); if(l) l.innerHTML=stateLine(st);
    const b=r.querySelector('.sp-go'); if(b&&st&&!(st.state==='failed'&&shown==='ready')) b.remove(); }   // once it is on its way, no second tap
  // Under the reply: ONE control and the progress line. The stored message keeps only the turn's ready flag, so the
  // row starts from it and refresh() re-derives it from the change as it is NOW (GET .try, lib/selfpub/routes.mjs
  // tryOffer): 试用 · Try it for a waiting change with a web/ side on the current shell, whatever its checks say
  // (trying is how the owner checks it; Publish stays gated), 更新 · Update for one on an old shell, else the reason.
  // 12px above: room for the one-line tip between the reply's own buttons and this one (a tip never covers a control).
  // Neutral words: this shows for a claims-only or CI-pending change too, not only a real failure (the reply's headline says which, R13).
  const WHY='<span class="sp-why" style="font-size:13px;opacity:.7">还不能发布。两种办法：说「改 superelf：修好它」（会接着这个改动改），或丢弃 · Not ready to publish yet. Two ways forward: say "change superelf: fix it" (it continues this change), or Discard</span><button type="button" class="sp-drop plain" style="min-height:44px">丢弃这个改动 · Discard this change</button>';
  function controls(row,id,kind){
    if(row.dataset.kind===kind) return; row.dataset.kind=kind;
    row.querySelectorAll('.sp-go,.sp-drop,.sp-why').forEach(b=>b.remove());
    const st=row.querySelector('.sp-state');
    if(kind==='why'){ st.insertAdjacentHTML('beforebegin',WHY); row.querySelector('.sp-drop').onclick=()=>discard(id); return; }
    st.insertAdjacentHTML('beforebegin','<button type="button" class="sp-go primary" style="min-height:44px;padding:8px 18px;border-radius:22px">'+esc(L(kind==='update'?UPD:TRY))+'</button>');
    const b=row.querySelector('.sp-go'); b.id='spGo-'+id; b.onclick=()=>start(id);   // Update opens the sheet's update step first (start)
    if(kind==='try'&&!_SEEN.has(TIP_KEY)) PATipsShell.tip(TIP_KEY,'#spGo-'+id,TIP,{priority:true,dismissOnUse:true,when:()=>!document.getElementById('pubSheet')&&!document.getElementById('spTryView')});   // beside the new control now; a tap uses it up; never over the sheet or the preview
  }
  function attach(bubble,ev){
    if(!ev||!ev.id||!bubble) return;
    const row=document.createElement('div'); row.className='sp-row'; row.dataset.id=ev.id;
    row.style.cssText='margin:12px 0 10px;display:flex;flex-direction:column;gap:4px;align-items:flex-start';
    row.innerHTML='<span class="sp-state" style="font-size:13px;opacity:.8"></span>';
    bubble.after(row);
    controls(row,ev.id,ev.ready?'try':'why');
    document.querySelectorAll('.sp-row').forEach((r)=>{ if(r!==row) refresh(r.dataset.id); });   // an earlier one may now be folded into this one
    refresh(ev.id);
  }
  async function refresh(id){
    let j; try{ const r=await api(url(id)); if(!r.ok) return; j=await r.json(); }catch{ return; /* offline: the line stays as it is */ }
    if(j&&j.status){ paint(id,j.status,j.state); if(!DONE.has(j.status.state)) watch(id); }
    else if(j&&GONE[j.state]) gone(id,GONE[j.state]);
    else if(j&&j.try){ const r=rowOf(id); if(r) controls(r,id,j.try.oldShell?'update':'try'); }
    else if(j&&j.state==='unverified'){ const r=rowOf(id); if(r) controls(r,id,'why'); }   // nothing to try (server-only) and not ready
  }
  const watching=new Set();
  async function watch(id){
    if(watching.has(id)) return; watching.add(id);
    try{ for(;;){ await new Promise(r=>setTimeout(r,POLL_MS));
      let j; try{ const r=await api(url(id)); j=await r.json(); }catch{ continue; /* offline for a beat: the publish runs on the node */ }
      if(j&&j.status){ paint(id,j.status,j.state); const s=document.getElementById('spSheetState'); if(s&&s.dataset.id===String(id)) s.innerHTML=stateLine(j.status); if(DONE.has(j.status.state)) return; } } }
    finally{ watching.delete(id); }
  }
  async function shotUrl(id,n){ try{ const r=await api(url(id,'shot/'+n)); return r.ok?URL.createObjectURL(await r.blob()):''; }catch{ return ''; /* no shot: the sheet says so */ } }
  function checksHtml(p){
    const t=p.verify&&p.verify.tests||{}, rd=p.verify&&p.verify.render||{};
    const sk=t.skipped?`（${t.skipped} 个跳过）`:'', skE=t.skipped?` (${t.skipped} skipped)`:'';
    const tests=t.ci?'测试：由 GitHub CI 运行，CI 通过才合并 · Tests: run by GitHub CI; merges only on green':`测试 ${t.pass||0}/${t.tests||0} 通过${sk} · Tests ${t.pass||0}/${t.tests||0} pass${skE}`;
    const shot=rd.note?esc(rd.note):(rd.shots&&rd.shots.length?'iPhone 宽度（390）截图：改前 / 改后 · iPhone width (390): before / after':'');
    const claims=p.verify&&p.verify.claims?`<br><b id="spClaims">${esc(p.verify.claims.note)}</b>`:'';   // the reply named a file the change does not have
    return `<p id="spChecks">${esc(tests)}${shot?'<br>'+shot:''}${claims}<br>隐私检查通过 · Privacy scan clean</p>`;
  }
  // 基于旧版本 · A change made on an older superelf (docs/adr/0050): the note and 更新 · Update, at the top of the sheet,
  // BEFORE Try it. oldShell (no web/shell-parts.json in it, or a part listed in code): Try it would show nothing new,
  // so no Try it and no Publish until updated. Behind only: Try it (and then Publish) stays offered beside Update.
  const L=PASelfPubTry.t, TRY=PASelfPubTry.TRY, OLD=['这个改动基于旧版本，先更新','Built on an older version — update it first'], BEHIND=['有新版本：建议先更新这个改动','A newer version is out: update this change first'];
  const UPD=['更新','Update'], UPDATING=['正在更新并重新检查…','Updating and checking again…'];
  const staleHtml=(st)=>st&&(st.oldShell||st.behind)?`<p id="spStale" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><b id="spStaleNote" style="flex:1 1 14em">${esc(L(st.oldShell?OLD:BEHIND))}</b><button type="button" data-sp="update" id="spUpdate" class="primary" style="min-height:44px;padding:8px 18px;border-radius:22px">${esc(L(UPD))}</button></p>`:'';
  const isOld=(p)=>!!(p.stale&&p.stale.oldShell);
  async function update(id,s){
    const n=s.querySelector('#spStaleNote'), b=s.querySelector('#spUpdate'); if(b) b.disabled=true; if(n) n.textContent=L(UPDATING);
    const seq=openSeq; let j; try{ const r=await post(id,'update'); j=await r.json(); }catch(e){ j={error:(e&&e.message)||''}; }
    if(!s.isConnected||seq!==openSeq) return;   // the sheet moved on to another change meanwhile: say nothing there
    if(j&&(j.updated||j.current)){ s.remove(); refresh(id); return start(id); }   // new checks, new shots: straight on to Try it on the new base; the row under the reply says Try it now, not Update (GPT review)
    if(n) n.textContent=(j&&(j.text||j.error))||'更新失败 · Update failed';
    if(b&&!(j&&j.conflicts)) b.disabled=false;   // a failed request may be tried again; a conflict needs a redo, not another tap
  }
  let openSeq=0;
  // id → the preview hash the owner opened Try it at. Publish is offered only for that hash; the server checks the
  // same thing on its side (TRY_FIRST), so this is the UI's half, never the wall.
  const tried=new Map();
  const canPublish=(p)=>p.ready&&!p.refused.length&&!isOld(p);
  const mayPublish=(id,p)=>canPublish(p)&&(!p.web||tried.get(id)===p.hash);
  // 试用 · Try it under the reply (or a typed 发布 · publish): the preview straight away, unless something comes first.
  async function start(id){
    const mine=++openSeq;
    if(window.PATips&&window.PATips.current()) window.PATips.hide();   // never a tip over what opens; it shows again later, not stored as seen
    const r=await post(id,'preview'); const j=await r.json().catch(()=>({error:'回复无效 · Bad answer'}));
    if(mine!==openSeq) return;
    if(j.code==='TOKEN_MISSING') return PAPublish.tokenNeeded(j);
    if(!j.preview) return PAPublish.sheet(`<p id="pubFail">${esc(j.error||'无法打开 · Could not open')}</p>`);
    const p=j.preview;
    if(p.hits.length) return PAPublish.sheet(PAPublish.hitsHtml(p.hits));
    if(p.stale&&(p.stale.oldShell||p.stale.behind)) return details(id,p,mine);   // the Update step first
    if(!p.web) return details(id,p,mine);   // server-only: nothing to try; the sheet says so and offers Publish
    return tryIt(id,p,mine);
  }
  async function tryIt(id,p,mine){
    const r=await PASelfPubTry.open(id,{ tree:p.tree, current:()=>mine===openSeq, publish:canPublish(p), onPublish:()=>go(id,p.hash), onDetails:()=>details(id,p,mine), issues:p.ready?[]:(p.issues||[]) });
    if(r===true){ tried.set(id,p.hash); const s=document.getElementById('pubSheet'); if(s&&canPublish(p)&&!s.querySelector('#pubGo')&&sheetOf(s)===String(id)) details(id,p,mine); }   // a details sheet under the preview gets its Publish now
    else if(typeof r==='string'&&mine===openSeq) details(id,p,mine,r);   // could not open: the reason, on top of the details
  }
  const sheetOf=(s)=>{ const l=s.querySelector('#spSheetState'); return l&&l.getAttribute('data-id'); };
  // 详情 · Details: what the change is — checks, files, the diff, the shots — and Discard; Publish once tried (or server-only).
  async function details(id,p,mine,err){
    const files=p.files.map(f=>`<li><code data-pa-lang-skip>${esc(f.path)}</code> (${f.bytes} B)${f.security?' <b>⚠ 安全相关 · security-relevant</b>':''}</li>`).join('')+p.deletes.map(d=>`<li><code data-pa-lang-skip>${esc(d)}</code> 删除 · deleted</li>`).join('');
    const tryRow=!p.web?`<p id="spServerOnly"><b>${esc(p.serverOnly||'')}</b></p>`:isOld(p)?'':PASelfPubTry.button();   // Try it on screen as the sheet opens, never below the shots
    const s=PAPublish.sheet(`<p id="spWhat"><b>这个 superelf 改动 · This change to superelf</b></p>${err?`<p id="spTryErr">${esc(err)}</p>`:''}${staleHtml(p.stale)}${tryRow}<p id="spTitle">公开的 PR 标题 · Public PR title: <code data-pa-lang-skip>${esc(p.title||'')}</code></p>${checksHtml(p)}`
      // Files and the diff BEFORE the shots: two tall phone shots pushed the list below the fold, so the card looked like one file (owner 2026-11-26).
      +`<p><b>改动的文件（${p.files.length+p.deletes.length}） · Files changed (${p.files.length+p.deletes.length})</b></p><ul id="spFiles">${files}</ul>`
      +(p.refused.length?`<p id="spRefused"><b>含不允许发布的文件 · Has files that are never published:</b> ${p.refused.map(x=>'<code data-pa-lang-skip>'+esc(x.file)+'</code>（'+esc(x.why||'')+'）').join(', ')}</p>`:'')
      +`<details><summary>改动内容 · The diff</summary><pre id="spDiff" data-pa-lang-skip style="white-space:pre-wrap;word-break:break-all;font-size:11px">${esc(p.diff)}</pre></details>`
      +`<div id="spShots" style="display:flex;gap:8px"></div><p>会在 <code>${esc(p.repo||'')}</code> 开 PR；CI 通过后合并、发版，节点约 10 分钟内自动更新。 · Opens a PR on <code>${esc(p.repo||'')}</code>; on green CI it merges and releases, and the node updates itself within about 10 min.</p><p id="spSheetState" data-id="${esc(String(id))}"></p><button type="button" data-sp="discard" class="plain" style="min-height:44px">丢弃这个改动 · Discard this change</button>`,
      mayPublish(id,p));
    // The handler goes on NOW, before any await: a later preview reuses the same sheet, and a stale one must never publish it (GPT review).
    const close=s.onclick; s.onclick=(e)=>{ if(mine!==openSeq) return close(e); if(e.target.closest('[data-pub="go"]')){ s.onclick=close; go(id,p.hash); }
      else if(e.target.closest('[data-sp="try"]')) tryIt(id,p,mine);   // 试用 · Try it (web/selfpub-try.js, docs/adr/0049)
      else if(e.target.closest('[data-sp="update"]')) update(id,s);   // 更新 · Update (docs/adr/0050)
      else if(e.target.closest('[data-sp="discard"]')){ s.remove(); discard(id); } else close(e); };
    const box=s.querySelector('#spShots');
    if(p.verify&&p.verify.render&&p.verify.render.same) return;   // pixel-identical shots prove nothing: the checks line says so, no pictures
    for(const n of [0,1]){ const u=await shotUrl(id,n); if(!u) continue; if(mine!==openSeq||!box.isConnected){ URL.revokeObjectURL(u); continue; } const f=document.createElement('figure'); f.style.cssText='margin:0;flex:1;min-width:0';
      f.innerHTML=`<img src="${u}" onload="URL.revokeObjectURL(this.src)" alt="" style="width:100%;border:1px solid currentColor;border-radius:8px"><figcaption style="font-size:11px;text-align:center">${n?'改后 · After':'改前 · Before'}</figcaption>`; box.appendChild(f); }
  }
  // 发布 · Publish, from the preview's banner or the details sheet: the preview closes, the sheet says each step.
  async function go(id,hash){
    const mine=++openSeq;   // a slower preview or Try answer still on its way opens nothing over this
    PASelfPubTry.close();
    const s=PAPublish.sheet(`<p id="spWhat"><b>发布这个 superelf 改动 · Publishing this change to superelf</b></p><p id="spSheetState" data-id="${esc(String(id))}">正在发送… · Sending…</p>`);
    const r=await post(id,'publish',{hash}); const j=await r.json().catch(()=>({error:'回复无效 · Bad answer'}));
    // The sheet moved on to another change meanwhile (it is ONE #pubSheet): this answer goes on the row under the reply only (nightly 2026-11-29).
    const here=mine===openSeq&&s.isConnected&&sheetOf(s)===String(id);   // and still THIS render: an app Publish may have re-filled the same element
    if(j.code==='TOKEN_MISSING') return here?PAPublish.tokenNeeded(j):undefined;
    const l=here?s.querySelector('#spSheetState'):null;
    if(j.code==='TRY_FIRST'||j.code==='OLD_SHELL'){ tried.delete(id); if(l){ l.textContent=j.error||''; again(s,id,j.code); } return; }   // e.g. the node restarted since Try it: nothing was recorded
    const st=j.status||{state:'failed',step:'',error:j.error||String(r.status)};
    if(l) l.innerHTML=stateLine(st);
    paint(id,st); if(!DONE.has(st.state)) watch(id);
  }
  // The way on from a refused Publish, in the same sheet: Try it again (TRY_FIRST) or the Update step (OLD_SHELL); both start over.
  function again(s,id,code){ if(!s.isConnected) return; const l=s.querySelector('#spSheetState'); if(!l) return;
    l.insertAdjacentHTML('afterend',code==='TRY_FIRST'?PASelfPubTry.button():`<button type="button" data-sp="update" id="spUpdate" class="primary" style="min-height:44px;padding:8px 18px;border-radius:22px">${esc(L(UPD))}</button>`);
    const close=s.onclick; s.onclick=(e)=>{ if(e.target.closest('[data-sp]')){ s.onclick=close; s.remove(); start(id); } else close(e); }; }
  // A stream's 'selfpub' event: open = a typed 发布 · publish (Try it, as the button does); else the button under the reply.
  function handle(bubble,ev){ if(ev&&ev.open) start(ev.id); else attach(bubble,ev); }
  return { attach, handle, start, stateLine, TIP };
})();
