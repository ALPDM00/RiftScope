const fs=require('fs'), path=require('path');
const root=path.resolve(__dirname,'..'), app='client/resources/app';
const files=[],dirs=new Set();
function add(name){
  files.push(name);
  for(let d=path.posix.dirname(name);d!=='.';d=path.posix.dirname(d)) dirs.add(d);
}
function tree(src,dest,filter=()=>true){
  const dir=path.join(root,src);
  for(const file of fs.readdirSync(dir,{recursive:true})){
    const rel=file.replaceAll('\\','/');
    if(filter(rel)&&fs.statSync(path.join(dir,file)).isFile()) add(dest+'/'+rel);
  }
}
tree('runtime','client',f=>!f.startsWith('resources/')&&f!=='electron.exe');
add('client/RiftScope.exe'); add('client/RiftScope.ico');
for(const name of ['main.js','preload.js','package.json','seed/seed-manifest.json']) add(app+'/'+name);
tree('src',app+'/src');
tree('ui',app+'/ui',f=>!/(^|\/)(worlds-2022\.png|worlds-flags\.png|worlds22-.*\.(jpg|webp))$/i.test(f));
for(const {file} of require('./seed-manifest.json').entries) add(app+'/seed/'+file);
const line=(op,p)=>op+' "$INSTDIR\\'+p.replaceAll('/','\\').replaceAll('$','$$$$')+'"';
const content=[...files.map(p=>line('Delete',p)),...[...dirs].sort().reverse().map(p=>line('RMDir',p))];
fs.mkdirSync(path.join(root,'.build'),{recursive:true});
fs.writeFileSync(path.join(root,'.build/uninstall-files.nsh'),'\ufeff'+content.join('\r\n')+'\r\n');
console.log(files.length,'files',dirs.size,'directories');

