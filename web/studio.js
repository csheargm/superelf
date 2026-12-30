import { mountChecks } from './studio-checks.js';

// Loaded only on demand. Drafts never enter the shell's app frame or its message bridge.
function staticPreview(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  // An inert template avoids fetching anything during parsing. Remove navigation as
  // well as active content, since sandboxed links could still replace their own frame.
  template.content.querySelectorAll('script,base,meta,link,noscript,iframe,object,embed,template,svg,math').forEach(el => el.remove());
  template.content.querySelectorAll('[href],[action],[formaction],[srcset]').forEach(el => {
    for (const name of ['href','action','formaction','srcset']) el.removeAttribute(name);
  });
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">
    <meta name="viewport" content="width=device-width, initial-scale=1">${template.innerHTML}`;
}

function saveProposal(title, request) {
  const file = new Blob([title, '\n\n', request], {type:'text/plain;charset=utf-8'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = 'superelf-proposal.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

function open({slug = '', request = ''} = {}) {
  if (document.querySelector('#elfStudioPanel')) return;
  const uid = UID, token = T;
  const dialog = document.createElement('dialog');
  dialog.id = 'elfStudioPanel';
  dialog.setAttribute('aria-labelledby','studioHeading');
  dialog.innerHTML = `
    <style>
      #elfStudioPanel {width:min(92vw,680px);max-height:90dvh;overflow:auto;box-sizing:border-box;margin:auto;padding:18px;font:16px/1.5 system-ui;
        border:none;border-radius:20px;background:var(--card,#fff);color:var(--text,#163c36);overscroll-behavior:contain}
      #elfStudioPanel::backdrop {background:#07191970}
      #elfStudioPanel .studioRow {display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0}
      #elfStudioPanel button,#elfStudioPanel textarea,#elfStudioPanel select {font:inherit;color:inherit;background:transparent;
        min-height:44px;border:1px solid #82969380;padding:8px;border-radius:12px;box-sizing:border-box}
      #elfStudioPanel select {min-width:0;flex:1 1 145px;max-width:100%}
      #elfStudioPanel textarea {width:100%;margin:8px 0;resize:vertical}
      #elfStudioPanel button {font-size:14px;cursor:pointer}
      #elfStudioPanel button.primary {background:#11685e;color:white}
      #elfStudioPanel button:disabled {opacity:.55}
      #elfStudioPanel [hidden] {display:none!important}
      #elfStudioPanel #studioStatic {display:block;width:100%;height:35dvh;background:white;border:1px solid #82969380;border-radius:10px}
      #elfStudioPanel small {display:block;font-size:.88em;line-height:1.4}
      #elfStudioPanel pre {white-space:pre-wrap;overflow-wrap:anywhere;max-height:200px;overflow:auto}
    </style>
    <div class="studioRow"><strong id="studioHeading" style="flex:1">个人应用工坊 · Personal app studio</strong>
      <button id="studioClose" aria-label="关闭 · Close" autofocus>✕</button></div>
    <div class="studioRow">
      <select id="studioSource" aria-label="应用 · App"><option value="">新应用 · New app</option></select>
      <select id="studioModel" aria-label="模型 · Model"><option value="">自动选择模型 · Auto model</option></select>
    </div>
    <label id="studioCopy" hidden><input id="studioFork" type="checkbox"> <span>制作个人副本 · Make a personal copy</span></label>
    <textarea id="studioRequest" rows="3" aria-label="需求 · Request" placeholder="想创建或修改什么？ · What should we build or change?"></textarea>
    <small>模型会收到你的要求和所选应用的代码。 · The model receives your request and the selected app’s code.</small>
    <div class="studioRow">
      <button id="studioDraft" class="primary">生成草稿 · Draft app</button>
      <button id="studioDiscard" hidden>丢弃草稿 · Discard draft</button>
      <button id="studioUndo" hidden>还原上一版 · Restore previous version</button>
      <button id="studioOpen" hidden>打开应用 · Open app</button>
    </div>
    <div id="studioStatus" role="status"></div>
    <section id="studioPreview" hidden>
      <strong data-pa-lang-skip></strong>
      <small>静态预览。动态内容可能为空，安装后可测试交互。 · Static preview. Dynamic content may be blank. Install to test interactions.</small>
      <iframe id="studioStatic" sandbox="" referrerpolicy="no-referrer" title="静态预览 · Static preview"></iframe>
      <div id="studioChecks"></div>
      <details><summary>检查代码 · Inspect code</summary><pre data-pa-lang-skip></pre></details>
      <div class="studioRow"><button class="primary" id="studioInstall">为我安装 · Install for me</button></div>
    </section>
    <div class="studioRow" id="studioExtras">
      <button id="studioConnect">连接应用 · Connect apps</button>
      <button id="studioProposal">下载核心改进建议 · Download core proposal</button>
    </div>`;
  const $ = sel => dialog.querySelector(sel);
  const source = $('#studioSource'), fork = $('#studioFork'), input = $('#studioRequest');
  const status = $('#studioStatus'), preview = $('#studioPreview');
  const controller = new AbortController();
  let apps = [], draft = null, busy = false;
  const current = () => apps.find(app => app.slug === source.value);
  const active = () => dialog.open && token === T && uid === UID;
  function update() {
    const app = current();
    for (const el of dialog.querySelectorAll('button:not(#studioClose),select,textarea,input')) {
      if (!el.closest('#studioChecks')) el.disabled = busy;
    }
    $('#studioChecks').inert = busy;
    source.disabled = busy || !!draft;
    fork.disabled = busy || !!draft || !!app?.builtin;
    $('#studioCopy').hidden = !app;
    $('#studioDraft').disabled = busy || !input.value.trim();
    $('#studioDraft').textContent = draft ? '修改草稿 · Revise draft' : '生成草稿 · Draft app';
    $('#studioProposal').disabled = busy || !input.value.trim();
    $('#studioUndo').hidden = !!draft || !app?.canUndo;
    $('#studioOpen').hidden = !!draft || !app;
    $('#studioExtras').hidden = !!draft;
    $('#studioDiscard').hidden = preview.hidden = !draft;
    $('#studioInstall').disabled = busy || !!input.value.trim();
  }
  function select(value) {
    source.value = value;
    fork.checked = !!current()?.builtin;
    status.textContent = '';
    update();
  }
  async function send(action, fields = {}) {
    const res = await api('/api/studio', {method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({action,...fields}), signal:controller.signal});
    const data = await res.json();
    if (!res.ok || !data.ok) {
      if (data.code === 'stale') clearPreview();
      throw new Error(data.error || '请求失败 · Request failed');
    }
    return data;
  }
  async function run(label, work) {
    if (!active()) return dialog.close();
    if (busy) return;
    busy = true;
    update();
    status.textContent = label;
    try { await work(); }
    catch (err) { status.textContent = err.message; }
    finally {
      busy = false;
      if (active()) update();
      else dialog.close();
    }
  }
  function resetChecks() {
    // Retire the host as well, so a late sample result cannot mark a new draft failed.
    const host = document.createElement('div');
    host.id = 'studioChecks';
    $('#studioChecks').replaceWith(host);
  }
  function clearPreview() {
    draft = null;
    $('#studioStatic').removeAttribute('srcdoc');
    resetChecks();
    $('pre').textContent = '';
  }
  function installed(data) {
    if (!active()) return;
    clearPreview();
    const app = apps.find(a => a.slug === data.slug);
    if (app) Object.assign(app, data);
    else {
      apps.push(data);
      source.add(new Option(data.title, data.slug));
    }
    select(data.slug);
    status.textContent = '已保存。打开应用进行测试。 · Saved. Open the app to test it.';
    refreshAppSections();
  }
  $('details').ontoggle = () => {
    $('pre').textContent = $('details').open && draft ? draft.html : '';
  };
  input.value = request;
  source.onchange = () => select(source.value);
  input.oninput = update;
  $('#studioDraft').onclick = () => run('正在生成… · Drafting…', async () => {
    const data = await send('draft', {message:input.value.trim(),model:$('#studioModel').value,
      ...(draft ? {draft:draft.draft} : {slug:source.value,fork:fork.checked})});
    if (!active()) return;
    if (data.question) {
      status.textContent = data.question;
      return;
    }
    draft = data;
    $('#studioPreview strong').textContent = data.title;
    $('#studioStatic').srcdoc = staticPreview(data.html);
    $('details').open = false;
    $('pre').textContent = '';
    $('#studioInstall').textContent = data.editing ? '更新我的应用 · Update my app' : '为我安装 · Install for me';
    input.value = status.textContent = '';
    resetChecks();
    if (data.checks?.length) mountChecks($('#studioChecks'), data);
    else $('#studioChecks').textContent = '没有自动检查，请安装后手动验证。 · No automated checks available. Verify manually after installing.';
    preview.hidden = false;
    preview.scrollIntoView({block:'nearest'});
  });
  $('#studioInstall').onclick = () => {
    if ($('#studioRun')?.disabled) {
      status.textContent = '请等待检查完成。 · Wait for the checks to finish.';
      return;
    }
    if ($('#studioChecks').dataset.failed === 'true' &&
        !confirm('示例检查未通过，仍然安装？ · Sample checks failed. Install anyway?')) return;
    run('正在安装… · Installing…', async () => installed(await send('install',{draft:draft.draft})));
  };
  $('#studioUndo').onclick = () => run('正在还原… · Restoring…', async () => installed(await send('undo',{slug:source.value})));
  $('#studioDiscard').onclick = () => run('', async () => {
    await send('discard',{draft:draft.draft});
    clearPreview();
  });
  $('#studioClose').onclick = () => dialog.close();
  $('#studioOpen').onclick = () => {
    if (active() && current()) openApp(uid, source.value, current().title);
    dialog.close();
  };
  $('#studioProposal').onclick = () => {
    if (active()) saveProposal(current()?.title || 'Super Elf', input.value.trim());
  };
  $('#studioConnect').onclick = () => {
    if (active()) window.PAConnections.open({slug:source.value, request:input.value.trim()});
    dialog.close();
  };
  dialog.onclose = () => {
    controller.abort();
    dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
  run('正在加载… · Loading…', async () => {
    const [list,models] = await Promise.all([
      send('list'),
      api('/api/elf-models',{signal:controller.signal}).then(r=>r.json()).catch(()=>({})),
    ]);
    apps = list.apps;
    for (const a of apps) source.add(new Option(a.title, a.slug));
    for (const m of models.models || []) $('#studioModel').add(new Option(m.label,m.id));
    select(apps.some(a=>a.slug===slug) ? slug : '');
  });
}

window.PAStudio = {open};
