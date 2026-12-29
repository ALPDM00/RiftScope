'use strict';
function validRepo(value) {
  return typeof value==='string' && /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_-][a-z0-9_.-]{0,99}$/i.test(value);
}
function inspect(repo, current, release) {
  const tag = release?.tag_name;
  if (!validRepo(repo) || release?.draft || release?.prerelease || !/^v?\d+\.\d+\.\d+$/.test(tag))
    throw Error('没有可用的正式版本');
  const version = tag.replace(/^v/,'');
  const local = current.split('.').map(Number);
  const diff = version.split('.').map((v,i)=>Number(v)-local[i]).find(n=>n!==0);
  const name = 'RiftScope-'+version+'-x64-setup.exe';
  if (diff>0 && !release.assets?.some(a=>a.name===name && a.state==='uploaded'))
    throw Error('新版本的安装包尚未上传完成');
  return {version, newer:diff>0, url:'https://github.com/'+repo+'/releases/tag/'+tag};
}
async function check(net,repo,current) {
  if (!validRepo(repo)) throw Error('尚未配置 GitHub 发布仓库');
  const res = await net.fetch('https://api.github.com/repos/'+repo+'/releases/latest',{
    headers:{Accept:'application/vnd.github+json','User-Agent':'RiftScope/'+current},
    signal:AbortSignal.timeout(12000),credentials:'omit',redirect:'error'
  });
  if (!res.ok) throw Error(res.status===404?'仓库尚无公开正式版':'GitHub 请求失败 ('+res.status+')');
  return inspect(repo,current,await res.json());
}
module.exports={validRepo,inspect,check};
