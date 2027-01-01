// One private, atomic file per completed OAuth grant beside the node's sessions.
// No browser session, PIN hash, bearer token, manual key or excerpt body goes here.
import fs from 'node:fs';
import path from 'node:path';
import { sha256 } from './builtin-app-update.mjs';
import { writeJsonFile } from './atomicwrite.mjs';
import { noLinkOnTheWay } from './appdata.mjs';
import { canShare } from './assistant-sources.mjs';

const binding=user=>sha256(JSON.stringify([user.id,user.token,user.passHash,user.workspace]));
const fields=['write','capture','sharedNotes','journal'];
// Older connections have none of these permissions. Keep them connected and denied.
export const noteFields=['journalRead','journalInk','journalAppend','bibleRead','bibleAppend'];
export const noteAccess=g=>Object.fromEntries(noteFields.map(k=>[k,g[k]===true]));
const filename=/^[0-9a-f-]{36}\.json$/;
const folder=root=>path.join(root,'assistant-sessions');

export function storedGrants(root,users) {
  const dir=folder(root);
  if (!noLinkOnTheWay(root,dir)) throw new Error('Invalid assistant folder');
  let names;
  try { names=fs.readdirSync(dir); }
  catch(e) { if(e.code==='ENOENT') return []; throw e; }
  const rows=[];
  for (const name of names) {
    const file=path.join(dir,name);
    if (!filename.test(name) || !noLinkOnTheWay(root,file)) continue;
    let row;
    try { row=JSON.parse(fs.readFileSync(file,'utf8')); }
    catch(e) { if (e instanceof SyntaxError) continue; throw e; }
    const user=users.get(row?.uid), g=row?.grant;
    if (row?.v!==1 || !g || name!==g.id+'.json') continue;
    if (!canShare(user) || row.binding!==binding(user) || row.session?.expiresAt<=Date.now()) {
      fs.rmSync(file,{force:true});
      continue;
    }
    if (!fields.every(k=>typeof g[k]==='boolean') || !Array.isArray(g.items) || g.items.length>8 ||
        !g.items.every(item=>typeof item?.fingerprint==='string') ||
        !Array.isArray(g.refs) || g.refs.length!==g.items.length || !g.refs.every(x=>typeof x==='string')) continue;
    rows.push({user,grant:g,session:row.session});
  }
  return rows;
}

export function grantStore(root,cfg,user,g) {
  const dir=folder(root), file=path.join(dir,g.id+'.json');
  const identity=binding(user);
  const current=()=>cfg.userById.get(user.id)===user && canShare(user) && binding(user)===identity;
  // The account itself is gone, deactivated or re-keyed. A record that was only replaced by an equal one (a rename,
  // a role change, a config reload) is not: its grant is restored for the new record from this same file.
  const gone=()=>{ const live=cfg.userById.get(user.id); return !live || !canShare(live) || binding(live)!==identity; };
  function persist(session) {
    if (!noLinkOnTheWay(root,file)) throw new Error('Invalid assistant path');
    if (!session) {
      try { fs.rmSync(file,{force:true}); }
      catch (e) {
        // The folder refused the removal. Empty the file in place, which needs no folder access: storedGrants skips
        // a file that is not JSON, so a restart cannot restore this grant (nightly review 2027-01-01).
        try { fs.truncateSync(file); }
        catch { /* Also refused. The error below keeps the grant in the caller's retry list. */ }
        throw e;
      }
      return;
    }
    if (!current()) throw new Error('Assistant account changed');
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    const {id,assistant,write,capture,sharedNotes,journal,items,refs}=g;
    writeJsonFile(file,{v:1,uid:user.id,binding:identity,session,
      grant:{id,assistant,write,capture,sharedNotes,journal,items,refs,...noteAccess(g)}});
  }
  return {current,gone,persist};
}
