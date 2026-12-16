// spine 拖拽配置烘焙：合成 spinepaintingconst.lua 文本驱动（零真实资产），
// 语义对齐游戏 SpinePaintingConst.ship_drag_datas（.agent/spine-interaction.md）。
import test from "node:test";
import assert from "node:assert/strict";
import {
  parseShipDragDatas,
  bakeSpineDragData,
} from "../../../scripts/extract/spine/drag.js";

const CONST_TEXT = `slot0 = class("SpinePaintingConst")
slot0.drag_type_normal = 1
slot0.drag_type_list = 3
slot0.ship_drag_datas = {
\tI404_2 = {
\t\tmultiple_face = {},
\t\thit_area = {"drag"},
\t\tdrag_data = {
\t\t\ttype = slot0.drag_type_normal,
\t\t\tconfig_client = {
\t\t\t\t{
\t\t\t\t\tchange_idle = "ex",
\t\t\t\t\tclick = false,
\t\t\t\t\taction = "drag",
\t\t\t\t\tidle = "normal",
\t\t\t\t\tis_default = true
\t\t\t\t}
\t\t\t}
\t\t}
\t},
\tzhuzi_2_DOA = {
\t\tmultiple_face = {},
\t\thit_area = {"drag"},
\t\tdrag_data = {
\t\t\ttype = slot0.drag_type_list,
\t\t\tconfig_client = {"click1", "click2"}
\t\t}
\t},
\tgated = {
\t\tmultiple_face = {},
\t\thit_area = {"drag", "skin_1", "skin_2"},
\t\tdrag_data = {
\t\t\ttype = slot0.drag_type_normal,
\t\t\tconfig_client = {
\t\t\t\t{hit = "drag", idle = "normal", action = "a", active = true},
\t\t\t\t{hit = "skin_1", skin = "1", click = true, skin_change = "2"},
\t\t\t\t{hit = "skin_2", skin = "2", click = true, skin_change = "1"}
\t\t\t}
\t\t}
\t}
}`;

test("查表大小写不敏感：游戏权威 painting 串带原大小写，bundle 目录名全小写", () => {
  const baked = bakeSpineDragData(CONST_TEXT, "i404_2");
  assert.ok(baked, "小写目录名应命中大写键 I404_2");
  assert.equal(baked.type, "normal");
  assert.equal(baked.config.length, 1);
  assert.equal(bakeSpineDragData(CONST_TEXT, "zhuzi_2_doa").type, "list");
  // 原样键不受影响
  assert.ok(bakeSpineDragData(CONST_TEXT, "I404_2"));
});

test("查表不命中（含大小写均不匹配）返回 null 走全旁路", () => {
  assert.equal(bakeSpineDragData(CONST_TEXT, "nonexistent_1"), null);
  assert.equal(bakeSpineDragData(CONST_TEXT, "i404_3"), null);
  assert.equal(bakeSpineDragData(null, "i404_2"), null);
  assert.equal(bakeSpineDragData(CONST_TEXT, ""), null);
});

test("active 只在源条目显式给出时透传，缺省不补 true", () => {
  const baked = bakeSpineDragData(CONST_TEXT, "gated");
  assert.equal(baked.config[0].active, true);
  assert.equal("active" in baked.config[1], false);
  assert.equal("active" in baked.config[2], false);
});

test("list 型 config_client 保留纯动作名数组", () => {
  const baked = bakeSpineDragData(CONST_TEXT, "zhuzi_2_doa");
  assert.deepEqual(baked.config, ["click1", "click2"]);
});

test("parseShipDragDatas 全表提取", () => {
  const table = parseShipDragDatas(CONST_TEXT);
  assert.deepEqual(Object.keys(table), ["I404_2", "zhuzi_2_DOA", "gated"]);
});

test("multiple_face 非空时落产物（数字动作偏移表），空表不落", () => {
  const withMf = bakeSpineDragData(
    CONST_TEXT.replace("multiple_face = {},", `multiple_face = {name = {"I404_2"}, data = {{"normal", 0}, {"ex", 5}}},`),
    "I404_2",
  );
  assert.deepEqual(withMf.multipleFace, {
    names: ["I404_2"],
    data: [["normal", 0], ["ex", 5]],
  });
  const withoutMf = bakeSpineDragData(CONST_TEXT, "I404_2");
  assert.equal(withoutMf.multipleFace, undefined);
});
