const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const root = path.resolve(__dirname,'../data/ddragon');
const files = ['meta.json','versions.json'];
for (const [dir,ext] of [['data','.json'],['cdn','.png']]) {
  for (const file of fs.readdirSync(path.join(root,dir),{recursive:true})) {
    if(file.endsWith(ext)) files.push(dir+'/'+file.replaceAll('\\','/'));
  }
}
const entries=files.sort().map(file=>{
  if (!/^[\w./ -]+$/.test(file) || file.includes('..')) throw Error(file);
  const raw=fs.readFileSync(path.join(root,file));
  if (file.endsWith('.png')) {
    if (raw.subarray(0,8).toString('hex')!=='89504e470d0a1a0a') throw Error(file);
  } else JSON.parse(raw);
  return {file,bytes:raw.length,sha256:crypto.createHash('sha256').update(raw).digest('hex')};
});
const {version,locale,champions,items}=require(path.join(root,'meta.json'));
if(locale!=='zh_CN'||!Object.keys(champions.byId).length||!Object.keys(items).length)throw Error('Invalid metadata');
const manifest={schemaVersion:1,resourceVersion:version,locale,source:'Data Dragon',entries};
fs.writeFileSync(path.join(__dirname,'seed-manifest.json'),JSON.stringify(manifest,null,2));
console.log(version,locale,entries.length);
