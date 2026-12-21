const fs = require('node:fs');
const path = require('node:path');
const root = __dirname;
const dest = path.join(root, 'docs', 'preview');
fs.mkdirSync(path.join(dest, 'assets'), {recursive:true});
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
  .replace(/<link[^>]+(?:fonts\.googleapis\.com|fonts\.gstatic\.com)[^>]*>\s*/g, '')
  .replace('<head>', '<head><script src="preview-env.js"></script>');
fs.writeFileSync(path.join(dest, 'index.html'), html);
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m=>m[1]).filter(f=>f!=='preview-env.js');
const styles = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m=>m[1]);
for(const file of [...scripts,...styles]){
  let content = fs.readFileSync(path.join(root,file),'utf8');
  if(file.endsWith('.js')) content = content.replace(/(?:window\.)?location\.protocol/g, 'window.eraPreviewProtocol');
  fs.writeFileSync(path.join(dest,file),content);
}
for(const file of ['era-logo-64.png','era-logo-128.png','support-qr.png']){
  fs.copyFileSync(path.join(root,'assets',file),path.join(dest,'assets',file));
}
fs.copyFileSync(path.join(root,'docs','preview-env-source.js'),path.join(dest,'preview-env.js'));
