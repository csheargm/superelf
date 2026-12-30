// This function runs in a fresh opaque-origin iframe. It gets sample steps only.
// The shell never runs app code and its real app broker ignores this frame.
function exercise(steps,start,stale) {
  const channel=new MessageChannel();
  parent.postMessage('studio-check','*',[channel.port2]);
  document.currentScript.remove();
  const send=channel.port1.postMessage.bind(channel.port1);
  let saved=false, error=false;
  channel.port1.onmessage=()=>{saved=true;};
  const touched=new Set();
  addEventListener('error',()=>{error=true;});
  addEventListener('unhandledrejection',()=>{error=true;});
  const wait=()=>new Promise(resolve=>setTimeout(resolve,50));
  async function until(ready) {
    for (let i=0;i<20 && !error && !ready();i++) await wait();
    return !error && ready();
  }
  function visible(el) {
    if (!el?.getClientRects().length || el.closest('[hidden],[inert]') || getComputedStyle(el).visibility!=='visible') return false;
    for (let node=el;node;node=node.parentElement) if (getComputedStyle(node).opacity==='0') return false;
    return true;
  }
  const normalize=text=>text.replace(/\s+/g,' ').trim();
  function output(target) {
    // Do not count entered values or hidden instructions as results.
    const root=target?document.querySelector(target):document.body;
    if (!visible(root)) return '';
    // A native progress bar renders its value graphically, outside the text tree.
    if (target && root.matches('progress[value],meter[value]')) return String(root.value);
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    const text=[];
    while (walker.nextNode()) {
      const el=walker.currentNode.parentElement;
      if (visible(el) && !el.closest('textarea,select,script,style')) text.push(walker.currentNode.data);
    }
    return normalize(text.join(' '));
  }
  function matches(text,step) {
    const value=normalize(step.expect);
    if (step.target) return text===value;
    // 12 must not match 120, -12 or a fractional part of 1.12.
    let pos=text.indexOf(value);
    while (pos!==-1) {
      const left=text.slice(0,pos), right=text.slice(pos+value.length);
      if (!(/^\d/.test(value)&&/(?:[\d−+-]|\d[.,])$/.test(left)) && !(/\d$/.test(value)&&/^[.,]?\d/.test(right))) return true;
      pos=text.indexOf(value,pos+1);
    }
    return false;
  }
  addEventListener('load',async()=>{
    let index=start, actual='';
    try {
      await wait(); // let initial PAStore.load replies render before the first action
      for (;index<steps.length;index++) {
        const step=steps[index];
        if (step.expect) {
          actual='';
          const found=await until(()=>matches(actual=output(step.target),step));
          if (!found) throw Error();
          if (stale.includes(index)) {
            actual='Already displayed before this action: '+actual;
            throw Error();
          }
        } else if (step.reload) {
          actual='No sample data saved';
          if (!await until(()=>saved)) throw Error();
          return send({resume:index+1,stale});
        } else {
          const selector=step.fill||step.click;
          actual='Control unavailable '+selector;
          let el;
          if (!await until(()=>visible(el=document.querySelector(selector)) && !el.matches(':disabled'))) throw Error();
          el.scrollIntoView({block:'center'});
          const box=el.getBoundingClientRect();
          // A floating Ask AI button can cover the centre of a wide button in
          // the short preview. Require a reachable tap point, not just a DOM node.
          const reachable=[0.5,0.25,0.75].some(x=>el.contains(document.elementFromPoint(box.x+box.width*x,box.y+box.height/2)));
          if (!reachable) {
            actual='Control covered '+selector;
            throw Error();
          }
          if (index===start) saved=false; // only a save during this workflow counts
          // A single tap can update several results. Compare each to its own
          // pre-action target, even when the plan checks it after reopening.
          stale=[];
          for (let i=index+1;i<steps.length;i++) {
            const next=steps[i];
            if (next.reload) continue;
            if (!next.expect) break;
            if (!matches(output(next.target),next)) continue;
            stale.push(i);
            // A calculation can legitimately return the initial value (e.g. $0).
            // Only an explicit text write to the exact result can prove it ran.
            if (next.target && !steps[index+1]?.reload) {
              const target=document.querySelector(next.target);
              const observer=new MutationObserver(records=>{
                if (records.some(r=>r.type==='characterData'||[...r.addedNodes].some(n=>n.textContent))) {
                  stale=stale.filter(stepIndex=>stepIndex!==i);
                }
              });
              observer.observe(target,{subtree:true,childList:true,characterData:true});
              setTimeout(()=>observer.disconnect(),1000);
            }
          }
          if (step.fill) {
            if (!el.matches('input:not([type=file]),textarea,select') || el.readOnly) throw Error();
            el.value=step.value;
            if (el.value!==step.value) throw Error();
            for (const type of ['input','change']) el.dispatchEvent(new Event(type,{bubbles:true}));
          } else {
            if (el.closest('a,[type=file]') || el.control?.type==='file') throw Error();
            touched.add(el);
            el.click();
          }
          await wait();
        }
        if (error) throw Error();
      }
      const missed=[...document.querySelectorAll('button,[role=button]')].filter(b=>visible(b)&&!touched.has(b)).length;
      send({pass:true,missed});
    } catch { send({pass:false,index,actual:error?'App error':actual.slice(0,200)}); }
  },{once:true});
}

// Only sample files live here. Never proxy a draft request to the real shell.
function sampleReply(files,{kind,path,data}) {
  if (typeof path!=='string' || !/\.(json|md)$/.test(path) || /(^|\/)\.|^\/|\\/.test(path)) return {ok:false,code:'bad-request'};
  // Restrict Markdown previews to ordinary filenames accepted by appDataFile.
  const name=path.split('/').pop();
  if (path.includes('%') || (path.endsWith('.md') && (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.md$/.test(name)
      || /^(?:claude|agents|gemini|con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name)))) return {ok:false,code:'bad-request'};
  if (kind==='data') return files.has(path)?{ok:true,text:files.get(path)}:{ok:false,code:'not-found'};
  if (kind==='save-data') {
    try {
      const text=typeof data==='string'?data:JSON.stringify(data);
      const value=path.endsWith('.json')?JSON.parse(text):data;
      if (path.endsWith('.json')?(!value||typeof value!=='object'):typeof value!=='string') throw Error();
      if (text.length>65536 || (!files.has(path)&&files.size>=12)) throw Error();
      files.set(path,text);
      return {ok:true};
    } catch { return {ok:false,code:'bad_data'}; }
  }
  return {ok:false,code:'unavailable'};
}

function runFrame(host,html,steps,start,stale,files) {
  return new Promise(resolve=>{
    const frame=document.createElement('iframe');
    frame.sandbox='allow-scripts';
    frame.referrerPolicy='no-referrer';
    frame.title='Sample workflow';
    frame.style='width:100%;height:240px;border:0;pointer-events:none';
    frame.inert=true;
    const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; form-action 'none'; base-uri 'none'";
    const plan=JSON.stringify([steps,start,stale]).replaceAll('<','\\u003c');
    frame.srcdoc='<!doctype html><meta http-equiv="Content-Security-Policy" content="'+policy+'"><script>('+exercise.toString()+')(...'+plan+')</script>'+html;
    let port, restored=false;
    const previous=new Map(files);
    function finish(result) {
      clearTimeout(timer);
      removeEventListener('message',receive);
      port?.close();
      frame.remove();
      if (start && !restored) return resolve({pass:false,index:start-1,actual:'Saved file was not read on reopen'});
      resolve(result);
    }
    function receive(event) {
      if (event.source!==frame.contentWindow || event.origin!=='null') return;
      const m=event.data;
      if (!port && m==='studio-check' && event.ports.length) {
        port=event.ports[0];
        port.onmessage=e=>finish(e.data);
      } else if (m?.pa==='req' && ['number','string'].includes(typeof m.id)) {
        const reply=sampleReply(files,m);
        if (m.kind==='data' && reply.ok && previous.get(m.path)===reply.text) restored=true;
        event.source.postMessage({pa:'res',id:m.id,...reply},'*');
        if (m.kind==='save-data' && reply.ok) port?.postMessage('saved');
      }
    }
    const timer=setTimeout(()=>finish({pass:false,index:start,actual:'Timed out'}),6000);
    addEventListener('message',receive);
    host.append(frame);
  });
}

async function run(host,html,steps) {
  const files=new Map();
  let start=0, stale=[];
  while (host.isConnected) {
    const result=await runFrame(host,html,steps,start,stale,files);
    if (!result.resume) return result;
    start=result.resume;
    stale=result.stale;
  }
}

export function mountChecks(host,{html,checks},{onStart,onFinish}={}) {
  const list=document.createElement('ol');
  for (const check of checks) {
    const item=document.createElement('li');
    item.textContent=check.name+' — '+check.steps.map(s=>s.reload?'Reopen':s.expect?'Expect “'+s.expect+'”'+(s.target?' in '+s.target:''):s.click?'Click '+s.click:s.fill+' = '+s.value).join(' → ');
    list.append(item);
  }
  const button=document.createElement('button'), report=document.createElement('div');
  button.id='studioRun';
  button.textContent='运行示例 · Run sample checks';
  report.id='studioReport';
  report.setAttribute('role','status');
  host.append(list,'Runs draft scripts with temporary sample files only. Verify saved results after installing.',button,report);
  button.onclick=async()=>{
    button.disabled=true;
    report.replaceChildren();
    onStart?.();
    const failures=[];
    for (const [check,example] of checks.entries()) {
      if (!button.isConnected) return;
      const r=await run(report,html,example.steps);
      if (!button.isConnected) return;
      const row=document.createElement('p');
      if (!r.pass) failures.push({check,step:r.index,actual:r.actual||'No visible result'});
      row.textContent=example.name+' — '+(r.pass?'Passed'+(r.missed?' · '+r.missed+' other buttons unchecked in this example':''):
        'Failed at step '+(r.index+1)+' · '+(r.actual||'No visible result'));
      report.append(row);
    }
    const total=document.createElement('strong');
    host.dataset.failed=String(!!failures.length);
    total.textContent=(checks.length-failures.length)+' passed · '+failures.length+' failed';
    report.prepend(total);
    button.disabled=false;
    onFinish?.(failures);
  };
}
