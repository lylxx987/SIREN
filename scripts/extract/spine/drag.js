// spine（ani）皮肤拖拽交互配置解析：spinepaintingconst.lua 的 ship_drag_datas 表 -> 归一化 JSON。
// 数据源是混淆 Lua（view/ship/spinepaintingconst.lua，控制层常量表），结构为 painting 名键控的
// 拖拽配置（SpinePainting 状态机的配置源，语义见 .agent/spine-interaction.md）。
//
// 混淆形态要点：drag_data.type 引用 slot0.drag_type_normal/drag_type_list 常量（1/3），
// 解析期解出 "normal"/"list"。action/change_idle/idle/event 四个字段在游戏侧按源类型分流
// （字符串 = 单值，表 = 数组随机或按当前待机名取同位），烘焙保留 string|Array 原型不归一。
//
// bakeSpineDragData(text, painting) -> { type, lockLayer, config, actionEnable? } | null。
// painting 无配置（含 text 为 null/快照缺失）返回 null，调用方走全旁路降级。

import { parseLuaValue } from "./obfLua.js";

/** 解析 ship_drag_datas 全表：painting 名 -> 原始条目。快照缺段返回空对象。 */
export function parseShipDragDatas(constText) {
  const head = constText.indexOf("slot0.ship_drag_datas = {");
  if (head < 0) return {};
  const [table] = parseLuaValue(
    constText,
    head + "slot0.ship_drag_datas = ".length,
  );
  return table;
}

// 单值字段透传、数组字段收集的映射（键：Lua 源字段 -> 归一化字段）
const PASS_FIELDS = [
  ["hit", "hit"],
  ["skin", "skin"],
  ["click", "click"],
  ["idle", "idle"],
  ["action", "action"],
  ["change_idle", "changeIdle"],
  ["event", "event"],
  ["skin_change", "skinChange"],
  ["action_cv", "actionCv"],
  ["finish_cv", "finishCv"],
  ["fold", "fold"],
  ["fold_chat", "foldChat"],
  ["is_default", "isDefault"],
  ["favor", "favor"],
  ["lit", "lit"],
  ["lit_start", "litStart"],
];

function normalizeEntry(e) {
  const out = {};
  // active 只在源条目显式给出时透传（全表只出现 true）：缺省 = 无 active = 触区可见性
  // 受本条目 idle/skin 门控（游戏 updateHitArea 对无 active 的 hit 条目逐条 SetActive）；
  // 显式 active = true = 触区不参与门控。缺省补 true 会把门控语义整个翻掉。
  if (e.active !== undefined) out.active = e.active;
  for (const [from, to] of PASS_FIELDS) {
    if (e[from] !== undefined && e[from] !== "") out[to] = e[from];
  }
  if (Array.isArray(e.effect_hide)) out.effectHide = e.effect_hide;
  if (Array.isArray(e.clear_track)) out.clearTrack = e.clear_track;
  if (Array.isArray(e.alpha_data)) out.alphaData = e.alpha_data;
  return out;
}

/** 烘焙单个 painting 的拖拽配置。语义映射见 .agent/spine-interaction.md 的 ship_drag_datas 节。
 * 查表大小写不敏感：游戏权威 painting 串来自 ship_skin_template.painting（带原大小写，
 * 如 I404_2/*_DOA），本地目录名来自 bundle 名（Unity 全小写）；表键无大小写冲突，放宽安全。 */
export function bakeSpineDragData(constText, painting) {
  if (!constText || !painting) return null;
  const table = parseShipDragDatas(constText);
  const raw =
    table[painting] ??
    table[
      Object.keys(table).find((k) => k.toLowerCase() === painting.toLowerCase())
    ];
  if (!raw?.drag_data) return null;
  const d = raw.drag_data;
  // hit_area 名单 = 拖拽分发的白名单（游戏 getDragTouchAble：只有名单内触区挂监听；
  // 缺省/空表 = 无拖拽分发，触区走特殊触点/语音路径）。名单含预制体不存在的名字时
  // 该条目游戏内同样死（无子物体可命中），运行时按实际触区矩形分发自然对齐。
  const out = {
    hitArea: Array.isArray(raw.hit_area) ? raw.hit_area : [],
    type: d.type === "list" ? "list" : "normal",
    lockLayer: d.lock_layer === true,
    config: Array.isArray(d.config_client)
      ? d.type === "list"
        ? d.config_client
        : d.config_client.map(normalizeEntry)
      : [],
  };
  if (Array.isArray(raw.action_enable)) {
    out.actionEnable = raw.action_enable.map((a) => ({
      name: a.name,
      ignore: Array.isArray(a.ignore) ? a.ignore : [],
    }));
  }
  // 表情层数字动作偏移（游戏 getMultipFaceAction）：{name: 分区名名单, data: [[待机名, offset]...]}。
  // SetAction（任意轨）时动作名可解析为 ≥0 数字且当前待机名命中 data 行 → 数字 + offset；
  // multipleFaceFlag 按当前分区名（单骨架 = 变体名）是否在 name 名单开启。空表不落字段。
  if (
    raw.multiple_face &&
    Array.isArray(raw.multiple_face.name) &&
    Array.isArray(raw.multiple_face.data) &&
    raw.multiple_face.data.length
  ) {
    out.multipleFace = {
      names: raw.multiple_face.name,
      data: raw.multiple_face.data,
    };
  }
  return out;
}
