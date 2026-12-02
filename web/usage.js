/* ── 使用记录 · The owner's usage counter, the shell's half (docs/adr/0052, lib/usage-routes.mjs). ──
   Reports COUNTS ONLY: which app (or '' = home) came to the front, and how many seconds it stayed there
   while the page was visible. Never text, a URL or anything an app holds. Owner only (the server checks
   again and answers anyone else 403). Sent with fetch keepalive, which survives pagehide and, unlike
   sendBeacon, carries the Authorization header. Hooks: PAUsage.start() at boot, PAUsage.at(PAUsage.countedSlug(uid,slug)) from
   appHistoryOpened / appHistoryLeft (web/app-frame.js). Inlined at PA_USAGE_JS (web/shell-parts.json). The owner reads the counts in Settings → Activity log
   (usageViewHtml below, called by web/activity-log.js): no new button or screen. */
const PAUsage=(()=>{
  const FLUSH_MS=5*60*1000;      // a long stay is reported every 5 min, so a crashed tab loses little (= lib/owner-usage.mjs USAGE_FLUSH_SECONDS)
  const TICK_MS=30*1000, LATE_MS=TICK_MS+15*1000;   // a tick later than LATE_MS: the device slept, and the gap is not use
  const MIN_SECONDS=1;
  // Elapsed time from the monotonic clock: a system clock set back (or forward) cannot drop or invent a stay.
  const mono=()=>typeof performance!=='undefined'&&performance&&typeof performance.now==='function'?performance.now():Date.now();
  let cur=null, since=0, last=0, lastWall=0, timer=0;   // cur: the slug in front ('' = home); null = not counting (signed out, not the owner, a family member's app)
  // The wall clock is a second witness of a sleep: on some devices performance.now() pauses while asleep, Date.now()
  // does not (nightly 2026-12-02). A wall clock set forward only ends a stay early; one set back is never late.
  const mark=()=>{ lastWall=Date.now(); return last=mono(); };
  const late=(now)=>now-last>LATE_MS||Date.now()-lastWall>LATE_MS;
  const on=()=>typeof ROLE!=='undefined'&&ROLE==='owner'&&!!T&&!window.PADemoAuth;
  // Only the owner's own apps and the family shelf ('shared') are counted; a member's app is not (docs/adr/0052).
  const countedSlug=(uid,slug)=>uid===UID||uid==='shared'?String(slug||''):null;
  function post(body){
    if(!on()) return;
    fetch(API_BASE+'/api/usage',{method:'POST',keepalive:true,headers:{'content-type':'application/json',authorization:'Bearer '+T},body:JSON.stringify(body)})
      .catch(()=>{ /* counts only: a lost report is a few uncounted seconds, never a user-facing failure (R5: deliberate) */ });
  }
  // Counts up to now, or, after a sleep (no tick for LATE_MS), only up to one tick past the last tick seen awake.
  function flush(){
    if(cur===null||!since) return;
    const now=mono(), end=late(now)?Math.min(now,Math.max(since,last+TICK_MS)):now;   // never past what the monotonic clock saw
    const s=Math.round((end-since)/1000); since=mark();
    if(s>=MIN_SECONDS) post({k:'time',app:cur,s});
  }
  function tick(){ const now=mono(); if(late(now)||(since&&now-since>=FLUSH_MS)) flush(); mark(); }
  function at(slug){
    if(!on()) return;
    flush(); cur=slug===null?null:String(slug||''); mark();
    since=cur!==null&&document.visibilityState==='visible'?last:0;
    if(since) post({k:'open',app:cur});
  }
  function start(){
    if(!on()||timer) return;
    mark(); timer=setInterval(tick,TICK_MS);
    const slug=typeof frameSlug==='function'&&frameSlug()||'';
    if(cur===null) at(slug?countedSlug(frameUid(),slug):'');
  }
  document.addEventListener('visibilitychange',()=>{
    if(cur===null) return;
    if(document.visibilityState==='hidden'){ flush(); since=0; return; }
    since=mark(); post({k:'open',app:cur});
  });
  window.addEventListener('pagehide',()=>{ flush(); since=0; });
  return {start,at,flush,countedSlug,TICK_MS};
})();
// 我的使用 · My usage: the compact read-only block at the top of the owner's Activity log. 中文 first.
const USAGE_LABELS={title:'我的使用 · My usage',week:'近 7 天 · Last 7 days',month:'近 30 天 · Last 30 days',top:'常用应用 · Top apps',
  none:'还没有记录 · Nothing counted yet',damaged:'有几天的记录无法读取，未计入 · Some days could not be read and are not counted',unreadable:'无法加载使用记录 · Could not load usage',
  privacy:'只记录次数和时长，不记录内容，90 天后删除 · Counts and minutes only, no content; deleted after 90 days.'};
const usageSpan=(x)=>`每天 ${x.perDay} 分钟，对话 ${x.chat} 次 · ${x.perDay} min/day, ${x.chat} chat turns`;
function usageBars(days){
  const week=days.slice(-7), max=Math.max(1,...week.map((d)=>d.minutes));
  return '<div class="usage-bars" style="display:flex;gap:4px;align-items:flex-end;height:64px;margin:6px 0">'+week.map((d)=>
    `<div style="flex:1;text-align:center;font-size:11px;color:var(--muted)"><div style="font-size:11px;color:var(--text)">${d.minutes}</div>`
    +`<div style="height:${Math.round(36*d.minutes/max)}px;min-height:2px;background:var(--accent);border-radius:3px"></div>${esc(d.day.slice(5).replace('-','/'))}</div>`).join('')+'</div>';
}
const USAGE_LOAD_MS=10*1000;   // a stalled usage request gives up after this and says so (the Activity log never waits on it)
async function usageViewHtml(){
  let u=null, timer=0;
  const late=new Promise((_,no)=>{ timer=setTimeout(()=>no(new Error('timed out')),USAGE_LOAD_MS); });
  try{ u=await Promise.race([(async()=>{ const r=await api('/api/admin/usage'); if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); })(),late]); }
  catch{ u=null; }   // shown as USAGE_LABELS.unreadable below (R5)
  finally{ clearTimeout(timer); }
  const L=USAGE_LABELS, line=(k,v)=>`<div style="font-size:13px"><b>${k}</b>：${esc(v)}</div>`;
  const body=!u?`<p style="color:var(--danger)">${L.unreadable}</p>`:!u.top.length&&!u.month.chat&&!u.days.some((d)=>d.visits)?`<p style="color:var(--muted)">${L.none}</p>`
    :usageBars(u.days)+line(L.week,usageSpan(u.week))+line(L.month,usageSpan(u.month))
      +(u.top.length?line(L.top,u.top.map((a)=>`${a.slug} ${a.minutes} 分钟`).join('，')+' · '+u.top.map((a)=>`${a.slug} ${a.minutes} min`).join(', ')):'');
  const bad=u&&Array.isArray(u.damaged)&&u.damaged.length?`<p style="color:var(--danger);font-size:13px">${L.damaged}: ${esc(u.damaged.join(', '))}</p>`:'';
  return `<div class="usage-box" style="padding-bottom:8px;margin-bottom:8px;border-bottom:1px solid var(--line)"><b>${L.title}</b>${bad}${body}<small style="color:var(--muted)">${L.privacy}</small></div>`;
}
