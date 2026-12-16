// 表情覆盖层识别：合成 spineData（时间轴形状逐字段构造，不依赖真实资产）。
// 覆盖判定三形态（全 attachment / 混入骨骼时间轴 / 空时间轴）与数字名升序默认选择。
import test from "node:test";
import assert from "node:assert/strict";
import {
  applyMultipleFace,
  expressionOverlays,
  resolveExpression,
} from "../../../src/spine/expressions.js";

const attTl = () => ({ attachmentNames: ["a", null] });
const boneTl = () => ({ rotate: [0] });

function spineDataOf(animations) {
  return {
    animations: animations.map(([name, timelines]) => ({ name, timelines })),
  };
}

test("全 attachment 时间轴的动画识别为表情覆盖层", () => {
  const data = spineDataOf([
    ["normal", [boneTl(), boneTl()]],
    ["1", [attTl()]],
    ["touch_head", [boneTl()]],
  ]);
  assert.deepEqual(expressionOverlays(data), ["1"]);
});

test("混入非 attachment 时间轴（骨骼/颜色/形变）即排除", () => {
  const data = spineDataOf([
    ["1", [attTl(), boneTl()]],
    ["2", [attTl()]],
  ]);
  assert.deepEqual(expressionOverlays(data), ["2"]);
});

test("空时间轴与无动画返回空名单", () => {
  assert.deepEqual(expressionOverlays(spineDataOf([["1", []]])), []);
  assert.deepEqual(expressionOverlays({ animations: [] }), []);
});

test("数字名升序，首个为默认表情；非数字名排数字名之后", () => {
  const data = spineDataOf([
    ["touch_blink", [attTl()]],
    ["10", [attTl()]],
    ["2", [attTl()]],
    ["abc", [attTl()]],
    ["1", [attTl()]],
  ]);
  assert.deepEqual(expressionOverlays(data), [
    "1",
    "2",
    "10",
    "abc",
    "touch_blink",
  ]);
});

// ---- 表情差分解析（游戏 ShipExpressionHelper.GetExpression 的查看器口径） ----

const EXPR = {
  kinds: {
    touch2: "1",
    headtouch: "4",
    main_2: "3",
    main_3: "3",
    login: "1",
    touch: "", // 主档显式无表情
  },
  ex: {
    login: [[1100, "2"]],
    touch2: [[1100, ""]],
    main_3: [[1100, "5"]],
  },
  mainCount: 5,
  mainBase: 3,
};

test("主档直取：非空字符串返回，空串 = 该词条无表情（null）", () => {
  assert.equal(resolveExpression(EXPR, "headtouch"), "4");
  assert.equal(resolveExpression(EXPR, "touch"), null);
  assert.equal(resolveExpression(EXPR, "main_2"), "3");
});

test("Ex 分档优先于主档：取最后一个阈值 ≤ intimacy 的档", () => {
  assert.equal(resolveExpression(EXPR, "login"), "2");
  assert.equal(resolveExpression(EXPR, "main_3"), "5");
});

test('Ex 空档压制主档（誓约后该词条不再换表情，游戏 ~= "" 判定同样放行不了）', () => {
  assert.equal(resolveExpression(EXPR, "touch2"), "");
});

test("Ex 分档无满足阈值时回退主档", () => {
  assert.equal(resolveExpression(EXPR, "login", { intimacy: 500 }), "1");
  assert.equal(resolveExpression(EXPR, "main_3", { intimacy: 500 }), "3");
});

test("无表情配置（meta.expression 缺失）返回 null", () => {
  assert.equal(resolveExpression(null, "login"), null);
  assert.equal(resolveExpression(undefined, "touch2"), null);
});

test("未配置词条返回 null", () => {
  assert.equal(resolveExpression(EXPR, "mail"), null);
});

// ---- multiple_face 数字动作偏移（游戏 getMultipFaceAction） ----

const MF = {
  names: ["aimudeng_4", "aimudeng_4M"],
  data: [
    ["normal", 0],
    ["ex", 5],
  ],
};

test("变体名在名单内且待机命中 data 行时数字名加偏移", () => {
  assert.equal(applyMultipleFace(MF, "aimudeng_4", "ex", "1"), "6");
  assert.equal(applyMultipleFace(MF, "aimudeng_4", "normal", "1"), "1");
  assert.equal(applyMultipleFace(MF, "aimudeng_4M", "ex", "12"), "17");
});

test("变体名不在名单 / 非数字动作名 / 待机未命中 → 返回 null（不适用）", () => {
  assert.equal(applyMultipleFace(MF, "other", "ex", "1"), null);
  assert.equal(
    applyMultipleFace(MF, "aimudeng_4", "ex", "touch_special"),
    null,
  );
  assert.equal(applyMultipleFace(MF, "aimudeng_4", "ex2", "1"), null);
  assert.equal(applyMultipleFace(null, "aimudeng_4", "ex", "1"), null);
});
