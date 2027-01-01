// Private shell only. Never place source text, credentials or proposals into HTML.
export function openPanel({nonce,uid,$,content,view,button,t,showCredentials,localDay,back,call,reviewSharing}) {
  function line(parent,text,tag='p') {
    const el=document.createElement(tag);
    el.dataset.paLangSkip='';
    el.textContent=text;
    parent.append(el);
    return el;
  }
  const title='管理助手 · Manage assistants';
  const url=location.origin+'/mcp';
  const sharedAccess='可读取过去和今后标为共享的所有笔记 · Read all past and future notes marked as shared';
  const captureHint='使用此连接时，助手可能主动建议记录决定、想法或待办事项。建议可能含敏感信息，请核对后再保存。 · While using this connection, the assistant may suggest decisions, insights or tasks. Drafts may contain sensitive details. Review before saving.';
  const journalAccess='直接保存到日记 · Save directly to Journal';
  const journalHint='仅授权可信助手。可直接新建私人日记，无需在此审核。此权限不允许读取、修改或删除。随时可在管理助手中撤销。 · Only allow a trusted assistant. It can create private Journal entries without Super Elf review. This grants no read, edit or delete access. Revoke anytime in Manage assistants.';
  const refreshHint='如未看到新工具，请在助手中刷新工具列表。 · If the new tool is missing, refresh tools in your assistant.';

  const notesTitle='日记和圣经权限 · Journal & Bible access';
  const noteLabels={
    journalRead:'读取所有日记文字 · Read all typed Journal entries',
    journalInk:'包含日记手写识别文字（需读取权限） · Include recognized Journal handwriting (requires Journal read access)',
    journalAppend:'在现有日记末尾添加文字 · Append to existing Journal entries',
    bibleRead:'读取所有圣经笔记文字 · Read all typed Bible notes',
    bibleAppend:'添加圣经笔记文字 · Add to Bible notes'
  };
  const noteHint='包含过去及未来的笔记。直接添加无需审核，无法覆盖或删除。 · Includes past and future notes. Additions need no review. The assistant cannot overwrite or delete notes.';
  const granted=c=>Object.keys(noteLabels).filter(k=>c[k]).map(k=>t(noteLabels[k]));
  function noteChoices(box,c,update){
    box.className='prChoices';
    line(box,t(noteHint),'small');
    const inputs={};
    for (const [k,label] of Object.entries(noteLabels)){
      const check=document.createElement('input');
      check.type='checkbox';
      check.checked=!!c[k];
      check.id='ap-'+k;
      check.onchange=update;
      line(box,t(label),'label').prepend(check);
      inputs[k]=check;
    }
    const syncInk=()=>{
      inputs.journalInk.disabled=!inputs.journalRead.checked;
      if(inputs.journalInk.disabled) inputs.journalInk.checked=false;
    };
    inputs.journalRead.onchange=()=>{syncInk();update();};
    syncInk();
    return ()=>Object.fromEntries(Object.entries(inputs).filter(([k,el])=>el.checked!==!!c[k]).map(([k,el])=>[k,el.checked]));
  }

  function editNotes(c) {
    view(notesTitle,'');
    line(content,c.assistant+' · '+t('账户 · Account')+' '+uid,'strong');
    const changes=noteChoices(line(content,'','div'),c,()=>{ save.disabled=!Object.keys(changes()).length; });
    line(content,t(refreshHint),'small');
    const actions=line(content,'','div');
    actions.className='row';
    button(actions,'取消 · Cancel',manage);
    const save=button(actions,'保存权限 · Save permissions',()=>call({op:'noteAccess',id:c.id,...changes()},manage));
    save.className='primary';
    save.disabled=true;
  }

  function reviewJournal(c) {
    view(journalAccess,'');
    line(content,c.assistant+' · '+t('账户 · Account')+' '+uid,'strong');
    line(content,t(journalHint));
    line(content,t(refreshHint),'small');
    const actions=line(content,'','div');
    actions.className='row';
    button(actions,'取消 · Cancel',manage);
    button(actions,'确认授权 · Confirm access',()=>call({op:'journal',id:c.id,journal:true},manage)).className='primary';
  }

  function manage() {
    view(title,'<div class="row" id="apActions"></div><div id="apInbox"></div><section class="block" id="apList"></section>');
    button($('#apActions'),'返回 · Back',back);
    call({op:'connections'},data=>{
      button($('#apActions'),'创建密钥 · Create key',()=>choose()).id='apNew';
      const list=$('#apList');
      line(list,t('已连接 · Connected')+' · '+data.connections.length,'strong');
      for (const c of data.connections) {
        const card=line(list,'','section');
        card.className='block';
        line(card,c.assistant,'strong');
        const permissions=[];
        if (c.read) permissions.push(t('已选摘录 · Selected excerpts'));
        if (c.sharedNotes) permissions.push(t('共享笔记 · Shared notes'));
        if (c.write) permissions.push(t(c.capture?'主动建议 · Proactive suggestions':'可提交待审笔记 · Can propose notes'));
        if (c.journal) permissions.push(t(journalAccess));
        permissions.push(...granted(c));
        line(card,permissions.join(' · '),'small');
        line(card,c.expiresAt===null?t('直到撤销 · Until revoked'):t('有效期至 · Until')+' '+new Date(c.expiresAt).toLocaleString(),'small');
        const actions=line(card,'','div');
        actions.className='row';
        if (c.journal) {
          line(card,t(refreshHint),'small');
          button(actions,'撤销日记写入 · Revoke Journal saves',()=>call({op:'journal',id:c.id,journal:false},manage));
        } else if (c.journal===false) button(actions,'允许直接保存日记 · Allow Journal saves',()=>reviewJournal(c));
        if (typeof c.journalRead==='boolean') button(actions,notesTitle,()=>editNotes(c));
        button(actions,'断开连接 · Disconnect',()=>call({op:'disconnect',id:c.id},manage));
      }
      line(list,t('服务器 · MCP server'),'small').className='block';
      line(list,data.url||url);
      call({op:'inbox'},({items})=>{
        const box=$('#apInbox');
        if (!items.length) return;
        box.className='block';
        line(box,t('待审核 · For your review')+' · '+items.length,'strong');
        for (const item of items) {
          const card=line(box,'','section');
          card.className='block';
          line(card,item.assistant,'strong');
          line(card,item.text);
          const actions=line(card,'','div');
          actions.className='row';
          const save=share=>call({op:'approve',id:item.id,today:localDay(),share},manage);
          button(actions,'存入我的记录 · Save to My records',()=>save(false));
          button(actions,'保存并分享 · Save & share',()=>reviewSharing(item.text,()=>save(true),manage));
          button(actions,'拒绝 · Reject',()=>call({op:'reject',id:item.id},manage));
        }
      });
    });
  }

  // The server provides the verified OAuth client name and its registered redirect.
  function redirect({redirect}) {
    if (new URL(redirect).protocol==='https:') location.replace(redirect);
  }
  function choose(client={}) {
    const picked=new Map();
    const cancel=()=>nonce?call({op:'deny',nonce},redirect):manage();
    const format=item=>item.title+'\n'+item.text;
    view('连接助手 · Connect an assistant',`
      <label>助手名称 · Assistant name<input id="apName" maxlength="80" autocomplete="off"></label>
      <div>
        <label>分享来源 · Share from<select id="apSource"></select></label>
        <input aria-label="关键词 · Keyword" id="apQuery" type="search" maxlength="160" placeholder="关键词（可选） · Keyword (optional)">
        <button id="apFind">查看摘录 · Find excerpts</button>
      </div>
      <div id="apItems" class="prChoices"></div>
      <div class="prChoices block">
        <label><input type="checkbox" id="apShared">${t(sharedAccess)}</label>
        <label><input type="checkbox" id="apWrite">允许提交笔记，由我审核 · Allow note suggestions for my review</label>
        <label hidden><input type="checkbox" id="apCapture">无需我开口即可建议记录 · Suggest notes without waiting for me to ask</label>
        ${nonce?'<label><input type="checkbox" id="apJournal">'+t(journalAccess)+'</label>':''}
      </div>
      ${nonce?'<details><summary>'+t(notesTitle)+'</summary><div id="apNotes"></div></details>':''}
      <div class="row" id="apButtons"></div>`);
    const name=$('#apName'), source=$('#apSource'), query=$('#apQuery'), items=$('#apItems'), write=$('#apWrite');
    const shared=$('#apShared'), capture=$('#apCapture'), journal=$('#apJournal');
    const notes=nonce?noteChoices($('#apNotes'),{},update):()=>({});
    if (nonce) {
      name.value=client.assistant;
      name.readOnly=true;
      journal.onchange=update;
    }
    const reviewButton=button($('#apButtons'),'',review);
    reviewButton.id='apReview';
    reviewButton.className='primary';
    button($('#apButtons'),'取消 · Cancel',cancel);
    function update() {
      capture.parentElement.hidden=!write.checked;
      if (!write.checked) capture.checked=false;
      reviewButton.textContent=t('核对 · Review')+(picked.size?' ('+picked.size+'/8)':'');
      reviewButton.disabled=!name.value.trim() || (!picked.size&&!write.checked&&!shared.checked&&!journal?.checked&&!Object.keys(notes()).length);
      for (const check of items.querySelectorAll('input')) check.disabled=!check.checked && picked.size>=8;
    }
    for (const [id,label] of Object.entries({records:'我的记录 · My records',visit:'就诊摘要 · Visit summary',notes:'手写 · Journal',bible:'圣经 · Bible',
      'smart-notebook':'智能笔记本 · Smart Notebook',tasks:'任务 · Tasks'})) source.add(new Option(t(label),id));
    source.onchange=()=>{
      query.hidden=source.value==='visit';
      query.value='';
      items.replaceChildren();
    };
    source.onchange();
    name.oninput=write.onchange=shared.onchange=update;
    update();
    $('#apFind').onclick=()=>call({op:'sources',source:source.value,query:query.value.trim()},data=>{
      items.replaceChildren();
      if (!data.items.length) line(items,t('没有相关记录 · No matching entries.'));
      for (const item of data.items) {
        const check=document.createElement('input');
        check.type='checkbox';
        const key=source.value+'|'+item.id;
        check.checked=picked.has(key);
        check.onchange=()=>{
          if (check.checked) picked.set(key,item);
          else picked.delete(key);
          update();
        };
        line(items,format(item),'label').prepend(check);
      }
      update();
    });
    function review() {
      const request={op:'connect',assistant:name.value.trim(),items:[...picked.values()],write:write.checked,
        capture:capture.checked,sharedNotes:shared.checked,journal:journal?.checked,nonce,...notes()};
      const previous=[...content.childNodes];
      view('确认权限 · Review access','');
      line(content,request.assistant+' · '+t('账户 · Account')+' '+uid,'strong');
      line(content,t(nonce?(client.renewable
        ?'仅在您发起连接时允许。重启和更新后仍有效，直到撤销。 · Allow only if you started this connection. Access survives restarts and updates until revoked.'
        :'仅在您发起连接时允许，有效期为 15 分钟。 · Allow only if you started this connection. Temporary access lasts up to 15 minutes.')
        :'持密钥者可使用以下权限，最长 24 小时，重启即失效。 · Anyone with the key can use these permissions for up to 24 hours or until restart.'));
      if (request.write) line(content,t(request.capture?captureHint:'可提交笔记，您确认后才保存。 · Proposed notes require your approval.'));
      if (request.journal) {
        line(content,t(journalHint),'strong');
        line(content,t(refreshHint),'small');
      } else if (!request.write && !request.journalAppend && !request.bibleAppend) line(content,t('只读 · Read only'));
      const requested=granted(request);
      if (requested.length) {
        for (const label of requested) line(content,label,'strong');
        line(content,t(noteHint),'small');
      }
      if (request.sharedNotes) line(content,t(sharedAccess),'strong');
      if (request.items.length) line(content,t('可读取以下摘录 · Can read these excerpts'),'strong');
      else if (!request.sharedNotes&&!request.journalRead&&!request.bibleRead) line(content,t('不可读取任何记录 · No read access'),'strong');
      for (const item of request.items) line(content,format(item)).className='block';
      line(content,t('更改密码或所选内容可能使连接失效。断开连接无法收回副本。 · Changing your PIN or selected excerpts can end access. Disconnecting cannot recall shared copies.'),'small');
      const actions=line(content,'','div');
      actions.className='row';
      button(actions,'修改 · Edit',()=>{
        view('连接助手 · Connect an assistant','');
        content.append(...previous);
      });
      button(actions,'取消 · Cancel',cancel);
      const allow=button(actions,'允许连接 · Allow access',()=>call(request,data=>{
        if (nonce) return redirect(data);
        view('密钥已创建 · Key created','');
        showCredentials(content,data);
        button(content,'完成 · Done',manage);
      }));
      allow.id='apAllow';
      allow.className='primary';
    }
  }
  if (nonce) call({op:'preview',nonce},choose);
  else manage();
}
