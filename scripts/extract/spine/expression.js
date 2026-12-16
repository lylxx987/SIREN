// spine（ani）皮肤表情差分配置解析：ship_skin_expression.lua（主档）+ ship_skin_expression_ex.lua
// （好感度分档）-> 归一化 JSON。数据源是混淆 Lua（sharecfg 控制层常量表），painting 名键控，
// 字段按语音词条类别给表情动作名（"1"/"2" 等，挂 track 1 的纯 attachment 动画）。
// 语义见 .agent/spine-interaction.md 表情层节；运行时解析方 src/spine/expressions.js。
//
// 主档条目：kind -> 非空字符串（空串 = 该词条无表情，不落字段）。
// Ex 表条目：kind -> 好感度分档数组 { [阈值, 表情名] ... }（取最后一个阈值 ≤ 当前好感度的档）。
//   main_ex 字段 = 分档后的 "表情1|表情2|..."，分量与 words_extra.main_extra 的好感度追加词
//   按序一一对应（yikaluosi 实测：基础 main 3 词 + 追加 3 词 + main_ex 恰 3 分量）——烘焙期
//   按追加词序号展开成 ex.main_<wordsMain+k> 分档，运行时只剩统一的分档扫描。
// 查表大小写不敏感：表键带原大小写（I404_2/*_DOA），本地目录名全小写；表键无冲突，放宽安全。

import { parseLuaValue } from "./obfLua.js";
import {
  LUA_WORDS_EXTRA_RE,
  LUA_WORDS_RE,
  findDefaultSkinId,
  readCharacterVoice,
  readTemplateByPainting,
  tierText,
} from "../core/lua.js";

// 词表条目读取（_G.pg.base.ship_skin_words[id] = {）：条目值走混淆 Lua 值解析器，
// 字符串转义语义（\n/\t）与 parseLuaValue 一致，与 core/lua.js 的 LuaParser 路径有意分开
function readTableById(text, re, id) {
  const matches = [...text.matchAll(re)];
  for (let index = 0; index < matches.length; index++) {
    if (parseInt(matches[index][1]) === id) {
      const start = text.indexOf("{", matches[index].index);
      if (start < 0) return null;
      return parseLuaValue(text, start)[0];
    }
  }
  return null;
}

// 主界面词槽位数：{ base: 词表 main 槽数, extra: words_extra.main_extra 追加段槽数 }。
// words_extra.main 是跨皮肤差分词（ExistDifferentWord 用），不计入（游戏 GetMainSceneWordCnt
// 的追加段只数 main_extra）。词表缺皮肤条目时回退同舰组默认皮肤（游戏 ShipWordHelper 同语义）。
export function countMainWords(wordsText, wordsExtraText, skinId, defaultSkinId = skinId) {
  const words =
    readTableById(wordsText, LUA_WORDS_RE, skinId) ??
    readTableById(wordsText, LUA_WORDS_RE, defaultSkinId);
  const extra =
    readTableById(wordsExtraText, LUA_WORDS_EXTRA_RE, skinId) ??
    readTableById(wordsExtraText, LUA_WORDS_EXTRA_RE, defaultSkinId);
  if (!words && !extra) return null;
  const main =
    words && typeof words.main === "string" && words.main !== ""
      ? String(words.main)
          .split("|")
          .filter((s) => s !== "")
      : [];
  const mainExtra = tierText(extra?.main_extra)
    .split("|")
    .filter((s) => s !== "");
  return { base: main.length, extra: mainExtra.length };
}

// painting 名键控表解析：逐条目锚点定位、花括号平衡交给 parseLuaValue。
// 返回 { [小写 painting]: 原始条目 }；快照缺文件返回空对象。
function parsePaintingTable(text, tableName) {
  if (!text) return {};
  const out = {};
  // 锚定行首（条目带前导 tab）：词条正文里出现同形字符串不会误命中
  const re = new RegExp(
    `^\\tpg\\.base\\.${tableName}\\.([A-Za-z0-9_]+) = \\{`,
    "gm",
  );
  for (const match of text.matchAll(re)) {
    const [value] = parseLuaValue(text, match.index + match[0].length - 1);
    out[match[1].toLowerCase()] = value;
  }
  return out;
}

function lookupCaseInsensitive(table, painting) {
  return table[painting] ?? table[painting.toLowerCase()] ?? null;
}

// 表情字段值归一（Ex 表字段可能是分档数组 / 字符串 / 空串；主档字段只有字符串）。
// 返回 null = 该字段不落产物（空串 = 无表情）。
function normalizeFieldValue(value) {
  if (typeof value === "string") return value === "" ? null : value;
  if (Array.isArray(value) && value.length) return value;
  return null;
}

// 烘焙单个 painting 的表情差分配置，落产物 meta.expression 字段：
// { mainCount, kinds, ex? }。主档快照缺失或该 painting 无条目/无有效字段时返回 null
//（调用方按无表情降级，触发面板回退动作组清单）。
export function bakeSpineExpression({
  baseText,
  exText,
  templateText,
  wordsText,
  wordsExtraText,
  painting,
}) {
  if (!baseText || !painting) return null;
  const base = lookupCaseInsensitive(
    parsePaintingTable(baseText, "ship_skin_expression"),
    painting,
  );
  if (!base) return null;

  const kinds = {};
  for (const [kind, value] of Object.entries(base)) {
    if (kind === "painting") continue;
    const normalized = normalizeFieldValue(value);
    if (normalized !== null) kinds[kind] = normalized;
  }
  if (!Object.keys(kinds).length) return null;

  const out = { kinds };

  // 主界面词条数（触发面板 main_N 按此截断）与词槽基线（main_ex 展开定位追加词序号）：
  // 模板查 skin id，词表缺皮肤条目回退同舰组默认皮肤；模板/词表缺失时留空
  if (templateText && wordsText) {
    try {
      const template = readTemplateByPainting(templateText, painting);
      const defaultSkinId =
        findDefaultSkinId(templateText, template.ship_group) ?? template.id;
      const slots = countMainWords(
        wordsText,
        wordsExtraText,
        template.id,
        defaultSkinId,
      );
      if (slots && slots.base + slots.extra > 0) {
        out.mainCount = slots.base + slots.extra;
        out.mainBase = slots.base;
      }
    } catch {
      // 模板无该 painting（异常数据）：留空，运行时按无主界面词处理
    }
  }

  // Ex 好感度分档：查看器无好感数据恒取末档（全解锁语义，与 L2D 档案页解锁类门控一致）
  if (exText) {
    const ex = lookupCaseInsensitive(
      parsePaintingTable(exText, "ship_skin_expression_ex"),
      painting,
    );
    if (ex) {
      const tiers = {};
      for (const [kind, value] of Object.entries(ex)) {
        if (kind === "painting" || kind === "main_ex") continue;
        const normalized = normalizeFieldValue(value);
        if (normalized !== null) tiers[kind] = normalized;
      }
      // main_ex 展开：分档取值后按 "|" 切分量，第 k 分量 → 追加词 main_<mainBase+k>。
      // 查看器全解锁语义取最后一个档（与 countMainWords 的 tierText 同口径）
      const mainEx = ex.main_ex;
      if (out.mainBase != null && Array.isArray(mainEx) && mainEx.length) {
        const last = mainEx[mainEx.length - 1];
        const value = Array.isArray(last) ? last[1] : null;
        if (typeof value === "string") {
          value.split("|").forEach((comp, k) => {
            if (comp === "") return;
            const kind = `main_${out.mainBase + k + 1}`;
            if (!tiers[kind]) tiers[kind] = [[last[0], comp]];
          });
        }
      }
      if (Object.keys(tiers).length) out.ex = tiers;
    }
  }
  return out;
}

// ---- 档案页词条清单（<id>.profile.json，游戏舰船档案页同款滤网的 spine 版） ----
// 按钮清单从 character_voice 出发按 profile_index 排序，词条标签 = 游戏 voice_name；
// 与 L2D bakeProfileFromSources 的差异：不按 l2d_action 过滤（spine 档案页词条有无
// 动作都出按钮，动作存在性由运行时按骨架判定）、action 落词条类别名（main1 → main_N，
// 其余原样——表情差分映射与骨架动作按同一类别名查）。

// 词条 voice key → 词条类别（表情映射/事件链的 kind）：character_voice 的 main 编号键
// 是 "main1" 形，表情表/事件链用 "main_1"；其余键两侧行名一致原样透传
function voiceKind(key) {
  const main = /^main(\d+)$/.exec(key);
  return main ? `main_${main[1]}` : key;
}

export function bakeSpineProfile({
  characterVoiceText,
  templateText,
  wordsText,
  wordsExtraText,
  painting,
}) {
  if (!characterVoiceText || !templateText || !painting) return null;
  let template;
  try {
    template = readTemplateByPainting(templateText, painting);
  } catch {
    return null;
  }
  const skinId = template.id;
  const defaultSkinId =
    findDefaultSkinId(templateText, template.ship_group) ?? skinId;
  const words =
    readTableById(wordsText, LUA_WORDS_RE, skinId) ??
    readTableById(wordsText, LUA_WORDS_RE, defaultSkinId) ??
    {};
  const extra =
    readTableById(wordsExtraText, LUA_WORDS_EXTRA_RE, skinId) ??
    readTableById(wordsExtraText, LUA_WORDS_EXTRA_RE, defaultSkinId) ??
    {};

  const isDefault = skinId === defaultSkinId;
  const hasWord = (key) =>
    typeof words[key] === "string" && words[key] !== "" && words[key] !== "nil";
  const wordsMain = hasWord("main")
    ? String(words.main).split("|").filter((s) => s !== "")
    : [];
  // words_extra.main_extra = 好感度追加主界面词段（游戏 AddMainExBtn 插在普通触摸之前）
  const mainExtra = tierText(extra.main_extra)
    .split("|")
    .filter((s) => s !== "");
  const diffMark = (key) => !isDefault && hasWord(key);

  const entries = [];
  let mainInserted = false;
  for (const voice of readCharacterVoice(characterVoiceText)) {
    // 好感度追加主界面词：插在普通触摸按钮（touch，profile_index 11）之前
    if (!mainInserted && voice.profile_index >= 11 && mainExtra.length) {
      const base = wordsMain.length;
      for (let n = 0; n < mainExtra.length; n++) {
        const slot = base + n + 1;
        entries.push({
          key: `main_${slot}`,
          label: `主界面${slot}Ex`,
          action: `main_${slot}`,
          ex: false,
          fallback: null,
          diff: false,
          mainEx: true,
        });
      }
      mainInserted = true;
    }

    // 永不显示的词条保留隐藏（游戏 unlock_condition = -1，如战场互动 link1~6）
    if (voice.unlock_condition?.[0] === -1) continue;
    const mainSlot = /^main(\d+)$/.exec(voice.key)
      ? parseInt(voice.key.slice(4))
      : null;
    if (mainSlot !== null && mainSlot > wordsMain.length) continue;
    const kind = voiceKind(voice.key);
    entries.push({
      key: voice.key,
      label: String(voice.voice_name ?? voice.key),
      action: kind,
      ex: false,
      fallback: null,
      diff: mainSlot !== null ? diffMark("main") : diffMark(voice.key),
      mainEx: false,
    });
  }
  return { skin_id: skinId, painting, entries };
}
