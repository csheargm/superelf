import { DAY_MS } from './schedule.mjs';
// This starter runs in Studio's ordinary isolated frame with its own PAStore.
// Only the pure calendar calculation is shared. Never inject records into a draft.
import { weekTotals } from './week-totals.mjs';

export const walkingMeta = {title:'Walking tracker',slug:'walking-tracker',icon:'🚶',desc:'Track a 150-minute week'};
export const walkingHTML = `<!doctype html>
<html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body{font:16px system-ui;color:#183c35;background:#f6f8f4;max-width:34rem;margin:auto;padding:1rem 1rem 7rem}
h1{font: bold 1.6rem Georgia}section{padding:1rem;background:#dfeee6;border-radius:1rem}
strong{font-size:1.55rem}input,button{font:inherit;border:1px solid #bdd1c8;border-radius:.7rem;min-height:44px;box-sizing:border-box;padding:.5rem;background:white;color:inherit}
input{width:100%}.entry{display:grid;gap:.6rem;margin:1rem 0}.entry button{background:#126453;color:white}
article{display:flex;align-items:center;gap:.4rem;margin:.4rem 0}article span{order:1}
</style></head><body>
<h1>Walking tracker</h1>
<section><div id="week"></div><strong id="total">–</strong> minutes · <b id="remaining">–</b> left of 150</section>
<div class="entry"><label>Week containing<input type="date" id="date" required></label>
<label>Minutes<input type="number" id="minutes" min="1" max="1440" inputmode="numeric" required></label>
<button id="add" disabled>Add</button><button hidden id="save">Save</button></div>
<div role="status"></div><div id="entries"></div>
<script>
const DAY_MS=${DAY_MS};
${weekTotals.toString()}
const get=s=>document.querySelector(s), file=PAStore.file('walks.json');
const date=get('#date'), minutes=get('#minutes'), list=get('#entries'), statusLine=get('[role=status]');
const now=new Date();
const today=date.value=new Date(now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
let walks=[], editing=-1;
function edit(i){
  editing=i;
  get('#add').hidden=i!==-1;
  get('#save').hidden=i===-1;
  minutes.value=walks[i]?.minutes??'';
  if(i!==-1){date.value=walks[i].date;minutes.focus()}
}
function render(){
  list.replaceChildren();
  if(!date.value)return;
  const {start,end,total,remaining,days}=weekTotals(walks,date.value,150);
  get('#week').textContent=start+' – '+end;
  get('#total').textContent=total;
  get('#remaining').textContent=remaining;
  walks.forEach((walk,i)=>{
    if(walk.date<start||walk.date>end)return;
    const row=document.createElement('article');
    row.innerHTML='<span></span><button class="edit">Edit</button><button class="delete">Delete</button>';
    row.firstChild.textContent=walk.date+' · '+walk.minutes+' min';
    row.children[1].onclick=()=>edit(i);
    row.children[2].onclick=()=>save(walks.filter((_,j)=>j!==i));
    list.append(row);
  });
}
async function save(next){
  document.body.inert=true;
  try{
    if(await file.save({walks:next,selected:date.value,savedOn:today}))throw Error();
    walks=next;edit(-1);render();statusLine.textContent='';
  }catch{statusLine.textContent='Could not save. Try again.'}
  finally{document.body.inert=false}
}
date.onchange=render; // Keeps a walk being edited and the typed minutes. Leaving edit mode here made Add create a duplicate.
get("#add").onclick=get("#save").onclick=()=>{
  if(!date.reportValidity()||!minutes.reportValidity())return;
  if(get('#add').disabled)return;
  const next=walks.slice();
  next[editing===-1?walks.length:editing]={date:date.value,minutes:minutes.valueAsNumber};
  save(next);
};
file.load().then(r=>{
  if(r.state==='first'||(r.state==='ok'&&Array.isArray(r.value?.walks))){
    walks=r.value?.walks??[];
    if(r.value?.savedOn===today)date.value=r.value.selected;
    render();get('#add').disabled=false;
  }else statusLine.textContent='Unable to read walks. Reopen to retry.';
});
</script></body></html>`;
