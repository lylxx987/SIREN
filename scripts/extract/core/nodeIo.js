// Node 文件 I/O 边界：内核模块不 import node:fs，落盘/读盘都收敛在本模块与 CLI 壳。

import { readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { load } from "unityfs-js";
import { Bundle } from "./bundle.js";

export async function loadBundle(path) {
  // new Uint8Array(buffer) 拷出精确大小的 ArrayBuffer：readFileSync 的小文件走 8KB Buffer 池，
  // 直接传 Buffer 时 unityfs-js 取 source.buffer 会带上池内偏移，解析出 undefined
  const manager = await load(new Uint8Array(readFileSync(path)));
  return new Bundle(manager);
}

// 读本地 Lua 快照文本（l2d.json / profile.json / voice.json / spine 拖拽配置烘焙数据源）。
// 快照缺失返回 null（调用方走降级）；档案页三张表可选缺失（profile.json 单独跳过）。
export function loadLuaSources(root, server) {
  const luaRoot = resolve(root, ".tmp", "lua", server);
  const luaPath = join(luaRoot, "sharecfg", "ship_l2d.lua");
  const templatePath = join(luaRoot, "sharecfgdata", "ship_skin_template.lua");
  const shiftPath = join(luaRoot, "sharecfg", "ship_skin_newmainui_shift.lua");
  const spineDragPath = join(luaRoot, "view", "ship", "spinepaintingconst.lua");
  if (!existsSync(luaPath) || !existsSync(templatePath)) return null;
  return {
    shipL2d: readFileSync(luaPath, "utf8"),
    shipSkinTemplate: readFileSync(templatePath, "utf8"),
    mainuiShift: existsSync(shiftPath) ? readFileSync(shiftPath, "utf8") : null,
    spineDragConst: existsSync(spineDragPath)
      ? readFileSync(spineDragPath, "utf8")
      : null,
    spineExpression: existsSync(
      join(luaRoot, "sharecfg", "ship_skin_expression.lua"),
    )
      ? readFileSync(join(luaRoot, "sharecfg", "ship_skin_expression.lua"), "utf8")
      : null,
    spineExpressionEx: existsSync(
      join(luaRoot, "sharecfg", "ship_skin_expression_ex.lua"),
    )
      ? readFileSync(
          join(luaRoot, "sharecfg", "ship_skin_expression_ex.lua"),
          "utf8",
        )
      : null,
    characterVoice: existsSync(join(luaRoot, "sharecfg", "character_voice.lua"))
      ? readFileSync(join(luaRoot, "sharecfg", "character_voice.lua"), "utf8")
      : null,
    skinWords: existsSync(
      join(luaRoot, "sharecfgdata", "ship_skin_words.lua"),
    )
      ? readFileSync(
          join(luaRoot, "sharecfgdata", "ship_skin_words.lua"),
          "utf8",
        )
      : null,
    skinWordsExtra: existsSync(
      join(luaRoot, "sharecfg", "ship_skin_words_extra.lua"),
    )
      ? readFileSync(
          join(luaRoot, "sharecfg", "ship_skin_words_extra.lua"),
          "utf8",
        )
      : null,
  };
}
