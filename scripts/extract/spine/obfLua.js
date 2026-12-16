// 混淆 Lua 值解析（spine 控制层常量表语法）：从文本任意位置解析单个 Lua 值。
// 只覆盖配置数据的语法面：花括号表、裸标识符键与 ["名"] 键、双引号字符串（含 \" 转义）、
// 十进制数、true/false、slot0.<名>、-- 行注释。注释与长括号字符串不在数据文件中出现，不处理。
// 导出给同语法的配置表解析方（ship_drag_datas / ship_skin_expression 等烘焙模块）共用。

// slot0.<名> 引用的解析表：const 文件头部 slot0.drag_type_normal = 1 / drag_type_list = 3，
// 烘焙直接落语义名（游戏 SpinePaintingConst.drag_type_normal/list 的消费值）。
const SLOT0_CONSTS = { drag_type_normal: "normal", drag_type_list: "list" };

/** 从 src 的 at 位置起解析一个 Lua 值（表/字符串/数字/布尔/slot0 引用），返回 [value, nextIndex]。 */
export function parseLuaValue(src, at) {
  let i = at;
  const ws = () => {
    while (i < src.length && /\s/.test(src[i])) i++;
  };
  ws();
  const c = src[i];
  if (c === '"') {
    let out = "";
    i++;
    while (i < src.length && src[i] !== '"') {
      if (src[i] === "\\") {
        i++;
        const e = src[i];
        out += e === "n" ? "\n" : e === "t" ? "\t" : e;
      } else out += src[i];
      i++;
    }
    return [out, i + 1];
  }
  if (c === "{") {
    i++;
    const table = {};
    const items = []; // 隐式数组项（无键）：全隐式的表落真 Array（config_client 等）
    let explicitKeys = 0;
    for (;;) {
      ws();
      if (i >= src.length) throw new Error("Lua 表未闭合");
      if (src[i] === "}")
        return [explicitKeys === 0 && items.length ? items : table, i + 1];
      // 键：[expr] 形式或裸标识符（painting 名有数字开头如 404_2）；裸词后不跟 = 时
      // 不是键，回退到值解析（true/false/数字/slot0 引用统一走 parseLuaValue）
      let key = null;
      if (src[i] === "[") {
        const [k, next] = parseLuaValue(src, i + 1);
        key = k;
        i = next;
        ws();
        if (src[i] !== "=") throw new Error(`Lua 表键后缺 =（偏移 ${i}）`);
        i++;
      } else if (/[A-Za-z0-9_]/.test(src[i])) {
        let j = i;
        while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
        const wordEnd = j;
        while (j < src.length && /\s/.test(src[j])) j++;
        if (src[j] === "=") {
          key = src.slice(i, wordEnd);
          i = j + 1;
        }
      }
      const [value, next] = parseLuaValue(src, i);
      i = next;
      if (key === null) items.push(value);
      else {
        explicitKeys++;
        table[key] = value;
      }
      ws();
      if (src[i] === ",") i++;
    }
  }
  if (c === "-" && src[i + 1] === "-") {
    while (i < src.length && src[i] !== "\n") i++;
    return parseLuaValue(src, i);
  }
  // 布尔/数字/slot0.<名>
  const rest = src.slice(i);
  const bool = rest.match(/^(true|false)\b/);
  if (bool) return [bool[1] === "true", i + bool[0].length];
  const num = rest.match(/^-?\d+(?:\.\d+)?/);
  if (num) return [Number(num[0]), i + num[0].length];
  const ref = rest.match(/^slot0\.([A-Za-z0-9_]+)/);
  if (ref) {
    if (!(ref[1] in SLOT0_CONSTS))
      throw new Error(`未知 slot0 常量引用 ${ref[1]}（偏移 ${i}）`);
    return [SLOT0_CONSTS[ref[1]], i + ref[0].length];
  }
  throw new Error(`Lua 值解析失败（偏移 ${i}）：${rest.slice(0, 24)}`);
}
