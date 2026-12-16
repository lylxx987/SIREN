// spine 表情差分配置烘焙：合成 ship_skin_expression(+_ex)/模板/词表 Lua 文本驱动（零真实资产）。
// 语义对齐游戏 ShipExpressionHelper.GetExpression（.agent/spine-interaction.md 表情层节）。
import test from "node:test";
import assert from "node:assert/strict";
import {
  bakeSpineExpression,
  countMainWords,
} from "../../../scripts/extract/spine/expression.js";

const BASE_TEXT = `(function ()
\tpg.base.ship_skin_expression.yunlong_2 = {
\t\tdefault = "",
\t\tlogin = "1",
\t\ttouch = "",
\t\ttouch2 = "1",
\t\theadtouch = "4",
\t\tmain_2 = "3",
\t\tmain_3 = "2",
\t\tpainting = "yunlong_2"
\t}
\tpg.base.ship_skin_expression.I404_2 = {
\t\tlogin = "2",
\t\ttouch2 = "3",
\t\tpainting = "I404_2"
\t}
end)()`;

const EX_TEXT = `(function ()
\tpg.base.ship_skin_expression_ex.yunlong_2 = {
\t\tlogin = {
\t\t\t{
\t\t\t\t1100,
\t\t\t\t"2"
\t\t\t}
\t\t},
\t\ttouch2 = {
\t\t\t{
\t\t\t\t1100,
\t\t\t\t""
\t\t\t}
\t\t},
\t\tpainting = "yunlong_2"
\t}
\tpg.base.ship_skin_expression_ex.yikaluosi = {
\t\tmain_ex = {
\t\t\t{
\t\t\t\t1100,
\t\t\t\t"1|3|4"
\t\t\t}
\t\t},
\t\tpainting = "yikaluosi"
\t}
end)()`;

const TEMPLATE_TEXT = `_G.pg.base.ship_skin_template[201330] = {
\tid = 201330,
\tname = "伊卡洛斯",
\tpainting = "yikaluosi",
\tship_group = 20133,
\tskin_type = -1
}
_G.pg.base.ship_skin_template[301231] = {
\tid = 301231,
\tname = "云龙",
\tpainting = "yunlong_2",
\tship_group = 30123,
\tskin_type = 1
}`;

const WORDS_TEXT = `_G.pg.base.ship_skin_words[201330] = {
\tid = 201330,
\tmain = "第一条|第二条|第三条",
\ttouch = "摸"
}`;
const WORDS_EXTRA_TEXT = `(function ()
\tpg.base.ship_skin_words_extra[201330] = {
\t\tmain_extra = {
\t\t\t{
\t\t\t\t1100,
\t\t\t\t"追加一|追加二|追加三"
\t\t\t}
\t\t}
\t}
end)()`;

test("主档条目烘焙：空串字段剔除，painting 字段不落产物", () => {
  const out = bakeSpineExpression({ baseText: BASE_TEXT, painting: "yunlong_2" });
  assert.deepEqual(out.kinds, {
    login: "1",
    touch2: "1",
    headtouch: "4",
    main_2: "3",
    main_3: "2",
  });
  assert.equal(out.ex, undefined);
  assert.equal(out.mainCount, undefined);
});

test("查表大小写不敏感（权威 painting 串带原大小写 vs bundle 名全小写）", () => {
  const out = bakeSpineExpression({ baseText: BASE_TEXT, painting: "i404_2" });
  assert.equal(out.kinds.touch2, "3");
  const out2 = bakeSpineExpression({ baseText: BASE_TEXT, painting: "I404_2" });
  assert.equal(out2.kinds.login, "2");
});

test("主界面词槽位数：词表 main + words_extra.main_extra（查看器全解锁取满档）", () => {
  assert.deepEqual(
    countMainWords(WORDS_TEXT, WORDS_EXTRA_TEXT, 201330),
    { base: 3, extra: 3 },
  );
  // 词表缺条目且无 extra：null（游戏回退默认皮肤的语义未还原，运行时按无主界面词处理）
  assert.equal(countMainWords(WORDS_TEXT, WORDS_EXTRA_TEXT, 999), null);
});

test("Ex 分档与 main_ex 按追加词序展开", () => {
  // yikaluosi 主档不在 BASE_TEXT——这里单独喂一份含 yikaluosi 的主档
  const base = `${BASE_TEXT.slice(0, -7)}
\tpg.base.ship_skin_expression.yikaluosi = {
\t\ttouch = "2",
\t\tpainting = "yikaluosi"
\t}
end)()`;
  const out = bakeSpineExpression({
    baseText: base,
    exText: EX_TEXT,
    templateText: TEMPLATE_TEXT,
    wordsText: WORDS_TEXT,
    wordsExtraText: WORDS_EXTRA_TEXT,
    painting: "yikaluosi",
  });
  assert.equal(out.mainCount, 6); // 基础 3 + 追加 3
  assert.equal(out.mainBase, 3);
  assert.equal(out.kinds.touch, "2");
  // main_ex "1|3|4" 第 k 分量 → main_<mainBase+k>：main_4="1"、main_5="3"、main_6="4"
  assert.deepEqual(out.ex, {
    main_4: [[1100, "1"]],
    main_5: [[1100, "3"]],
    main_6: [[1100, "4"]],
  });
  assert.equal(out.mainEx, undefined, "main_ex 已展开为 per-kind，不单独落产物");
});

test("Ex 表缺失或该 painting 无条目时只落主档", () => {
  const out = bakeSpineExpression({
    baseText: BASE_TEXT,
    exText: EX_TEXT,
    painting: "i404_2",
  });
  assert.equal(out.ex, undefined);
});

test("主档无条目返回 null（触发面板回退动作组清单）", () => {
  assert.equal(bakeSpineExpression({ baseText: BASE_TEXT, painting: "nope" }), null);
  assert.equal(bakeSpineExpression({ baseText: null, painting: "yunlong_2" }), null);
  assert.equal(bakeSpineExpression({ painting: "yunlong_2" }), null);
});

test("模板缺 painting 时 mainCount 留空不抛错", () => {
  const out = bakeSpineExpression({
    baseText: BASE_TEXT,
    templateText: TEMPLATE_TEXT,
    wordsText: WORDS_TEXT,
    painting: "yunlong_2",
  });
  // yunlong_2 模板在 TEMPLATE_TEXT 有（301231）但词表无 301231 条目且无 extra → 槽位 0 不落
  assert.equal(out.mainCount, undefined);
});
