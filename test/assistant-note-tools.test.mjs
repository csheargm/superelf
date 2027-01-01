// The shared Claude/ChatGPT note tools, called as the MCP gateway calls them, on a throwaway workspace.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {rmTemp} from './helpers-tmp.mjs';
import {saveJournal} from '../lib/assistant-journal.mjs';
import {readJournal} from '../lib/assistant-entries.mjs';
import {readBible} from '../lib/assistant-bible.mjs';
import {readNoteJson} from '../lib/page-store.mjs';
import {noteTools,callNoteTool} from '../lib/assistant-note-tools.mjs';

function fixture(t){
  const workspace=fs.mkdtempSync(path.join(os.tmpdir(),'note-tools-'));
  t.after(()=>rmTemp(workspace));
  const notes=path.join(workspace,'data','bible','notes');
  fs.mkdirSync(notes,{recursive:true});
  const user={id:'member',status:'active',role:'member',workspace};
  const {id}=saveJournal(user,{text:'Morning walk'},{includeId:true});
  assert.ok(id);
  const client=grants=>{
    const g={oauth:{},...grants}, tools=noteTools(g);
    return {fields:name=>tools.find(x=>x.name===name).inputSchema.properties,call:(name,args)=>callNoteTool(user,g,tools,name,args)};
  };
  return {user,id,client,chapter:path.join(notes,'45-7.json')};
}
const body=reply=>{ assert.ok(reply.result&&!reply.result.isError,JSON.stringify(reply)); return JSON.parse(reply.result.content[0].text); };
const refused=reply=>{ assert.ok(reply.result?.isError,JSON.stringify(reply)); return reply.result.content[0].text; };
const reference='Romans 7:15';
const all={journalRead:true,journalAppend:true,bibleRead:true,bibleAppend:true};

test('an append-only connection has no revision to send or to receive',t=>{
  const {user,id,client,chapter}=fixture(t), blind=client({journalAppend:true,bibleAppend:true});
  for(const name of ['append_journal_entry','append_bible_note']) assert.ok(!('revision' in blind.fields(name)),name);
  assert.ok('revision' in client(all).fields('append_journal_entry'));
  const add={id,text:'Evening walk',requestId:'request-one'};
  assert.deepEqual(body(blind.call('append_journal_entry',add)),{id});
  // A replay that carried any revision used to answer with the entry's current one.
  assert.ok(blind.call('append_journal_entry',{...add,revision:'guess'}).error);
  // Anyone can compute the revision of an empty passage. Sending it used to tell whether the passage held a note.
  const empty=readBible(user,{reference}).revision;
  fs.writeFileSync(chapter,JSON.stringify({notes:{v15:'Private thought'}}));
  const note={reference,text:'Added',requestId:'request-two'};
  assert.ok(blind.call('append_bible_note',{...note,revision:empty}).error);
  assert.equal(readBible(user,{reference}).text,'Private thought');
  const saved=body(blind.call('append_bible_note',note));
  assert.ok(!('revision' in saved)&&!('updated' in saved)&&!('text' in saved));
  assert.equal(readBible(user,{reference}).text,'Private thought\nAdded');
});

test('linking a Bible reflection needs the Journal revision when the connection can read the Journal',t=>{
  const {user,id,client}=fixture(t), full=client(all);
  const args={reference,journalId:id,text:'Patience',requestId:'request-one',revision:readBible(user,{reference}).revision};
  assert.ok(full.call('append_bible_note',args).error,'no Journal revision');
  const {journalId,...alone}=args, first=readJournal(user,{id}).revision;
  assert.ok(full.call('append_bible_note',{...alone,journalRevision:first}).error,'a Journal revision without a Journal entry');
  assert.equal(readBible(user,{reference}).text,'','nothing was saved by either refusal');
  body(full.call('append_journal_entry',{id,revision:first,text:'Newer edit',requestId:'request-two'}));
  assert.match(refused(full.call('append_bible_note',{...args,journalRevision:first})),/Journal link not saved.*latest revision/);
  assert.doesNotMatch(readJournal(user,{id}).text,/Romans/,'a stale Journal revision adds no page');
  const linked=body(full.call('append_bible_note',{...args,journalRevision:readJournal(user,{id}).revision}));
  assert.match(readJournal(user,{id}).text,/Newer edit\nBible · Romans 7:15$/);
  assert.equal(linked.journal.revision,readJournal(user,{id}).revision);
  // Append-only on the Journal side: there is no revision to ask for, the link still works and returns none.
  const half=client({...all,journalRead:false});
  assert.ok(!('journalRevision' in half.fields('append_bible_note')));
  const other='Romans 7:16';
  const reply=body(half.call('append_bible_note',{reference:other,journalId:id,text:'Hope',requestId:'request-three',revision:readBible(user,{reference:other}).revision}));
  assert.deepEqual(Object.keys(reply.journal),['id']);
});

test('a full list of Journal links refuses the next link and saves nothing',t=>{
  const {user,id,client,chapter}=fixture(t), c=client({journalAppend:true,bibleAppend:true});
  const links=Array.from({length:10},(_,i)=>'entry-'+i), full={assistantLinks:{v15:links}};
  fs.writeFileSync(chapter,JSON.stringify(full));
  const args={reference,journalId:id,text:'Patience',requestId:'request-one'};
  assert.match(refused(c.call('append_bible_note',args)),/No Journal link added.*same requestId without journalId/);
  assert.deepEqual(readNoteJson(chapter),full);
  assert.doesNotMatch(readJournal(user,{id}).text,/Romans/);
  // An entry that is already linked can still add to the passage, and every other link stays.
  const mine=[...links.slice(0,9),id];
  fs.writeFileSync(chapter,JSON.stringify({assistantLinks:{v15:mine}}));
  body(c.call('append_bible_note',args));
  assert.deepEqual(readNoteJson(chapter).assistantLinks.v15,mine);
  assert.equal(readBible(user,{reference}).text,'Patience');
});
