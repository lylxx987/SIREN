/**
 * spine（ani）皮肤交互状态机：游戏 SpinePainting 主链的查看器还原（语义依据
 * .agent/spine-interaction.md）。配置来自烘焙 meta.dragData（ship_drag_datas 解析产物）、
 * meta.hitAreas（预制体触区矩形）与 meta.expression（ship_skin_expression 表情差分）。
 * 游戏只挂 track 0 主轨 + track 1 表情层，拖拽/点击经 matchDragFlag 门控选条目，动作单播
 * 结束后按条目收尾（换骨架皮肤/换待机变体/清轨）。
 *
 * 三层交互源（游戏 mainspinepainting.lua）：① 白名单触区拖拽/点击（dragData）；② 特殊触点
 * ——白名单外且名字命中 PaintingTouchParts 的预制体触区，点击播对应动作（动作先行语义）
 * 再触发词条表情；③ 表情层——词条类别经烘焙 expression 映射到 track 1 表情动画，台词
 * 展示期间叠放、词毕复位。查看器无音频链：词条只走动作 + 表情半边。
 *
 * 纯决策函数（matchDragEntry/resolveDragAction/canPlayAction）与 pixi 副作用分离，
 * 单测直接驱动纯函数；查看器无好感数据（favor 视为满足）、BGM/音效事件只留 debug 痕迹、
 * 无特效挂件（effect_* 事件只切内部标记）；拖拽条目的 action_cv/finish_cv 经 onVoice
 * 回调交挂载层按语音清单播放。
 */
import { applyMultipleFace, resolveExpression } from "./expressions.js";
import { SKELETON_SCALE } from "./mount/spineFit.js";

// 特殊触点映射（游戏 assistantinfo.lua PaintingTouchParts 全表）：预制体 hitArea 子物体名
// → 触点事件。事件带动作与词条类别（assistantEvents）：TouchHead→touch_head/headtouch、
// TouchBody→touch_body/touch、TouchSpecial→touch_special/touch2。
export const PAINTING_TOUCH_PARTS = {
  "1": "TouchSpecial",
  "11": "TouchSpecial",
  "2": "TouchBody",
  "22": "TouchBody",
  "3": "TouchHead",
  "33": "TouchHead",
};
const TOUCH_EVENT_ACTION = {
  TouchHead: "touch_head",
  TouchBody: "touch_body",
  TouchSpecial: "touch_special",
};
const TOUCH_EVENT_DIALOG = {
  TouchHead: "headtouch",
  TouchBody: "touch",
  TouchSpecial: "touch2",
};

// 词条类别 → 主轨动作名（游戏 GetAssistantEvents：事件表条目按 action 反查；未收录的
// 档案页词条动作名 = 类别名原样，骨架缺该动画时运行时按存在性判定跳过）。
const KIND_ACTIONS = {
  touch: "touch_body",
  touch2: "touch_special",
  headtouch: "touch_head",
  propose: "wedding", // event_wedding 事件
  expedition: "complete", // event_complete 事件（dialog 才是 expedition）
  unlock: "get", // 获取词条（event_change_get 事件，dialog 为空不叠表情）
};

/** 词条类别 → 触点事件名（CollectTouchEvents 池的 TouchBody 等）；main_N 原样即事件。 */
const DIALOG_EVENTS = { touch: "TouchBody", touch2: "TouchSpecial", headtouch: "TouchHead" };

const kindAction = (kind) => KIND_ACTIONS[kind] ?? kind;

/**
 * 条目门控（游戏 matchDragFlag，favor 分支查看器视为满足）：
 * - hit：条目带 hit 时必须与命中区同名（无 hit 条目任意区皆可）
 * - skin：条目带 skin 时必须与当前骨架皮肤一致
 * - idle：字符串等值 / 数组包含（缺省不限）
 * - click：true 仅点击、false 仅拖拽、缺省两者皆可（isDrag=拖拽布尔）
 */
export function matchDragEntry(entry, { hit, skin, idleName, isDrag }) {
  if (entry.hit && entry.hit !== hit) return false;
  if (entry.skin && entry.skin !== "" && skin !== entry.skin) return false;
  const idle = entry.idle;
  if (typeof idle === "string" && idle !== "" && idleName !== idle)
    return false;
  if (Array.isArray(idle) && !idle.includes(idleName)) return false;
  if (entry.click !== undefined && entry.click === isDrag) return false;
  return true;
}

const pickFrom = (value, rng) => {
  if (Array.isArray(value))
    return value[Math.floor(rng() * value.length)] ?? null;
  return typeof value === "string" ? value : null;
};

/**
 * 动作取值（游戏 doDragAction 的三分支，源类型 string|Array 原样参与分流）：
 * - changeIdle 与 action 同为数组：成对随机（动作与换入待机同位绑定）
 * - 条目 idle 为数组且 action 为数组：按当前待机名在 idle 数组的同位取动作
 *   （游戏 table.indexof），changeIdle 退回字符串直用
 * - 其余：各自独立随机/直用
 * event 同样数组随机。返回 { action, changeIdle, event }，空串/缺省归 null。
 */
export function resolveDragAction(entry, idleName, rng = Math.random) {
  let action = null;
  let changeIdle = null;
  if (Array.isArray(entry.changeIdle) && Array.isArray(entry.action)) {
    const index = Math.floor(rng() * entry.action.length);
    action = entry.action[index] ?? null;
    changeIdle = entry.changeIdle[index] ?? null;
  } else if (Array.isArray(entry.idle) && Array.isArray(entry.action)) {
    const index = entry.idle.indexOf(idleName);
    action = index >= 0 ? (entry.action[index] ?? null) : null;
  }
  // 未取值补账：字符串直用 / 数组独立随机（游戏 doDragAction 的 if not slot18/slot20 分支）
  if (action == null) action = pickFrom(entry.action, rng);
  if (changeIdle == null) changeIdle = pickFrom(entry.changeIdle, rng);
  return {
    action: action || null,
    changeIdle: changeIdle || null,
    event: pickFrom(entry.event, rng) || null,
  };
}

/**
 * 触区可见性（游戏 updateHitArea：无 active 的 hit 条目逐条 SetActive(触区,
 * idle匹配 且 skin匹配)，UGUI 隐掉的物体不接射线）：
 * - 门控条目 = 带 hit 且 active 非 true（源表只出现 active=true 或缺省，缺省即门控）
 * - 同名触区按条目序逐条覆写，最后一条门控条目定可见性
 * - idle/skin 缺省不限；无门控条目的触区保持预制体默认（可见）
 */
export function zoneVisible(name, entries, { idleName, skin }) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.hit !== name || entry.active === true) continue;
    const idle = entry.idle;
    const idleOk =
      !(typeof idle === "string" && idle !== "" && idleName !== idle) &&
      !(Array.isArray(idle) && !idle.includes(idleName));
    const skinOk = !(entry.skin && entry.skin !== "" && skin !== entry.skin);
    return idleOk && skinOk;
  }
  return true;
}

/**
 * 播放门控（游戏 checkActionPlayAble 的 track 0 子集；层叠轨 lastPlayAction 与
 * lockLayer 只约束 layer>0，查看器只有主轨，不涉及）：
 * - 在播拦截（force 由内部收尾链使用，不外放）
 * - dragPass 关闭（动画事件 drag_on）时拦截
 * - login 仅 normal 待机可播
 * - action_enable 按当前待机态的 ignore 名单拦截
 */
export function canPlayAction(name, state, actionEnable = []) {
  if (state.inAction) return false;
  if (!state.dragPass) return false;
  if (state.idleName !== state.normalIdle && name === "login") return false;
  for (const enable of actionEnable) {
    if (enable.name === state.idleName && enable.ignore.includes(name))
      return false;
  }
  return true;
}

/**
 * 本地坐标命中区名（游戏 hitArea 子物体路由 + Unity UI 射线）：
 * - dragData.hitArea 名单内的触区走拖拽分发，带可见性门控（zoneVisible，名单缺省 = 无拖拽分发）
 * - 名单外但名字命中 PaintingTouchParts 的触区走特殊触点（游戏 onButton 直挂，无门控——
 *   updateHitArea 只按拖拽条目算可见性，名单外触区保持预制体默认可见）
 * - 重叠区按后序胜（Unity UI 射线取最上层 = 后挂子物体）；无命中返回 null
 * 触区表支持新旧两种烘焙形态：数组（预制体子物体序，新产物）与名键对象（旧产物——
 * 整数名触区会被 JS 对象键重排到最前，重叠次序失真，仅保功能）。
 * 矩形口径与 spineFit.hitAreaFrame 一致：×解析 scale，UGUI y-up 翻 y。
 */
export function resolveZoneAt(hitAreas, dragData, { idleName, skin }, x, y) {
  const whitelist = Array.isArray(dragData?.hitArea) ? dragData.hitArea : null;
  const zones = whitelist ? new Set(whitelist) : new Set();
  const entries = Array.isArray(hitAreas)
    ? hitAreas.map((r) => [r.name, r])
    : Object.entries(hitAreas ?? {});
  let zone = null;
  for (const [name, rect] of entries) {
    const special = !zones.has(name) && PAINTING_TOUCH_PARTS[name];
    if (!zones.has(name) && !special) continue;
    if (!special && !zoneVisible(name, dragData.config, { idleName, skin }))
      continue;
    const r = {
      x: (rect.cx - rect.width / 2) * SKELETON_SCALE,
      y: (-rect.cy - rect.height / 2) * SKELETON_SCALE,
      width: rect.width * SKELETON_SCALE,
      height: rect.height * SKELETON_SCALE,
    };
    if (x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)
      zone = name;
  }
  return zone;
}

/**
 * 创建交互控制器。meta.dragData 与 meta.hitAreas / meta.expression 全缺失时返回 null
 *（全旁路）；只有特殊触点/表情层的皮肤（无 dragData）同样创建。model 是已挂载的单骨架
 * Spine；idleName/skinName/variantName 由挂载层按起播态传入。
 * debug(line) 接收触发链痕迹（挂载层接 console）。
 */
export function createSpineInteraction(
  ctx,
  meta,
  model,
  { idleName, skinName, variantName = null, debug = () => {}, onVoice = () => {} },
) {
  const dragData = meta.dragData;
  if ((!dragData && !meta.hitAreas && !meta.expression) || !model.state)
    return null;
  const actionEnable = dragData?.actionEnable ?? [];
  // 状态（不持久化：刷新即复位，游戏 PlayerPrefs 语义未还原）
  const state = {
    idleName,
    normalIdle: "normal",
    inAction: false,
    dragPass: true,
  };
  let skeletonSkin = skinName;
  let clickQueue = null; // list 型点击队列（drag_type_list）
  // 表情层词条叠放（OnDisplayWorld 语义）：3s 展示后复位默认表情（游戏词展示时长
  // StartChatAnimtion 缺省 3s，查看器无音频链按时长占位）
  let exprTimer = null;
  // 待机闲聊定时器（游戏 TriggerNextEventAuto：词毕 30s 无操作随机播一条主界面词）
  let idleTimer = null;
  let lastChatKind = null;
  // 换挂标记：定时器回调醒在旧模型上时全部旁路（挂载层换挂时调 dispose）
  let disposed = false;
  // 默认骨架皮肤：模板 skeleton_default_skin 缺省时游戏按 "1" 皮肤优先（GetDefaultSkeletonSkin）
  const defaultSkinName = model.skeleton.data.findSkin("1") ? "1" : "default";

  /** 本地坐标下的命中区名（白名单/特殊触点 + 可见性 + 射线口径，见 resolveZoneAt）。 */
  function zoneAt(localX, localY) {
    return resolveZoneAt(
      meta.hitAreas ?? {},
      dragData,
      { idleName: state.idleName, skin: skeletonSkin },
      localX,
      localY,
    );
  }

  function setSkeletonSkin(name) {
    const skin = model.skeleton.data.findSkin(name);
    if (!skin) {
      debug(`骨架皮肤不存在:${name}`);
      return;
    }
    model.skeleton.setSkin(skin);
    model.skeleton.setSlotsToSetupPose();
    skeletonSkin = name;
    debug(`骨架皮肤→${name}`);
  }

  /** 换肤（游戏 changeSkeletonSkin：同名循环回默认皮肤） */
  function changeSkin(name) {
    if (!name) return;
    if (skeletonSkin === name) setSkeletonSkin(defaultSkinName);
    else setSkeletonSkin(name);
  }

  /** 动作名过 multiple_face 偏移（游戏 SetAction 统一入口，仅非动作中生效） */
  function multipFace(name) {
    const offset = applyMultipleFace(
      dragData?.multipleFace,
      variantName,
      state.idleName,
      name,
    );
    return offset ?? name;
  }

  /** 表情层复位（游戏 OnDisplayWordEnd → SetEmptyAction(1)：track 1 清空，脸部交还
   * track 0 动画自带的面部附件——不常挂默认表情，常挂会与 track 0 叠出混合脸） */
  function restoreExpression() {
    model.state.setEmptyAnimation(1, 0);
  }

  function playIdle() {
    if (!model.skeleton.data.findAnimation(state.idleName)) {
      debug(`待机 ${state.idleName} 不存在，回落 ${state.normalIdle}`);
      state.idleName = state.normalIdle;
    }
    model.state.setAnimation(0, state.idleName, true);
    restoreExpression();
    armIdleTimer();
  }

  /** spine 动画事件协议（bgm_、effect_、drag_ 前缀，查看器只留痕迹与 dragPass 联动） */
  function handleSpineEvent(name) {
    if (!name) return;
    if (name === "drag_on") state.dragPass = false;
    else if (name === "drag_off") state.dragPass = true;
    debug(`事件 ${name}`);
  }

  /**
   * track 0 单播 + complete 收尾链（游戏 doDragAction/SetActionWithFinishCallback）：
   * 收尾 = skinChange → changeIdle 换待机（无则重播当前）→ 表情层复位 → inAction 落。
   * 被打断（end：触发面板等接管 track 0）只清在播标记，不回落——接管者自管回落。
   */
  function playAction(rawName, entry, resolved, onSettled) {
    // multiple_face 偏移（游戏 SetAction 统一入口；此时 inAction 未置位，与游戏同态）
    const name = multipFace(rawName);
    if (!model.skeleton.data.findAnimation(name)) {
      debug(`动作不存在:${name}`);
      onSettled?.();
      return;
    }
    // 游戏 doDragAction 的 action_cv/finish_cv：action 事件回调起播（只响一次），finish 回调收尾播
    let actionCvPending = pickFrom(entry?.actionCv, Math.random);
    const finishCv = pickFrom(entry?.finishCv, Math.random);
    clearIdleTimer();
    const entry0 = model.state.setAnimation(0, name, false);
    state.inAction = true;
    // 单发动作自带整脸 attachment 时间轴，track 1 残留词条表情须清轨让位
    model.state.clearTrack(1);
    for (const layer of entry?.clearTrack ?? []) {
      if (layer > 0) model.state.setEmptyAnimation(layer, 0);
    }
    const cleanup = () => model.state.removeListener(listener);
    const listener = {
      event: (e) => {
        const eventName = e.data?.name;
        handleSpineEvent(eventName);
        if (eventName === "action" && actionCvPending) {
          const cue = actionCvPending;
          actionCvPending = null;
          onVoice(cue);
        }
      },
      complete: (e) => {
        if (e !== entry0) return;
        cleanup();
        changeSkin(entry?.skinChange);
        if (resolved?.changeIdle) state.idleName = resolved.changeIdle;
        state.inAction = false;
        playIdle();
        if (finishCv) onVoice(finishCv);
        onSettled?.();
      },
      end: (e) => {
        if (e !== entry0) return;
        cleanup();
        state.inAction = false;
        onSettled?.();
      },
    };
    model.state.addListener(listener);
  }

  // ---- 词条 → 表情链（游戏 DisplayWord → OnDisplayWorld 的查看器半边：无音频/台词文本） ----

  /** track 1 叠词条表情（multiple_face 偏移后），3s 后复位默认表情并重新武装闲聊定时器 */
  function showExpression(kind) {
    const raw = resolveExpression(meta.expression, kind, { intimacy: Infinity });
    const expr = raw ? (state.inAction ? raw : multipFace(raw)) : null;
    if (!expr || expr === "") {
      debug(`词条 ${kind} 无表情${raw === "" ? "（差分档置空）" : ""}`);
      armIdleTimer();
      return;
    }
    if (!model.skeleton.data.findAnimation(expr)) {
      debug(`表情 ${expr} 不存在（词条 ${kind}）`);
      armIdleTimer();
      return;
    }
    clearIdleTimer();
    clearTimeout(exprTimer);
    debug(`词条 ${kind} → 表情 ${expr}`);
    model.state.setAnimation(1, expr, false);
    exprTimer = setTimeout(() => {
      exprTimer = null;
      if (disposed) return;
      restoreExpression();
      armIdleTimer();
    }, 3000);
  }

  /** 事件触发（游戏 TriggerEvent→PrepareTriggerAction：动作存在且待机为 normal 时
   * 先播动作再进词条链，否则直接进）。event 为触点事件名或词条类别。 */
  function triggerEvent(event) {
    if (state.inAction) return;
    const action = TOUCH_EVENT_ACTION[event] ?? kindAction(event);
    const dialog = TOUCH_EVENT_DIALOG[event] ?? event;
    if (
      action &&
      model.skeleton.data.findAnimation(action) &&
      state.idleName === state.normalIdle &&
      canPlayAction(action, state, actionEnable)
    ) {
      debug(`事件 ${event} → 动作先行 ${action}`);
      playAction(action, null, null, () => showExpression(dialog));
    } else {
      showExpression(dialog);
    }
  }

  /** 触发面板/点空白入口：接受词条类别（main_N/touch/touch2/headtouch/login/home/
   * propose/feeling5）。类别无动作无表情时按不消费处理。 */
  function triggerKind(kind) {
    const action = kindAction(kind);
    const hasExpr =
      !!meta.expression &&
      (resolveExpression(meta.expression, kind, { intimacy: Infinity }) !==
        null ||
        meta.expression.ex?.[kind] !== undefined);
    if (!action || (!model.skeleton.data.findAnimation(action) && !hasExpr))
      return false;
    triggerEvent(DIALOG_EVENTS[kind] ?? kind);
    return true;
  }

  // ---- 待机闲聊（游戏 TriggerNextEventAuto / OnTimerTriggerEvent：30s 无操作随机
  // 播一条主界面词；未读邮件/任务等系统事件的池子依赖 proxy，查看器不还原） ----

  function mainKinds() {
    const count = meta.expression?.mainCount;
    if (count > 0) return Array.from({ length: count }, (_, i) => `main_${i + 1}`);
    // 无表情数据时按骨架现有的 main_N 动作回退
    return model.spineData.animations
      .map((a) => /^main_(\d+)$/.exec(a.name))
      .filter(Boolean)
      .sort((a, b) => a[1] - b[1])
      .map((m) => m[0]);
  }

  function clearIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function armIdleTimer() {
    clearIdleTimer();
    if (!mainKinds().length) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (disposed || state.inAction) return;
      // 闲聊池剔除上一条（游戏 CollectIdleEvents 的 ~= lastChatEvent 语义）
      const pool = mainKinds().filter((k) => k !== lastChatKind);
      const kind = pool[Math.floor(Math.random() * pool.length)] ?? null;
      if (!kind) return;
      lastChatKind = kind;
      debug(`闲聊 ${kind}`);
      triggerEvent(kind);
    }, 30000);
  }

  /** list 型点击队列（游戏 drag_type_list/checkListAction）：队列播空回落当前待机 */
  function playQueueNext() {
    const name = clickQueue.shift();
    if (!name) {
      clickQueue = null;
      state.inAction = false;
      playIdle();
      return;
    }
    if (!model.skeleton.data.findAnimation(name)) {
      debug(`队列动作不存在:${name}`);
      playQueueNext();
      return;
    }
    debug(`队列播 ${name}（余${clickQueue.length}）`);
    playAction(name, null, null, () => playQueueNext());
  }

  /** 特殊触点（游戏 onButton → GetSpecialTouchEvent → TriggerEvent）：白名单外且名字
   * 命中 PaintingTouchParts 的触区，点击直达事件链（动作先行 + 词条表情）。 */
  function onSpecialTouch(zone) {
    const event = PAINTING_TOUCH_PARTS[zone];
    if (!event) return false;
    if (state.inAction) return false;
    debug(`特殊触点 ${zone} → ${event}`);
    triggerEvent(event);
    return true;
  }

  /** 命中区手势入口（游戏 readyDragAction→startDragAction）。返回是否消费。 */
  function onGesture(zone, isDrag) {
    if (!zone) return false;
    if (state.inAction) return false;
    // 白名单外触区 = 特殊触点：游戏 onButton 只响应点击，拖拽不消费
    if (!dragData?.hitArea?.includes(zone))
      return isDrag ? false : onSpecialTouch(zone);
    if (dragData.type === "list") {
      // list 型忽略条目门控（游戏直接 Clone(config_client) 逐项播）
      clickQueue = [...dragData.config];
      state.inAction = true;
      model.state.clearTrack(1);
      playQueueNext();
      return true;
    }
    for (const entry of dragData.config) {
      if (
        !matchDragEntry(entry, {
          hit: zone,
          skin: skeletonSkin,
          idleName: state.idleName,
          isDrag,
        })
      )
        continue;
      const resolved = resolveDragAction(entry, state.idleName);
      if (resolved.event) debug(`事件 ${resolved.event}`);
      if (resolved.action) {
        if (!canPlayAction(resolved.action, state, actionEnable)) {
          debug(`门控拦截 ${resolved.action}`);
          return true;
        }
        debug(
          `命中 ${zone}${isDrag ? "(拖)" : "(点)"} → ${resolved.action}，待机→${resolved.changeIdle ?? state.idleName}`,
        );
        playAction(resolved.action, entry, resolved);
      } else {
        // 无动作条目（如 siwanshi_4 的纯事件触区）：仍应用换肤/换待机并留痕
        debug(`命中 ${zone} → 无动作条目`);
        changeSkin(entry.skinChange);
        if (resolved.changeIdle) state.idleName = resolved.changeIdle;
        playIdle();
        state.inAction = false;
      }
      return true;
    }
    debug(`命中 ${zone} 无匹配条目`);
    return false;
  }

  /** 点空白随机触摸（游戏 OnClick：main_N 词池 + TouchBody 随机触发事件链） */
  function onBlankTap() {
    if (state.inAction) return false;
    // TouchBody 事件与 main 词同池（游戏 GetShipTouchEvents = main_1..N + TouchBody）
    const pool = [...mainKinds(), "touch"];
    const kind = pool[Math.floor(Math.random() * pool.length)];
    debug(`点空白 → ${kind}`);
    triggerEvent(DIALOG_EVENTS[kind] ?? kind);
    return true;
  }

  // 初始武装闲聊定时器（游戏 OnFirstTimeTriggerEvent 无 login 标记时即 TriggerNextEventAuto）
  armIdleTimer();

  return {
    /** 本地坐标点击（isDrag=false） */
    tapAt(localX, localY) {
      return onGesture(zoneAt(localX, localY), false);
    },
    /** 本地坐标拖拽（isDrag=true） */
    dragAt(localX, localY) {
      return onGesture(zoneAt(localX, localY), true);
    },
    /** 点击未命中任何触区（gestures 层在 tapAt false 后调用）：随机触摸词 */
    onBlankTap() {
      return onBlankTap();
    },
    /** 词条类别触发（触发面板；接受 main_N/touch/touch2/headtouch/login/home/propose/feeling5） */
    triggerKind(kind) {
      return triggerKind(kind);
    },
    /** 词条类别可用性（触发面板过滤：有动作或有表情配置才出按钮） */
    hasKind(kind) {
      const action = kindAction(kind);
      return (
        (!!action && !!model.skeleton.data.findAnimation(action)) ||
        meta.expression?.kinds[kind] !== undefined ||
        meta.expression?.ex?.[kind] !== undefined
      );
    },
    /** 主界面词条数（触发面板 main_N 截断） */
    mainCount() {
      return meta.expression?.mainCount ?? 0;
    },
    /** 换挂/卸载清理：控制器被替换时定时器回调不得再打到旧模型上 */
    dispose() {
      disposed = true;
      clearIdleTimer();
      clearTimeout(exprTimer);
      exprTimer = null;
    },
    /** 诊断快照（HUD/控制台排障用） */
    snapshot() {
      return { ...state, skeletonSkin };
    },
  };
}
