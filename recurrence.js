// Calendar-based recurrence. Dates use YYYY-MM-DD and are independent of daylight saving.
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.PlannerRecurrence=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const day=86400000;
  const stamp=k=>{const [y,m,d]=k.split('-').map(Number);return Date.UTC(y,m-1,d);};
  const key=n=>new Date(n).toISOString().slice(0,10);
  function occurrence(s,n){
    const interval=Math.max(1,Number(s.interval)||1),start=stamp(s.start);
    if(s.frequency==='daily'||s.frequency==='weekly')return key(start+n*interval*day*(s.frequency==='weekly'?7:1));
    const d=new Date(start),months=n*interval*(s.frequency==='yearly'?12:1);
    const first=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+months,1));
    const last=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
    return key(Date.UTC(first.getUTCFullYear(),first.getUTCMonth(),Math.min(d.getUTCDate(),last)));
  }
  function indexAt(s,k){
    if(!s.start||!k||k<s.start||!['daily','weekly','monthly','yearly'].includes(s.frequency))return -1;
    const interval=Math.max(1,Number(s.interval)||1);
    const a=new Date(stamp(s.start)),b=new Date(stamp(k));
    const diff=s.frequency==='daily'?(stamp(k)-stamp(s.start))/day:
      s.frequency==='weekly'?(stamp(k)-stamp(s.start))/(7*day):
      ((b.getUTCFullYear()-a.getUTCFullYear())*12+b.getUTCMonth()-a.getUTCMonth())/(s.frequency==='yearly'?12:1);
    const n=Math.floor(diff/interval);
    return n>=0&&occurrence(s,n)===k&&(!s.end||k<=s.end)?n:-1;
  }
  function instance(s,source){
    const o=s.overrides?.[source]||{};
    return {id:'repeat~'+s.id+'~'+source,seriesId:s.id,occurrence:source,
      title:o.title??s.title,time:o.time??s.time??'',goalId:o.goalId??s.goalId??'',
      done:!!o.done,date:o.date||source};
  }
  function forDay(series,k){
    const result=[];
    for(const s of series||[]){
      const override=s.overrides?.[k];
      if(indexAt(s,k)>=0&&!override?.skipped&&(!override?.date||override.date===k))result.push(instance(s,k));
      for(const [source,o] of Object.entries(s.overrides||{})){
        if(source!==k&&o.date===k&&!o.skipped&&indexAt(s,source)>=0)result.push(instance(s,source));
      }
    }
    return result;
  }
  function countThrough(s,k){
    if(k<s.start)return 0;
    const end=s.end&&s.end<k?s.end:k;
    if(end<s.start)return 0;
    const a=new Date(stamp(s.start)),b=new Date(stamp(end)),i=Math.max(1,Number(s.interval)||1);
    let n=s.frequency==='daily'?Math.floor((stamp(end)-stamp(s.start))/day/i):
      s.frequency==='weekly'?Math.floor((stamp(end)-stamp(s.start))/(7*day*i)):
      Math.floor(((b.getUTCFullYear()-a.getUTCFullYear())*12+b.getUTCMonth()-a.getUTCMonth())/(i*(s.frequency==='yearly'?12:1)));
    if(occurrence(s,n)>end)n--;
    return Math.max(0,n+1);
  }
  return {occurrence,indexAt,instance,forDay,countThrough};
});
