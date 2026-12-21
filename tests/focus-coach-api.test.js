const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const {spawn}=require('node:child_process');
test('adaptive plan saves skips and selects a different action',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'era-coach-api-'));
  const port=await new Promise((resolve,reject)=>{
    const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});
  });
  const child=spawn(process.execPath,['serve.js'],{cwd:path.join(__dirname,'..'),env:{...process.env,PORT:String(port),PLANNER_DATA_DIR:dir},stdio:'ignore'});
  const base='http://127.0.0.1:'+port;
  const post=(route,body)=>fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  try{
    let ready=false;
    for(let i=0;i<50;i++){
      try{if((await fetch(base+'/api/focus/status')).ok){ready=true;break;}}catch(e){}
      await new Promise(r=>setTimeout(r,100));
    }
    assert.ok(ready);
    const state={name:'Test',tasks:{},habits:[],goals:[{id:'g',title:'Study'}],reflections:{},chat:[]};
    assert.equal((await post('/api/planner/state',{state,revision:null})).status,200);
    const ctx={goalId:'g',period:'morning',mood:'neutral',task:'Read'};
    const plan=async()=>await (await post('/api/focus/coach-plan',ctx)).json();
    const first=await plan();
    assert.ok(first.plan.routine.length);
    assert.equal((await post('/api/focus/coach-feedback',{...ctx,action:first.plan.suggestion.action,choice:'skipped'})).status,200);
    const second=await plan();
    assert.notEqual(second.plan.suggestion.action,first.plan.suggestion.action);
    assert.equal((await post('/api/focus/coach-feedback',{...ctx,action:second.plan.suggestion.action,choice:'tried',before:50,after:75,feedback:true})).status,200);
    const third=await plan();
    assert.equal(third.plan.suggestion.action,second.plan.suggestion.action);
    assert.equal(third.analysis.actions.find(a=>a.action===second.plan.suggestion.action).change,25);
  }finally{
    child.kill();
    await new Promise(r=>child.exitCode!==null?r():child.once('exit',r));
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
