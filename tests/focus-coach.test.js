const test=require('node:test');
const assert=require('node:assert/strict');
const c=require('../focus-coach');
test('uses goal, time and mood context and retains helpful measured actions',()=>{
  const ctx=c.context({goalId:'g',task:'Read',period:'morning',mood:'neutral'});
  const history=[
    {action:'micro_break',at:Date.now(),context:ctx,choice:'tried',delta:18,feedback:true},
    {action:'next_step',at:Date.now(),context:ctx,choice:'skipped',delta:null}
  ];
  assert.equal(c.recommend(ctx,history).action,'micro_break');
  history.push({action:'micro_break',at:Date.now()+1,context:ctx,choice:'tried',delta:-9});
  assert.notEqual(c.recommend(ctx,history).action,'micro_break');
  assert.notEqual(c.recommend(ctx,history).action,'next_step');
  const other=c.recommend({...ctx,goalId:'other'},history);
  assert.ok(other);
});
test('aggregates goal-specific focus, task, mood, completion and outcomes',()=>{
  const at=new Date(2026,11,21,9).getTime();
  const events=[
    {type:'session',id:'s',taskId:'task:x',title:'Study',goalId:'g'},
    {type:'session',id:'t',taskId:'task:y',title:'Other',goalId:'h'},
    {type:'sample',id:'s',at,seconds:60,total:4200,mood:'neutral',source:'reported'},
    {type:'sample',id:'t',at,seconds:60,total:2400,mood:'sad',source:'estimate'},
    {type:'end',id:'s',completed:true,at},
    {type:'plan_feedback',action:'micro_break',context:c.context({goalId:'g',period:'morning'}),
      choice:'tried',before:50,after:70,feedback:true,at}
  ];
  const a=c.analyze(events,()=>({}),'g');
  assert.equal(a.measuredSessions,1);
  assert.equal(a.completed,1);
  assert.equal(a.periods[0].average,70);
  assert.equal(a.tasks[0].key,'Study');
  assert.equal(a.actions[0].change,20);
  assert.equal(c.plan({goalId:'g',period:'morning'},events,()=>({})).suggestion.action,'micro_break');
});
