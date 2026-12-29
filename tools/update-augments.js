'use strict';

// node tools/update-augments.js [本地 cherry-augments.json 路径]
// 生成随安装包提供的离线词表与图标映射，运行时更新保存在用户目录。
const fs = require('node:fs');
const path = require('node:path');
const source = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/zh_cn/v1/cherry-augments.json';
async function update(file) {
  let rows;
  if (file) rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  else {
    const response = await fetch(source, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error('CommunityDragon HTTP ' + response.status);
    rows = await response.json();
  }
  const names = {}, icons = {}, tiers = {}, paths = new Map();
  for (const { id, nameTRA, augmentNameId, augmentSmallIconPath, rarity } of rows) {
    const icon = augmentSmallIconPath?.toLowerCase().replace(/^\/lol-game-data\/assets\//, '');
    if (/^assets\/[a-z0-9_./-]+\.png$/.test(icon) && !icon.includes('..')) {
      if (!paths.has(icon)) paths.set(icon, id);
      icons[id] = paths.get(icon);
      tiers[id] = rarity;
    }
    // 3176 的中文字段为空。仅标注通用强化，不猜测 Q/W/E/R。
    if (id === 3176 && augmentNameId === 'GoH_PentakillAug_Generic' && !nameTRA?.trim()) {
      names[id] = '五杀乐队（通用）';
    }
    if (Number.isInteger(id) && id > 0 && nameTRA?.trim()) names[id] = nameTRA.trim();
  }
  if (!names[1] || !names[1004] || !names[2103]) throw new Error('缺少竞技场或海克斯大乱斗数据');
  const mapping=Object.fromEntries([...paths].flatMap(([file,ref])=>
    Object.keys(icons).filter(id=>icons[id]===ref).map(id=>[id,{path:file,icon:ref,name:names[id],tier:tiers[id]}])));
  fs.writeFileSync(path.join(__dirname,'../src/main/augment-paths.json'),JSON.stringify(mapping));
  const output = path.join(__dirname, '../ui/js/augments.js');
  const content = '// 由 tools/update-augments.js 生成，来源 ' + source + '\nwindow.RS.augmentNames = Object.freeze(' + JSON.stringify(names, null, 2) + ');\n';
  fs.writeFileSync(output, content + 'window.RS.augmentIcons = Object.freeze(' + JSON.stringify(icons) + ');\nwindow.RS.augmentTiers = Object.freeze(' + JSON.stringify(tiers) + ');\n');
  if (process.argv.includes('--icons')) {
    const dir = path.join(__dirname, '../ui/assets/augments');
    fs.mkdirSync(dir, { recursive:true });
    const requests = [...paths].map(([icon,id]) =>
      `url = "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/${icon}"\noutput = "${id}.png"`);
    require('node:child_process').execFileSync('curl.exe', ['-fsSL','--parallel','--parallel-max','8','--retry','1','--max-time','90','--config','-'],
      { cwd:dir, input:requests.join('\n') + '\n', windowsHide:true });
  }
  console.log('已收录强化名称', Object.keys(names).length);
}
update(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1; });
