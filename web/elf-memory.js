// Imported by the trusted shell on demand. No results, permissions or answers are posted back to an app.
export function openMemory(api, draft, activity, anchor) {
  const dlg=buildDialog();
  if (dlg) bindMemory(dlg,api,draft,activity,anchor);
}
function buildDialog() {
  if (document.querySelector('#elf-recall')) return;
  const dlg=document.createElement('dialog');
  dlg.id='elf-recall';
  dlg.setAttribute('aria-label','记忆 · Ask Elf');
  dlg.innerHTML=`<style>
  #elf-recall{width:min(540px,96vw);max-height:92dvh;margin:auto;border:none;border-radius:20px;padding:0;
    background:var(--card,#fff);color:var(--text,#242c34);box-shadow:0 20px 70px #0003;font:16px/1.5 system-ui,"PingFang SC",sans-serif}
  #elf-recall::backdrop{background:#10272052}
  #elf-recall section{padding:16px 20px}
  #elf-recall .line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  #elf-recall strong{flex:1;font-size:19px}
  #elf-recall button,#elf-recall select{font:inherit;font-size:14px;min-height:44px;padding:6px 10px;background:transparent;color:var(--accent,#166651);border:1px solid var(--line,#ddd);border-radius:12px;cursor:pointer}
  #elf-recall .primary{background:#176452;color:white;border:0}
  #elf-recall button:disabled{opacity:.5;cursor:default}
  #elf-recall textarea{font:inherit;box-sizing:border-box;display:block;width:100%;margin:10px 0;padding:10px;resize:vertical;color:inherit;background:transparent;border:1px solid var(--line,#ddd);border-radius:12px}
  #elf-recall summary,#elf-recall label{display:flex;align-items:center;gap:8px;min-height:44px;cursor:pointer;overflow-wrap:anywhere}
  #elf-recall summary:before{content:'›';color:var(--accent,#166651)}
  #elf-recall details[open]>summary:before{transform:rotate(90deg)}
  #elf-recall input{width:19px;height:19px;flex:none;accent-color:#176452}
  #elf-recall article{border-top:1px solid var(--line,#ddd);padding-block:8px;overflow-wrap:anywhere}
  #elf-recall small{display:block;opacity:.8;font-size:13px;margin-block:6px}
  #elf-recall output,#elf-recall .source{white-space:pre-wrap;overflow-wrap:anywhere;display:block}
  #elf-recall output:not(:empty){margin:14px 0;padding:14px;border-left:3px solid #30816c;background:#40856e10}
  </style><section>
  <div class="line"><strong>记忆 · Ask Elf</strong><button id="emClose" aria-label="关闭 · Close">✕</button></div>
  <details><summary>当前上下文 · Current activity</summary><textarea id="emActivity" rows="3" maxlength="1600" aria-label="Activity"></textarea></details>
  <textarea id="emQuestion" rows="2" maxlength="2000" placeholder="想问什么？ · Ask about your notes or goals" aria-label="Question"></textarea>
  <details id="emManage"><summary>来源与已存记忆 · Sources &amp; saved memories</summary>
    <small>仅供查找，默认关闭 · Choose sources for recall. My messages includes recent prompts in main chat and enabled apps, including quoted text.</small>
    <div id="emSources" class="line"></div>
    <textarea rows="2" maxlength="600" id="emFact" aria-label="Remember" placeholder="偏好或目标 · A preference, goal or detail to remember"></textarea>
    <div class="line"><button id="emSave">记住 · Remember</button><button id="emCancel" hidden>取消 · Cancel</button></div>
    <div id="emCards"></div><div id="emHidden"></div>
  </details>
  <div id="emContext" hidden><label><input type="checkbox" id="emRelated" checked>关联当前页 · Include matches from this page’s text and OCR</label></div>
  <label><input type="checkbox" id="emVisual">浏览图片与手写 · Browse pictures &amp; handwriting</label>
  <div class="line"><select aria-label="Period" id="emPeriod"><option value="all">全部 · Any time</option><option value="last">上月 · Last month</option><option value="week">近七天 · Past week</option></select>
  <button id="emFind">查找 · Recall</button><button id="emAsk" class="primary" disabled>提问 · Ask Elf</button></div>
  <small>只将问题、当前上下文和勾选的摘录交给 AI · The AI receives your question, current activity and checked excerpts. No web search or saved chat.</small>
  <small id="emAttached"></small><small id="emStatus" role="status"></small><output id="emAnswer"></output>
  <div id="emResults"></div></section>`;
  document.body.append(dlg);
  return dlg;
}
function bindMemory(dlg,api,draft,activity,anchor) {
  const el=id=>dlg.querySelector('#em'+id);
  const controller=new AbortController();
  dlg.onclose=()=>{controller.abort();dlg.remove();};
  el('Close').onclick=()=>dlg.close();
  el('Activity').value=activity;
  el('Question').value=draft;
  let state, query, editing, attachment, busy=false;
  const status=text=>{el('Status').textContent=text;};
  const selected=()=>[...el('Results').querySelectorAll('input:checked:not(.include)')];
  function update() {
    const checked=selected().length;
    el('Ask').disabled=busy || !checked || checked>6 || !el('Question').value.trim();
  }
  function detach() {
    attachment=undefined;
    el('Attached').textContent='';
    el('Answer').replaceChildren();
  }
  function clear() {
    detach();
    el('Results').replaceChildren();
    el('Answer').replaceChildren();
    status('');
    update();
  }
  async function request(body,route='/api/elf-memory') {
    const res=await api(route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:controller.signal});
    const data=await res.json();
    if (!data.ok) throw Error(data.error||data.text||'无法加载 · Could not load');
    return data;
  }
  async function run(fn) {
    if (busy) return;
    busy=true;
    for (const node of dlg.querySelectorAll('button:not(#emClose),select,textarea,input')) node.disabled=true;
    try { await fn(); }
    catch (err) { status('⚠ '+err.message); }
    finally {
      busy=false;
      for (const node of dlg.querySelectorAll('button,select,textarea,input')) node.disabled=false;
      update();
    }
  }
  function node(parent,tag,text) {
    const n=document.createElement(tag);
    if (text!==undefined) n.textContent=text;
    parent.append(n);
    return n;
  }
  function check(parent,text,on,change) {
    const label=node(parent,'label');
    const input=node(label,'input');
    input.type='checkbox'; input.checked=on; input.onchange=change;
    node(label,'span',text);
    return input;
  }
  function edit(card) {
    editing=card?.id; el('Fact').value=card?.text||'';
    el('Cancel').hidden=!card; el('Save').textContent=card?'保存 · Save':'记住 · Remember';
    if (card) el('Fact').focus();
  }
  function manage() {
    el('Context').hidden=!anchor||!state.enabled.includes(anchor.app);
    for (const id of ['Sources','Cards','Hidden']) el(id).replaceChildren();
    for (const {id,text} of state.sources) check(el('Sources'),text,state.enabled.includes(id),e=>change({op:'source',id,on:e.target.checked}));
    for (const card of state.cards) {
      const row=node(el('Cards'),'article',card.text);
      const buttons=node(row,'div'); buttons.className='line';
      node(buttons,'button','编辑 · Edit').onclick=()=>edit(card);
      node(buttons,'button','忘记 · Forget').onclick=()=>change({op:'forget',id:card.id});
    }
    for (const {id,text} of state.hidden) node(el('Hidden'),'button','恢复 · Restore '+text).onclick=()=>change({op:'restore',id});
  }
  function change(body) {
    return run(async()=>{
      clear();
      try { state=await request({...body,version:state.version}); }
      finally { manage(); }
      if (body.op==='save'||body.id===editing) edit();
      status('已保存 · Saved');
    });
  }
  el('Save').onclick=()=>change({op:'save',id:editing,text:el('Fact').value});
  el('Cancel').onclick=()=>edit();
  el('Related').onchange=el('Visual').onchange=el('Period').onchange=clear;
  el('Question').oninput=()=>{
    if (!query?.visualOnly && !(query?.anchor&&!query.query)) return clear();
    el('Answer').replaceChildren();
    update();
  };
  el('Activity').oninput=()=>el('Answer').replaceChildren();
  function period() {
    const today=new Date(), y=today.getFullYear(), m=today.getMonth();
    if (el('Period').value==='last') return {from:+new Date(y,m-1,1),until:+new Date(y,m,1)};
    if (el('Period').value==='week') return {from:Date.now()-7*86400000};
    return {};
  }
  function result(x,checked) {
    const row=node(el('Results'),'article');
    if (x.current||x.related) node(row,'small',x.current?'当前页 · Current page':'相关 · Related');
    const title=x.app?[state.sources.find(a=>a.id===x.app)?.text,x.title,new Date(x.updated).toLocaleDateString(),x.ocrText?'OCR':''].filter(Boolean).join(' · '):'已存 · Saved';
    const input=check(row,title,checked,()=>{
      el('Answer').replaceChildren();
      if (!input.checked && attachment?.id===x.id) { detach(); row.querySelector('.include').checked=false; }
      if (selected().length>6) { input.checked=false; status('最多六项 · Choose up to six'); }
      update();
    });
    input.value=x.id;
    node(row,'div',x.excerpt||x.text);
    if (!x.app) return;
    const actions=node(row,'div'); actions.className='line';
    if (x.visual) {
      const gallery=node(row,'div');
      const show=index=>run(async()=>{
        detach();
        el('Results').querySelectorAll('.preview').forEach(n=>n.remove());
        const data=await request({...query,preview:{id:x.id,index}});
        const img=data.hits.find(h=>h.id===x.id)?.image;
        if (!img) throw Error('图片不可用 · Image unavailable. Try PNG, JPEG or WebP up to 6 MB.');
        const panel=node(gallery,'div'); panel.className='preview';
        const pic=node(panel,'img');
        pic.alt=img.ink?'手写 · Handwriting':'照片 · Picture';
        pic.style='display:block;max-width:100%;max-height:42vh';
        pic.src='data:'+img.mime+';base64,'+img.data;
        const nav=node(panel,'div'); nav.className='line';
        if (index) node(nav,'button','‹').onclick=()=>show(index-1);
        node(nav,'span',pic.alt+' '+(index+1)+' / '+img.count);
        if (index+1<img.count) node(nav,'button','›').onclick=()=>show(index+1);
        if (!state.vision) {
          node(panel,'small','仅可预览 · Preview only. This node has no vision model.');
          return;
        }
        const include=check(panel,'发送此图给 AI（可能在云端） · Send this image to AI (may use cloud)',false,()=>{
          detach();
          if (!include.checked) return;
          if (!input.checked) input.click();
          if (!input.checked) { include.checked=false; return; }
          attachment={id:x.id,index,digest:img.digest};
          el('Attached').textContent='附图 · Attached — '+title+' ('+(index+1)+')';
        });
        include.className='include';
        pic.onerror=()=>{if (panel.isConnected) detach(); panel.replaceChildren('无法显示 · Cannot preview');};
      });
      node(actions,'button','预览 · Preview').onclick=()=>show(0);
    }
    const source=node(actions,'button','来源 · View source');
    source.className='open-source';
    source.onclick=()=>run(async()=>{
      if (row.querySelector('.source')) { row.querySelector('.source').remove(); return; }
      const data=await request({...query,open:x.id});
      const original=data.hits.find(h=>h.id===x.id)?.original;
      if (!original) throw Error('来源已更新，请重新查找 · Source changed. Search again');
      node(row,'div',original).className='source';
    });
    node(actions,'button','排除 · Exclude').onclick=()=>change({op:'hide',id:x.group,text:title});
  }
  function recall(offset=0) {
    return run(async()=>{
      clear();
      if (/\blast month\b|上个月/i.test(el('Question').value)&&el('Period').value==='all') el('Period').value='last';
      query={op:'search',offset,visualOnly:el('Visual').checked,version:state.version,query:el('Question').value,...period()};
      if (!el('Context').hidden && el('Related').checked) query.anchor=anchor;
      status('查找中 · Looking through your sources…');
      const data=await request(query);
      const choices=query.visualOnly?data.hits:[...data.hits,...state.cards];
      choices.forEach((x,i)=>result(x,!query.anchor&&!query.visualOnly&&i<4));
      if (offset) node(el('Results'),'button','上一组 · Previous').onclick=()=>recall(offset-12);
      if (data.more) node(el('Results'),'button','下一组 · Next').onclick=()=>recall(offset+12);
      status([choices.length?'最多选择六项 · Select up to six':'未找到 · No matches. Try fewer words.',
        data.more?'还有更多 · More available':'',data.pending?'手写识别中 · OCR pending':'',
        data.failed.length?'部分来源不可用 · Incomplete results from '+data.failed.join(', '):''].filter(Boolean).join(' · '));
    });
  }
  el('Find').onclick=()=>recall();
  el('Ask').onclick=()=>run(async()=>{
    const picks=selected();
    const memory={...query,preview:attachment,activity:el('Activity').value,ids:picks.map(n=>n.value)};
    status('思考中 · Thinking…');
    const answer=el('Answer'); answer.replaceChildren();
    const data=await request({message:el('Question').value,memory},'/api/elf-memory/ask');
    const parts=data.text.split(/(\[\d+\])/);
    for (const part of parts) {
      const target=/^\[\d+\]$/.test(part)&&picks[Number(part.slice(1,-1))-1];
      if (target) node(answer,'button',part).onclick=()=>{
        const row=target.closest('article');
        row.scrollIntoView({block:'center'});
        if (!row.querySelector('.source')) row.querySelector('.open-source')?.click();
      };
      else answer.append(document.createTextNode(part));
    }
    status('本次回答 · Answer for this question');
    answer.scrollIntoView({block:'nearest'});
  });
  dlg.showModal();
  run(async()=>{
    state=await request({op:'list'});
    manage();
    el('Manage').open=!state.enabled.length&&!state.cards.length;
    if ((draft||!el('Context').hidden)&&!el('Manage').open) setTimeout(()=>{if (dlg.open && !busy) recall();},0);
  });
}
