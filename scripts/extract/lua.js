// Lua 快照解析与 ship_l2d 配置烘焙（平台无关）：解析社区快照中的规范 Lua 表，
// 按皮肤 id 归集 ship_l2d 条目并产出 l2d.json 内容对象。
// 文本来源由调用方提供（CLI 读 .tmp/lua 快照，移动端运行时拉取），本模块不做文件 I/O。

const LUA_ENTRY_RE = /^\tpg\.base\.ship_l2d\[(\d+)\] = \{$/gm;
const LUA_TEMPLATE_RE = /^_G\.pg\.base\.ship_skin_template\[(\d+)\] = \{$/gm;
const LUA_IDENT_RE = /[A-Za-z_]\w*/y;

// 解析社区快照中的规范 Lua 表
class LuaParser {
  constructor(text) {
    this.text = text;
    this.pos = 0;
  }

  parse() {
    return this.value();
  }

  skip() {
    while (
      this.pos < this.text.length &&
      " \t\r\n".includes(this.text[this.pos])
    )
      this.pos++;
  }

  value() {
    this.skip();
    const char = this.text[this.pos];
    if (char === "{") return this.table();
    if (char === '"') {
      let end = this.pos + 1;
      // 逐字符扫描，反斜杠连同转义字符一起跳过，避免 \" 提前截断字符串
      while (end < this.text.length && this.text[end] !== '"') {
        if (this.text[end] === "\\") end++;
        end++;
      }
      const value = this.text
        .slice(this.pos + 1, end)
        .replace(/\\(["\\])/g, "$1");
      this.pos = end + 1;
      return value;
    }
    const rest = this.text.slice(this.pos);
    const number = rest.match(/^[-+0-9.eE]+/);
    if (number) {
      const value = number[0];
      this.pos += value.length;
      return value.includes(".") || value.toLowerCase().includes("e")
        ? parseFloat(value)
        : parseInt(value);
    }
    for (const [word, val] of [
      ["true", true],
      ["false", false],
      ["nil", null],
    ]) {
      if (this.text.startsWith(word, this.pos)) {
        this.pos += word.length;
        return val;
      }
    }
    throw new Error(
      `无法解析 Lua 值: ${JSON.stringify(this.text.slice(this.pos, this.pos + 40))}`,
    );
  }

  table() {
    this.pos += 1;
    const table = {};
    const array = [];
    for (;;) {
      this.skip();
      if (this.pos >= this.text.length) throw new Error("Lua 表在闭合前结束");
      if (this.text[this.pos] === "}") {
        this.pos += 1;
        return array.length ? array : table;
      }
      LUA_IDENT_RE.lastIndex = this.pos;
      const ident = LUA_IDENT_RE.exec(this.text);
      if (ident) {
        const save = this.pos;
        this.pos = ident.index + ident[0].length;
        this.skip();
        if (this.pos < this.text.length && this.text[this.pos] === "=") {
          this.pos += 1;
          table[ident[0]] = this.value();
          this.comma();
          continue;
        }
        this.pos = save;
      }
      array.push(this.value());
      this.comma();
    }
  }

  comma() {
    this.skip();
    if (this.pos < this.text.length && this.text[this.pos] === ",")
      this.pos += 1;
  }
}

function luaBlock(text, matches, index) {
  const end =
    index + 1 < matches.length ? matches[index + 1].index : text.length;
  return new LuaParser(
    `{${text.slice(matches[index].index + matches[index][0].length, end)}`,
  ).parse();
}

function readSkinTemplate(text, skinId) {
  const matches = [...text.matchAll(LUA_TEMPLATE_RE)];
  for (let index = 0; index < matches.length; index++) {
    if (parseInt(matches[index][1]) === skinId)
      return luaBlock(text, matches, index);
  }
  throw new Error(`ship_skin_template 中没有皮肤 ${skinId}`);
}

export function readTemplateByPainting(text, painting) {
  const matches = [...text.matchAll(LUA_TEMPLATE_RE)];
  // bundle 名全小写而模板 painting 可能含大写（Z46_2 / lafeiII_3），按不区分大小写匹配
  const lineRe = new RegExp(
    `^\\tpainting = "${painting.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}",$`,
    "gmi",
  );
  for (const line of text.matchAll(lineRe)) {
    const owners = matches.filter((m) => m.index < line.index);
    if (owners.length) {
      const owner = owners[owners.length - 1];
      return luaBlock(text, matches, matches.indexOf(owner));
    }
  }
  throw new Error(`ship_skin_template 中没有 painting ${painting}`);
}

// 按文件序解析全部皮肤模板条目的轻量字段（gen_catalog.js 构建目录用）。
// painting 可为空串/缺省（普通立绘皮肤无 L2D），由调用方自行过滤。
export function readAllSkinTemplates(text) {
  const matches = [...text.matchAll(LUA_TEMPLATE_RE)];
  return matches.map((match, index) => {
    const template = luaBlock(text, matches, index);
    return {
      id: parseInt(match[1]),
      name: template.name,
      painting: template.painting,
      ship_group: template.ship_group,
      skin_type: template.skin_type,
      // 换装形态开关配置：action 指名 changeskin/<action> 转场 bundle，index 是方向序（与
      // 转场骨架动画名 change_N 同源）；普通皮肤该字段是空串，归一为 null
      change_skin:
        template.change_skin &&
        typeof template.change_skin === "object" &&
        template.change_skin.action
          ? {
              action: template.change_skin.action,
              index: template.change_skin.index,
            }
          : null,
    };
  });
}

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

// 解析皮肤引用（id 或 painting 名）→ { skinId, painting, template }
function resolveSkinRef(templateText, skinRef) {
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

// ---- profile.json（档案页词条按钮）烘焙 ----
// 语义对齐游戏舰船档案页（ShipProfileScene → ShipProfileInformationPage）：
// 按钮清单从全局词条表 character_voice 出发，按 per-skin 台词数据（ship_skin_words /
// ship_skin_words_extra）筛选——不是从模型动作组出发。滤网五道照搬 GetCVListForProfile 的
// L2D 分支，其中解锁类门控全部放开：好感度/誓约/蓝图/META 查看器一律视为满档，
// AB 实验屏蔽的特殊触摸与立绘展示门控的获取词也照常收录；只有 unlock_condition 为
// -1（永不显示，如战场互动 link1~6）保留隐藏，与游戏一致。

const LUA_WORDS_RE = /^_G\.pg\.base\.ship_skin_words\[(\d+)\] = \{$/gm;
const LUA_WORDS_EXTRA_RE =
  /^\tpg\.base\.ship_skin_words_extra\[(\d+)\] = \{$/gm;
const LUA_VOICE_RE = /^\tpg\.base\.character_voice\.(\w+) = \{$/gm;

function readTableById(text, re, id) {
  const matches = [...text.matchAll(re)];
  for (let index = 0; index < matches.length; index++) {
    if (parseInt(matches[index][1]) === id)
      return luaBlock(text, matches, index);
  }
  return null;
}

// character_voice 全量词条，按 profile_index 排序（游戏 UpdateCvList 同序）
function readCharacterVoice(text) {
  const matches = [...text.matchAll(LUA_VOICE_RE)];
  return matches
    .map((match, index) => ({
      key: match[1],
      ...luaBlock(text, matches, index),
    }))
    .sort((a, b) => a.profile_index - b.profile_index);
}

// 同舰组的默认皮肤（SKIN_TYPE_DEFAULT = -1，取最低 id）：台词数据缺皮肤条目时游戏
// ShipWordHelper 回退默认皮肤，这里用同一语义
function findDefaultSkinId(templateText, shipGroup) {
  const matches = [...templateText.matchAll(LUA_TEMPLATE_RE)];
  let found = null;
  for (let index = 0; index < matches.length; index++) {
    const end =
      index + 1 < matches.length
        ? matches[index + 1].index
        : templateText.length;
    const block = templateText.slice(matches[index].index, end);
    if (!new RegExp(`^\\tship_group = ${shipGroup},$`, "m").test(block))
      continue;
    if (!/^\tskin_type = -1,$/m.test(block)) continue;
    const id = parseInt(matches[index][1]);
    if (found === null || id < found) found = id;
  }
  return found;
}

// 好感度档位词条取值：words_extra 的差分词是 { [阈值, 文本] } 单档数组（全解锁语义下
// 恒取唯一档），兼容直接落字符串的旧格式
function tierText(value) {
  if (Array.isArray(value) && value.length) return String(value[0][1] ?? "");
  return typeof value === "string" ? value : "";
}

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

// ---- voice.json（语音清单）烘焙 ----
// bank/cue 语义见 .agent/voice.md：voice_key 取皮肤台词条目，非默认皮肤的 0 继承
// 同舰组默认皮肤；cue 名由 character_voice.resource_key 加可选 group_index 后缀；
// 差分 Ex cue 由 words_extra 档位阈值拼 `_ex<阈值>`（不带 group_index 后缀）。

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
