'use strict';

// 国服大区 / 联盟大区节点表（2026-12-24 实测修正）：
//   HN1 / HN10 / BGP2        → {id}-k8s-sgp.lol.qq.com
//   联盟区 / 体验服(NJ100 等) → {id}-sgp.lol.qq.com（无 -k8s-，2026-12-24 实测 cq100-sgp 可解析，cq100-k8s-sgp NXDOMAIN）
// 每个大区给出候选 host 列表，SGP 客户端按顺序尝试（DNS 迁移时自动落到另一个）。
// 如节点迁移，仅需改这里；端口统一 21019。
const SGP_PORT = 21019;

const REGIONS = {
  HN1: { name: '艾欧尼亚', hosts: ['hn1-k8s-sgp.lol.qq.com', 'hn1-sgp.lol.qq.com'] },
  HN10: { name: '黑色玫瑰', hosts: ['hn10-k8s-sgp.lol.qq.com', 'hn10-sgp.lol.qq.com'] },
  BGP2: { name: '峡谷之巅', hosts: ['bgp2-k8s-sgp.lol.qq.com', 'bgp2-sgp.lol.qq.com'] },
  NJ100: { name: '联盟一区', hosts: ['nj100-sgp.lol.qq.com', 'nj100-k8s-sgp.lol.qq.com'] },
  GZ100: { name: '联盟二区', hosts: ['gz100-sgp.lol.qq.com', 'gz100-k8s-sgp.lol.qq.com'] },
  CQ100: { name: '联盟三区', hosts: ['cq100-sgp.lol.qq.com', 'cq100-k8s-sgp.lol.qq.com'] },
  TJ100: { name: '联盟四区', hosts: ['tj100-sgp.lol.qq.com', 'tj100-k8s-sgp.lol.qq.com'] },
  TJ101: { name: '联盟五区', hosts: ['tj101-sgp.lol.qq.com', 'tj101-k8s-sgp.lol.qq.com'] },
  PBE: { name: '体验服', hosts: ['pbe-sgp.lol.qq.com', 'pbe-k8s-sgp.lol.qq.com'] },
  PREPBE: { name: '体验服', hosts: ['prepbe-sgp.lol.qq.com', 'prepbe-k8s-sgp.lol.qq.com'] },
};

function regionInfo(id) {
  if (!id) return { id: '', name: '未知大区', host: '', hosts: [], port: SGP_PORT };
  const key = String(id).toUpperCase();
  const r = REGIONS[key];
  if (r) return { id: key, name: r.name, host: r.hosts[0], hosts: r.hosts.slice(), port: SGP_PORT };
  // 未知大区：按常见命名兜底，仍限制在 lol.qq.com 下
  const lower = key.toLowerCase();
  const hosts = [`${lower}-k8s-sgp.lol.qq.com`, `${lower}-sgp.lol.qq.com`];
  return { id: key, name: key, host: hosts[0], hosts, port: SGP_PORT };
}

// host 白名单校验：只允许 *.lol.qq.com（含精确 lol.qq.com）
function isAllowedSgpHost(host) {
  const h = String(host || '').toLowerCase();
  return h === 'lol.qq.com' || h.endsWith('.lol.qq.com');
}

module.exports = { REGIONS, SGP_PORT, regionInfo, isAllowedSgpHost };
