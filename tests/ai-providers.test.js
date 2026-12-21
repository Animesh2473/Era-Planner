const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
test('provider choices persist and generate through the selected service',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'era-ai-test-'));
  const previous=process.env.PLANNER_DATA_DIR,originalFetch=global.fetch;
  process.env.PLANNER_DATA_DIR=dir;
  const ai=require('../ai-providers');
  try{
    assert.equal(ai.publicSettings().active,'ollama');
    assert.throws(()=>ai.save({id:'openai',model:'test',key:'secret'}),/Confirm/);
    const settings=ai.save({id:'openai',model:'test',key:'secret',consent:true});
    assert.equal(settings.providers.openai.hasKey,true);
    assert.ok(!JSON.stringify(settings).includes('secret'));
    let call;
    global.fetch=async(url,options)=>{
      call={url,options};
      return {ok:true,json:async()=>options.method==='GET'?{data:[{id:'test'}]}:{choices:[{message:{content:'Hello'}}]}};
    };
    assert.deepEqual(await ai.models('openai',{consent:true}),['test']);
    assert.equal(await ai.generate({system:'Coach',messages:[{role:'user',content:'Task'}]}),'Hello');
    assert.equal(call.url,'https://api.openai.com/v1/chat/completions');
    assert.equal(call.options.headers.Authorization,'Bearer secret');
    ai.save({id:'ollama',model:'small',url:'http://127.0.0.1:11434'});
    global.fetch=async(url)=>({ok:true,json:async()=>url.endsWith('/api/tags')?{models:[{name:'small'}]}:{message:{content:'Local'}}});
    assert.deepEqual(await ai.models('ollama'),['small']);
    assert.equal(await ai.generate({system:'Coach',messages:[]}), 'Local');
    global.fetch=async(url,options)=>{call={url,options};return {ok:true};};
    await ai.manageOllamaModel('pull','small:latest');
    assert.equal(call.url,'http://127.0.0.1:11434/api/pull');
    assert.equal(JSON.parse(call.options.body).stream,false);
    await ai.manageOllamaModel('delete','small:latest');
    assert.equal(call.options.method,'DELETE');
    await assert.rejects(ai.manageOllamaModel('delete','small',{url:'https://example.com'}),/local/);
    ai.save({id:'openai',model:'test',consent:true,removeKey:true});
    assert.equal(ai.publicSettings().providers.openai.hasKey,false);
  }finally{
    global.fetch=originalFetch;
    if(previous===undefined)delete process.env.PLANNER_DATA_DIR;else process.env.PLANNER_DATA_DIR=previous;
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
