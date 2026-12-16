// spine 4.3→4.1 转换全类别差分审计：parseSkel(4.3) vs 转换 JSON 逐字段对账。
// 覆盖：骨骼/槽位/四类约束/皮肤附件/全部时间轴类型（含曲线逐段）。
// 语义规则以官方 4.3 SkeletonBinary 为准；输出分歧清单（按类别计数 + 样本）。
// 用法: node scripts/tests/probe/spine_audit.mjs [皮肤目录 ...]（缺省扫 models/*/*/*.spine.json；
// 产出 0 分歧 = 转换语义与 4.3 解析逐字段一致）
import fs from "node:fs";
import { parseSkel } from "../../../scripts/extract/spine/skel/parse.js";
import { toSpine41Json } from "../../../scripts/extract/spine/skel/json41.js";

const TOL = 1e-3; // round6 时间/值容差
const close = (a, b) => Math.abs(a - b) <= TOL;
const arrClose = (a, b) =>
  a.length === b.length && a.every((v, i) => close(v, b[i]));

const issues = []; // { skin, cat, item, detail }
function flag(skin, cat, item, detail) {
  issues.push({ skin, cat, item, detail });
}

// ---- 骨骼/槽位/约束/皮肤 ----
function auditSkeleton(skin, P, J) {
  if (J.bones.length !== P.bones.length)
    flag(skin, "bones", "count", `${P.bones.length} vs ${J.bones.length}`);
  P.bones.forEach((b, i) => {
    const jb = J.bones[i];
    if (!jb) return;
    if (jb.name !== b.name) flag(skin, "bones", i, `${b.name} vs ${jb.name}`);
    const pp = b.parent == null ? null : P.bones[b.parent]?.name;
    if ((jb.parent ?? null) !== (pp ?? null))
      flag(skin, "bones", b.name, `parent ${pp} vs ${jb.parent}`);
    const expectTransform = b.inherit !== "Normal" ? b.inherit : undefined;
    if ((jb.transform ?? undefined) !== (expectTransform ?? undefined))
      flag(
        skin,
        "bones",
        b.name,
        `inherit ${expectTransform} vs ${jb.transform}`,
      );
    if (!close(jb.length ?? 0, b.length ?? 0))
      flag(skin, "bones", b.name, `length ${b.length} vs ${jb.length}`);
  });
  if (J.slots.length !== P.slots.length)
    flag(skin, "slots", "count", `${P.slots.length} vs ${J.slots.length}`);
  P.slots.forEach((s, i) => {
    const js = J.slots[i];
    if (!js) return;
    if (js.name !== s.name || js.bone !== P.bones[s.bone]?.name)
      flag(skin, "slots", s.name, JSON.stringify(js));
    if (js.blend !== (s.blendMode !== "normal" ? s.blendMode : undefined))
      flag(skin, "slots", s.name, `blend ${s.blendMode} vs ${js.blend}`);
  });

  // 约束：合并序（4.3 时间轴按合并索引引用，order 必须是合并序号）
  const pCons = P.constraints;
  if ((J.ik?.length ?? 0) + (J.transform?.length ?? 0) + (J.path?.length ?? 0) !==
      pCons.filter((c) => c.type !== "physics" && c.type !== "slider").length)
    flag(skin, "constraints", "count", JSON.stringify({
      ik: J.ik?.length, transform: J.transform?.length, path: J.path?.length,
      p: pCons.map((c) => c.type).join(","),
    }));
  pCons.forEach((c, order) => {
    const jc = (J.ik ?? []).find((x) => x.name === c.name) ??
      (J.transform ?? []).find((x) => x.name === c.name) ??
      (J.path ?? []).find((x) => x.name === c.name);
    const dropped = c.type === "physics" || c.type === "slider";
    if (!jc) {
      if (!dropped) flag(skin, "constraints", c.name, `缺失（${c.type}）`);
      return;
    }
    if (jc.order !== order)
      flag(skin, "constraints", c.name, `order ${order} vs ${jc.order}`);
    const boneNames = c.bones.map((bi) => P.bones[bi]?.name);
    if (JSON.stringify(jc.bones) !== JSON.stringify(boneNames))
      flag(skin, "constraints", c.name, `bones ${boneNames} vs ${jc.bones}`);
    const cName = (i) => P.bones[i]?.name;
    if (c.type === "ik") {
      if (jc.target !== cName(c.target))
        flag(skin, "constraints", c.name, `target ${cName(c.target)} vs ${jc.target}`);
      // 4.3：bendDirection 旗标（bit4=0 → +1）；mix 旗标 bit32/bit64；softness bit128
      if ((jc.compress ?? false) !== c.compress)
        flag(skin, "constraints", c.name, `compress ${c.compress} vs ${jc.compress}`);
      if ((jc.stretch ?? false) !== c.stretch)
        flag(skin, "constraints", c.name, `stretch ${c.stretch} vs ${jc.stretch}`);
      const expectMix = c.mix === null ? 1 : c.mix;
      if (!close(jc.mix ?? 1, expectMix))
        flag(skin, "constraints", c.name, `mix ${expectMix} vs ${jc.mix}`);
      const expectSoft = c.softness ?? 0;
      if (!close(jc.softness ?? 0, expectSoft))
        flag(skin, "constraints", c.name, `softness ${expectSoft} vs ${jc.softness}`);
      if (c.scaleYMode != null)
        flag(skin, "constraints", c.name, `scaleYMode=${c.scaleYMode} 丢弃（4.1 无对应）`);
    }
    if (c.type === "path") {
      if (jc.target !== P.slots[c.target]?.name)
        flag(skin, "constraints", c.name, `target slot ${P.slots[c.target]?.name} vs ${jc.target}`);
      for (const [k, v] of [
        ["positionMode", c.positionMode],
        ["spacingMode", c.spacingMode],
        ["rotateMode", c.rotateMode],
      ])
        if (jc[k] !== v) flag(skin, "constraints", c.name, `${k} ${v} vs ${jc[k]}`);
      const mixKeys = ["mixRotate", "mixX", "mixY"];
      mixKeys.forEach((k, ki) => {
        if (!close(jc[k] ?? 0, c[k] ?? 0))
          flag(skin, "constraints", c.name, `${k} ${c[k]} vs ${jc[k]}`);
      });
    }
    if (c.type === "transform") {
      if (jc.target !== cName(c.source))
        flag(skin, "constraints", c.name, `source ${cName(c.source)} vs ${jc.target}`);
      const OFF = ["rotation", "x", "y", "scaleX", "scaleY", "shearY"];
      OFF.forEach((k, ki) => {
        const pv = c.offsets[ki] ?? 0;
        if (!close(jc[k] ?? 0, pv))
          flag(skin, "constraints", c.name, `offsets.${k} ${pv} vs ${jc[k] ?? 0}`);
      });
      // 修复后规则：properties 名单内且旗标置位才写实际值，其余显式 0
      const propIdx = new Set(c.properties.map((p) => p.from));
      const MIX = ["mixRotate", "mixX", "mixY", "mixScaleX", "mixScaleY", "mixShearY"];
      MIX.forEach((k, ki) => {
        const expect = propIdx.has(ki) && c.mixes[ki] !== null ? c.mixes[ki] : 0;
        if (!close(jc[k] ?? 0, expect))
          flag(skin, "constraints", c.name, `${k} ${expect} vs ${jc[k] ?? 0}`);
      });
      if ((jc.local ?? false) !== (c.localSource && c.localTarget))
        flag(skin, "constraints", c.name, `local ${c.localSource}/${c.localTarget} vs ${jc.local}`);
      if ((jc.relative ?? false) !== c.additive)
        flag(skin, "constraints", c.name, `relative ${c.additive} vs ${jc.relative}`);
    }
  });
}

// ---- 皮肤附件 ----
function skinAttachments(P, skinIndex) {
  const out = {}; // slotName -> { placeholder -> att }
  const collect = (skin) => {
    for (const entry of Object.values(skin.attachments ?? {})) {
      const sn = P.slots[entry.slotIndex]?.name;
      if (!sn) continue;
      for (const { placeholder, attachment } of entry.attachments) {
        (out[sn] ??= {})[placeholder] = attachment;
      }
    }
  };
  if (P.defaultSkin && skinIndex === 0) collect(P.defaultSkin);
  const s = P.skins[skinIndex - 1];
  if (s) collect(s);
  return out;
}
// J 的 4 元组权重流 → {counts:[], indices:[], weights:[]}，与解析侧分列数组对账
function parseJWeights(jv) {
  const counts = [], indices = [], weights = [];
  let i = 0;
  while (i < jv.length) {
    const n = jv[i++];
    counts.push(n);
    for (let k = 0; k < n; k++) {
      indices.push(jv[i++]);
      weights.push(jv[i++], jv[i++], jv[i++]);
    }
  }
  return { counts, indices, weights };
}
// 解析侧 bones 数组里的计数（[n, idx, n, idx...] → counts 序列）
const pCounts = (bones) => {
  const counts = [];
  for (let i = 0; i < bones.length; ) counts.push(bones[i]), (i += bones[i] + 1);
  return counts;
};
const pIndices = (bones) => {
  const indices = [];
  for (let i = 0; i < bones.length; ) {
    const n = bones[i++];
    for (let k = 0; k < n; k++) indices.push(bones[i++]);
  }
  return indices;
};
function auditSkins(skin, P, J) {
  const js = Array.isArray(J.skins) ? J.skins : [];
  for (let si = 0; si < js.length; si++) {
    const pAtts = skinAttachments(P, si);
    const jAtts = js[si]?.attachments ?? {};
    for (const [slotName, pMap] of Object.entries(pAtts)) {
      const jMap = jAtts[slotName];
      if (!jMap) { flag(skin, "skins", `${js[si]?.name}/${slotName}`, "转换侧缺槽位"); continue; }
      for (const [ph, pAtt] of Object.entries(pMap)) {
        const jAtt = jMap[ph];
        if (!jAtt) { flag(skin, "skins", `${js[si]?.name}/${slotName}/${ph}`, "转换侧缺附件"); continue; }
        const type = pAtt.type ?? "region";
        if ((jAtt.type ?? "region") !== type)
          flag(skin, "skins", `${slotName}/${ph}`, `type ${type} vs ${jAtt.type}`);
        if (type === "region") {
          for (const [k, pv] of [["x", pAtt.x], ["y", pAtt.y], ["rotation", pAtt.rotation], ["scaleX", pAtt.scaleX], ["scaleY", pAtt.scaleY]]) {
            if (!close(jAtt[k] ?? (k === "rotation" || k.startsWith("scale") ? (k.startsWith("scale") ? 1 : 0) : 0), pv ?? 0))
              flag(skin, "skins", `${slotName}/${ph}.${k}`, `${pv} vs ${jAtt[k]}`);
          }
          if (!close(jAtt.width ?? 0, pAtt.width) || !close(jAtt.height ?? 0, pAtt.height))
            flag(skin, "skins", `${slotName}/${ph}.size`, `${pAtt.width}x${pAtt.height} vs ${jAtt.width}x${jAtt.height}`);
        }
        if (type === "mesh" || type === "linkedmesh") {
          if (jAtt.uvs?.length !== pAtt.uvs?.length)
            flag(skin, "skins", `${slotName}/${ph}.uvs`, `${pAtt.uvs?.length} vs ${jAtt.uvs?.length}`);
          if (jAtt.triangles?.length !== pAtt.triangles?.length)
            flag(skin, "skins", `${slotName}/${ph}.triangles`, `${pAtt.triangles?.length} vs ${jAtt.triangles?.length}`);
          if ((jAtt.hull ?? 0) !== (pAtt.hullLength ?? 0))
            flag(skin, "skins", `${slotName}/${ph}.hull`, `${pAtt.hull} vs ${jAtt.hull}`);
          if (pAtt.vertices?.bones) {
            // 加权：4 元组还原后与解析侧分列数组逐值对账
            const jw = parseJWeights(jAtt.vertices ?? []);
            const pCountsArr = pCounts(pAtt.vertices.bones);
            const pIdx = pIndices(pAtt.vertices.bones);
            if (
              JSON.stringify(jw.counts) !== JSON.stringify(pCountsArr) ||
              JSON.stringify(jw.indices) !== JSON.stringify(pIdx) ||
              !arrClose(jw.weights, pAtt.vertices.vertices)
            )
              flag(skin, "skins", `${slotName}/${ph}.weights`, `流长 ${pAtt.vertices.vertices.length} vs ${jAtt.vertices?.length}`);
          } else {
            const pv = pAtt.vertices?.vertices ?? [], jv = jAtt.vertices ?? [];
            if (!arrClose(pv, jv))
              flag(skin, "skins", `${slotName}/${ph}.vertices`, `流长 ${pv.length} vs ${jv.length}`);
          }
        }
        if (type === "linkedmesh" && (jAtt.parent ?? null) !== (pAtt.parent ?? null))
          flag(skin, "skins", `${slotName}/${ph}.parent`, `${pAtt.parent} vs ${jAtt.parent}`);
      }
    }
  }
}

// ---- 时间轴曲线对账（逐段） ----
function compareCurves(skin, cat, item, pFrames, jFrames) {
  // pFrames: 解析侧（{time, values, next:{time,curve}}）；jFrames: JSON 帧（{time, ...键, curve}）
  for (let i = 0; i < pFrames.length; i++) {
    const pf = pFrames[i];
    const jf = jFrames[i];
    if (!jf) { flag(skin, cat, item, `帧缺失@${i}`); return; }
    if (!close(pf.time, jf.time)) flag(skin, cat, item, `time@${i} ${pf.time} vs ${jf.time}`);
    // 曲线：next 段（最后帧无 next）
    const pCurve = pf.next?.curve;
    const jCurve = jf.curve;
    if (pCurve === undefined || pCurve === undefined) {
      if (jCurve !== undefined) flag(skin, cat, item, `curve@${i} 应缺省 got ${JSON.stringify(jCurve)?.slice(0, 40)}`);
    } else if (pCurve === "stepped") {
      if (jCurve !== "stepped") flag(skin, cat, item, `curve@${i} 应 stepped got ${JSON.stringify(jCurve)?.slice(0, 40)}`);
    } else {
      const expect = pCurve.flatMap((s) => s);
      if (jCurve === undefined || jCurve === "stepped" || !arrClose(expect, jCurve))
        flag(skin, cat, item, `bezier@${i} ${JSON.stringify(expect).slice(0, 60)} vs ${JSON.stringify(jCurve)?.slice(0, 60)}`);
    }
  }
}

// ---- 动画 ----
const BONE_KIND_JSON = {
  rotate: ["rotate", "value", 1],
  translate: ["translate", "x", 2],
  translatex: ["translatex", "value", 1],
  translatey: ["translatey", "value", 1],
  scale: ["scale", "x", 2],
  scalex: ["scalex", "value", 1],
  scaley: ["scaley", "value", 1],
  shear: ["shear", "x", 2],
  shearx: ["shearx", "value", 1],
  sheary: ["sheary", "value", 1],
};
function auditAnimation(skin, P, J, animName, pAnim, jAnim) {
  // 骨骼时间轴
  const jBones = jAnim.bones ?? {};
  const seen = new Set();
  for (const t of pAnim.boneTimelines ?? []) {
    const bn = P.bones[t.slotIndex ?? t.boneIndex]?.name ?? P.bones[t.boneIndex]?.name;
    const kind = BONE_KIND_JSON[t.type];
    if (!kind) { flag(skin, `anim/${animName}`, "bone", `未知类型 ${t.type}`); continue; }
    const key = `${bn}.${kind[0]}`;
    seen.add(key);
    const jTl = jBones[bn]?.[kind[0]];
    if (!jTl) { flag(skin, `anim/${animName}`, key, "转换侧缺轴"); continue; }
    if (jTl.length !== t.frames.length)
      flag(skin, `anim/${animName}`, key, `帧数 ${t.frames.length} vs ${jTl.length}`);
    compareCurves(skin, `anim/${animName}`, key, t.frames, jTl);
    // 值对账（前 2 个值键）
    t.frames.forEach((pf, fi) => {
      const jf = jTl[fi];
      if (!jf) return;
      const vn = kind[0] === "rotate" || kind[2] === 1 ? [kind[1]] : ["x", "y"];
      const pv = t.type === "rotate" ? [pf.values[0]] : pf.values;
      vn.forEach((k, ki) => {
        if (!close(jf[k], pv[ki] ?? 0))
          flag(skin, `anim/${animName}`, `${key}.${k}@${fi}`, `${pv[ki]} vs ${jf[k]}`);
      });
    });
  }
  // 转换侧多出的轴
  for (const bn of Object.keys(jBones))
    for (const kind of Object.keys(jBones[bn]))
      if (!seen.has(`${bn}.${kind}`))
        flag(skin, `anim/${animName}`, `${bn}.${kind}`, "转换侧多轴");
  // 槽位时间轴（attachment 已单独验证过；此处验证 rgba 系 + 曲线）
  const jSlots = jAnim.slots ?? {};
  for (const t of pAnim.slotTimelines ?? []) {
    const sn = P.slots[t.slotIndex]?.name;
    if (t.type === "attachment") {
      const ja = jSlots[sn]?.attachment;
      if (!ja) { flag(skin, `anim/${animName}`, `${sn}.attachment`, "缺轴"); continue; }
      if (ja.length !== t.frames.length) flag(skin, `anim/${animName}`, `${sn}.attachment`, `帧数 ${t.frames.length} vs ${ja.length}`);
      t.frames.forEach((pf, fi) => {
        if (!close(pf.time, ja[fi]?.time) || (pf.name ?? null) !== (ja[fi]?.name ?? null))
          flag(skin, `anim/${animName}`, `${sn}.attachment@${fi}`, `${pf.time}/${pf.name} vs ${ja[fi]?.time}/${ja[fi]?.name}`);
      });
    } else {
      // 转换 JSON 键形：rgba/rgb→color(hex)、alpha→value(数值)、rgba2/rgb2→light+dark(hex)
      const jTl = jSlots[sn]?.[t.type];
      if (!jTl) { flag(skin, `anim/${animName}`, `${sn}.${t.type}`, "缺轴"); continue; }
      if (jTl.length !== t.frames.length)
        flag(skin, `anim/${animName}`, `${sn}.${t.type}`, `帧数 ${t.frames.length} vs ${jTl.length}`);
      compareCurves(skin, `anim/${animName}`, `${sn}.${t.type}`, t.frames, jTl);
      const h = (x) =>
        Math.round(Math.max(0, Math.min(1, x)) * 255)
          .toString(16)
          .padStart(2, "0");
      t.frames.forEach((pf, fi) => {
        const jf = jTl[fi];
        if (!jf) return;
        const v = pf.values;
        let expect, got;
        if (t.type === "rgba") { expect = h(v[0]) + h(v[1]) + h(v[2]) + h(v[3]); got = jf.color; }
        else if (t.type === "rgb") { expect = h(v[0]) + h(v[1]) + h(v[2]); got = jf.color; }
        else if (t.type === "alpha") { expect = v[0]; got = jf.value; }
        else if (t.type === "rgba2") { expect = h(v[0]) + h(v[1]) + h(v[2]) + h(v[3]) + h(v[4]) + h(v[5]) + h(v[6]) + h(v[7]); got = (jf.light ?? "") + (jf.dark ?? ""); }
        else { expect = h(v[0]) + h(v[1]) + h(v[2]) + h(v[3]) + h(v[4]) + h(v[5]); got = (jf.light ?? "") + (jf.dark ?? ""); }
        const bad = t.type === "alpha" ? !close(expect, got ?? NaN) : expect !== got;
        if (bad)
          flag(skin, `anim/${animName}`, `${sn}.${t.type}@${fi}`, `${expect} vs ${got}`);
      });
    }
  }
  // ik
  for (const t of pAnim.ikTimelines ?? []) {
    const cn = P.constraints[t.index]?.name;
    const jTl = jAnim.ik?.[cn];
    if (!jTl) { flag(skin, `anim/${animName}`, `ik/${cn}`, "缺轴"); continue; }
    if (jTl.length !== t.frames.length)
      flag(skin, `anim/${animName}`, `ik/${cn}`, `帧数 ${t.frames.length} vs ${jTl.length}`);
    t.frames.forEach((pf, fi) => {
      const jf = jTl[fi];
      if (!jf) return;
      if (!close(jf.time, pf.time)) flag(skin, `anim/${animName}`, `ik/${cn}.time@${fi}`, `${pf.time} vs ${jf.time}`);
      if (!close(jf.mix ?? 0, pf.mix ?? 0)) flag(skin, `anim/${animName}`, `ik/${cn}.mix@${fi}`, `${pf.mix} vs ${jf.mix}`);
      if (!close(jf.softness ?? 0, pf.softness ?? 0)) flag(skin, `anim/${animName}`, `ik/${cn}.softness@${fi}`, `${pf.softness} vs ${jf.softness}`);
    });
    compareCurves(skin, `anim/${animName}`, `ik/${cn}.curve`, t.frames, jTl);
  }
  // transform：mix 值按 4.3 语义（未映射属性帧值必须= setup 值）
  for (const t of pAnim.transformTimelines ?? []) {
    const cn = P.constraints[t.index]?.name;
    const jTl = jAnim.transform?.[cn];
    if (!jTl) { flag(skin, `anim/${animName}`, `transform/${cn}`, "缺轴"); continue; }
    if (jTl.length !== t.frames.length)
      flag(skin, `anim/${animName}`, `transform/${cn}`, `帧数 ${t.frames.length} vs ${jTl.length}`);
    compareCurves(skin, `anim/${animName}`, `transform/${cn}.curve`, t.frames, jTl);
    // 动画期规则：未映射属性的 mix 必须为 0（4.1 会应用时间轴写的全部 mix）
    const tc = P.constraints.find((x) => x.name === cn);
    if (tc) {
      const propIdx = new Set(tc.properties.map((p) => p.from));
      const MIX = ["mixRotate", "mixX", "mixY", "mixScaleX", "mixScaleY", "mixShearY"];
      MIX.forEach((k, ki) => {
        if (!propIdx.has(ki))
          jTl.forEach((jf, fi) => {
            if ((jf[k] ?? 0) !== 0)
              flag(skin, `anim/${animName}`, `transform/${cn}.${k}@${fi}`, `未映射属性应为 0 got ${jf[k]}`);
          });
      });
    }
  }
  // path
  for (const t of pAnim.pathTimelines ?? []) {
    const cn = P.constraints[t.index]?.name;
    const jTl = jAnim.path?.[cn]?.[t.type];
    if (!jTl) { flag(skin, `anim/${animName}`, `path/${cn}.${t.type}`, "缺轴"); continue; }
    if (jTl.length !== t.frames.length)
      flag(skin, `anim/${animName}`, `path/${cn}.${t.type}`, `帧数 ${t.frames.length} vs ${jTl.length}`);
    compareCurves(skin, `anim/${animName}`, `path/${cn}.${t.type}.curve`, t.frames, jTl);
    if (t.type === "mix") {
      // 3 值帧：pixi-spine 读 mixY 缺省回落 mixX——键缺失即分歧
      jTl.forEach((jf, fi) => {
        if (jf.mixY === undefined)
          flag(skin, `anim/${animName}`, `path/${cn}.mix@${fi}`, "mixY 键缺失（pixi 回落 mixX）");
      });
    }
  }
  // events / drawOrder
  if ((pAnim.events?.length ?? 0) !== Object.keys(jAnim.events ?? {}).length)
    flag(skin, `anim/${animName}`, "events", `${pAnim.events?.length} vs ${Object.keys(jAnim.events ?? {}).length}`);
}

// ---- 主流程 ----
const skins = process.argv.slice(2).length
  ? process.argv.slice(2)
  : fs
      .readdirSync("models", { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .flatMap((e) =>
        fs
          .readdirSync(`models/${e.name}`, { withFileTypes: true })
          .filter((s) => s.isDirectory())
          .map((s) => `models/${e.name}/${s.name}`),
      )
      .filter((d) => fs.existsSync(`${d}/${d.split("/").pop()}.spine.json`));
for (const dir of skins) {
  const name = dir.split("/").pop();
  const skelPath = `${dir}/${name}.skel`;
  if (!fs.existsSync(skelPath)) continue;
  const P = parseSkel(fs.readFileSync(skelPath));
  const J = JSON.parse(fs.readFileSync(`${dir}/${name}.json`, "utf8"));
  const before = issues.length;
  auditSkeleton(name, P, J);
  auditSkins(name, P, J);
  const anims = Array.isArray(J.animations) ? J.animations : Object.entries(J.animations).map(([n, v]) => ({ name: n, ...v }));
  for (const pAnim of P.animations) {
    const jAnim = anims.find((a) => a.name === pAnim.name);
    if (!jAnim) { flag(name, "anim", pAnim.name, "转换侧缺动画"); continue; }
    auditAnimation(name, P, J, pAnim.name, pAnim, jAnim);
  }
  const mine = issues.slice(before);
  const byCat = {};
  for (const i2 of mine) byCat[i2.cat] = (byCat[i2.cat] ?? 0) + 1;
  console.log(`${name}: 分歧 ${mine.length}`, JSON.stringify(byCat));
}
console.log("\n==== 分歧明细（每类最多 6 条） ====");
const byCatAll = {};
for (const i2 of issues) (byCatAll[i2.skin + "|" + i2.cat] ??= []).push(i2);
for (const [k, list] of Object.entries(byCatAll)) {
  console.log(`\n[${k}] ×${list.length}`);
  for (const i2 of list.slice(0, 6)) console.log(`  ${i2.item}: ${i2.detail}`);
}
console.log(`\n总分歧: ${issues.length}`);
