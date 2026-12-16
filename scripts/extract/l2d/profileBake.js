// profile.json（档案页词条按钮）烘焙（平台无关）。语义对齐游戏舰船档案页
// （ShipProfileScene → ShipProfileInformationPage）：按钮清单从全局词条表 character_voice
// 出发，按 per-skin 台词数据（ship_skin_words / ship_skin_words_extra）筛选——不是从模型
// 动作组出发。滤网五道照搬 GetCVListForProfile 的 L2D 分支，其中解锁类门控全部放开：
// 好感度/誓约/蓝图/META 查看器一律视为满档，AB 实验屏蔽的特殊触摸与立绘展示门控的获取词
// 也照常收录；只有 unlock_condition 为 -1（永不显示，如战场互动 link1~6）保留隐藏，与游戏一致。

import {
  LUA_WORDS_EXTRA_RE,
  LUA_WORDS_RE,
  findDefaultSkinId,
  readCharacterVoice,
  readTableById,
  tierText,
} from "../core/lua.js";
import { resolveSkinRef } from "./l2dBake.js";

// 从 Lua 快照文本烘焙 profile.json 内容对象。skinRef 是皮肤 id 或 painting 名。
// sources 需含 shipSkinTemplate / characterVoice / skinWords / skinWordsExtra（文本）。
// 返回 { skin_id, painting, ship_group, entries }；entries 是档案页按钮的有序清单：
//   { key, label, action, ex, fallback, diff, mainEx }
//   - ex: 差分 Ex 按钮（游戏 ShipProfileExCvBtn），action 指向 <l2d_action>_ex，
//     模型缺 _ex 动作组时由前端回落 fallback 基础动作（游戏 checkActionExist 同语义）
//   - diff: 差分标记（游戏 tag_diff，ExistDifferentWord：非默认皮肤且本皮肤写了该词）
//   - mainEx: 好感度追加主界面词（游戏 AddMainExBtn，插在普通触摸按钮之前）
export function bakeProfileFromSources(sources, skinRef, log) {
  if (!sources.characterVoice || !sources.skinWords)
    throw new Error("缺少 character_voice / ship_skin_words 快照");
  const { skinId, painting, template } = resolveSkinRef(
    sources.shipSkinTemplate,
    skinRef,
  );
  const voiceList = readCharacterVoice(sources.characterVoice);
  const defaultSkinId =
    findDefaultSkinId(sources.shipSkinTemplate, template.ship_group) ?? skinId;
  const words =
    readTableById(sources.skinWords, LUA_WORDS_RE, skinId) ??
    readTableById(sources.skinWords, LUA_WORDS_RE, defaultSkinId) ??
    {};
  const extra =
    (sources.skinWordsExtra &&
      (readTableById(sources.skinWordsExtra, LUA_WORDS_EXTRA_RE, skinId) ??
        readTableById(
          sources.skinWordsExtra,
          LUA_WORDS_EXTRA_RE,
          defaultSkinId,
        ))) ||
    {};

  const isDefault = skinId === defaultSkinId;
  const spineUseL2d = template.spine_use_live2d === 1;
  // 台词存在性：查词表字段非空；main 按槽位拆条
  const hasWord = (key) => {
    const v = words[key];
    return typeof v === "string" && v !== "" && v !== "nil";
  };
  const wordsMain = hasWord("main") ? String(words.main).split("|") : [];
  // words_extra.main = 差分追加主界面词段（游戏 GetWordAndCV main 分支把它拼接在基础
  // main 之后）；words_extra.main_extra = 好感度解锁追加段（GetMainSceneWordCnt 计入）
  const extraMain = tierText(extra.main)
    .split("|")
    .filter((s) => s !== "");
  const mainExtra = tierText(extra.main_extra)
    .split("|")
    .filter((s) => s !== "");

  const diffMark = (key) => !isDefault && hasWord(key);

  // 按钮清单（有序）。词条缺 l2d_action 在 L2D 档案页不出按钮；非 main 词条游戏允许
  // 无台词只播动作（ShipProfileCvBtn.Update 只隐藏无词的 main_*），照搬
  const entries = [];
  let mainInserted = false;
  for (const voice of voiceList) {
    // 好感度追加主界面词：插在普通触摸按钮（touch，profile_index 11）之前
    if (!mainInserted && voice.profile_index >= 11 && mainExtra.length) {
      const base = wordsMain.length;
      for (let n = 0; n < mainExtra.length; n++) {
        const slot = base + n + 1;
        const fallbackVoice = voiceList.find((v) => v.key === `main${slot}`);
        entries.push({
          key: `main_${slot}`,
          label: `主界面${slot}Ex`,
          // 主界面 Ex 按钮的游戏动作：character_voice.mainN 的 l2d_action，超出
          // 词条表范围时按 ShipProfileMainExCvBtn 回退 main_3
          action: fallbackVoice?.l2d_action || "main_3",
          ex: true,
          fallback: null,
          diff: false,
          mainEx: true,
        });
      }
      mainInserted = true;
    }

    if (voice.unlock_condition[0] === -1) continue;
    if (!voice.l2d_action || voice.l2d_action === "") continue;
    // 混合形态皮肤（spine_use_live2d = 1）的 L2D 形态没有战斗状态族动作，游戏按
    // sp_trans_l2d 标记在档案页隐藏这批词条
    if (voice.sp_trans_l2d === 1 && spineUseL2d) continue;

    const mainSlot =
      voice.key.startsWith("main") && /^main(\d+)$/.exec(voice.key)
        ? parseInt(voice.key.slice(4))
        : null;
    if (mainSlot !== null && mainSlot > wordsMain.length) continue;

    const diff = mainSlot !== null ? diffMark("main") : diffMark(voice.key);
    entries.push({
      key: voice.key,
      label: String(voice.voice_name ?? voice.key),
      action: voice.l2d_action,
      ex: false,
      fallback: null,
      diff,
      mainEx: false,
    });

    // 差分 Ex 按钮：words_extra 里该词条有差分词就出（main 看 words_extra.main 整体存在）
    const hasExtra =
      mainSlot !== null ? extraMain.length > 0 : tierText(extra[voice.key]) !== "";
    if (!hasExtra) continue;
    entries.push({
      key: `${voice.key}_ex`,
      label: `${voice.voice_name ?? voice.key}Ex`,
      action: `${voice.l2d_action}_ex`,
      ex: true,
      fallback: voice.l2d_action,
      diff: diffMark(mainSlot !== null ? "main" : `${voice.key}_ex`),
      mainEx: false,
    });
  }

  return {
    skin_id: skinId,
    painting,
    ship_group: template.ship_group,
    entries,
  };
}
