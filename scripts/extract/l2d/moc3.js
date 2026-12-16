// moc3 二进制参数表解析：Cubism 1/2/4/5 头部节偏移表 -> 参数 max/min/default 三张 f32 数组。

import { ByteReader } from "../core/bytes.js";

// 从 moc3 二进制解析参数 (max, min, default) 三张表。
// 版本字节 1/2（Cubism 3 世代）与 4/5 节表布局同构（21 个本地模型 × Core 真值逐字段对账 0 分歧）：
// 头部 0x40 起为节偏移表（递增 u32，直到不再递增），表[51]=max、表[52]=min、表[53]=defaults，各 n_f32，按 CubismParameter._unmanagedIndex 对位。
// 版本字节 3（Cubism 4.0）本仓无样本未开放，待样本验证节表后再收录。
// 校验 min<=default<=max，不满足（moc 版本不同/对位错）则返回 null。
export function moc3ParamTables(moc3Bytes, nParams) {
  const r = new ByteReader(moc3Bytes);
  const bytes = r.bytes;
  const version = bytes[4];
  if (
    bytes.length < 0x240 ||
    (version !== 1 && version !== 2 && version !== 4 && version !== 5)
  )
    return null;
  const tbl = [];
  let prev = 0;
  let off = 0x40;
  while (off < 0x400) {
    const u = r.u32LE(off);
    if (u <= prev || u >= bytes.length) break;
    tbl.push(u);
    prev = u;
    off += 4;
  }
  if (tbl.length < 54) return null;
  const n = nParams;
  const section = (base) => {
    const out = [];
    for (let i = 0; i < n; i++) out.push(r.f32LE(base + i * 4));
    return out;
  };
  const maxs = section(tbl[51]);
  const mins = section(tbl[52]);
  const defs = section(tbl[53]);
  for (let i = 0; i < n; i++) {
    if (!(mins[i] <= defs[i] && defs[i] <= maxs[i])) return null;
  }
  return { maxs, mins, defs };
}
