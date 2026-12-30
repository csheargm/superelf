import { DAY_MS } from './schedule.mjs';
// Use the device's calendar date. UTC arithmetic keeps a calendar week seven
// days across clock changes. An unlogged day has unknown minutes.
export function weekTotals(records,today,goal) {
  const iso=ms=>new Date(ms).toISOString().slice(0,10);
  const monday=Date.parse(today)-((new Date(today).getUTCDay()+6)%7)*DAY_MS;
  const days=Array.from({length:7},(_,i)=>({date:iso(monday+i*DAY_MS),minutes:null}));
  const start=days[0].date, end=days[6].date;
  const entries=records.filter(r=>r.date>=start && r.date<=end)
    .map(({date,minutes})=>({date,minutes}));
  for (const {date,minutes} of entries) {
    const day=days.find(d=>d.date===date);
    day.minutes=(day.minutes??0)+minutes;
  }
  const total=entries.reduce((sum,e)=>sum+e.minutes,0);
  const remaining=goal===null?null:Math.max(0,goal-total);
  return {start,end,days,entries,total,goal,remaining};
}
