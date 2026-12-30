// Runs inside a fresh opaque-origin iframe, never in the shell or the installed app.
// No real storage, broker or session. Treat results as examples, not a trust decision.
function exercise(steps) {
  const channel=new MessageChannel();
  parent.postMessage('studio-check','*',[channel.port2]);
  document.currentScript.remove();
  const send=channel.port1.postMessage.bind(channel.port1);
  const wait=()=>new Promise(resolve=>setTimeout(resolve,50));
  const touched=new Set();
  let error=false;
  addEventListener('error',()=>{error=true;});
  addEventListener('unhandledrejection',()=>{error=true;});
  function visible(element) {
    return element?.getClientRects().length && getComputedStyle(element).visibility==='visible'
      && !element.closest('[hidden],[inert]') && getComputedStyle(element).opacity!=='0';
  }
  function output() {
    // Do not count input values or hidden instructions as a result.
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    const text=[];
    while (walker.nextNode()) {
      const el=walker.currentNode.parentElement;
      if (visible(el) && !el.closest('textarea,select,script,style')) text.push(walker.currentNode.data);
    }
    return text.join(' ').replace(/\s+/g,' ').trim();
  }
  function matches(text,expected) {
    // A displayed total of 120 must not pass an expectation of 12.
    const value=expected.replace(/\s+/g,' ').trim();
    let start=text.indexOf(value);
    while (start!==-1) {
      const left=text[start-1]||'', right=text[start+value.length]||'';
      if (!(/\d/.test(left)&&/^\d/.test(value)) && !(/\d$/.test(value)&&/[\d.]/.test(right))) return true;
      start=text.indexOf(value,start+1);
    }
    return false;
  }
  addEventListener('load',async()=>{
    let index=0;
    try {
      let before=output();
      for (const step of steps) {
        if (step.expect) {
          for (let i=0;i<20 && !matches(output(),step.expect);i++) await wait();
          const actual=output();
          if (!matches(actual,step.expect) || matches(before,step.expect)) throw Error();
        } else {
          const el=document.querySelector(step.fill||step.click);
          if (!visible(el)||el.matches(':disabled')) throw Error();
          before=output();
          if (step.fill) {
            if (!el.matches('input:not([type=file]),textarea,select')) throw Error();
            el.value=step.value;
            for (const type of ['input','change']) el.dispatchEvent(new Event(type,{bubbles:true}));
          } else {
            if (el.closest('a,[type=file]')) throw Error();
            touched.add(el);
            el.click();
          }
          await wait();
        }
        if (error) throw Error();
        index++;
      }
      const missed=[...document.querySelectorAll('button,[role=button]')].filter(b=>visible(b)&&!touched.has(b)).length;
      send({pass:true,missed});
    } catch { send({pass:false,index,actual:output().slice(0,200)}); }
  },{once:true});
}

function run(host,html,steps) {
  return new Promise(resolve=>{
    const frame=document.createElement('iframe');
    frame.sandbox='allow-scripts';
    frame.referrerPolicy='no-referrer';
    frame.title='Sample workflow';
    frame.style='width:100%;height:240px;border:0;pointer-events:none';
    frame.inert=true;
    const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; form-action 'none'; base-uri 'none'";
    const plan=JSON.stringify(steps).replaceAll('<','\\u003c');
    frame.srcdoc='<!doctype html><meta http-equiv="Content-Security-Policy" content="'+policy+'"><script>('+exercise.toString()+')('+plan+')</script>'+html;
    let port;
    function finish(result) {
      clearTimeout(timer);
      removeEventListener('message',receive);
      port?.close();
      frame.remove();
      resolve(result);
    }
    function receive(event) {
      if (event.source!==frame.contentWindow || event.data!=='studio-check'||!event.ports.length) return;
      removeEventListener('message',receive);
      port=event.ports[0];
      port.onmessage=e=>finish(e.data);
    }
    const timer=setTimeout(()=>finish({pass:false,actual:'Timed out'}),6000);
    addEventListener('message',receive);
    host.append(frame);
  });
}

export function mountChecks(host,{html,checks}) {
  const list=document.createElement('ol');
  for (const check of checks) {
    const item=document.createElement('li');
    item.textContent=check.name+' — '+check.steps.map(s=>s.expect?'Expect “'+s.expect+'”':s.click?'Click '+s.click:s.fill+' = '+s.value).join(' → ');
    list.append(item);
  }
  const button=document.createElement('button'), report=document.createElement('div');
  button.id='studioRun';
  button.textContent='运行示例 · Run sample checks';
  report.id='studioReport';
  report.setAttribute('role','status');
  host.append(list,'Runs draft scripts with sample data only. No account storage. Verify saved results after installing.',button,report);
  button.onclick=async()=>{
    button.disabled=true;
    report.replaceChildren();
    let passed=0;
    for (const check of checks) {
      if (!button.isConnected) return;
      const r=await run(report,html,check.steps);
      const row=document.createElement('p');
      if (r.pass) passed++;
      row.textContent=check.name+' — '+(r.pass?'Passed'+(r.missed?' · '+r.missed+' other buttons unchecked in this example':''):
        'Failed '+(Number.isInteger(r.index)?'at step '+(r.index+1):'')+' · '+(r.actual||'No visible result'));
      report.append(row);
    }
    const total=document.createElement('strong');
    if (!button.isConnected) return;
    host.dataset.failed=String(passed!==checks.length);
    total.textContent=passed+' passed · '+(checks.length-passed)+' failed';
    report.prepend(total);
    button.disabled=false;
  };
}
