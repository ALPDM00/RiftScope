const {test}=require('node:test');
const assert=require('node:assert/strict');
const {check,inspect,validRepo}=require('../src/main/releases');
test('更新检查只接受正式版本和对应的安装包',async()=>{
  const repo='sample/ris';
  const release={tag_name:'v1.10.0',assets:[{name:'RiftScope-1.10.0-x64-setup.exe',state:'uploaded'}]};
  assert.equal(inspect(repo,'1.9.9',release).newer,true);
  assert.equal(inspect(repo,'1.10.0',release).newer,false);
  assert.equal(inspect(repo,'2.0.0',release).newer,false);
  for(const overrides of [{draft:true},{prerelease:true},{tag_name:'v2.0.0-beta'},{assets:[]}])
    assert.throws(()=>inspect(repo,'1.1.5',{...release,...overrides}));
  assert.ok(!validRepo('../other'));
  await assert.rejects(check({},'','1.0.0'),/尚未配置/);
  const net={fetch:async url=>{assert.equal(url,'https://api.github.com/repos/sample/ris/releases/latest');return {ok:true,json:async()=>release}}};
  assert.equal((await check(net,repo,'1.0.0')).url,'https://github.com/sample/ris/releases/tag/v1.10.0');
});
