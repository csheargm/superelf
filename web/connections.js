// Loaded by the shell on demand. No app frame receives account settings or model output.
(() => {
  const names = {notes:'手写 · Journal', 'smart-notebook':'智能笔记 · Smart Notebook', bible:'圣经笔记 · Bible notes'};
  function open({slug, request = ''} = {}) {
    if (document.querySelector('#elfConnections')) return;
    const uid = UID, token = T, ctrl = new AbortController();
    const dlg = document.createElement('dialog');
    dlg.id = 'elfConnections';
    dlg.setAttribute('aria-labelledby','linkTitle');
    dlg.innerHTML = `<style>
      #elfConnections{width:min(94vw,510px);max-height:90dvh;margin:auto;box-sizing:border-box;border:0;border-radius:18px;background:var(--card,#fff);color:var(--text,#222);font:16px/1.5 system-ui;padding:18px}
      #elfConnections .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0}
      #elfConnections button,#elfConnections select,#elfConnections input,#elfConnections textarea{border:1px solid var(--line,#ccc);background:transparent;color:inherit;min-height:44px;padding:7px 10px;box-sizing:border-box;font:inherit;border-radius:12px;max-width:100%}
      #elfConnections button{cursor:pointer;font-size:14px}
      #elfConnections button:disabled{opacity:.5}
      #elfConnections textarea{width:100%;display:block;resize:vertical}
      #elfConnections fieldset{border:none;padding:0;margin:0;min-width:0}
      #elfConnections article{border-top:1px solid var(--line,#ccc);padding-top:10px;margin-top:12px;overflow-wrap:anywhere}
      #elfConnections #linkEnable{background:#176452;color:white}
    </style>
    <div class="row"><strong id="linkTitle" style="flex:1">连接应用 · Connect apps</strong>
      <button id="linkClose" aria-label="关闭 · Close">×</button></div>
    <fieldset>
      <textarea id="linkRequest" rows="2" maxlength="800" aria-label="Describe your rule" placeholder="Send marked tasks from Journal to Tasks"></textarea>
      <div class="row"><button id="linkPlan">AI 预览 · AI preview</button>
      <button id="linkStudio">改进应用 · Improve in Studio</button></div>
      <small>AI 仅接收上面的请求 · AI preview sends only your request above.</small>
      <article>
      <div class="row"><select aria-label="Source"></select> → 任务 · Tasks</div>
      <label>标记 · Marker #<input id="linkTag" maxlength="24" value="task" size="10"></label>
      <p id="linkExample"></p>
      <p>仅新增的标记文字 · On save, copy only new typed markers to your own Tasks. Existing items stay untouched.</p>
      <button id="linkEnable">启用 · Enable</button></article>
      <div id="linkRules"></div>
    </fieldset>
    <div role="status"></div>`;
    const $ = sel => dlg.querySelector(sel), active = () => dlg.open && uid === UID && token === T;
    const source = $('select'), tag = $('#linkTag'), input = $('textarea'), status = $('[role=status]');
    for (const [value,label] of Object.entries(names)) source.add(new Option(label,value));
    if (Object.hasOwn(names,slug)) source.value = slug;
    input.value = request;
    let rules = [];
    function preview() {
      $('#linkExample').textContent = '#'+tag.value+'[Buy milk] → ☐ Buy milk';
      $('#linkEnable').disabled = rules.some(r=>r.source === source.value && r.enabled) || !/^[\p{L}\p{N}_-]{1,24}$/u.test(tag.value);
      $('#linkPlan').disabled = !input.value.trim();
    }
    function render() {
      $('#linkRules').replaceChildren();
      for (const r of rules) {
        const item = document.createElement('article');
        const title = document.createElement('strong');
        title.textContent = names[r.source];
        const state = document.createElement('span');
        state.textContent = r.enabled?'已启用 · On':'已停用 · Off';
        item.append(title,'  #'+r.tag+' → Tasks  ',state);
        const buttons = document.createElement('div');
        buttons.className = 'row';
        function action(label, op) {
          const btn = document.createElement('button');
          btn.textContent = label;
          btn.dataset.op = op;
          btn.onclick = () => run({action:op,source:r.source,tag:r.tag});
          buttons.append(btn);
        }
        if (r.enabled) action('停用 · Disable','disable');
        else action('重启 · Enable again','enable');
        if (r.count) action('撤销 · Undo last '+r.count,'undo');
        item.append(buttons);
        if (r.error) item.append(r.error);
        $('#linkRules').append(item);
      }
      preview();
    }
    async function run(body) {
      if (!active() || $('fieldset').disabled) return;
      $('fieldset').disabled = true;
      status.textContent = '请稍候 · Working…';
      try {
        const response = await api('/api/elf-connections',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:ctrl.signal});
        const data = await response.json();
        if (!active()) return;
        if (!response.ok || !data.ok) { status.textContent = data.error || '未完成 · Could not complete'; return; }
        status.textContent = '';
        if (body.action === 'plan') {
          source.value = data.source;
          tag.value = data.tag;
          preview();
        } else {
          rules = data.rules;
          render();
        }
      } catch {
        if (active()) status.textContent = '请重新打开以确认状态 · Reopen to check the current status.';
      } finally { $('fieldset').disabled = false; }
    }
    dlg.oninput = preview;
    $('#linkEnable').onclick = () => run({action:'enable',source:source.value,tag:tag.value});
    $('#linkPlan').onclick = () => run({action:'plan',request:input.value.trim()});
    $('#linkStudio').onclick = () => {
      if (active()) window.PAStudio.open({slug:source.value,request:input.value.trim()});
      dlg.close();
    };
    $('#linkClose').onclick = () => dlg.close();
    dlg.onclose = () => { ctrl.abort(); dlg.remove(); };
    document.body.append(dlg);
    dlg.showModal();
    preview();
    run({action:'list'});
  }
  window.PAConnections = {open};
})();
