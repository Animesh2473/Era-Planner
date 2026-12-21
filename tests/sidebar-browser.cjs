// Run with CHROME_BINARY pointing to a Chromium-based browser, or use the Windows default.
const {spawn}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const assert=require('node:assert/strict');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function freePort(){
  const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));
  const p=s.address().port;await new Promise(r=>s.close(r));return p;
}
async function run(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'era-sidebar-')),port=await freePort(),debug=await freePort();
  const binary=process.env.CHROME_BINARY||'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  let server,browser,ws;
  try{
    server=spawn(process.execPath,['serve.js'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,PORT:String(port),PLANNER_DATA_DIR:path.join(dir,'data')},windowsHide:true,stdio:'ignore'});
    browser=spawn(binary,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port='+debug,'--user-data-dir='+path.join(dir,'chrome'),'about:blank'],{windowsHide:true,stdio:'ignore'});
    let target;
    for(let i=0;i<100;i++){
      try{const pages=await (await fetch('http://127.0.0.1:'+debug+'/json/list')).json();target=pages.find(p=>p.type==='page');if(target)break;}catch(e){}
      await delay(200);
    }
    assert.ok(target,'Browser debugging endpoint did not start');
    ws=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
    let id=0;const pending=new Map();
    ws.onmessage=e=>{const m=JSON.parse(e.data),p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
    const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}));});
    const evaluate=async expression=>{
      const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
      if(r.exceptionDetails)throw Error(r.exceptionDetails.text+': '+r.exceptionDetails.exception?.description);
      return r.result.value;
    };
    await send('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
    await send('Page.navigate',{url:'http://127.0.0.1:'+port+'/#today'});
    for(let i=0;i<100;i++){
      try{if(await evaluate("!!document.querySelector('.sidebar-ready')"))break;}catch(e){}
      await delay(200);
    }
    assert.equal(await evaluate("document.querySelector('#sidebarToggle').getAttribute('aria-expanded')"),'true');
    await evaluate("document.querySelector('#supportButton').click()");
    assert.equal(await evaluate("document.querySelector('#supportDialog').open"),true);
    assert.equal(await evaluate("document.querySelector('#supportUpi').textContent.trim()"),'avk2473-1@okhdfcbank');
    await evaluate("document.querySelector('#supportClose').click()");
    assert.equal(await evaluate("document.querySelector('#supportDialog').open"),false);
    await evaluate("document.querySelector('#sidebarToggle').click()");
    await delay(350);
    assert.equal(await evaluate("Math.round(document.querySelector('#plannerSidebar').getBoundingClientRect().width)"),72);
    await evaluate("document.querySelector('#navigation [data-page=goals]').click()");
    assert.equal(await evaluate("document.querySelector('#navigation [data-page=goals]').getAttribute('aria-current')"),'page');
    assert.equal(await evaluate("localStorage.getItem('era-sidebar-collapsed')"),'true');
    await send('Page.reload');
    for(let i=0;i<100;i++){await delay(100);try{if(await evaluate("!!document.querySelector('.sidebar-ready')"))break;}catch(e){}}
    assert.equal(await evaluate("document.querySelector('.app').classList.contains('sidebar-collapsed')"),true);
    await evaluate("document.querySelector('#sidebarToggle').click()");
    await send('Emulation.setDeviceMetricsOverride',{width:640,height:800,deviceScaleFactor:1,mobile:false});
    await delay(100);
    assert.equal(await evaluate("document.querySelector('#plannerSidebar').inert"),true);
    await evaluate("document.querySelector('#sidebarToggle').click()");
    await delay(350);
    assert.equal(await evaluate("document.querySelector('.app').classList.contains('drawer-open')"),true);
    await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    assert.equal(await evaluate("document.querySelector('.app').classList.contains('drawer-open')"),false);
    console.log('Desktop collapse, navigation, persistence and mobile drawer passed.');
  }finally{
    ws?.close();browser?.kill();server?.kill();
    await delay(500);
    const resolved=path.resolve(dir);
    if(path.dirname(resolved)===path.resolve(os.tmpdir())&&path.basename(resolved).startsWith('era-sidebar-')){
      try{fs.rmSync(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:300});}catch(e){}
    }
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
