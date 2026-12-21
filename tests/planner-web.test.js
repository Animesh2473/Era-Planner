const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const {spawn}=require('node:child_process');
test('website persists planner settings across server reads',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'era-web-test-'));
  const port=await new Promise((resolve,reject)=>{
    const s=net.createServer();s.on('error',reject);
    s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});
  });
  const child=spawn(process.execPath,['serve.js'],{cwd:path.join(__dirname,'..'),
    env:{...process.env,PORT:String(port),PLANNER_DATA_DIR:dir},stdio:'ignore'});
  const base='http://127.0.0.1:'+port;
  try{
    let ready=false;
    for(let i=0;i<50;i++){
      try{const r=await fetch(base+'/planner-bootstrap.js');if(r.ok){ready=true;break;}}catch(e){}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.ok(ready);
    const state={name:'My plan',tasks:{},habits:[],goals:[],reflections:{},chat:[],
      preferences:{theme:'dark',font:'serif',cameraMode:'face'},extra:{layouts:{today:{hidden:['hero']}}}};
    const save=(s,revision)=>fetch(base+'/api/planner/state',{method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({state:s,revision})});
    const first=await save(state,null);assert.equal(first.status,200);
    const revision=(await first.json()).revision;
    const bootstrap=await (await fetch(base+'/planner-bootstrap.js')).text();
    assert.ok(bootstrap.includes('"theme":"dark"'));
    assert.ok(bootstrap.includes('"font":"serif"'));
    assert.equal((await save({...state,name:'Stale'},null)).status,409);
    assert.equal((await save({...state,name:'Updated'},revision)).status,200);
    assert.equal((await (await fetch(base+'/api/planner/state')).json()).state.name,'Updated');
  }finally{
    child.kill();
    await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
