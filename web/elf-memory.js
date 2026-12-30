// Imported by the trusted shell on demand. No results, permissions or answers are posted back to an app.
import { tools } from '/elf-tools.js';

// Keep app code and automation controls out of startup, including for ordinary Ask turns.
function lazyPanel(name,path) {
  window[name] ||= {async open(options) {
    try {
      const ticket=elfOpen;
      await import(path);
      if (ticket!==elfOpen) return;
      window[name].open(options);
    } catch { alert('无法打开，请检查网络 · Unable to open. Check your connection.'); }
  }};
}
lazyPanel('PAPersonal','/personal-records.js');
lazyPanel('PAStudio','/studio.js');
lazyPanel('PAConnections','/connections.js');

export function openMemory(api, draft, activity, anchor, mode, sourceApp) {
  const dlg=buildDialog();
  if (dlg) bindMemory(dlg,api,draft,activity,anchor,mode,sourceApp);
}
function buildDialog() {
  const previous=document.querySelector('#elf-recall');
  if (previous?.open && !confirm('替换当前提问和回答？ · Replace the open Ask Elf draft and answer with a new request?')) return;
  if (previous) { previous.close(); previous.remove(); }
  const dlg=document.createElement('dialog');
  dlg.id='elf-recall';
  dlg.setAttribute('aria-label','问小精灵 · Ask Elf');
  dlg.innerHTML=`<style>
  #elf-recall{width:min(540px,96vw);max-height:92dvh;margin:auto;border:none;border-radius:20px;padding:0;
    background:var(--card,#fff);color:var(--text,#242c34);box-shadow:0 20px 70px #0003;font:16px/1.5 system-ui,"PingFang SC",sans-serif}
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
  #elf-recall [hidden]{display:none!important}
  #elf-recall small{display:block;opacity:.8;font-size:13px;margin-block:6px}
  #elf-recall output,#elf-recall .source{white-space:pre-wrap;overflow-wrap:anywhere;display:block}
  #elf-recall output:not(:empty){margin:14px 0;padding:14px;border-left:3px solid #30816c;background:#40856e10}
  #elf-recall.inline{position:fixed;inset:auto 12px max(12px,env(safe-area-inset-bottom)) auto;width:min(400px,calc(100% - 24px));box-sizing:border-box;margin:0;max-height:72dvh;overflow:auto;overscroll-behavior:contain;z-index:60;box-shadow:0 6px 38px #122b2840;border:1px solid var(--line,#ddd)}
  #elf-recall.inline section{padding:12px 14px}
  #elf-recall.research #emManage,#elf-recall.research .private,#elf-recall.research #emQuestion{display:none}
  #emTools button{flex:1;font-size:13px;padding:4px}
  #emTools [aria-pressed=true]{background:#176452;color:white}
  #emAnswer a{color:var(--accent,#176452);font-weight:600}
  </style><section>
  <div class="line"><strong>问小精灵 · Ask Elf</strong><button id="emClose" aria-label="关闭 · Close">✕</button></div>
  <div id="emTools" class="line" hidden>
    <button data-mode="ask">提问 · Ask</button><button data-mode="research">研究 · Research</button>
    <button data-mode="challenge">质疑 · Challenge</button><button data-mode="improve">改进 · Improve</button>
  </div>
  <div id="emReview" hidden>
    <label for="emPublic">确认联网问题 · Review web query</label>
    <textarea id="emPublic" rows="3" maxlength="2000"></textarea>
    <small>仅发送此问题。自动去除部分身份信息，仍请核对。 · Only this question goes to search. Check for identifying details the filter missed.</small>
    <button class="primary" id="emSearch">确认并搜索 · Confirm &amp; search</button>
  </div>
  <details class="private"><summary>当前上下文 · Current activity</summary><textarea id="emActivity" rows="3" maxlength="1600" aria-label="Activity"></textarea></details>
  <textarea id="emQuestion" rows="2" maxlength="2000" placeholder="想问什么？ · Ask about your notes or goals" aria-label="Question"></textarea>
  <button id="emSuggest" class="private" hidden></button>
  <div id="emBuild" class="private line" hidden>
    <button id="elfPersonalOpen">个人记录 · My records</button>
    <button id="elfStudio">创建或修改 · Build or edit app</button>
    <button id="elfConnect">连接 · Connect apps</button>
  </div>
  <details id="emManage"><summary>来源与已存记忆 · Sources &amp; saved memories</summary>
    <small>仅供查找，默认关闭 · Choose sources for recall. My messages includes recent prompts in main chat and enabled apps, including quoted text.</small>
    <label><input type="checkbox" id="emAuto">自动上下文 · Automatic Context</label>
    <small>提问时自动发送最多四条相关摘录（含识别文字）给 AI，可能使用云端。图片仍需确认。 · When you ask, send up to four relevant excerpts from selected sources and saved memories, including recognized text, to AI (possibly cloud). Images still require approval.</small>
    <label><input type="checkbox" id="emHistory">跨应用对话记忆 · Shared AI history</label>
    <small>仅限本人账号。开启自动上下文，保留最近100次文本问答。勾选我的提问后也会查找已授权对话的AI回答。暂停即停止自动查找和保存。 · This account only. Enables Automatic Context and keeps the last 100 Ask Elf text exchanges. Select My messages for approved chat replies too. Excerpts may go to a cloud model. Pause to stop automatic recall and saving.</small>
    <button id="emClearHistory">清除问答记录 · Clear Ask Elf history</button>
    <div id="emSources" class="line"></div>
  <div id="emContext" hidden><label><input type="checkbox" id="emRelated" checked>关联当前页 · Include matches from this page’s text and OCR</label></div>
  <label><input type="checkbox" id="emVisual">浏览图片与手写 · Browse pictures &amp; handwriting</label>
  <div class="line"><select aria-label="Period" id="emPeriod"><option value="all">全部 · Any time</option><option value="last">上月 · Last month</option><option value="week">近七天 · Past week</option></select>
  <button id="emFind">查找 · Recall</button></div>
    <textarea rows="2" maxlength="600" id="emFact" aria-label="Remember" placeholder="偏好或目标 · A preference, goal or detail to remember"></textarea>
    <div class="line"><button id="emSave">记住 · Remember</button><button id="emCancel" hidden>取消 · Cancel</button></div>
    <div id="emCards"></div><div id="emHidden"></div>
  </details>
  <div class="private">
  <select id="emLane" aria-label="文字模型 · Text model" hidden></select>
  <div id="emReason" hidden><label><input type="checkbox" id="emDeep"><span id="emModel"></span></label></div>
  <div id="emMode" hidden><label><input type="checkbox" id="emPause">本次暂停自动上下文 · Pause Automatic Context here</label></div>
  <div class="line"><button id="emAsk" class="primary" disabled>提问 · Ask Elf</button></div>
  <small id="emManual">只将问题、当前上下文和勾选的摘录交给 AI · The AI receives your question, current activity and checked excerpts. No web search or saved chat.</small>
  <small id="emHint" hidden>自动上下文已开启 · Automatic Context on. Ask directly or use Recall to review first. No web search or saved chat.</small>
  </div>
  <small id="emAttached"></small><small id="emStatus" role="status"></small><output id="emAnswer"></output>
  <button hidden id="emFollow">追问 · Follow up</button><small id="emPrevious"></small><div id="emResults"></div></section>`;
  document.body.append(dlg);
  return dlg;
}
function bindMemory(dlg,api,draft,activity,anchor,initial,sourceApp) {
  const fromRecords=sourceApp==='@records';
  const el=id=>dlg.querySelector('#em'+id);
  const controller=new AbortController();
  dlg.onclose=()=>{controller.abort();dlg.remove();};
  // This panel lives in the shell, where the visible area follows the iPad keyboard.
  const vv=window.visualViewport;
  if (vv) {
    const fit=()=>{
      const cover=Math.max(0,window.innerHeight-vv.offsetTop-vv.height);
      dlg.style.bottom=cover?'calc('+cover+'px + 12px)':'';
      dlg.style.maxHeight='min(72dvh,'+Math.max(1,vv.height-24)+'px)';
    };
    vv.addEventListener('resize',fit,{signal:controller.signal});
    vv.addEventListener('scroll',fit,{signal:controller.signal});
    fit();
  }
  el('Close').onclick=()=>dlg.close();
  el('Activity').value=activity;
  el('Question').value=draft;
  // One optional prompt for the activity. Leave the text editable and wait for Ask.
  const suggestion=new Map([
    ['notes',['反思 · Reflect','请用一句观察和一个开放式问题帮我反思。 · Help me reflect on this entry. Offer one observation and one open question.']],
    ['smart-notebook',['练习 · Quiz me','根据笔记出一道练习题，等我回答后再解释。 · Ask one practice question based on these notes. Wait for my answer before explaining.']],
    ['bible',['研读 · Study passage','结合上下文解读经文，区分原文和解释。 · Explain the passage in context. Separate the verse reference from interpretation.']],
  ]).get(sourceApp);
  if (sourceApp && !fromRecords) {
    const build=el('Build'), more=document.createElement('details');
    more.className='private';
    node(more,'summary','更多 · More');
    build.before(more);
    more.append(build);
    more.hidden=true;
  }
  if (suggestion) {
    const button=el('Suggest');
    button.textContent=suggestion[0];
    button.hidden=false;
    button.onclick=()=>{
      const input=el('Question');
      const prompt=[PALang.t(suggestion[1]),input.value].filter(Boolean).join('\n');
      if (prompt.length>input.maxLength) return status('请缩短选段 · Shorten the selection first.');
      input.value=prompt;
      input.oninput();
      button.hidden=true;
      input.focus();
    };
  }
  function launch(panel) {
    const request=el('Question').value.trim();
    dlg.close();
    panel.open({slug:sourceApp,request});
  }
  dlg.querySelector('#elfPersonalOpen').onclick=()=>launch(window.PAPersonal);
  dlg.querySelector('#elfStudio').onclick=()=>launch(window.PAStudio);
  dlg.querySelector('#elfConnect').onclick=()=>launch(window.PAConnections);
  el('Lane').onchange=()=>{ el('Deep').checked=false; update(); };
  let mode=()=>undefined;
  let state, query, editing, attachment, busy=false;
  let previousQuestion='', reviewed=false;
  // Keep exclusions even when a new question matches another excerpt from the same page.
  const excluded=new Set();
  const automatic=()=>!fromRecords && state?.automatic && !el('Pause').checked && !el('Visual').checked;
  const status=text=>{el('Status').textContent=text;};
  const selected=()=>[...el('Results').querySelectorAll('input:checked:not(.include)')];
  function update() {
    const checked=selected().length;
    el('Manual').hidden=!!automatic();
    el('Hint').hidden=!automatic();
    if(automatic()) el('Hint').textContent=state.history?
      '跨应用记忆已开启 · Shared history on. This exchange will be saved to your account.':
      '自动上下文已开启 · Automatic Context on. Ask directly or use Recall to review first. No web search or saved chat.';
    const canFind=automatic()&&(!query||!el('Results').childElementCount);
    el('Lane').disabled=busy||!!attachment;
    el('Deep').disabled=busy||!!attachment||!!el('Lane').value;
    el('Search').disabled=busy||!el('Public').value.trim();
    el('Ask').disabled=busy || !state || (!!query&&!checked&&!canFind) || checked>6 || !el('Question').value.trim();
  }
  function detach() {
    attachment=undefined;
    el('Attached').textContent='';
    el('Answer').replaceChildren();
    update();   // every way an image comes off (unticked, another preview, a broken picture) gives the Deep choice back
  }
  function clear() {
    reviewed=false;
    query=undefined;
    el('Follow').hidden=true;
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
    el('Deep').checked=false;
    el('Build').hidden=fromRecords||!state.elfModels;
    const more=el('Build').closest('details');
    if (more) more.hidden=el('Build').hidden;
    const choice=el('Lane');
    choice.hidden=!state.elfModels?.length;
    if (!choice.hidden) {
      const selected=choice.value;
      choice.replaceChildren(new Option('自动 · Auto',''));
      for (const m of state.elfModels) choice.add(new Option(m.label,m.id));
      if (state.elfModels.some(m=>m.id===selected)) choice.value=selected;
    }
    el('Reason').hidden=!state.deep;
    el('Search').textContent=state.researchModel?'确认使用深度模型 · Search with Deep · '+state.researchModel.label:'确认并搜索 · Confirm & search';
    if(state.deep){
      el('Model').textContent='复杂问题用深度模型 · Use '+state.deep.label+' for complex questions (may use cloud)';
    }
    el('Auto').checked=state.automatic;
    el('History').checked=state.history;
    el('Mode').hidden=fromRecords||!state.automatic;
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
      resetFollow();
      clear();
      try { state=await request({...body,version:state.version}); }
      finally { manage(); }
      if (body.op==='save'||body.id===editing) edit();
      status('已保存 · Saved');
    });
  }
  el('History').onchange=()=>change({op:'history',on:el('History').checked});
  el('ClearHistory').onclick=()=>{
    if(confirm('清除本账号的 Ask Elf 问答？ · Delete this account’s saved Ask Elf exchanges? Original chats stay intact.')) change({op:'clearHistory'});
  };
  el('Auto').onchange=()=>change({op:'automatic',on:el('Auto').checked});
  el('Save').onclick=()=>change({op:'save',id:editing,text:el('Fact').value});
  el('Cancel').onclick=()=>edit();
  function resetFollow(){
    previousQuestion='';
    el('Previous').textContent='';
    el('Follow').hidden=true;
  }
  el('Pause').onchange=el('Related').onchange=el('Visual').onchange=el('Period').onchange=()=>{resetFollow();clear();};
  el('Question').oninput=()=>{
    if (!reviewed && !query?.visualOnly && !(query?.anchor&&!query.query)) return clear();
    el('Follow').hidden=true;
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
    const key=x.pageKey||x.id;
    const input=check(row,title,checked&&!excluded.has(key),()=>{
      reviewed=true;
      if(input.checked) excluded.delete(key); else excluded.add(key);
      el('Follow').hidden=true;
      el('Answer').replaceChildren();
      if (!input.checked && attachment?.id===x.id) { detach(); row.querySelector('.include').checked=false; }
      if (selected().length>6) { input.checked=false; status('最多六项 · Choose up to six'); }
      update();
    });
    input.value=x.id;
    node(row,'div',x.excerpt||x.text);
    if (!x.app) return;
    const actions=node(row,'div'); actions.className='line';
    if (x.visual && !query.automatic) {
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
          update();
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
  async function recall(offset=0) {
    clear();
    if (/\blast month\b|上个月/i.test(el('Question').value)&&el('Period').value==='all') el('Period').value='last';
    const next={op:'search',offset,visualOnly:el('Visual').checked,version:state.version,query:el('Question').value,...period()};
    if(automatic()){
      next.automatic=true;
      if(previousQuestion) next.query+=' '+previousQuestion;
    }
    if (!el('Context').hidden && el('Related').checked) next.anchor=anchor;
    status('查找中 · Looking through your sources…');
    const data=await request(next);
    query=next;
    const choices=query.visualOnly||query.automatic?data.hits:[...data.hits,...state.cards];
    choices.forEach((x,i)=>result(x,query.automatic||(!el('Pause').checked&&!query.anchor&&!query.visualOnly&&i<4)));
    if (offset) node(el('Results'),'button','上一组 · Previous').onclick=()=>run(()=>recall(offset-12));
    if (data.more) node(el('Results'),'button','下一组 · Next').onclick=()=>run(()=>recall(offset+12));
    status([choices.length?'最多选择六项 · Select up to six':'未找到 · No matches. Try fewer words.',
      data.more?'还有更多 · More available':'',data.pending?'手写识别中 · OCR pending':'',
      data.failed.length?'部分来源不可用 · Incomplete results from '+data.failed.join(', '):''].filter(Boolean).join(' · '));
  }
  el('Find').onclick=()=>run(()=>recall());
  el('Follow').onclick=()=>{
    previousQuestion=el('Question').value.trim().slice(0,600);
    el('Previous').textContent='追问 · Following up on '+previousQuestion;
    el('Question').value='';
    clear();
    el('Question').focus();
  };
  el('Ask').onclick=()=>run(async()=>{
    if(automatic()&&!query) await recall();
    const picks=selected();
    if(!picks.length&&query&&(!automatic()||el('Results').childElementCount)) return;
    // Keep the activity's identity separate from the optional current-page search.
    const remember=automatic()&&state.history||undefined;
    const sourceDoc=remember&&anchor?.path?{path:anchor.path,scope:anchor.scope}:undefined;
    const memory={version:state.version,...query,sourceApp,sourceDoc,remember,previousQuestion:previousQuestion||undefined,preview:attachment,activity:el('Activity').value,ids:picks.map(n=>n.value)};
    status('思考中 · Thinking…');
    const answer=el('Answer'); answer.replaceChildren();
    const deep=!attachment&&el('Deep').checked?state.deep?.id:undefined;
    const elfModel=(!attachment&&el('Lane').value)||undefined;
    const data=await request({mode:mode(),deep,elfModel,message:el('Question').value,memory},'/api/elf-memory/ask');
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
    el('Follow').hidden=false;
    status([data.remembered===false?'未保存问答 · Exchange not saved':'',data.model,picks.length?'本次回答 · Answer for this question':'无匹配记忆 · Answered without saved memories'].filter(Boolean).join(' · '));
    answer.scrollIntoView({block:'nearest'});
  });
  mode=tools(dlg,initial,{researchModel:()=>state?.researchModel?.id,el,clear,run,request,status,resetFollow});
  if (fromRecords) {
    el('Activity').closest('details').open=true;
    el('Manage').hidden=el('Tools').hidden=true;
    el('Manual').textContent='仅发送上述内容和问题，可能使用云端。不存入问答记录。 · Ask sends the text above and your question to the model, possibly in the cloud. This exchange stays out of shared history.';
  }
  dlg.show();
  run(async()=>{
    state=await request({op:'list'});
    manage();
  });
}
