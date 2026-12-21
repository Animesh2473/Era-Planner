// Capture the real UI with isolated, synthetic planner data.
// Set CHROME_BINARY to a Chromium executable if the Windows default is unavailable.
const {spawn}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function port(){
  const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));
  const p=s.address().port;await new Promise(r=>s.close(r));return p;
}
function day(offset){
  const d=new Date();d.setDate(d.getDate()+offset);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
function seed(dir){
  fs.mkdirSync(dir,{recursive:true});
  const goals=[
    {id:'demo-g1',title:'Build a consistent writing practice',kind:'goal',area:'Growth',progress:60},
    {id:'demo-g2',title:'Improve everyday wellbeing',kind:'intention',area:'Health',progress:35},
    {id:'demo-g3',title:'Finish my portfolio',kind:'goal',area:'Career',progress:45}
  ];
  const state={name:'Alex',sample:false,goals,habits:[
    {id:'h1',title:'Drink enough water',days:Array.from({length:8},(_,i)=>day(-i))},
    {id:'h2',title:'Read for 15 minutes',days:[day(0),day(-1),day(-3),day(-4)]},
    {id:'h3',title:'Take a short walk',days:[day(-1),day(-2)]}
  ],tasks:{[day(0)]:[
    {id:'t1',title:'Draft the introduction',time:'09:30',goalId:'demo-g1',done:false},
    {id:'t2',title:'Review portfolio sketches',time:'11:00',goalId:'demo-g3',done:false},
    {id:'t3',title:'Plan a short evening walk',time:'17:30',goalId:'demo-g2',done:true}
  ]},reflections:{},chat:[]};
  fs.writeFileSync(path.join(dir,'planner-state.json'),JSON.stringify({revision:'demo-revision',updatedAt:new Date().toISOString(),state}));
  const events=[];
  for(let i=0;i<20;i++){
    if(i===4||i===12)continue;
    const at=new Date(day(-i)+'T'+(9+i%4)+':00:00').getTime();
    const g=goals[i%goals.length],id='demo-session-'+i,score=55+(i*7)%40;
    events.push({type:'session',id,at,title:g.title,taskId:'demo-task-'+i,mode:'camera',goalId:g.id,goalTitle:g.title});
    events.push({type:'sample',id,at,mood:'neutral',source:'reported',seconds:1200,total:score*1200});
    events.push({type:'end',id,at:at+1200000,completed:i%4!==0,seconds:1200});
  }
  fs.writeFileSync(path.join(dir,'focus-insights.jsonl'),events.map(e=>JSON.stringify(e)).join('\n')+'\n');
}
async function main(){
  const root=path.resolve(__dirname,'..'),out=path.join(__dirname,'screenshots');
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'era-docs-')),data=path.join(temp,'data');
  const chrome=process.env.CHROME_BINARY||'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const appPort=await port(),debugPort=await port();
  let server,browser,ws;
  try{
    fs.mkdirSync(out,{recursive:true});seed(data);
    server=spawn(process.execPath,['serve.js'],{cwd:root,env:{...process.env,PORT:String(appPort),PLANNER_DATA_DIR:data},windowsHide:true,stdio:'ignore'});
    browser=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port='+debugPort,'--user-data-dir='+path.join(temp,'chrome'),'about:blank'],{windowsHide:true,stdio:'ignore'});
    let target;
    for(let i=0;i<100;i++){
      try{target=(await (await fetch('http://127.0.0.1:'+debugPort+'/json/list')).json()).find(p=>p.type==='page');if(target)break;}catch(e){}
      await sleep(200);
    }
    if(!target)throw Error('Chromium did not start. Set CHROME_BINARY.');
    ws=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
    let id=0;const pending=new Map();
    ws.onmessage=e=>{const m=JSON.parse(e.data),p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
    const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}));});
    const evaluate=async expression=>{
      const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
      if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;
    };
    async function waitFor(expression){
      for(let i=0;i<100;i++){try{if(await evaluate(expression))return;}catch(e){}await sleep(150);}
      throw Error('Page did not become ready: '+expression);
    }
    async function shot(name){
      await evaluate('document.fonts.ready.then(()=>true)');await sleep(400);
      const image=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
      fs.writeFileSync(path.join(out,name+'.png'),Buffer.from(image.data,'base64'));
    }
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
    await send('Page.navigate',{url:'http://127.0.0.1:'+appPort+'/#today'});
    await waitFor("!!document.querySelector('.sidebar-ready') && document.querySelector('#main h1')?.textContent.includes('daily planner')");
    await evaluate("if(document.querySelector('#modal').open) document.querySelector('#closeModal').click()");
    await waitFor("!document.querySelector('#modal').open");
    await shot('today');
    await evaluate("document.querySelector('#navigation [data-page=goals]').click()");
    await waitFor("document.querySelector('#main h1')?.textContent.includes('Goals')");
    await shot('goals');
    await evaluate("document.querySelector('#navigation [data-page=insights]').click()");
    await waitFor("!!document.querySelector('.calendar-grid')");
    await shot('focus-insights');
    await evaluate("document.querySelector('#settingsButton').click()");
    await waitFor("document.querySelector('#modal').open");
    await shot('settings');
    await evaluate("document.querySelector('#closeModal').click();document.querySelector('#supportButton').click()");
    await waitFor("document.querySelector('#supportDialog').open");
    await shot('support');
    console.log('Screenshots saved to '+out);
  }finally{
    ws?.close();browser?.kill();server?.kill();await sleep(700);
    const resolved=path.resolve(temp);
    if(path.dirname(resolved)===path.resolve(os.tmpdir())&&path.basename(resolved).startsWith('era-docs-')){
      try{fs.rmSync(resolved,{recursive:true,force:true,maxRetries:8,retryDelay:300});}catch(e){}
    }
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
