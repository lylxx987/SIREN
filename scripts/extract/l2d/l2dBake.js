// ship_l2d 配置烘焙（平台无关）：按皮肤 id 归集 ship_l2d 条目并产出 l2d.json 内容对象。
// 文本来源由调用方提供（CLI 读 .tmp/lua 快照，移动端运行时拉取），本模块不做文件 I/O。

import {
  luaBlock,
  readSkinTemplate,
  readTemplateByPainting,
} from "../core/lua.js";

const LUA_ENTRY_RE = /^\tpg\.base\.ship_l2d\[(\d+)\] = \{$/gm;

// 解析全部 ship_l2d 条目。键是 skinId 直接连缀序号，序号宽度不定（老皮肤 1 位如 4990521、
// 新皮肤 2 位补零如 81801101），宽度启发式会漏配——模板 ship_l2d_id 已给出精确键，由调用方按 id 直查
function parseShipL2d(text) {
  const matches = [...text.matchAll(LUA_ENTRY_RE)];
  return matches.map((match, index) => ({
    key: parseInt(match[1]),
    ...luaBlock(text, matches, index),
  }));
}

// 从 ship_skin_newmainui_shift.lua 文本读单皮肤的主页位移条目（skin_shift/l2d_shift/spine_shift）
function readMainuiShift(text, skinId) {
  const re = /^\tpg\.base\.ship_skin_newmainui_shift\[(\d+)\] = \{$/gm;
  const matches = [...text.matchAll(re)];
  for (let index = 0; index < matches.length; index++) {
    if (parseInt(matches[index][1]) === skinId)
      return luaBlock(text, matches, index);
  }
  return null;
}

// idle 变体索引：actionId=1 的状态按 subIndex 升序 -> clip 名
// 老皮肤的基础状态没有 subIndex 字段，视作变体 0。interaction 是内存中的交互数据对象
// （含 animator.states），与落盘的 interaction.json 同构
function idleIndex(interaction) {
  const states = interaction?.animator?.states ?? [];
  const entries = states
    .filter((s) => s.actionId === 1 && s.clip)
    .map((s) => [s.subIndex ?? 0, s.clip])
    .sort((a, b) => a[0] - b[0]);
  return Object.fromEntries(entries);
}

// 解析皮肤引用（id 或 painting 名）→ { skinId, painting, template }。profile 烘焙共用。
export function resolveSkinRef(templateText, skinRef) {
  if (/^\d+$/.test(skinRef)) {
    const skinId = parseInt(skinRef);
    const template = readSkinTemplate(templateText, skinId);
    return { skinId, painting: template.painting, template };
  }
  const template = readTemplateByPainting(templateText, skinRef);
  return { skinId: parseInt(template.id), painting: skinRef, template };
}

// 从 Lua 快照文本烘焙 l2d.json 内容对象。skinRef 是皮肤 id 或 painting 名。
// sources: { shipL2d, shipSkinTemplate, mainuiShift|null } 全部为文本；快照缺失由调用方判定后传 null 并走降级。
// log: { info(msg), warn(msg) }——warn 自动带 [warn] 前缀（由 CLI 层统一加工）。
// 返回 l2d.json 对象；模板查不到皮肤时抛错（调用方决定是否降级）。
export function bakeL2dFromSources(sources, skinRef, interaction, log) {
  const { skinId, painting, template } = resolveSkinRef(
    sources.shipSkinTemplate,
    skinRef,
  );

  // live2d_offset 与机器条目解耦：老皮肤没有参数机也照常烘焙——游戏端对无 offset 皮肤按
  // Live2DPainting 默认语义取景（根缩放 52 + 原点位移），缺了 offset 查看器只能退回 ROI 拟合
  const l2dIds = Array.isArray(template.ship_l2d_id)
    ? template.ship_l2d_id
    : [];
  const byKey = l2dIds.length
    ? new Map(parseShipL2d(sources.shipL2d).map((e) => [e.key, e]))
    : new Map();
  const missing = l2dIds.filter((key) => !byKey.has(key));
  if (missing.length)
    log.warn(
      `皮肤 ${skinId}（${painting}）ship_l2d.lua 缺少条目: ${JSON.stringify(missing)}，按已有条目烘焙`,
    );
  // 缺键条目落 null 会毒化机器循环，过滤掉（缺失已由上面的 warn 声明）
  const found = l2dIds.map((key) => byKey.get(key)).filter((e) => e);

  // 主页容器位移（mellow 主题 per-skin 表）：skin_shift 是背景画层、l2d_shift 是 L2D 容器层，
  // 查看器取景消费 l2d − skin 的相对位移；快照缺这份文件时落 null（取景回退表外常量位移）
  const shiftEntry = sources.mainuiShift
    ? readMainuiShift(sources.mainuiShift, skinId)
    : null;

  return {
    skin_id: skinId,
    painting,
    name: template.name,
    ship_group: template.ship_group,
    live2d_offset: template.live2d_offset,
    mainui_shift: shiftEntry,
    idle_index: idleIndex(interaction),
    entries: found,
  };
}
