// 交互状态首末值提取：每支动作的 AnimationEvent 与开关型/连续型参数的首末值，
// 供还原跨动作交互状态（interaction.json 的 clips 段）。与 motion3.js 消费同一份
// Unity 曲线解码（readStreamedFrames），改动解码须两处联动。

import { readStreamedFrames, roundTo } from "./motion3.js";

export function clipEvents(clip) {
  // AnimationEvent 列表 -> [{time, function, int}]。
  // 游戏交互状态机的载体之一：OnAnimEvent(0) 在动作开头触发（配音/语音钩子），OnFinishAnim(N) 在动作结尾上报状态编号，
  // 游戏控制器据此决定动作结束后回到哪个状态。
  return (clip.m_Events ?? []).map((e) => ({
    time: roundTo(e.time, 3),
    function: e.functionName,
    int: e.intParameter,
  }));
}

function defaultSwitchLike(rng) {
  // moc 默认值贴 0/±1 的参数才可能是开关。
  // 默认值落在量程中间（如氛围球 0.7）说明参数是连续量旋钮：按开关处理会造出"自己要求自己产出"的死锁门控。
  if (!rng) return true;
  const d = rng.default;
  if (d === undefined) return true;
  return Math.min(Math.abs(d), Math.abs(d - 1.0), Math.abs(d + 1.0)) <= 0.02;
}

function allSwitchLike(values) {
  // 图层/道具开关型参数：全部采样值都贴着 0/1/-1。
  // 连续 pose 参数（视线、嘴形等）取值虽也在 [-1,1]，但中间值会落选。
  return values.every(
    (v) => Math.min(Math.abs(v), Math.abs(v - 1.0), Math.abs(v + 1.0)) <= 0.02,
  );
}

function boundarySwitchLike(values, rng) {
  // 带弹性过冲的开关曲线：首末采样贴 0/±1，全程不越出 moc 量程（容差 0.05），且量程宽度 ≤1.25。
  // 量程宽度是反向保险：姿态移动件即便首末值恰好贴 0/±1 也不得入选，否则会被拿去做点击门控。
  if (!rng || rng.max - rng.min > 1.25) return false;
  const v0 = values[0];
  const vN = values[values.length - 1];
  if (Math.min(Math.abs(v0), Math.abs(v0 - 1.0), Math.abs(v0 + 1.0)) > 0.02)
    return false;
  if (Math.min(Math.abs(vN), Math.abs(vN - 1.0), Math.abs(vN + 1.0)) > 0.02)
    return false;
  return values.every((v) => rng.min - 0.05 <= v && v <= rng.max + 0.05);
}

// 每支动作的首/末参数值，供还原跨动作交互状态。返回 { state, carry }：
// state（开关型）：该状态跨动作持续，由此可推出"打开器/分支"的点击门控协议。
// carry（连续型）：凡首/末值非零的连续参数一律落盘，运行时按"结束值即当前状态"跨动作保留。
// ranges 是 moc3 参数量程（pid -> {min,max,default}），供 boundarySwitchLike 识别带过冲的开关曲线。
export function clipBoundaryState(cd, bindings, pathHash, ranges) {
  // 逐绑定收集全部采样值与首/末值
  const series = new Map(); // 绑定序号 -> [(t, v)]
  if (cd.m_StreamedClip.data?.length) {
    for (const frame of readStreamedFrames(cd.m_StreamedClip.data)) {
      if (frame.time < -1e30) continue;
      for (const key of frame.keys) {
        if (!series.has(key.index)) series.set(key.index, []);
        series.get(key.index).push([frame.time, key.value]);
      }
    }
  }
  // constant 段与 convertClip 同一解码：m_IndexArray 死字段，按绑定顺序隐式对位
  const constant = cd.m_ConstantClip.data ?? [];
  const covered = new Set(series.keys());
  const dense = cd.m_DenseClip;
  if (dense.m_CurveCount > 0 && dense.m_SampleArray?.length) {
    for (let i = 0; i < dense.m_CurveCount; i++) covered.add(i);
  }
  let k = 0;
  for (let i = 0; i < bindings.length; i++) {
    if (covered.has(i)) continue;
    if (k < constant.length) {
      if (!series.has(i)) series.set(i, []);
      series.get(i).push([0.0, constant[k]]);
    }
    k += 1;
  }
  if (dense.m_CurveCount > 0 && dense.m_SampleArray?.length) {
    const n = dense.m_CurveCount;
    const samples = dense.m_SampleArray;
    const step = 1.0 / dense.m_SampleRate;
    const frames = Math.floor(samples.length / n);
    for (let i = 0; i < Math.min(n, bindings.length); i++) {
      for (let s = 0; s < frames; s++) {
        if (!series.has(i)) series.set(i, []);
        series.get(i).push([s * step + dense.m_BeginTime, samples[s * n + i]]);
      }
    }
  }

  const state = {};
  const carry = {};
  for (const [i, pts] of series) {
    if (i >= bindings.length) continue;
    const rel = pathHash.get(bindings[i].path);
    if (rel === undefined) continue;
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const values = pts.map(([, v]) => v);
    const pid = rel.split("/").pop();
    const rng = ranges ? ranges.get(pid) : null;
    if (
      defaultSwitchLike(rng) &&
      (allSwitchLike(values) || boundarySwitchLike(values, rng))
    ) {
      // 首末均为 0 也必须记（[0, 0]）——这是有向图的回零边；剔除会让节点学不到"已归零"
      state[pid] = [roundTo(pts[0][1], 4), roundTo(pts[pts.length - 1][1], 4)];
    } else if (
      Math.abs(pts[0][1]) > 1e-4 ||
      Math.abs(pts[pts.length - 1][1]) > 1e-4
    ) {
      // 连续参数只要首/末残留非零就记：收尾动作把它带回 0 的（末=0 首非 0）也必须记
      carry[pid] = [roundTo(pts[0][1], 4), roundTo(pts[pts.length - 1][1], 4)];
    }
  }
  return { state, carry };
}
