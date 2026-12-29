const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ensureDir, writeJson} = require('../src/main/store');
const root = path.join(__dirname,'..');
const entry = fs.readFileSync(path.join(root,'main.js'),'utf8');
const backup = entry.slice(entry.indexOf('if (portable && !smoke) {',entry.indexOf('const ownsProfile')),entry.indexOf('if (portable && !fs.existsSync'));
function fixture() {
  const DATA_DIR = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'riftscope-backup-'));
  return {DATA_DIR, run:()=>vm.runInNewContext(backup,{portable:true,smoke:false,DATA_DIR,fs,path,ensureDir,writeJson})};
}
test('首次备份三份资料，后续启动保留两端变更',()=>{
  const {DATA_DIR,run}=fixture();
  const names=['settings.json','encounters.json','watched.json'];
  for(const f of names)writeJson(path.join(DATA_DIR,f),{stage:1});
  run();
  for(const f of names)writeJson(path.join(DATA_DIR,f),{stage:2});
  run();
  for(const f of names){
    assert.equal(JSON.parse(fs.readFileSync(path.join(DATA_DIR,'backups/before-1.1.0',f))).stage,1);
    assert.equal(JSON.parse(fs.readFileSync(path.join(DATA_DIR,f))).stage,2);
  }
});
test('损坏配置保留原文，阻止写入完成标记',()=>{
  const {DATA_DIR,run}=fixture();
  const target=path.join(DATA_DIR,'settings.json');
  fs.writeFileSync(target,'{');
  assert.throws(run);
  assert.equal(fs.readFileSync(target,'utf8'),'{');
  assert.equal(fs.existsSync(path.join(DATA_DIR,'backups/before-1.1.0/complete.json')),false);
});
test('Setup 排除开发目录、玩家记录和临时下载',()=>{
  const script=fs.readFileSync(path.join(root,'tools/setup.nsi'),'utf8');
  const sources=script.split('\n').filter(line=>/^\s*File\s/.test(line));
  assert.ok(sources.length>8);
  for(const line of sources) {
    assert.doesNotMatch(line,/\\(test|logs|cache|backups)\\|watched\.json|settings\.json|encounters\.json/i);
    if(line.includes('\\data\\ddragon\\'))assert.match(line,/\.(json|png)"\s*$/);
  }
});
test('安装前提供目录和快捷方式选项，安装范围只包含指定树',()=>{
  const script=fs.readFileSync(path.join(root,'tools/setup.nsi'),'utf8');
  const layout=fs.readFileSync(path.join(root,'tools/Installer.xaml'),'utf8');
  for (const name of ['Folder','Desktop','Menu','Go','Progress']) assert.ok(layout.includes('Name="'+name+'"'));
  assert.ok(script.includes('SilentInstall silent'));
  assert.doesNotMatch(script,/tauri/i);
  assert.ok(script.indexOf('Call CheckTarget')<script.indexOf('SetOverwrite on'));
  for(const dir of ['ui','src']){
    assert.ok(script.includes('"..\\'+dir+'\\*"'));
    assert.ok(!script.includes('"..\\'+dir+'"'));
  }
  assert.ok(!/RMDir\s+\/r/i.test(script));
  const links=script.split('\n').filter(line=>line.trim().startsWith('CreateShortcut '));
  assert.equal(links.length,2);
  assert.ok(links.every(line=>line.includes('RiftScope.ico')));
});
