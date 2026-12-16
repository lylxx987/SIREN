// spine 交互状态机纯决策函数：合成配置驱动（零真实资产），语义对齐游戏
// SpinePainting 的 matchDragFlag/doDragAction/checkActionPlayAble（.agent/spine-interaction.md）。
import test from "node:test";
import assert from "node:assert/strict";
import {
  matchDragEntry,
  resolveDragAction,
  canPlayAction,
  zoneVisible,
  resolveZoneAt,
} from "../../../src/spine/interaction.js";

const rngSeeded = (values) => {
  let i = 0;
  return () => values[i++ % values.length];
};

test("hit 门控：条目带 hit 时与命中区不一致不匹配", () => {
  const entry = { hit: "drag", action: "drag" };
  assert.equal(matchDragEntry(entry, { hit: "drag", idleName: "normal" }), true);
  assert.equal(matchDragEntry(entry, { hit: "skin_1", idleName: "normal" }), false);
});

test("hit 缺省条目任意命中区皆可匹配", () => {
  const entry = { action: "drag" };
  assert.equal(matchDragEntry(entry, { hit: "drag", idleName: "normal" }), true);
  assert.equal(matchDragEntry(entry, { hit: "skin_2", idleName: "normal" }), true);
});

test("skin 门控：骨架皮肤不一致不匹配，缺省不限", () => {
  const entry = { skin: "1", action: "touch_body" };
  assert.equal(matchDragEntry(entry, { hit: "touch_1", skin: "1", idleName: "normal" }), true);
  assert.equal(matchDragEntry(entry, { hit: "touch_1", skin: "2", idleName: "normal" }), false);
  assert.equal(
    matchDragEntry({ action: "drag" }, { hit: "drag", skin: undefined, idleName: "normal" }),
    true,
  );
});

test("idle 门控：字符串等值与数组包含", () => {
  const single = { idle: "ex", action: "drag_ex" };
  assert.equal(matchDragEntry(single, { hit: "drag", idleName: "ex" }), true);
  assert.equal(matchDragEntry(single, { hit: "drag", idleName: "normal" }), false);
  const multi = { idle: ["normal", "ex1", "ex2", "ex3"], action: "drag" };
  assert.equal(matchDragEntry(multi, { hit: "drag", idleName: "ex2" }), true);
  assert.equal(matchDragEntry(multi, { hit: "drag", idleName: "ex4" }), false);
});

test("click 门控：true 仅点击、false 仅拖拽、缺省两者皆可", () => {
  const tapOnly = { click: true, action: "drag" };
  assert.equal(matchDragEntry(tapOnly, { hit: "drag", idleName: "normal", isDrag: false }), true);
  assert.equal(matchDragEntry(tapOnly, { hit: "drag", idleName: "normal", isDrag: true }), false);
  const dragOnly = { click: false, action: "drag" };
  assert.equal(matchDragEntry(dragOnly, { hit: "drag", idleName: "normal", isDrag: true }), true);
  assert.equal(matchDragEntry(dragOnly, { hit: "drag", idleName: "normal", isDrag: false }), false);
  const both = { action: "drag" };
  assert.equal(matchDragEntry(both, { hit: "drag", idleName: "normal", isDrag: true }), true);
  assert.equal(matchDragEntry(both, { hit: "drag", idleName: "normal", isDrag: false }), true);
});

test("changeIdle 与 action 同为数组时成对随机", () => {
  const entry = {
    action: ["drag1", "drag2", "drag3"],
    changeIdle: ["ex1", "ex2", "ex3"],
  };
  const r = resolveDragAction(entry, "normal", rngSeeded([0.9]));
  assert.equal(r.action, "drag3");
  assert.equal(r.changeIdle, "ex3");
  const r2 = resolveDragAction(entry, "normal", rngSeeded([0.1]));
  assert.equal(r2.action, "drag1");
  assert.equal(r2.changeIdle, "ex1");
});

test("条目 idle 为数组且 action 为数组时按当前待机名同位取动作", () => {
  // aluomangshi_2 第二条目形态：从 ex1/2/3 待机回 normal
  const entry = {
    idle: ["normal", "ex1", "ex2", "ex3"],
    action: ["drag_ex1", "drag_ex2", "drag_ex3"],
    changeIdle: "normal",
  };
  const r = resolveDragAction(entry, "ex2", rngSeeded([]));
  assert.equal(r.action, "drag_ex3");
  assert.equal(r.changeIdle, "normal");
  // 当前待机不在 idle 数组内：不取动作
  const r2 = resolveDragAction(entry, "ex4", rngSeeded([]));
  assert.equal(r2.action, null);
});

test("字符串 action 与数组 action 各自独立随机", () => {
  const single = { action: "touch_body", changeIdle: "normal" };
  assert.deepEqual(resolveDragAction(single, "normal", rngSeeded([0.5])), {
    action: "touch_body",
    changeIdle: "normal",
    event: null,
  });
  const multi = { action: ["a", "b", "c"], changeIdle: ["x"] };
  const r = resolveDragAction(multi, "normal", rngSeeded([0.5]));
  assert.equal(r.action, "b");
  assert.equal(r.changeIdle, "x");
  // 空串/缺省归 null
  const empty = resolveDragAction({ action: "", changeIdle: "" }, "normal");
  assert.equal(empty.action, null);
  assert.equal(empty.changeIdle, null);
});

test("event 数组随机取值", () => {
  const entry = { event: ["TouchBody", "TouchHead"] };
  assert.equal(resolveDragAction(entry, "normal", rngSeeded([0.0])).event, "TouchBody");
  assert.equal(resolveDragAction(entry, "normal", rngSeeded([0.99])).event, "TouchHead");
});

const baseState = { inAction: false, dragPass: true, idleName: "normal", normalIdle: "normal" };

test("播放门控：在播拦截", () => {
  assert.equal(canPlayAction("touch_body", { ...baseState, inAction: true }), false);
  assert.equal(canPlayAction("touch_body", baseState), true);
});

test("播放门控：dragPass 关闭拦截", () => {
  assert.equal(canPlayAction("touch_body", { ...baseState, dragPass: false }), false);
});

test("播放门控：login 仅 normal 待机可播", () => {
  assert.equal(canPlayAction("login", baseState), true);
  assert.equal(canPlayAction("login", { ...baseState, idleName: "ex" }), false);
  assert.equal(canPlayAction("touch_body", { ...baseState, idleName: "ex" }), true);
});

test("播放门控：action_enable 按当前待机态 ignore 名单拦截", () => {
  const enable = [
    { name: "normal", ignore: [] },
    { name: "touch_special_normal", ignore: ["touch_body", "touch_head", "change_out"] },
  ];
  assert.equal(canPlayAction("touch_body", baseState, enable), true);
  assert.equal(
    canPlayAction("touch_body", { ...baseState, idleName: "touch_special_normal" }, enable),
    false,
  );
  assert.equal(
    canPlayAction("touch_special_2", { ...baseState, idleName: "touch_special_normal" }, enable),
    true,
  );
});

// 触区可见性（游戏 updateHitArea：无 active 的 hit 条目逐条 SetActive，后写胜）
const gatedConfig = [
  { hit: "skin_1", skin: "1", click: true, skin_change: "2" },
  { hit: "skin_2", skin: "2", click: true, skin_change: "1" },
];

test("触区可见性：门控条目按 skin 匹配显示（aluomangshi_2 重叠换肤触区形态）", () => {
  assert.equal(
    zoneVisible("skin_1", gatedConfig, { idleName: "normal", skin: "1" }),
    true,
  );
  assert.equal(
    zoneVisible("skin_1", gatedConfig, { idleName: "normal", skin: "2" }),
    false,
  );
  assert.equal(
    zoneVisible("skin_2", gatedConfig, { idleName: "normal", skin: "2" }),
    true,
  );
  assert.equal(
    zoneVisible("skin_2", gatedConfig, { idleName: "normal", skin: "1" }),
    false,
  );
});

test("触区可见性：active=true 条目不参与门控，触区保持默认可见", () => {
  const config = [{ hit: "drag", idle: "ex", action: "a", active: true }];
  assert.equal(zoneVisible("drag", config, { idleName: "normal", skin: undefined }), true);
  assert.equal(zoneVisible("drag", config, { idleName: "ex", skin: undefined }), true);
});

test("触区可见性：同名触区由最后一条门控条目定（逐条 SetActive 后写胜）", () => {
  const config = [
    { hit: "drag", idle: "normal", action: "a" },
    { hit: "drag", idle: "ex", action: "b" },
  ];
  // 后一条 idle=ex 定胜负：normal 隐、ex 显
  assert.equal(zoneVisible("drag", config, { idleName: "normal", skin: undefined }), false);
  assert.equal(zoneVisible("drag", config, { idleName: "ex", skin: undefined }), true);
});

test("触区可见性：无门控条目的触区保持预制体默认可见", () => {
  assert.equal(zoneVisible("free", [], { idleName: "normal", skin: "1" }), true);
  assert.equal(
    zoneVisible("free", [{ hit: "other", action: "x" }], { idleName: "normal", skin: "1" }),
    true,
  );
});

test("触区可见性：idle 字符串与数组门控", () => {
  const single = [{ hit: "z", idle: "ex", action: "a" }];
  assert.equal(zoneVisible("z", single, { idleName: "ex", skin: undefined }), true);
  assert.equal(zoneVisible("z", single, { idleName: "normal", skin: undefined }), false);
  const multi = [{ hit: "z", idle: ["normal", "ex1"], action: "a" }];
  assert.equal(zoneVisible("z", multi, { idleName: "ex1", skin: undefined }), true);
  assert.equal(zoneVisible("z", multi, { idleName: "ex2", skin: undefined }), false);
});

// 命中区解析（白名单 + 可见性 + Unity 射线口径）。矩形以 UGUI 中心/尺寸给出，
// resolveZoneAt 内部 ×SKELETON_SCALE(0.01) 翻 y——用 1/scale 尺寸的合成矩形验证。
const S = 100; // 1/scale：UGUI 尺寸 100 = 本地坐标 1
const hitAreas = {
  drag: { cx: 0, cy: 0, width: S, height: S },
  skin_1: { cx: 0, cy: 0, width: S, height: S }, // 与 drag 完全重叠（aluomangshi 形态）
  skin_2: { cx: 0, cy: 0, width: S, height: S },
  stray: { cx: 0, cy: 0, width: S, height: S }, // 有矩形但不在白名单（yunlong_2 "1" 形态）
};

test("命中解析：白名单外触区不分发（hit_area 名单外成员走语音路径，条目死）", () => {
  // stray 有条目但不在白名单：命中解析跳过它 → 条目 action 不可达（yunlong_2 "1" 形态）
  const dragData = { hitArea: ["drag"], config: [{ hit: "stray", action: "x" }] };
  assert.equal(
    resolveZoneAt(hitAreas, dragData, { idleName: "normal", skin: "1" }, 0, 0),
    "drag",
  );
});

test("命中解析：hit_area 缺省 = 无拖拽分发，返回 null", () => {
  const dragData = { config: [{ hit: "drag", action: "a" }] };
  assert.equal(
    resolveZoneAt(hitAreas, dragData, { idleName: "normal", skin: "1" }, 0, 0),
    null,
  );
});

test("命中解析：重叠触区按 skin 门控取可见者（换肤触区互通）", () => {
  const dragData = {
    hitArea: ["drag", "skin_1", "skin_2"],
    config: [
      { hit: "drag", action: "a", active: true },
      { hit: "skin_1", skin: "1", click: true, skin_change: "2" },
      { hit: "skin_2", skin: "2", click: true, skin_change: "1" },
    ],
  };
  // skin=1：skin_2 隐，命中 skin_1（层级序在 drag 之后 = 最上层）
  assert.equal(
    resolveZoneAt(hitAreas, dragData, { idleName: "normal", skin: "1" }, 0, 0),
    "skin_1",
  );
  // skin=2：skin_1 隐，命中 skin_2
  assert.equal(
    resolveZoneAt(hitAreas, dragData, { idleName: "normal", skin: "2" }, 0, 0),
    "skin_2",
  );
});

test("命中解析：重叠触区按后序胜（Unity 射线最上层 = 后挂子物体）", () => {
  const dragData = {
    hitArea: ["drag", "skin_1"],
    config: [{ hit: "drag", action: "a" }, { hit: "skin_1", action: "b", active: true }],
  };
  assert.equal(
    resolveZoneAt(hitAreas, dragData, { idleName: "normal", skin: undefined }, 0, 0),
    "skin_1",
  );
});

test("命中解析：点在矩形边界内命中、矩形外返回 null", () => {
  const dragData = { hitArea: ["drag"], config: [{ hit: "drag", action: "a" }] };
  assert.equal(
    resolveZoneAt(hitAreas, dragData, { idleName: "normal", skin: undefined }, 0.49, -0.49),
    "drag",
  );
  assert.equal(
    resolveZoneAt(hitAreas, dragData, { idleName: "normal", skin: undefined }, 0.51, 0),
    null,
  );
});

// ---- 控制器级（stub 模型驱动）：特殊触点、词条表情链、点空白随机触摸 ----
import { createSpineInteraction } from "../../../src/spine/interaction.js";

/** 最小 Spine stub：state 记录 setAnimation/清轨调用，listener 手工回调，动画表自定 */
function stubModel(animations) {
  const animSet = new Set(animations);
  const calls = []; // {track, name, loop}
  let listeners = [];
  const state = {
    calls,
    setAnimation: (track, name, loop) => {
      const entry = { track, name, loop };
      calls.push(entry);
      return entry;
    },
    addAnimation: () => {},
    clearTrack: (track) => calls.push({ clear: track }),
    setEmptyAnimation: (track) => calls.push({ empty: track }),
    addListener: (l) => listeners.push(l),
    removeListener: (l) => (listeners = listeners.filter((x) => x !== l)),
    /** 测试驱动：以指定 entry 结算 complete */
    complete(entry) {
      for (const l of [...listeners]) l.complete?.(entry);
    },
  };
  return {
    state,
    spineData: { animations: animations.map((n) => ({ name: n })), skins: [] },
    skeleton: {
      data: {
        findAnimation: (n) => (animSet.has(n) ? { name: n } : null),
        findSkin: () => null,
      },
      setSkin: () => {},
      setSlotsToSetupPose: () => {},
      skin: { name: "default" },
    },
  };
}

const rect1 = { cx: 0, cy: 0, width: 100, height: 100 }; // 1×1 本地单位（scale 0.01）

test("特殊触点：白名单外的 PaintingTouchParts 名命中 → 动作先行 + 词条表情", () => {
  const meta = {
    hitAreas: { "1": rect1, drag: { cx: 0, cy: 1000, width: 100, height: 100 } },
    dragData: { hitArea: ["drag"], config: [{ hit: "drag", action: "drag" }] },
    expression: { kinds: { touch2: "2" } },
  };
  const model = stubModel(["touch_special", "drag", "2", "normal"]);
  const interact = createSpineInteraction(
    { _spineExprName: null },
    meta,
    model,
    { idleName: "normal", skinName: "default" },
  );
  // 点 "1"（白名单外）：先播 touch_special，播完才叠表情
  assert.equal(interact.tapAt(0, 0), true);
  assert.equal(model.state.calls[0].name, "touch_special");
  assert.equal(model.state.calls.filter((c) => c.track === 1).length, 0);
  // complete 回调（动作收尾）后表情落到 track 1
  model.state.complete(model.state.calls[0]);
  const expr = model.state.calls.filter((c) => c.track === 1 && c.name === "2");
  assert.equal(expr.length, 1);
});

test("特殊触点：无动作时直接进词条链（表情立即叠放）", () => {
  const meta = {
    hitAreas: { "3": rect1 },
    expression: { kinds: { headtouch: "4" } },
  };
  const model = stubModel(["4", "normal"]);
  const interact = createSpineInteraction({}, meta, model, {
    idleName: "normal",
    skinName: "default",
  });
  assert.equal(interact.tapAt(0, 0), true);
  assert.equal(
    model.state.calls.some((c) => c.track === 1 && c.name === "4"),
    true,
  );
});

test("特殊触点：待机非 normal 时跳过动作先行（游戏 PrepareTriggerAction 门控）", () => {
  const meta = {
    hitAreas: { "1": rect1 },
    expression: { kinds: { touch2: "2" } },
  };
  // 起播待机 ex（骨架无 ex 动画回落 normal —— 这里用骨架带 ex 验证非 normal 分支）
  const model = stubModel(["touch_special", "ex", "2"]);
  const interact = createSpineInteraction({}, meta, model, {
    idleName: "ex",
    skinName: "default",
  });
  interact.tapAt(0, 0);
  assert.equal(
    model.state.calls.some((c) => c.track === 0 && c.name === "touch_special"),
    false,
  );
  assert.equal(
    model.state.calls.some((c) => c.track === 1 && c.name === "2"),
    true,
  );
});

test("triggerKind：词条类别走事件链，返回是否消费", () => {
  const meta = {
    hitAreas: {},
    expression: { kinds: { login: "1", touch2: "3" } },
  };
  const model = stubModel(["login", "3", "normal"]);
  const interact = createSpineInteraction({}, meta, model, {
    idleName: "normal",
    skinName: "default",
  });
  // login 动作存在 + normal 待机 → 动作先行
  assert.equal(interact.triggerKind("login"), true);
  assert.equal(model.state.calls[0].name, "login");
  // 动作播完收尾（inAction 落）再触发下一条
  model.state.complete(model.state.calls[0]);
  // touch2 无动作但表情有 → 直接表情链
  assert.equal(interact.triggerKind("touch2"), true);
  assert.equal(
    model.state.calls.some((c) => c.track === 1 && c.name === "3"),
    true,
  );
  // 无动作无表情的类别不消费
  assert.equal(interact.triggerKind("propose"), false);
});

test("triggerKind：multiple_face 偏移作用于表情数字名", () => {
  const meta = {
    hitAreas: {},
    dragData: {
      hitArea: [],
      config: [],
      multipleFace: { names: ["v"], data: [["ex", 5]] },
    },
    expression: { kinds: { touch2: "1" } },
  };
  const model = stubModel(["1", "6", "ex"]);
  const interact = createSpineInteraction({}, meta, model, {
    idleName: "ex",
    skinName: "default",
    variantName: "v",
  });
  interact.triggerKind("touch2");
  assert.equal(
    model.state.calls.some((c) => c.track === 1 && c.name === "6"),
    true,
  );
});

test("命中解析：PaintingTouchParts 触区在白名单外同样可命中（特殊触点）", () => {
  // 数组形态（新产物，预制体子物体序）：全部重叠时后序胜 = 最后一个可路由触区
  //（"other" 死区跳过，"3" 胜出）
  const areas = [
    { name: "drag", ...rect1 },
    { name: "1", ...rect1 }, // TouchSpecial
    { name: "3", ...rect1 }, // TouchHead
    { name: "other", ...rect1 }, // 名单外且非触点名：死区
  ];
  const dragData = { hitArea: ["drag"], config: [{ hit: "drag", action: "a" }] };
  assert.equal(
    resolveZoneAt(areas, dragData, { idleName: "normal", skin: undefined }, 0, 0),
    "3",
  );
  // 无 dragData：纯特殊触点皮肤同样可命中
  assert.equal(
    resolveZoneAt([{ name: "2", ...rect1 }], null, { idleName: "normal", skin: undefined }, 0, 0),
    "2",
  );
  // 名单外且非触点名仍不可达
  assert.equal(
    resolveZoneAt([{ name: "other", ...rect1 }], null, { idleName: "normal", skin: undefined }, 0, 0),
    null,
  );
  // 对象形态（旧产物）：整数名触区被 JS 对象键重排，重叠次序失真仅保功能
  assert.equal(
    resolveZoneAt({ "2": rect1 }, null, { idleName: "normal", skin: undefined }, 0, 0),
    "2",
  );
});
