// Loaded by Ask Elf on demand. Records stay in this signed-in shell. An app never receives the panel's data.
const t = label => PALang.t(label);
const kinds = {
  walk: '步行 · Walk', goal: '每周目标 · Weekly goal', report: '检验结果 · Lab result',
  table:'粘贴检验表格 · Paste lab table', question: '就诊问题 · Visit question', note: '笔记 · Note', suggestion: 'AI 建议 · AI suggestion',
};
function localDay() {
  const now = new Date();
  return new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
function describe(r) {
  if (r.type==='report') return [r.name,r.value,r.unit,r.range && '('+r.range+')'].filter(Boolean).join(' ');
  return r.text ?? r.minutes+' '+t('分钟 · min');
}
function button(parent,label,action) {
  const b=document.createElement('button');
  b.type='button';
  b.textContent=t(label);
  b.onclick=action;
  parent.append(b);
  return b;
}
function showCredentials(parent,data) {
  const instructions=document.createElement('div');
  instructions.innerHTML=`<small>只显示一次。请在可信客户端的授权设置中使用，勿粘贴到对话或网址。 · Shown once. Use only in your trusted client’s authorization settings. Keep this key out of chats and URLs.</small>
    <label>服务器 · MCP server<input readonly></label>
    <label>访问密钥 · Bearer token<input readonly id="prToken" type="password" autocomplete="off"></label>`;
  parent.append(instructions);
  instructions.querySelector('input').value=data.url || location.origin+'/mcp';
  const key=instructions.querySelector('#prToken');
  key.value=data.token;
  button(instructions,'显示或隐藏 · Show or hide',()=>{key.type=key.type==='password'?'text':'password';key.select();});
}
function open({request='',assistant=''}={}) {
  if (document.querySelector('#elfPersonal')) return;
  const uid=UID, token=T, ctrl=new AbortController(), dlg=document.createElement('dialog');
  dlg.id='elfPersonal';
  dlg.setAttribute('aria-labelledby','prTitle');
  dlg.innerHTML=`<style>
    #elfPersonal{width:min(530px,95vw);max-width:95vw;max-height:90dvh;overflow:auto;overscroll-behavior:contain;margin:auto;padding:0;border:0;border-radius:var(--r-card);background:var(--card);color:var(--text);font:16px/1.5 var(--font-ui)}
    #elfPersonal .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
    #elfPersonal .top{position:sticky;top:0;background:var(--card);padding:10px 18px;z-index:1;border-bottom:1px solid var(--line)}
    #elfPersonal h2{font-size:19px;flex:1;margin:0;color:inherit;letter-spacing:normal;text-transform:none}
    #elfPersonal fieldset{margin:0;min-width:0;padding:16px 18px;border:0}
    #elfPersonal :is(button,input,textarea,select){font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:var(--r-ctl);min-height:44px;padding:8px 11px;box-sizing:border-box}
    #elfPersonal :is(input,textarea,select){display:block;width:100%;min-width:0;margin:4px 0 12px}
    #elfPersonal :is(#prLines,.prChoices) label{display:flex;align-items:center;gap:10px;min-height:44px;cursor:pointer;color:inherit}
    #elfPersonal :is(#prLines,.prChoices) input{width:20px;height:20px;min-height:0;margin:0;flex:none}
    #elfPersonal textarea{resize:vertical}
    #elfPersonal select{height:44px}
    #elfPersonal button{font-size:14px;color:var(--accent);cursor:pointer}
    #elfPersonal button:disabled{opacity:.6;cursor:default}
    #elfPersonal .primary{background:var(--accent-fill);border:none;color:var(--on-accent)}
    #elfPersonal .remove{color:var(--danger)}
    #elfPersonal [hidden]{display:none!important}
    #elfPersonal .block{border-top:1px solid var(--line);padding-top:12px;margin-top:14px}
    #elfPersonal :is(small,label){display:block;font-size:14px;color:var(--muted);margin-block:6px}
    #elfPersonal [data-pa-lang-skip]{white-space:pre-wrap;overflow-wrap:anywhere}
    #elfPersonal .entry{display:block;width:100%;text-align:left;border:0;border-radius:0;border-bottom:1px solid var(--line);padding:8px 0;color:inherit;font-size:16px}
    #elfPersonal .entry span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
    #elfPersonal summary{cursor:pointer;line-height:44px;color:var(--accent)}
    #prStatus:not(:empty){margin:0 18px 16px;font-size:14px}
    #prDays{display:grid;grid-template-columns:repeat(7,minmax(44px,1fr));gap:2px;margin:10px -8px;overflow-x:auto}
    #elfPersonal #prDays button{padding:5px 1px;border:0;color:inherit;background:var(--bg)}
    #prDays i{display:block;background:var(--accent);width:35%;border-radius:4px;margin:auto}
    #elfPersonal #prTotal{padding:0;border:none;font-size:23px;font-weight:600}
    #prSummary{background:var(--bg);padding:12px;border-radius:var(--r-ctl)}
  </style>
  <div class="row top"><h2 id="prTitle"></h2><button id="prClose" aria-label="关闭 · Close">×</button></div>
  <fieldset></fieldset><div role="status" id="prStatus"></div>`;
  const $=sel=>dlg.querySelector(sel), content=$('fieldset'), status=$('#prStatus');
  const secure=!window.PADemoAuth && (location.protocol==='https:' || ['localhost','127.0.0.1','[::1]'].includes(location.hostname));
  const active=()=>dlg.open && uid===UID && token===T;
  $('#prClose').onclick=()=>dlg.close();
  dlg.onclose=()=>{ctrl.abort();dlg.remove();};
  document.body.append(dlg);
  dlg.showModal();
  let state;
  function view(title,html) {
    $('#prTitle').textContent=t(title);
    status.textContent='';
    content.innerHTML=html;
    dlg.scrollTop=0;
  }
  async function run(body,done,route='/api/personal-records') {
    if (!active() || content.disabled) return;
    let data;
    content.disabled=true;
    status.textContent=t('请稍候 · Working…');
    try {
      const res=await api(route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:ctrl.signal});
      data=await res.json();
      if (!active()) return;
      if (!res.ok || !data.ok) {
        status.textContent=data.error || t('请重新打开 · Reopen to refresh your records.');
        status.scrollIntoView({block:'nearest'});
        return;
      }
      status.textContent='';
    } catch {
      if (active()) status.textContent=t('请重新打开确认状态 · Reopen to check the saved result.');
    } finally {content.disabled=false;}
    if (active() && data?.ok) done(data);
  }
  function records(op,fields={},done=home) {
    run({op,today:localDay(),version:state?.version,...fields},data=>{
      state=data;
      done();
      if (data.duplicates) {status.textContent=t('已略过重复记录 · Skipped duplicates')+' · '+data.duplicates;status.scrollIntoView({block:'nearest'});}
    });
  }
  function call(body,done) {run(body,done,'/api/personal-assistant');}
  function reviewSharing(text,approve,cancel) {
    call({op:'connections'},({connections})=>{
      const readers=connections.filter(c=>c.sharedNotes).map(c=>c.assistant);
      view('分享笔记 · Share note',`
        <p data-pa-lang-skip></p>
        <p>以下助手及今后获准访问共享笔记的助手都可读取这条笔记和日期。 · These assistants and any you later authorize for shared notes can read this note and its date.</p>
        <strong data-pa-lang-skip></strong>
        <small>停止分享无法撤回已读副本。 · Stopping sharing cannot recall copies already read.</small>
        <div class="row"></div>`);
      $('p').textContent=text;
      $('strong').textContent=readers.join(', ')||t('暂无已授权助手 · No assistants authorized yet.');
      button(content.lastElementChild,'取消 · Cancel',cancel);
      button(content.lastElementChild,'确认分享 · Confirm sharing',approve).className='primary';
    });
  }
  function ask(question,text) {
    if (!active()) return;
    dlg.close();
    showElfMemory(t(question),text,null,'ask','@records');
  }
  function entries(parent,items) {
    for (const r of items) {
      const b=button(parent,'',()=>edit(r));
      b.className='entry';
      b.innerHTML='<small></small><span data-pa-lang-skip></span>';
      b.firstChild.textContent=r.date+' · '+t(kinds[r.type])+(r.shared?' · '+t('共享笔记 · Shared note'):'');
      b.lastChild.textContent=describe(r);
    }
  }
  function home() {
    view('我的记录 · My records',`
      <div class="row"><button id="prAdd" class="primary">添加记录 · Add record</button>
        <button id="prVisit">就诊摘要 · Visit summary</button></div>
      <section id="prWeek" class="block">
        <strong>本周步行 · Walking this week</strong>
        <div class="row"><button id="prTotal"></button><button id="prGoal"></button></div>
        <div id="prDays"></div><small>— 表示未记录 · — No entry</small>
        <details id="prReviewWeek"><summary>每周回顾 · Weekly review</summary>
          <div data-pa-lang-skip id="prRecap"></div>
          <button id="prTask"></button>
          <p data-pa-lang-skip id="prWeekText"></p>
          <small>仅在提问后发送以上记录 · Send the figures above only when you submit your question.</small>
          <button id="prAskWeek">问小精灵 · Ask Elf</button>
          <button id="prBuild">创建步行应用 · Build a walking tracker</button>
        </details>
      </section>
      <section class="block"><strong>记录 · Entries</strong><div id="prEntries"></div></section>`);
    const {week:w,records:list}=state;
    $('#prAdd').onclick=()=>edit();
    $('#prVisit').onclick=visit;
    if (secure) button($('#prVisit').parentNode,'管理助手 · Manage assistants',()=>assistants()).id='prAssistants';
    $('#prGoal').textContent=w.goal?t('目标 · Goal')+' '+w.goal:t('设置目标 · Set goal');
    $('#prGoal').onclick=()=>edit(list.find(r=>r.type==='goal')||{type:'goal'});
    const total=w.days.some(d=>d.minutes!=null)?w.total+' '+t('分钟 · min'):'—';
    $('#prTotal').textContent=total;
    const walks=list.filter(r=>r.type==='walk' && r.date>=w.start && r.date<=w.end);
    $('#prTotal').onclick=()=>showWalks(w.start+' – '+w.end,walks,localDay());
    const max=Math.max(1,...w.days.map(d=>d.minutes||0));
    for (const d of w.days) {
      const b=button($('#prDays'),'',()=>showWalks(d.date,walks.filter(r=>r.date===d.date),d.date));
      const day=new Date(d.date+'T12:00:00').toLocaleDateString(PALang.get()==='zh'?'zh':'en',{weekday:'narrow'});
      b.title=d.date;
      b.setAttribute('aria-label',d.date+' '+(d.minutes??'—'));
      const bar=document.createElement('i'),height=d.minutes?Math.max(2,Math.round(36*d.minutes/max)):0;
      bar.style.height=height+'px';
      bar.style.marginTop=(36-height)+'px';
      b.append(day,bar,String(d.minutes??'—'));
    }
    $('#prRecap').textContent=w.suggestion;
    $('#prTask').textContent=w.taskAdded?t('已加入任务 · Added to Tasks'):t('加入任务 · Add to Tasks');
    $('#prTask').disabled=w.taskAdded||!w.suggestion;
    $('#prTask').onclick=()=>{
      // Never approve a different task when this screen sits open across a week boundary.
      if (localDay()<w.start || localDay()>w.end) return records('list');
      records('task',{today:w.start},()=>{home();$('#prReviewWeek').open=true;});
    };
    $('#prBuild').onclick=()=>{
      if (!active()) return;
      dlg.close();
      window.PAStudio.open({example:'walking'});
    };
    const weekText=w.start+' – '+w.end+'\n'+t('步行 · Walking')+' '+total+
      (w.goal?' / '+w.goal+' '+t('分钟 · min')+' • '+t('剩余 · Remaining')+' '+w.remaining+' '+t('分钟 · min'):'')+
      '\n'+w.days.filter(d=>d.minutes!=null).map(d=>d.date+' '+d.minutes+' '+t('分钟 · min')).join('\n');
    $('#prWeekText').textContent=weekText;
    $('#prAskWeek').onclick=()=>ask('本周进展如何？ · How am I doing this week?',weekText);
    if (!list.length) $('#prEntries').textContent=t('添加步行、检验结果或笔记 · Add a walk, a lab result or a note.');
    entries($('#prEntries'),list);
  }
  function showWalks(title,items,date) {
    view(title,'<div class="row"></div><div id="prWalks"></div>');
    button(content.firstChild,'返回 · Back',home);
    button(content.firstChild,'添加步行 · Add walk',()=>edit({date,type:'walk'}));
    entries($('#prWalks'),items);
  }
  function edit(r={}) {
    view(r.id?'编辑记录 · Edit record':'添加记录 · Add record',`
      <form autocomplete="off">
        <label>类型 · Type<select name="type" id="prType"></select></label>
        <label id="prWhen">日期 · Date<input name="date" type="date" id="prDate" required min="1900-01-01" max="9999-12-31"></label>
        <label>来源 · Source<input name="source" id="prSource" maxlength="100" required></label>
        <label data-fields="walk goal">分钟 · Minutes<input name="minutes" id="prMinutes" type="number" inputmode="numeric" min="1" required></label>
        <div data-fields="report">
          <label>项目 · Test name<input name="name" maxlength="80" required></label>
          <label>结果 · Result<input name="value" maxlength="18" inputmode="decimal" required></label>
          <label>单位 · Unit<input name="unit" maxlength="30" required></label>
          <label>参考范围（选填） · Reference range (optional)<input name="range" maxlength="60"></label>
        </div>
        <label data-fields="table">粘贴最多 50 行，不含标题。请用制表符或逗号分隔，勿使用引号。 · Paste up to 50 rows without headers. Use tabs or commas, no quotes.
          <small>日期、项目、结果、单位、参考范围（选填） · Date, test name, result, unit, optional range</small>
          <textarea name="table" rows="4" required maxlength="12000" placeholder="2026-11-04,Marker A,42,U/L,20-50"></textarea>
        </label>
        <label data-fields="question suggestion note">输入或粘贴摘录 · Type or paste an excerpt<textarea name="text" id="prText" rows="4" required></textarea></label>
        <div class="row"><button id="prReview" class="primary">预览 · Review</button></div>
      </form>`);
    const form=$('form'), type=$('#prType');
    for (const [key,label] of Object.entries(kinds)) type.add(new Option(t(label),key));
    for (const [key,v] of Object.entries({date:localDay(),source:t('本人 · Me'),...r})) {
      const input=form.elements.namedItem(key);
      if (input) input.value=v;
    }
    const fields=()=>{
      for (const group of content.querySelectorAll('[data-fields]')) {
        group.hidden=!group.dataset.fields.split(' ').includes(type.value);
        for (const input of group.querySelectorAll('input,textarea')) input.disabled=group.hidden;
      }
      $('#prWhen').hidden=$('#prDate').disabled=type.value==='table';
      $('#prMinutes').max=type.value==='goal'?10080:1440;
      $('#prText').maxLength=type.value==='question'?400:2000;
    };
    type.onchange=fields;
    fields();
    if (r.id) for (const option of type.options) option.disabled=option.value!==r.type;
    button($('.row:not(.top)'),'取消 · Cancel',home);
    // Offer sharing only for the saved version, never an unsaved draft from Review → Edit.
    if (secure && r.type==='note' && state.records.includes(r)) {
      const share=r.shared?()=>records('unshare',{id:r.id}):
        ()=>reviewSharing(r.date+'\n'+r.text,()=>records('share',{id:r.id}),()=>edit(r));
      const action=button(form,r.shared?'停止分享 · Stop sharing':'分享笔记 · Share note',share);
      action.id=r.shared?'prUnshare':'prShare';
      const hint=document.createElement('small');
      if (r.shared) hint.textContent=t('修改笔记后会停止分享。 · Changing the note stops sharing.');
      form.append(hint);
      form.oninput=()=>{
        action.disabled=true;
        hint.textContent=t('请先保存修改。修改笔记后会停止分享。 · Save your changes first. Changing the note stops sharing.');
      };
    }
    if (r.id) button($('.row:not(.top)'),'删除 · Delete',()=>{
      if (confirm(t('删除这条记录？ · Delete this entry?'))) records('delete',{id:r.id});
    }).className='remove';
    form.onsubmit=e=>{
      e.preventDefault();
      const record=Object.fromEntries(new FormData(form));
      if (r.id) record.id=r.id;
      if (record.minutes) record.minutes=Number(record.minutes);
      if (record.text && record.text.length>$('#prText').maxLength) {
        status.textContent=t('请缩短内容 · Shorten this entry to ')+$('#prText').maxLength;
        return;
      }
      let batch;
      if (record.type==='table') {
        const rows=record.table.trim().split(/\r?\n/).map(line=>line.split(line.includes('\t')?'\t':',').map(x=>x.trim()));
        if (rows.length>50 || record.table.includes('"') || rows.some(row=>row.length<4 || row.length>5 || row.slice(0,4).some(x=>!x))) {
          status.textContent=t('请检查每行的列数及内容 · Check the rows. Each needs a date, test name, result and unit.');
          return;
        }
        batch=rows.map(([date,name,value,unit,range])=>({type:'report',source:record.source,date,name,value,unit,range}));
      }
      view('确认保存 · Review entry','<strong></strong><p data-pa-lang-skip></p><div class="row"></div>');
      $('strong').textContent=t(kinds[record.type]);
      $('p').textContent=[record.source,...(batch||[record]).map(item=>item.date+'  '+describe(item))].join('\n');
      const row=$('.row:not(.top)');
      button(row,'修改 · Edit',()=>edit(record));
      const save=button(row,'保存 · Save',()=>batch?records('import',{records:batch}):records('save',{record}));
      save.id='prSave';
      save.className='primary';
    };
  }
  function visit() {
    const s=state.summary;
    view('就诊摘要 · Visit summary',`
      <div class="row"><button id="prBack">返回 · Back</button><button id="prReport">添加结果 · Add result</button>
      <button id="prQuestion">添加问题 · Add question</button></div>
      <div id="prSummary" data-pa-lang-skip></div>`);
    $('#prBack').onclick=home;
    $('#prReport').onclick=()=>edit({type:'report'});
    $('#prQuestion').onclick=()=>edit({type:'question'});
    $('#prSummary').textContent=s?.text || t('添加检验结果或问题生成摘要 · Add a lab result or question for a summary.');
    if (!s) return;
    const refs=document.createElement('div');
    refs.className='row';
    content.append(refs);
    for (const [i,id] of s.refs.entries()) {
      const r=state.records.find(r=>r.id===id);
      if (r) button(refs,'['+(i+1)+'] '+t('原文 · Source'),()=>edit(r));
    }
    const note=document.createElement('small');
    note.textContent=t('核对后再提问。仅提交问题时才向 AI 发送以上摘要。 · Check the summary first. It goes to AI only when you submit your question.');
    content.append(note);
    const prompt='两次结果有何变化？我记录了哪些问题？ · What changed between my reports and what questions did I save?';
    button(content,'询问摘要 · Ask about summary',()=>ask(prompt,s.text)).id='prAsk';
    button(content,'导出 · Export',()=>{
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([s.text],{type:'text/plain;charset=utf-8'}));
      link.download='visit-summary.txt';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    });
    if (!secure) return;
    const box=document.createElement('div');
    box.className='block';
    content.append(box);
    function connection(body) {run(body,render,'/api/personal-assistant');}
    function render(data) {
      box.oninput=null;
      box.replaceChildren();
      if (data.active) {
        const info=document.createElement('div');
        info.dataset.paLangSkip='';
        info.textContent=data.assistant+' • '+t('有效期至 · Connected until')+' '+new Date(data.expiresAt).toLocaleString();
        box.append(info);
        button(box,'断开连接 · Disconnect',()=>connection({op:'disconnect'})).id='prDisconnect';
        if (data.token) {
          showCredentials(box,data);
        }
        return;
      }
      const choose=button(box,'连接助手 · Connect an assistant',()=>{
        choose.remove();
        box.innerHTML=`<label>助手名称 · Assistant name<input id="prAssistant" maxlength="80" autocomplete="off"></label>
          <small>勾选允许读取的内容。请去除个人标识。 · Select only what you want to share. Check for identifying details.</small>
          <div id="prLines"></div>
          <small>持密钥者均可读取勾选内容，最长 24 小时。断开连接无法撤回已读副本。 · Anyone with the key can read the selected lines for up to 24 hours. Disconnecting cannot recall copies already shared.</small>`;
        const lines=s.text.split('\n').filter(Boolean);
        const selected=()=>lines.filter((line,i)=>checks[i].checked).join('\n');
        const checks=lines.map(line=>{
          const label=document.createElement('label'), check=document.createElement('input');
          check.type='checkbox';
          label.dataset.paLangSkip='';
          label.append(check,line);
          $('#prLines').append(label);
          return check;
        });
        const assistant=$('#prAssistant');
        const share=button(box,'允许只读 · Allow read-only access',()=>connection({
          op:'connect',assistant:assistant.value.trim(),summary:selected(),revision:s.revision,
        }));
        share.id='prConnect';
        share.disabled=true;
        box.oninput=()=>{share.disabled=!assistant.value.trim() || !selected();};
        button(box,'取消 · Cancel',()=>render({active:false}));
      });
      choose.id='prChoose';
    }
    connection({op:'status'});
  }
  async function assistants(nonce) {
    view('管理助手 · Manage assistants','');
    try {
      const {openPanel}=await import('./assistant-panel.js');
      if (active()) openPanel({nonce,uid,$,content,view,button,t,showCredentials,localDay,reviewSharing,
        back:()=>records('list'),call});
    } catch {
      if (active()) status.textContent=t('无法连接，请重试 · Unable to connect. Please try again.');
    }
  }
  if (assistant && secure) return assistants(assistant);
  records('list',{},()=>request?edit({type:'note',text:request}):home());
}
window.PAPersonal={open};
