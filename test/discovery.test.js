const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'../src/main/discovery.js'),'utf8');

// 用虚拟的 Windows 目录和进程结果验证探测范围，不接触真实游戏目录。
function fixture(stdout) {
  const probes = [];
  const probe = file=>{ probes.push(file); throw Error('missing'); };
  const dependencies = {
    fs:{accessSync:probe,readFileSync:probe,readdirSync:probe,existsSync:probe},
    path:path.win32,
    child_process:{execFile:(_cmd,_args,_opts,cb)=>cb(null,stdout)}
  };
  const context = {module:{},process:{env:{SystemDrive:'C:',LOCALAPPDATA:'C:/Local'}},require:key=>dependencies[key]};
  vm.runInNewContext(source,context);
  return {discovery:new context.module.exports.Discovery(),probes};
}
test('客户端未运行时不探测磁盘，进程查询不可用时不遍历其他盘符',async()=>{
  const absent=fixture('NOT_RUNNING\r\n');
  assert.equal(await absent.discovery.discover(),null);
  assert.deepEqual(absent.probes,[]);
  const fallback=fixture('');
  await fallback.discovery.discover();
  assert.ok(fallback.probes.length>0);
  assert.ok(fallback.probes.every(file=>file.startsWith('C:')));
});
