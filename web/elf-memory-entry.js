// The chooser and its requests load only when Ask Elf opens.
let elfOpen=0;
function closeElfTools(){
  elfOpen++;
  for (const id of ['elf-recall','elfStudioPanel','elfConnections']) document.getElementById(id)?.close();
}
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
