// voice.json（语音清单）烘焙（平台无关）：L2D 与 spine 皮肤共用。
// bank/cue 语义见 .agent/voice.md：voice_key 取皮肤台词条目，非默认皮肤的 0 继承
// 同舰组默认皮肤；cue 名由 character_voice.resource_key 加可选 group_index 后缀；
// 差分 Ex cue 由 words_extra 档位阈值拼 `_ex<阈值>`（不带 group_index 后缀）。

import { resolveSkinRef } from "../l2d/l2dBake.js";
import {
  findDefaultSkinId,
  LUA_WORDS_EXTRA_RE,
  LUA_WORDS_RE,
  readCharacterVoice,
  readTableById,
  tierText,
} from "./lua.js";

// 战斗 bank 固定承载的 resource_key（实测 cv-10226/cv-10713/cv-30514 的 -battle bank）
const BATTLE_BANK_CUES = new Set(["warcry", "mvp", "lose", "skill", "hp"]);
const GIFT_BANK_CUES = new Set(["present_like", "present_dislike"]);

function extraTier(value) {
  if (Array.isArray(value) && value.length) return Number(value[0][0]);
  return null;
}

// 从 Lua 快照文本烘焙 voice.json 内容对象。skinRef 是皮肤 id 或 painting 名。
// sources 需含 shipSkinTemplate / characterVoice / skinWords（skinWordsExtra 可选）。
// 返回 { skin_id, painting, ship_group, group_index, voice_key, banks, cues }：
//   - banks: { main, battle, gift } 三套 CRI bank 名；voice_key 无解时为 null
//   - cues: 键对齐 profile.json 的 key（普通词条 = character_voice.key，差分 Ex =
//     <key>_ex，追加主界面段 = main_<slot>）；值为 { bank, names }，names 按优先序
//     给候选 cue 名（变体在前、基础在后），bank 为 "main" | "battle" | "gift"
export function bakeVoiceFromSources(sources, skinRef, log) {
  if (!sources.characterVoice || !sources.skinWords)
    throw new Error("缺少 character_voice / ship_skin_words 快照");
  const { skinId, painting, template } = resolveSkinRef(
    sources.shipSkinTemplate,
    skinRef,
  );
  const groupIndex = Number(template.group_index ?? 0) || 0;
  const defaultSkinId =
    findDefaultSkinId(sources.shipSkinTemplate, template.ship_group) ?? skinId;
  const ownWords = readTableById(sources.skinWords, LUA_WORDS_RE, skinId);
  const defaultWords = readTableById(
    sources.skinWords,
    LUA_WORDS_RE,
    defaultSkinId,
  );
  const words = ownWords ?? defaultWords ?? {};

  // voice_key：ownWords 有正数用正数；负数表示无语音；0/缺省回退默认皮肤
  const ownKey = Number(words.voice_key);
  const defaultKey = Number(defaultWords?.voice_key);
  let voiceKey = null;
  if (ownKey > 0) voiceKey = ownKey;
  else if (!(ownKey < 0) && defaultKey > 0) voiceKey = defaultKey;

  const extra =
    (sources.skinWordsExtra &&
      (readTableById(sources.skinWordsExtra, LUA_WORDS_EXTRA_RE, skinId) ??
        readTableById(
          sources.skinWordsExtra,
          LUA_WORDS_EXTRA_RE,
          defaultSkinId,
        ))) ||
    {};

  const cues = {};
  const pushCue = (key, bank, names) => {
    if (names.length) cues[key] = { bank, names };
  };
  if (voiceKey !== null) {
    const hasWord = (key) => {
      const v = words[key];
      return typeof v === "string" && v !== "" && v !== "nil";
    };
    const wordsMain = hasWord("main") ? String(words.main).split("|") : [];
    const extraMainTier = extraTier(extra.main);
    const mainExtraTier = extraTier(extra.main_extra);
    const groupNames = (rk) =>
      groupIndex > 0 ? [`${rk}_${groupIndex}`, rk] : [rk];

    for (const voice of readCharacterVoice(sources.characterVoice)) {
      const rk = voice.resource_key;
      if (!rk) continue;
      const bank = BATTLE_BANK_CUES.has(rk) || /^link\d+$/.test(rk)
        ? "battle"
        : GIFT_BANK_CUES.has(rk)
          ? "gift"
          : "main";
      pushCue(voice.key, bank, bank === "gift" ? [rk] : groupNames(rk));

      const mainMatch = /^main(\d+)$/.exec(voice.key);
      let tier = null;
      if (mainMatch) {
        if (extraMainTier !== null && Number(mainMatch[1]) <= wordsMain.length)
          tier = extraMainTier;
      } else {
        tier = extraTier(extra[voice.key]);
      }
      if (tier !== null && bank !== "gift")
        pushCue(`${voice.key}_ex`, bank, [`${rk}_ex${tier}`]);
    }

    // 好感度追加主界面段：槽位接在基础 main 段数之后，cue 为 main_<slot>_ex<阈值>
    if (mainExtraTier !== null) {
      const extraMain = tierText(extra.main_extra)
        .split("|")
        .filter((s) => s !== "");
      for (let n = 0; n < extraMain.length; n++) {
        const slot = wordsMain.length + n + 1;
        pushCue(`main_${slot}`, "main", [`main_${slot}_ex${mainExtraTier}`]);
      }
    }

    if (hasWord("gift_dislike"))
      pushCue("gift_dislike", "gift", ["present_dislike"]);
  }

  return {
    skin_id: skinId,
    painting,
    ship_group: template.ship_group,
    group_index: groupIndex,
    voice_key: voiceKey,
    banks:
      voiceKey === null
        ? null
        : {
            main: `cv-${voiceKey}`,
            battle: `cv-${voiceKey}-battle`,
            gift: `cv-${voiceKey}-gift`,
          },
    cues,
  };
}
