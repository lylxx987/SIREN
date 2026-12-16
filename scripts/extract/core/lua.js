// 规范 Lua 表解析（平台无关）：解析社区快照中的规范 Lua 表文本，提供按条目切块与
// 按键读取的公共读取器。文本来源由调用方提供（CLI 读 .tmp/lua 快照，移动端运行时拉取），
// 本模块不做文件 I/O。L2D/profile 词条烘焙（l2d/）与 spine 档案页词条烘焙（spine/）共用。

export const LUA_TEMPLATE_RE = /^_G\.pg\.base\.ship_skin_template\[(\d+)\] = \{$/gm;
export const LUA_WORDS_RE = /^_G\.pg\.base\.ship_skin_words\[(\d+)\] = \{$/gm;
export const LUA_WORDS_EXTRA_RE =
  /^\tpg\.base\.ship_skin_words_extra\[(\d+)\] = \{$/gm;
const LUA_VOICE_RE = /^\tpg\.base\.character_voice\.(\w+) = \{$/gm;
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

// 条目切块：matchAll 结果的第 index 个条目从其头部之后到下一头部（或文本尾）交给 LuaParser
export function luaBlock(text, matches, index) {
  const end =
    index + 1 < matches.length ? matches[index + 1].index : text.length;
  return new LuaParser(
    `{${text.slice(matches[index].index + matches[index][0].length, end)}`,
  ).parse();
}

// 按 skinId 读单个皮肤模板；查不到抛错（调用方决定是否降级）
export function readSkinTemplate(text, skinId) {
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

// 解析皮肤引用（id 或 painting 名）→ { skinId, painting, template }。l2d/profile/voice 烘焙共用。
export function resolveSkinRef(templateText, skinRef) {
  if (/^\d+$/.test(skinRef)) {
    const skinId = parseInt(skinRef);
    const template = readSkinTemplate(templateText, skinId);
    return { skinId, painting: template.painting, template };
  }
  const template = readTemplateByPainting(templateText, skinRef);
  return { skinId: parseInt(template.id), painting: skinRef, template };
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

// 按条目 id 读单条表记录（words/words_extra 等键控表）；查不到返回 null
export function readTableById(text, re, id) {
  const matches = [...text.matchAll(re)];
  for (let index = 0; index < matches.length; index++) {
    if (parseInt(matches[index][1]) === id)
      return luaBlock(text, matches, index);
  }
  return null;
}

// character_voice 全量词条，按 profile_index 排序（游戏 UpdateCvList 同序）。
// 导出给 L2D 与 spine 档案页词条烘焙共用。
export function readCharacterVoice(text) {
  const matches = [...text.matchAll(LUA_VOICE_RE)];
  return matches
    .map((match, index) => ({
      key: match[1],
      ...luaBlock(text, matches, index),
    }))
    .sort((a, b) => a.profile_index - b.profile_index);
}

// 同舰组的默认皮肤（SKIN_TYPE_DEFAULT = -1，取最低 id）：台词数据缺皮肤条目时游戏
// ShipWordHelper 回退默认皮肤，这里用同一语义。导出给 L2D 与 spine 档案页词条烘焙共用。
export function findDefaultSkinId(templateText, shipGroup) {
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
export function tierText(value) {
  if (Array.isArray(value) && value.length) return String(value[0][1] ?? "");
  return typeof value === "string" ? value : "";
}
