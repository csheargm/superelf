// The chooser and its requests load only on an explicit memory action.
async function showElfMemory(draft,activity,anchor){
  try {
    const panel=await import('/elf-memory.js');
    panel.openMemory(api,String(draft||'').slice(0,2000),String(activity||'').slice(0,1600),anchor);
  } catch { alert('记忆暂不可用 · Memory unavailable'); }
}
$('#elfMemory').onclick=()=>{ $('#hmenu').hidden=true; showElfMemory($('#box').value,'Super Elf'); };
$('#elfAppMemory').onclick=()=>showElfMemory('', $('#ftitle').textContent);
