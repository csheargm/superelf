// Trusted shell only. Never return drafts, memories or research results to an embedded app.
import { publicQuery } from '/public-query.js';

export function tools(dlg,initial,{researchModel,el,clear,run,request,status,resetFollow}) {
  dlg.classList.add('inline');
  const bar=el('Tools');
  bar.hidden=false;
  let mode;
  const choose=value=>{
    if(mode===value) return;
    resetFollow();
    clear();
    mode=value;
    const research=mode==='research';
    dlg.classList.toggle('research',research);
    for(const b of bar.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed',String(b.dataset.mode===mode));
    el('Review').hidden=!research;
    el('Public').value=research?publicQuery(el('Question').value):'';
    el('Question').placeholder=mode==='ask'?'提问 · Ask a question':'描述想法或计划 · Describe an idea or plan';
    el('Ask').textContent={ask:'提问 · Ask Elf',challenge:'质疑 · Challenge',improve:'改进 · Improve'}[mode]||'';
    el('Search').disabled=!el('Public').value;
  };
  for(const b of bar.querySelectorAll('[data-mode]')) b.onclick=()=>choose(b.dataset.mode);
  el('Public').oninput=()=>{
    clear();
  };
  el('Search').onclick=()=>run(async()=>{
    const input=el('Public');
    const message=publicQuery(input.value);
    clear();
    if(!message || message!==input.value){
      input.value=message;
      status(message?'请确认修改后的问题 · Check the revised question before sending':'请输入通用问题 · Enter a general question');
      return;
    }
    status('查阅资料中 · Checking sources…');
    // The exact reviewed string is the entire external search. No page, chat, file or memory.
    const data=await request({mode:'research',confirmed:true,researchModel:researchModel(),message},'/api/elf-memory/ask');
    const answer=el('Answer');
    const links=new Map();
    for(const source of data.sources||[]){
      if(!URL.canParse(source.url)) continue;
      const u=new URL(source.url);
      if(!['https:','http:'].includes(u.protocol)||u.username||u.password) continue;
      links.set('['+source.n+']',u);
    }
    if(!links.size) throw Error('没有可验证的来源 · No verifiable sources');
    const cited=new Set();
    for(const part of data.text.split(/(\[\d+\])/)){
      const url=links.get(part);
      if(!url){ answer.append(document.createTextNode(part)); continue; }
      const a=document.createElement('a');
      a.href=url.href; a.rel='noopener noreferrer'; a.target='_blank';
      a.textContent=part+' '+url.hostname;
      answer.append(a); cited.add(url.hostname);
    }
    if(!cited.size){ answer.replaceChildren(); throw Error('缺少引用 · Missing citations'); }
    status('点击来源核对 · Tap a source to verify');
  });
  choose(initial);
  return ()=>mode;
}
