// The chooser and its requests load only when Ask Elf opens.
let elfOpen=0;
function closeElfTools(){
  elfOpen++;
  for (const id of ['elf-recall','elfStudioPanel','elfConnections','elfPersonal']) document.getElementById(id)?.close();
}
// Only a request to build a new app opens Studio. One that mentions an app ("make a list of app ideas", "make a note in
// the Notes app", "做一份关于应用的清单") is an ordinary chat request and stays in chat (nightly review 2026-12-30).
// A wording check with known limits, strict on purpose: a build request it misses goes to chat, which still answers.
// The word "app" must END the thing to build, or lead into what the app does ("an app that ...", "一个应用，用来..."). A list
// of words that may not follow it missed "an app tutorial" and "app documentation" (nightly review 2026-12-31).
const BUILD_APP_EN=/^(?:please )?(?:create|build|make)\b(?:(?![.,;:\n]|\b(?:of|about|for|in|on|to|with|from|into|using|like|that|so|sure|the|my|this|each|ideas?|names?)\b).){0,100}?\bapp\b(?=\s*(?:$|[.,;:!?\n]|(?:that|which|to|for|with|without|where|called|named|so|and|but|using|please|thanks|now|today|like|about|in|i|if)\b))/i;
const BUILD_APP_ZH=/^请?(?:创建|做|开发)(?:一个|个|一款|款)(?:(?![，。；：,.;:\n]|关于|想法|点子|名字|在|到|里|用|比较|的).){0,36}?(?:应用(?:程序)?|app)(?=\s*(?:$|[，。；：！？,.;:!?\n]|来|用来|用于|可以|能|帮|让|叫|名为|支持|并|带|要|需要|包含|吧|呢|好吗|记录))/i;
function asksToBuildApp(q){ return BUILD_APP_EN.test(q)||BUILD_APP_ZH.test(q); }
async function showElfMemory(draft,activity,anchor,mode,sourceApp){
  const ticket=++elfOpen;
  try {
    const panel=await import('/elf-memory.js');
    if(ticket!==elfOpen) return;
    if(mode==='assistant') return window.PAPersonal.open({assistant:draft});
    if(mode==='studio') return window.PAStudio.open({request:draft});
    panel.openMemory(api,String(draft||'').slice(0,2000),String(activity||'').slice(0,1600),anchor,mode==='research'?mode:'ask',sourceApp);
  } catch { alert('记忆暂不可用 · Memory unavailable'); }
}
$('#elfMemory').onclick=()=>{ $('#hmenu').hidden=true; showElfMemory($('#box').value,'Super Elf'); };
$('#elfAppMemory').onclick=()=>showElfMemory('', $('#ftitle').textContent,null,'ask',frameSlug());
$('#elfTools').onclick=()=>showElfMemory($('#box').value,'Super Elf',null,'ask');
// One-off research reuses the same preview and confirmation as the Research model.
$('#shellWeb').onclick=()=>showElfMemory($('#box').value,'',null,'research');
