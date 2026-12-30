// The chooser and its requests load only when Ask Elf opens.
let elfOpen=0;
function closeElfTools(){
  elfOpen++;
  for (const id of ['elf-recall','elfStudioPanel','elfConnections']) document.getElementById(id)?.close();
}
// Only a request whose object IS an app opens Studio. One that merely mentions an app ("make a list of app ideas",
// "做一份关于应用的清单") is an ordinary chat request and stays in chat (nightly review 2026-12-30). A wording check with
// known limits: a request it misses goes to chat, which still answers; it must never take a chat request away.
const BUILD_APP_EN=/^(?:please )?(?:create|build|make)\b(?:(?![.,;:\n]|\b(?:of|about|for|ideas?|names?)\b).){0,100}?\bapp\b(?!\s+(?:ideas?|names?|icons?|logos?|stores?|reviews?|lists?)\b)/i;
const BUILD_APP_ZH=/^请?(?:创建|做|开发)(?:(?![，。；：,.;:\n]|关于|想法|点子|名字).){0,36}?(?:应用|app)(?!的?(?:想法|点子|名字|清单|列表|图标|商店))/i;
function asksToBuildApp(q){ return BUILD_APP_EN.test(q)||BUILD_APP_ZH.test(q); }
async function showElfMemory(draft,activity,anchor,mode,sourceApp){
  const ticket=++elfOpen;
  try {
    const panel=await import('/elf-memory.js');
    if(ticket!==elfOpen) return;
    if(mode==='studio') return window.PAStudio.open({request:draft});
    panel.openMemory(api,String(draft||'').slice(0,2000),String(activity||'').slice(0,1600),anchor,mode==='research'?mode:'ask',sourceApp);
  } catch { alert('记忆暂不可用 · Memory unavailable'); }
}
$('#elfMemory').onclick=()=>{ $('#hmenu').hidden=true; showElfMemory($('#box').value,'Super Elf'); };
$('#elfAppMemory').onclick=()=>showElfMemory('', $('#ftitle').textContent,null,'ask',frameSlug());
$('#elfTools').onclick=()=>showElfMemory($('#box').value,'Super Elf',null,'ask');
// One-off research reuses the same preview and confirmation as the Research model.
$('#shellWeb').onclick=()=>showElfMemory($('#box').value,'',null,'research');
