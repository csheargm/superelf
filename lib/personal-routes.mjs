// Loaded only by the authenticated shell. Never log a report, question or grant.
import { personalRecords } from './personal-records.mjs';
import { assistantAccess } from './personal-mcp.mjs';

export function handlePersonal(res,user,route,body,{send,audit}) {
  try {
    const value=route==='/api/personal-assistant'
      ? assistantAccess(user,body)
      : personalRecords(user.workspace,body||{});
    return send(res,value.ok?200:400,'application/json',JSON.stringify(value));
  } catch {
    audit('personal-records-failed',{who:user.id});
    return send(res,500,'application/json',JSON.stringify({ok:false,error:'记录不可用 · Records unavailable'}));
  }
}
