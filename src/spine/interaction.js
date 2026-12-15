/**
 * spine（ani）皮肤交互状态机：游戏 SpinePainting 主链的查看器还原（语义依据
 * .agent/spine-interaction.md）。配置来自烘焙 meta.dragData（ship_drag_datas 解析产物）
 * 与 meta.hitAreas（预制体触区矩形）。游戏只挂 track 0 主轨 + track 1 表情层，拖拽/点击
 * 经 matchDragFlag 门控选条目，动作单播结束后按条目收尾（换骨架皮肤/换待机变体/清轨）。
 *
 * 纯决策函数（matchDragEntry/resolveDragAction/canPlayAction）与 pixi 副作用分离，
 * 单测直接驱动纯函数；查看器无好感数据（favor 视为满足）、BGM/音效事件只留 debug 痕迹、
 * 无特效挂件（effect_* 事件只切内部标记）；拖拽条目的 action_cv/finish_cv 经 onVoice
 * 回调交挂载层按语音清单播放。
 */
import { SKELETON_SCALE } from "./mount/spineFit.js";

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
 * 本地坐标命中区名（游戏 getDragTouchAble 白名单 + updateHitArea 可见性 + Unity UI 射线）：
 * - 只考虑 dragData.hitArea 名单内的触区（名单缺省 = 无拖拽分发，返回 null）
 * - 只考虑当前 idle/skin 下可见的触区（zoneVisible 门控）
 * - 重叠区按后序胜（Unity UI 射线取最上层 = 后挂子物体）；无命中返回 null
 * 矩形口径与 spineFit.hitAreaFrame 一致：×解析 scale，UGUI y-up 翻 y。
 */
export function resolveZoneAt(hitAreas, dragData, { idleName, skin }, x, y) {
  const whitelist = Array.isArray(dragData?.hitArea) ? dragData.hitArea : null;
  if (!whitelist) return null;
  const zones = new Set(whitelist);
  let zone = null;
  for (const [name, rect] of Object.entries(hitAreas)) {
    if (!zones.has(name)) continue;
    if (!zoneVisible(name, dragData.config, { idleName, skin })) continue;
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
 * 创建交互控制器。meta.dragData / meta.hitAreas 缺失时返回 null（全旁路 = 现状）。
 * model 是已挂载的单骨架 Spine；idleName/skinName 由挂载层按起播态传入。
 * debug(line) 接收触发链痕迹（挂载层接 console）。
 */
export function createSpineInteraction(
  ctx,
  meta,
  model,
  { idleName, skinName, debug = () => {}, onVoice = () => {} },
) {
  const dragData = meta.dragData;
  if (!dragData || !meta.hitAreas || !model.state) return null;
  const actionEnable = dragData.actionEnable ?? [];
  // 状态（不持久化：刷新即复位，游戏 PlayerPrefs 语义未还原）
  const state = {
    idleName,
    normalIdle: "normal",
    inAction: false,
    dragPass: true,
  };
  let skeletonSkin = skinName;
  let clickQueue = null; // list 型点击队列（drag_type_list）
  // 默认骨架皮肤：模板 skeleton_default_skin 缺省时游戏按 "1" 皮肤优先（GetDefaultSkeletonSkin）
  const defaultSkinName = model.skeleton.data.findSkin("1") ? "1" : "default";

  /** 本地坐标下的命中区名（白名单 + 可见性 + 射线口径，见 resolveZoneAt）。 */
  function zoneAt(localX, localY) {
    return resolveZoneAt(
      meta.hitAreas,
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

  function restoreExpression() {
    const expr = ctx._spineExprName;
    if (expr && model.skeleton.data.findAnimation(expr))
      model.state.setAnimation(1, expr, true);
  }

  function playIdle() {
    if (!model.skeleton.data.findAnimation(state.idleName)) {
      debug(`待机 ${state.idleName} 不存在，回落 ${state.normalIdle}`);
      state.idleName = state.normalIdle;
    }
    model.state.setAnimation(0, state.idleName, true);
    restoreExpression();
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
  function playAction(name, entry, resolved, onSettled) {
    if (!model.skeleton.data.findAnimation(name)) {
      debug(`动作不存在:${name}`);
      onSettled?.();
      return;
    }
    // 游戏 doDragAction 的 action_cv/finish_cv：action 事件回调起播（只响一次），finish 回调收尾播
    let actionCvPending = pickFrom(entry?.actionCv, Math.random);
    const finishCv = pickFrom(entry?.finishCv, Math.random);
    const entry0 = model.state.setAnimation(0, name, false);
    state.inAction = true;
    if (ctx._spineExprName) model.state.clearTrack(1);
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

  /** 命中区手势入口（游戏 readyDragAction→startDragAction）。返回是否消费。 */
  function onGesture(zone, isDrag) {
    if (!zone) return false;
    if (state.inAction) return false;
    if (dragData.type === "list") {
      // list 型忽略条目门控（游戏直接 Clone(config_client) 逐项播）
      clickQueue = [...dragData.config];
      state.inAction = true;
      if (ctx._spineExprName) model.state.clearTrack(1);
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

  return {
    /** 本地坐标点击（isDrag=false） */
    tapAt(localX, localY) {
      return onGesture(zoneAt(localX, localY), false);
    },
    /** 本地坐标拖拽（isDrag=true） */
    dragAt(localX, localY) {
      return onGesture(zoneAt(localX, localY), true);
    },
    /** 诊断快照（HUD/控制台排障用） */
    snapshot() {
      return { ...state, skeletonSkin };
    },
  };
}
