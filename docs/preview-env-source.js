window.eraPreviewProtocol = 'file:';
(() => {
  const prefix = 'era-public-preview:';
  const proto = Storage.prototype;
  const get = proto.getItem, set = proto.setItem, remove = proto.removeItem, key = proto.key;
  proto.getItem = function(k){return get.call(this,prefix+k)};
  proto.setItem = function(k,v){return set.call(this,prefix+k,v)};
  proto.removeItem = function(k){return remove.call(this,prefix+k)};
  window.addEventListener('message', e => {
    if(e.source !== window.parent || e.data !== 'era-preview-reset') return;
    for(const storage of [localStorage, sessionStorage]){
      const keys = [];
      for(let i=0;i<storage.length;i++){const k=key.call(storage,i);if(k?.startsWith(prefix))keys.push(k)}
      keys.forEach(k=>remove.call(storage,k));
    }
    location.reload();
  });
})();
