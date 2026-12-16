// spine（ani）取景与触区几何：预制体 RectTransform 的 hitArea 触区矩形（游戏拖拽路由的
// 命中区）与骨架动画的转场镜头安全区。只依赖 typetree 对象与 parseSkel 解析树，
// 供 bake.js 在元数据落盘时消费。

/** RectTransform -> 矩形（UGUI y-up，中心点 + 尺寸）。anchoredPosition 是锚框参考点
 * 位移；按 pivot 还原矩形中心（锚框/轴心缺省按中心处理）。 */
export function rectFromRt(rt) {
  const size = rt.m_SizeDelta;
  const pos = rt.m_AnchoredPosition;
  const pivot = rt.m_Pivot ?? { x: 0.5, y: 0.5 };
  return {
    cx: pos.x + (0.5 - pivot.x) * size.x,
    cy: pos.y + (0.5 - pivot.y) * size.y,
    width: size.x,
    height: size.y,
  };
}

/** 根容器的 hitArea 触区容器（GameObject 名 hitArea 的直接子节点）：返回
 * { rt, nameByGo, rtByGo, goByTransform } 或 null。根 = prefabItem 容器所属 GameObject。 */
export function resolveHitAreaContainer(mainBundle) {
  let rootPid = null;
  for (const info of mainBundle.byClass("MonoBehaviour")) {
    const tree = mainBundle.readTypetree(info);
    if (Array.isArray(tree.prefabItem) && tree.prefabItem.length) {
      rootPid = String(tree.m_GameObject?.m_PathID);
      break;
    }
  }
  if (!rootPid) return null;
  const nameByGo = new Map();
  const rtByGo = new Map();
  const goByTransform = new Map();
  for (const info of mainBundle.byClass("GameObject")) {
    nameByGo.set(String(info.pathID), mainBundle.readTypetree(info).m_Name);
  }
  for (const info of mainBundle.byClass("RectTransform")) {
    const tree = mainBundle.readTypetree(info);
    const go = String(tree.m_GameObject?.m_PathID);
    goByTransform.set(String(info.pathID), go);
    rtByGo.set(go, tree);
  }
  const rootRt = rtByGo.get(rootPid);
  if (!rootRt) return null;
  for (const child of rootRt.m_Children ?? []) {
    const go = goByTransform.get(String(child.m_PathID));
    if (nameByGo.get(go) !== "hitArea") continue;
    const rt = rtByGo.get(go);
    if (!rt) continue;
    return { rt, nameByGo, rtByGo, goByTransform };
  }
  return null;
}

/** 根容器的 hitArea 触区容器矩形 -> 内容取景区。游戏作者在预制体里手写的展示区域，
 * 查看器按它取景；无 hitArea 子节点（纯展示预制体）返回 null。 */
export function resolveHitAreaRect(mainBundle) {
  const hitArea = resolveHitAreaContainer(mainBundle);
  return hitArea ? rectFromRt(hitArea.rt) : null;
}

/** hitArea 触区容器下全部命名子触区矩形（游戏拖拽路由的命中区：MainSpinePainting
 * 给 hitArea/<名> 子物体挂 EventTriggerListener，按名路由 ship_drag_datas 的 hit 字段）。
 * 子矩形中心 = 容器中心 + 子锚位（锚框按中心处理，与单矩形口径一致）。
 * 返回 { [名]: {cx, cy, width, height} }，容器缺位或无子节点返回 null。 */
export function resolveHitAreaRects(mainBundle) {
  const hitArea = resolveHitAreaContainer(mainBundle);
  if (!hitArea) return null;
  const containerRect = rectFromRt(hitArea.rt);
  const rects = [];
  for (const child of hitArea.rt.m_Children ?? []) {
    const go = hitArea.goByTransform.get(String(child.m_PathID));
    const name = hitArea.nameByGo.get(go);
    const rt = hitArea.rtByGo.get(go);
    if (!name || !rt) continue;
    const rect = rectFromRt(rt);
    rects.push({
      name,
      cx: containerRect.cx + rect.cx,
      cy: containerRect.cy + rect.cy,
      width: rect.width,
      height: rect.height,
    });
  }
  return rects.length ? rects : null;
}

/** 转场镜头安全区：主画面四边形（最大附件，经其骨骼祖先链 setup 变换 + 链上动画
 * 缩放/平移）在各动画全程的时间交集矩形——视口 contain 贴合此矩形即保证整段动画
 * 主画面恒覆盖（镜头骨推拉平移不露边）。按动画名归档，坐标为挂载本地 px（×解析
 * scale，y-down）。pixi-spine 的 yDown 只在根骨骼取负 scaleY。 */
export function cameraCoverRects(parsed, warn = console.warn) {
  // 主画面槽位 = 附件面积最大者（region/mesh 的 width×height）
  let best = null;
  const skinsFor = [parsed.defaultSkin, ...parsed.skins].filter(Boolean);
  for (const skin of skinsFor) {
    for (const key of Object.keys(skin.attachments)) {
      const entry = skin.attachments[key];
      for (const { attachment: att } of entry.attachments) {
        const area = (att.width ?? 0) * (att.height ?? 0);
        if (!best || area > best.area)
          best = { area, slot: entry.slotIndex, att };
      }
    }
  }
  if (!best) return null;
  // 骨骼 parent 在 4.3 模型里是索引
  const chain = [];
  let bi = parsed.slots[best.slot]?.bone ?? -1;
  while (bi >= 0) {
    chain.unshift(bi);
    bi = parsed.bones[bi].parent ?? -1;
  }
  if (!chain.length) return null;

  // 时间轴帧展平（帧间 next 携带下一帧数据）
  const flatFrames = (frames) =>
    frames.flatMap((f) =>
      f.next
        ? [
            { time: f.time, values: f.values },
            { time: f.next.time, values: f.next.values },
          ]
        : [{ time: f.time, values: f.values }],
    );

  // 链上各骨骼对链上动画时间轴的引用（name -> {scale, translate}），无动画的骨骼缺省
  const animTls = new Map();
  for (const anim of parsed.animations) {
    const tls = { scale: [], translate: [], times: new Set() };
    for (const tl of anim.boneTimelines) {
      if (tl.type !== "scale" && tl.type !== "translate") continue;
      if (!chain.includes(tl.boneIndex)) continue;
      const boneName = parsed.bones[tl.boneIndex].name;
      const frames = flatFrames(tl.frames);
      tls[tl.type].push({ bone: boneName, frames });
      for (const f of frames) tls.times.add(f.time);
    }
    animTls.set(anim.name, tls);
  }

  // setup 仿射累积：M = Π translate(b.x,b.y)·rotate(b.rotation)·scale(b.scaleX, b.scaleY×(根骨骼 -1))
  // 返回 {a,b,c,d,tx,ty}（x' = a·x + c·y + tx, y' = b·x + d·y + ty）
  const compose = (M, bone, sxMul, syMul) => {
    const rad = (bone.rotation * Math.PI) / 180;
    const cos = Math.cos(rad),
      sin = Math.sin(rad);
    const sx = bone.scaleX * sxMul,
      sy = bone.scaleY * syMul;
    const a = sx * cos,
      b = sx * sin,
      c = -sy * sin,
      d = sy * cos;
    return {
      a: M.a * a + M.c * b,
      b: M.b * a + M.d * b,
      c: M.a * c + M.c * d,
      d: M.b * c + M.d * d,
      tx: M.a * bone.x + M.c * bone.y + M.tx,
      ty: M.b * bone.x + M.d * bone.y + M.ty,
    };
  };
  const IDENT = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
  // 附件四边形四角（槽位骨骼局部系）
  const att = best.att;
  const hw = ((att.width ?? 0) * (att.scaleX ?? 1)) / 2;
  const hh = ((att.height ?? 0) * (att.scaleY ?? 1)) / 2;
  const rad = ((att.rotation ?? 0) * Math.PI) / 180;
  const quad = [
    [
      att.x - hw * Math.cos(rad) + hh * Math.sin(rad),
      att.y - hw * Math.sin(rad) - hh * Math.cos(rad),
    ],
    [
      att.x + hw * Math.cos(rad) + hh * Math.sin(rad),
      att.y + hw * Math.sin(rad) - hh * Math.cos(rad),
    ],
    [
      att.x + hw * Math.cos(rad) - hh * Math.sin(rad),
      att.y + hw * Math.sin(rad) + hh * Math.cos(rad),
    ],
    [
      att.x - hw * Math.cos(rad) - hh * Math.sin(rad),
      att.y - hw * Math.sin(rad) + hh * Math.cos(rad),
    ],
  ];
  const localToWorld = (M, pt) => ({
    x: M.a * pt[0] + M.c * pt[1] + M.tx,
    y: M.b * pt[0] + M.d * pt[1] + M.ty,
  });
  const rectOf = (corners) => {
    const xs = corners.map((p) => p.x),
      ys = corners.map((p) => p.y);
    return {
      x: Math.min(...xs),
      y: Math.min(...ys),
      w: Math.max(...xs) - Math.min(...xs),
      h: Math.max(...ys) - Math.min(...ys),
    };
  };

  const S = 0.01; // 解析 scale，与挂载层一致
  const covers = {};
  for (const anim of parsed.animations) {
    const tls = animTls.get(anim.name);
    const times = [...tls.times].sort((a, b) => a - b);
    let inter = null;
    const sample = (t) => {
      // 链上动画增量：scale 乘局部缩放，translate 加局部位置（帧值为 setup 的偏移）
      let M = IDENT;
      chain.forEach((bi, i) => {
        const bone = { ...parsed.bones[bi] };
        const boneName = parsed.bones[bi].name;
        const sTl = tls.scale.find((s) => s.bone === boneName);
        const tTl = tls.translate.find((s) => s.bone === boneName);
        if (sTl) {
          bone.scaleX *= sampleAt(sTl.frames, t, 0);
          bone.scaleY *= sampleAt(sTl.frames, t, 1);
        }
        if (tTl) {
          bone.x += sampleAt(tTl.frames, t, 0);
          bone.y += sampleAt(tTl.frames, t, 1);
        }
        M = compose(M, bone, 1, i === 0 ? -1 : 1);
      });
      return rectOf(quad.map((p) => localToWorld(M, p)));
    };
    // 采样点 = 时间轴帧时间（角点位置分段线性，极值必在端点）
    for (const t of times.length ? times : [0]) {
      const r = sample(t);
      if (!r) continue;
      const scaled = { x: r.x * S, y: r.y * S, w: r.w * S, h: r.h * S };
      if (!inter) inter = { ...scaled };
      else {
        const l = Math.max(inter.x, scaled.x),
          t2 = Math.max(inter.y, scaled.y);
        const r2 = Math.min(inter.x + inter.w, scaled.x + scaled.w);
        const b2 = Math.min(inter.y + inter.h, scaled.y + scaled.h);
        inter = { x: l, y: t2, w: r2 - l, h: b2 - t2 };
      }
    }
    if (inter && inter.w > 0 && inter.h > 0) covers[anim.name] = inter;
  }
  return Object.keys(covers).length ? covers : null;
}

function sampleAt(frames, t, idx) {
  const val = (f) => f.values?.[idx] ?? 0;
  if (t <= frames[0].time) return val(frames[0]);
  for (let i = 0; i < frames.length - 1; i++) {
    const a = frames[i],
      b = frames[i + 1];
    if (t >= a.time && t <= b.time) {
      const k = (t - a.time) / (b.time - a.time || 1);
      return val(a) + (val(b) - val(a)) * k;
    }
  }
  return val(frames[frames.length - 1]);
}
