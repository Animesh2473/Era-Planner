const test=require('node:test');
const assert=require('node:assert/strict');
const r=require('../recurrence');
test('daily and weekly intervals respect the start and end',()=>{
  const s={id:'a',title:'Practice',start:'2026-12-21',frequency:'weekly',interval:2,end:'2027-01-20'};
  assert.equal(r.indexAt(s,'2027-01-04'),1);
  assert.equal(r.indexAt(s,'2026-12-28'),-1);
  assert.equal(r.indexAt(s,'2027-02-01'),-1);
  assert.equal(r.countThrough(s,'2027-02-01'),3);
  assert.equal(r.countThrough(s,'2026-12-20'),0);
  const daily={...s,frequency:'daily',interval:3};
  assert.equal(r.occurrence(daily,2),'2026-12-27');
});
test('month ends and leap days use the last valid day without drifting',()=>{
  const monthly={id:'b',start:'2027-01-31',frequency:'monthly',interval:1};
  assert.equal(r.occurrence(monthly,1),'2027-02-28');
  assert.equal(r.occurrence(monthly,2),'2027-03-31');
  assert.equal(r.countThrough(monthly,'2027-03-30'),2);
  const yearly={id:'c',start:'2028-02-29',frequency:'yearly'};
  assert.equal(r.occurrence(yearly,1),'2029-02-28');
  assert.equal(r.occurrence(yearly,4),'2032-02-29');
});
test('skips, moves and completion stay attached to the original occurrence',()=>{
  const s={id:'a',title:'Read',goalId:'g',start:'2026-12-21',frequency:'daily',overrides:{
    '2026-12-21':{skipped:true},'2026-12-22':{date:'2026-12-24',done:true,goalId:'h'}
  }};
  assert.equal(r.forDay([s],'2026-12-21').length,0);
  assert.equal(r.forDay([s],'2026-12-22').length,0);
  const tasks=r.forDay([s],'2026-12-24');
  assert.equal(tasks.length,2);
  assert.equal(tasks[1].id,'repeat~a~2026-12-22');
  assert.equal(tasks[1].goalId,'h');
  assert.equal(tasks[1].done,true);
});
