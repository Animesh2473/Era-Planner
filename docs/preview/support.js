(() => {
  const dialog=document.querySelector('#supportDialog');
  const status=document.querySelector('#supportStatus');
  const upi=document.querySelector('#supportUpi').textContent.trim();
  document.querySelector('#supportButton').addEventListener('click',()=>{
    status.textContent='Scan with a UPI app and verify the recipient before paying.';
    dialog.showModal();
  });
  document.querySelector('#supportClose').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('click',e=>{if(e.target===dialog){
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
  }});
  document.querySelector('#copyUpi').addEventListener('click',async()=>{
    try{
      if(!navigator.clipboard)throw Error('Clipboard unavailable');
      await navigator.clipboard.writeText(upi);
      status.textContent='UPI ID copied.';
    }catch(e){
      const range=document.createRange();range.selectNodeContents(document.querySelector('#supportUpi'));
      const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
      status.textContent='UPI ID selected. Press Ctrl+C or use your device’s copy command.';
    }
  });
})();
