// spine 4.1 JSON 转换：parseSkel 的解析树 -> spine 4.1 JSON 文档（@pixi-spine/runtime-4.1 加载）。
// 4.2+ 独有特性按降级策略处理（physics/slider 约束与时间轴、inherit 时间轴、drawOrder
// 文件夹时间轴、clamp 变换约束），触发即经 warn 上报，不静默丢弃。
// 解析树结构见 parse.js；describeSkel 是探针用的特性盘点。

// 颜色 int(RGBA 各 8 位) -> "rrggbbaa"（时间轴用无 # 口径；前缀为 false 时输出 #，槽位/附件用）
function rgbaHex(v, hasAlpha = true, prefix = false) {
  const r = (v >>> 24) & 0xff;
  const g = (v >>> 16) & 0xff;
  const b = (v >>> 8) & 0xff;
  const a = v & 0xff;
  const hex = (n) => n.toString(16).padStart(2, "0");
  let s = hex(r) + hex(g) + hex(b);
  if (hasAlpha) s += hex(a);
  return (prefix ? "#" : "") + s;
}

// 帧曲线 -> JSON curve 字段：stepped 字符串 / 按值拼接的平铺控制点数组 / 线性省略
function jsonCurve(frame) {
  const cur = frame.next?.curve ?? frame.curve;
  if (cur === undefined) return undefined;
  if (cur === "stepped") return "stepped";
  const flat = [];
  for (const seg of cur) flat.push(seg[0], seg[1], seg[2], seg[3]);
  return flat;
}

// 单/双值时间轴帧 -> JSON 帧数组（值名按时间轴类型给：angle/x+y 等）
function jsonFrames(frames, valueNames) {
  const out = [];
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const obj = { time: round6(f.time) };
    if (valueNames.length === 1) obj[valueNames[0]] = round6(f.values[0]);
    else
      valueNames.forEach((k, i2) => (obj[k] = round6(f.values[i2])));
    const curve = jsonCurve(f);
    if (curve !== undefined) obj.curve = curve;
    out.push(obj);
  }
  return out;
}

// 加权顶点 -> 官方 spine JSON 4 元组（[count, boneIdx, x, y, weight, ...]）；二进制权重是每骨 3 float
function weightedJson(bones, verts) {
  const out = [];
  let vi = 0;
  for (let i = 0; i < bones.length; ) {
    const bn = bones[i];
    out.push(bn);
    i++;
    for (let k = 0; k < bn; k++) {
      out.push(bones[i++]);
      out.push(round6(verts[vi++]));
      out.push(round6(verts[vi++]));
      out.push(round6(verts[vi++]));
    }
  }
  return out;
}

function round6(v) {
  return Math.round(v * 1e6) / 1e6;
}

export function toSpine41Json(model, warn = () => {}) {
  const slotNames = model.slots.map((s) => s.name);
  const boneNames = model.bones.map((b) => b.name);
  const root = {};

  root.skeleton = {
    hash: model.hash,
    spine: "4.1.23",
    x: round6(model.x),
    y: round6(model.y),
    width: round6(model.width),
    height: round6(model.height),
  };
  if (model.nonessential && model.fps) root.skeleton.fps = model.fps;
  if (model.nonessential && model.imagesPath)
    root.skeleton.images = model.imagesPath;

  root.bones = model.bones.map((b, i) => {
    const o = { name: b.name };
    if (b.parent !== null) o.parent = boneNames[b.parent];
    if (b.rotation) o.rotation = round6(b.rotation);
    if (b.x) o.x = round6(b.x);
    if (b.y) o.y = round6(b.y);
    if (b.scaleX !== 1) o.scaleX = round6(b.scaleX);
    if (b.scaleY !== 1) o.scaleY = round6(b.scaleY);
    if (b.shearX) o.shearX = round6(b.shearX);
    if (b.shearY) o.shearY = round6(b.shearY);
    if (b.length) o.length = round6(b.length);
    if (b.inherit !== "Normal") o.transform = b.inherit;
    if (b.skinRequired) o.skin = true;
    if (b.color !== undefined) o.color = rgbaHex(b.color);
    return o;
  });

  root.slots = model.slots.map((s) => {
    const o = { name: s.name, bone: boneNames[s.bone] };
    if (s.color !== -1 && s.color !== undefined) o.color = rgbaHex(s.color);
    if (s.darkColor !== -1) o.dark = rgbaHex(s.darkColor, false);
    if (s.attachment) o.attachment = s.attachment;
    if (s.blendMode !== "normal") o.blend = s.blendMode;
    return o;
  });

  const ikConstraints = [];
  const transformConstraints = [];
  const pathConstraints = [];
  model.constraints.forEach((c, i) => {
    if (c.type === "ik") {
      const o = {
        name: c.name,
        order: i,
        bones: c.bones.map((bi) => boneNames[bi]),
        target: boneNames[c.target],
      };
      if (c.skinRequired) o.skin = true;
      if (!c.bendPositive) o.bendPositive = false;
      if (c.compress) o.compress = true;
      if (c.stretch) o.stretch = true;
      o.mix = c.mix ?? 1;
      if (c.softness) o.softness = round6(c.softness);
      ikConstraints.push(o);
    } else if (c.type === "path") {
      const o = {
        name: c.name,
        order: i,
        bones: c.bones.map((bi) => boneNames[bi]),
        target: slotNames[c.target],
        positionMode: c.positionMode,
        spacingMode: c.spacingMode,
        rotateMode: c.rotateMode,
      };
      if (c.skinRequired) o.skin = true;
      if (c.offsetRotation) o.rotation = round6(c.offsetRotation);
      if (c.position) o.position = round6(c.position);
      if (c.spacing) o.spacing = round6(c.spacing);
      o.mixRotate = round6(c.mixRotate);
      o.mixX = round6(c.mixX);
      o.mixY = round6(c.mixY);
      pathConstraints.push(o);
    } else if (c.type === "transform") {
      const o = {
        name: c.name,
        order: i,
        bones: c.bones.map((bi) => boneNames[bi]),
        target: boneNames[c.source],
      };
      if (c.skinRequired) o.skin = true;
      // 4.3 属性映射 -> 4.1 offsets/mixes：仅支持每个 from 属性线性映射到同名 to 属性的标准形；
      // max 只在 clamp 开启时生效，clamp 关闭时忽略
      const isStandard =
        !c.clamp &&
        c.properties.every(
          (p) =>
            p.to.length === 1 &&
            p.to[0].type === p.from &&
            p.to[0].offset === 0 &&
            p.to[0].scale === 1 &&
            p.fromOffset === 0,
        );
      if (!isStandard)
        warn(`${c.name}: 变换约束含非标准属性映射/钳制，降级为标准形`);
      const MIX_KEYS = [
        "mixRotate",
        "mixX",
        "mixY",
        "mixScaleX",
        "mixScaleY",
        "mixShearY",
      ];
      const OFF_KEYS = ["rotation", "x", "y", "scaleX", "scaleY", "shearY"];
      if (c.localSource && c.localTarget) o.local = true;
      if (c.additive) o.relative = true;
      if (c.clamp) warn(`${c.name}: clamp 在 4.1 无对应语义，忽略`);
      c.offsets.forEach((v, k) => {
        if (v) o[OFF_KEYS[k]] = round6(v);
      });
      // 4.3 mix 旗标未置位 = mix 0（该属性不生效），且只有 properties 名单内的属性参与；
      // 4.1 JSON 的 mix 缺省值是 1（完全生效），故未生效项必须显式写 0——yunlong_2 实测
      // 照缺省落 1 会让只做位置跟随的约束（yj）强行旋转跟随，眼镜等附件被拧到错误位置
      const propIdx = new Set(c.properties.map((p) => p.from));
      c.mixes.forEach((v, k) => {
        o[MIX_KEYS[k]] = propIdx.has(k) && v !== null ? round6(v) : 0;
      });
      transformConstraints.push(o);
    } else {
      warn(`约束 ${c.name}（${c.type}）为 4.2+ 特性，4.1 无对应物，已丢弃`);
    }
  });
  if (ikConstraints.length) root.ik = ikConstraints;
  if (transformConstraints.length) root.transform = transformConstraints;
  if (pathConstraints.length) root.path = pathConstraints;

  // skins：附件表按槽位名 -> 占位名 -> 附件 JSON
  const seqJson = (a) => ({
    count: a.sequence.count,
    start: a.sequence.start,
    digits: a.sequence.digits,
    setup: a.sequence.setupIndex,
  });
  const attachmentJson = (a, placeholder) => {
    const o = {};
    if (a.name !== placeholder) o.name = a.name;
    if (a.type === "region") {
      o.type = "region";
      if (a.path !== a.name) o.path = a.path;
      if (a.color !== -1) o.color = rgbaHex(a.color);
      if (a.rotation) o.rotation = round6(a.rotation);
      o.x = round6(a.x);
      o.y = round6(a.y);
      o.scaleX = round6(a.scaleX);
      o.scaleY = round6(a.scaleY);
      o.width = round6(a.width);
      o.height = round6(a.height);
      if (a.sequence) o.sequence = seqJson(a);
      return o;
    }
    if (a.type === "mesh") {
      o.type = "mesh";
      if (a.path !== a.name) o.path = a.path;
      if (a.color !== -1) o.color = rgbaHex(a.color);
      o.uvs = a.uvs.map(round6);
      o.triangles = a.triangles;
      o.hull = a.hullLength;
      o.vertexCount = a.vertices.vertexCount;
      if (a.vertices.bones) {
        o.bones = a.vertices.bones;
        o.vertices = weightedJson(a.vertices.bones, a.vertices.vertices);
      } else {
        o.vertices = a.vertices.vertices.map(round6);
      }
      if (a.edges) o.edges = a.edges;
      if (a.width) o.width = round6(a.width);
      if (a.height) o.height = round6(a.height);
      if (a.sequence) o.sequence = seqJson(a);
      return o;
    }
    if (a.type === "linkedmesh") {
      o.type = "linkedmesh";
      if (a.path !== a.name) o.path = a.path;
      if (a.color !== -1) o.color = rgbaHex(a.color);
      o.parent = a.source;
      const srcSkin =
        a.sourceSkinIndex === 0 && model.defaultSkin
          ? "default"
          : model.skins[a.sourceSkinIndex - 1]?.name;
      if (a.sourceSkinIndex > 0 && srcSkin) o.skin = srcSkin;
      // timelines 键 = 是否继承源网格的变形时间轴（默认 true，省略）
      if (!a.inheritTimelines) o.timelines = false;
      if (a.width) o.width = round6(a.width);
      if (a.height) o.height = round6(a.height);
      if (a.sequence) o.sequence = seqJson(a);
      return o;
    }
    if (a.type === "path") {
      o.type = "path";
      if (a.closed) o.closed = true;
      if (a.constantSpeed) o.constantSpeed = true;
      o.vertexCount = a.vertices.vertexCount;
      o.vertices = a.vertices.vertices.map(round6);
      if (a.vertices.bones) {
        o.bones = a.vertices.bones;
        o.vertices = weightedJson(a.vertices.bones, a.vertices.vertices);
      }
      o.lengths = a.lengths.map(round6);
      if (a.color) o.color = rgbaHex(a.color);
      return o;
    }
    if (a.type === "point") {
      o.type = "point";
      o.rotation = round6(a.rotation);
      o.x = round6(a.x);
      o.y = round6(a.y);
      if (a.color) o.color = rgbaHex(a.color);
      return o;
    }
    if (a.type === "clipping") {
      o.type = "clipping";
      o.end = slotNames[a.endSlotIndex];
      o.vertexCount = a.vertices.vertexCount;
      o.vertices = a.vertices.vertices.map(round6);
      if (a.vertices.bones) {
        o.bones = a.vertices.bones;
        o.vertices = weightedJson(a.vertices.bones, a.vertices.vertices);
      }
      if (a.convex) o.convex = true;
      if (a.color) o.color = rgbaHex(a.color);
      return o;
    }
    if (a.type === "boundingbox") {
      o.type = "boundingbox";
      o.vertexCount = a.vertices.vertexCount;
      o.vertices = a.vertices.vertices.map(round6);
      if (a.vertices.bones) {
        o.bones = a.vertices.bones;
        o.vertices = weightedJson(a.vertices.bones, a.vertices.vertices);
      }
      if (a.color) o.color = rgbaHex(a.color);
      return o;
    }
    warn(`未知附件类型 ${a.type}（${a.name}）`);
    return null;
  };

  const skinJson = (skin, isDefault) => {
    const o = { name: skin.name };
    const boneNamesList = skin.bones.map((bi) => boneNames[bi]);
    if (boneNamesList.length) o.bones = boneNamesList;
    const cNames = { ik: [], transform: [], path: [] };
    skin.constraints.forEach((ci) => {
      const c = model.constraints[ci];
      if (c && cNames[c.type]) cNames[c.type].push(c.name);
    });
    if (cNames.ik.length) o.ik = cNames.ik;
    if (cNames.transform.length) o.transform = cNames.transform;
    if (cNames.path.length) o.path = cNames.path;
    const attachments = {};
    for (const slotIndex of Object.keys(skin.attachments)) {
      const entry = skin.attachments[slotIndex];
      const slotName = slotNames[entry.slotIndex];
      const perSlot = {};
      for (const { placeholder, attachment } of entry.attachments) {
        const j = attachmentJson(attachment, placeholder);
        if (j) perSlot[placeholder] = j;
      }
      attachments[slotName] = perSlot;
    }
    o.attachments = attachments;
    return o;
  };
  const skinsJson = [];
  if (model.defaultSkin) skinsJson.push(skinJson(model.defaultSkin, true));
  for (const s of model.skins) skinsJson.push(skinJson(s, false));
  root.skins = skinsJson;

  if (model.events.length) {
    // 官方 4.1 JSON：events 是事件名为键的对象（无 name 字段）
    root.events = {};
    for (const e of model.events) {
      const o = {};
      if (e.int) o.int = e.int;
      if (e.float) o.float = e.float;
      if (e.string) o.string = e.string;
      if (e.audioPath) {
        o.audio = e.audioPath;
        o.volume = e.volume ?? 1;
        o.balance = e.balance ?? 0;
      }
      root.events[e.name] = o;
    }
  }

  // animations
  const animsOut = {};
  const VALUE_NAMES = {
    rotate: ["value"],
    translate: ["x", "y"],
    translatex: ["value"],
    translatey: ["value"],
    scale: ["x", "y"],
    scalex: ["value"],
    scaley: ["value"],
    shear: ["x", "y"],
    shearx: ["value"],
    sheary: ["value"],
    position: ["value"],
    spacing: ["value"],
    mix: ["mixRotate", "mixX", "mixY"],
  };
  for (const anim of model.animations) {
    const o = {};
    // 骨骼时间轴按骨名分组
    const bones = {};
    for (const t of anim.boneTimelines) {
      if (t.type === "inherit") {
        warn(
          `${anim.name}: inherit 时间轴在 4.1 无对应物，丢弃（骨骼 ${boneNames[t.boneIndex]}）`,
        );
        continue;
      }
      const boneName = boneNames[t.boneIndex];
      (bones[boneName] ??= {})[t.type] = jsonFrames(
        t.frames,
        VALUE_NAMES[t.type],
      );
    }
    if (Object.keys(bones).length) o.bones = bones;
    // 槽位时间轴按槽名分组：颜色分量走官方 4.1 的十六进制串口径（light/dark 键）
    const slots2 = {};
    const hexOf = (vals) =>
      vals
        .map((v) =>
          Math.round(v * 255)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("");
    for (const t of anim.slotTimelines) {
      const slotName = slotNames[t.slotIndex];
      const group = (slots2[slotName] ??= {});
      if (t.type === "attachment") {
        group.attachment = t.frames.map((f) => ({
          time: round6(f.time),
          name: f.name ?? null,
        }));
      } else {
        const out = [];
        for (const f of t.frames) {
          const obj = { time: round6(f.time) };
          const v = f.values;
          if (t.type === "rgba") obj.color = hexOf(v);
          else if (t.type === "rgb") obj.color = hexOf(v);
          else if (t.type === "alpha") obj.value = round6(v[0]);
          else if (t.type === "rgba2") {
            obj.light = hexOf(v.slice(0, 4));
            obj.dark = hexOf(v.slice(4));
          } else {
            obj.light = hexOf(v.slice(0, 3));
            obj.dark = hexOf(v.slice(3));
          }
          const curve = f.next?.curve;
          if (curve !== undefined)
            obj.curve =
              curve === "stepped" ? "stepped" : curve.flatMap((s) => s);
          out.push(obj);
        }
        group[t.type] = out;
      }
    }
    if (Object.keys(slots2).length) o.slots = slots2;
    // 约束时间轴
    const ik = {};
    for (const t of anim.ikTimelines) {
      const cname = model.constraints[t.index]?.name ?? `ik${t.index}`;
      ik[cname] = t.frames.map((f, i) => {
        const obj = {
          time: round6(f.time),
          mix: round6(f.mix ?? 0),
          softness: round6(f.softness ?? 0),
        };
        if (!f.bendPositive) obj.bendPositive = false;
        if (f.compress) obj.compress = true;
        if (f.stretch) obj.stretch = true;
        const curve = f.next?.curve;
        if (curve !== undefined)
          obj.curve = curve === "stepped" ? "stepped" : curve.flatMap((s) => s);
        return obj;
      });
    }
    if (Object.keys(ik).length) o.ik = ik;
    const transform2 = {};
    for (const t of anim.transformTimelines) {
      const cname = model.constraints[t.index]?.name ?? `transform${t.index}`;
      const MIX_KEYS = [
        "mixRotate",
        "mixX",
        "mixY",
        "mixScaleX",
        "mixScaleY",
        "mixShearY",
      ];
      // 4.3 只应用约束 properties 名单内的属性，未映射属性的流值是死数据；4.1 会应用
      // 时间轴写的全部 mix——未映射属性必须钉在 setup 值（0），否则动画期会强行生效
      const c = model.constraints[t.index];
      const propIdx = new Set(c?.properties?.map((p) => p.from) ?? [0, 1, 2, 3, 4, 5]);
      transform2[cname] = t.frames.map((f) => {
        const obj = { time: round6(f.time) };
        MIX_KEYS.forEach((k, i2) =>
          (obj[k] = propIdx.has(i2) ? round6(f.values[i2]) : 0),
        );
        const curve = f.next?.curve;
        if (curve !== undefined)
          obj.curve = curve === "stepped" ? "stepped" : curve.flatMap((s) => s);
        return obj;
      });
    }
    if (Object.keys(transform2).length) o.transform = transform2;
    const path2 = {};
    for (const t of anim.pathTimelines) {
      const cname = model.constraints[t.index]?.name ?? `path${t.index}`;
      (path2[cname] ??= {})[t.type] = jsonFrames(t.frames, VALUE_NAMES[t.type]);
    }
    if (Object.keys(path2).length) o.path = path2;
    if (anim.physicsTimelines.length || anim.sliderTimelines.length) {
      warn(
        `${anim.name}: physics/slider 时间轴为 4.2+ 特性，4.1 无对应物，丢弃`,
      );
    }
    // 附件时间轴（deform/sequence）按皮肤名 -> 槽名 -> 附件名分组
    const attachments = {};
    for (const t of anim.attachmentTimelines) {
      const skinName =
        t.skinIndex === 0 && model.defaultSkin
          ? "default"
          : model.skins[t.skinIndex - 1]?.name;
      if (!skinName) continue;
      const slotName = slotNames[t.slotIndex];
      const per = ((attachments[skinName] ??= {})[slotName] ??= {});
      const tgt = (per[t.attachmentName] ??= {});
      if (t.type === "deform") {
        // 官方 4.1 JSON：vertices 只存跨度值，start>0 时以 offset 键给出
        const out = [];
        for (const f of t.frames) {
          const obj = { time: round6(f.time) };
          if (!f.deform.full) {
            obj.vertices = f.deform.values.map(round6);
            if (f.deform.start) obj.offset = f.deform.start;
          }
          const curve = f.next?.curve;
          if (curve !== undefined)
            obj.curve =
              curve === "stepped" ? "stepped" : curve.flatMap((s) => s);
          out.push(obj);
        }
        tgt.deform = out;
      } else {
        // SequenceMode 枚举名：hold/once/loop/pingpong
        const MODE_NAMES = ["hold", "once", "loop", "pingpong"];
        tgt.sequence = t.frames.map((f) => ({
          time: round6(f.time),
          index: f.index,
          mode: MODE_NAMES[f.mode] ?? "hold",
          delay: round6(f.delay ?? 0),
        }));
      }
    }
    if (Object.keys(attachments).length) o.attachments = attachments;
    if (anim.drawOrderFolders.length) {
      warn(
        `${anim.name}: drawOrder 文件夹时间轴为 4.3 独有，4.1 无法表达，丢弃（${anim.drawOrderFolders.length} 段）`,
      );
    }
    if (anim.drawOrder.length) {
      o.drawOrder = anim.drawOrder.map((f) => {
        const offsets = f.changes.map(([slotIndex, offset]) => ({
          slot: slotNames[slotIndex],
          offset,
        }));
        return { time: round6(f.time), offsets };
      });
    }
    if (anim.events.length) {
      o.events = anim.events.map((f) => {
        const e = model.events[f.eventIndex] ?? {};
        const obj = {
          name: e.name ?? `event${f.eventIndex}`,
          time: round6(f.time),
        };
        if (f.int) obj.int = f.int;
        if (f.float) obj.float = round6(f.float);
        if (f.string) obj.string = f.string;
        if (e.audioPath) {
          if (f.volume) obj.volume = f.volume;
          if (f.balance) obj.balance = f.balance;
        }
        return obj;
      });
    }
    animsOut[anim.name] = o;
  }
  root.animations = animsOut;
  return root;
}

function findAttachment(model, skinIndex, slotIndex, attachmentName) {
  const skin =
    skinIndex === 0 && model.defaultSkin
      ? model.defaultSkin
      : model.skins[skinIndex - 1];
  const entry = skin?.attachments[slotIndex];
  return entry?.attachments.find((a) => a.placeholder === attachmentName)
    ?.attachment;
}

// ---- 特性盘点（探针用）----
export function describeSkel(model) {
  const cons = {};
  for (const c of model.constraints) cons[c.type] = (cons[c.type] ?? 0) + 1;
  const timelineTypes = {};
  const count = (arr, extra) => {
    for (const t of arr)
      timelineTypes[t.type] = (timelineTypes[t.type] ?? 0) + 1;
  };
  for (const a of model.animations) {
    count(a.slotTimelines);
    count(a.boneTimelines);
    count(a.ikTimelines, true);
    count(a.transformTimelines, true);
    count(a.pathTimelines);
    count(a.physicsTimelines);
    count(a.sliderTimelines);
    for (const t of a.attachmentTimelines)
      timelineTypes[t.type] = (timelineTypes[t.type] ?? 0) + 1;
    if (a.drawOrder.length)
      timelineTypes["drawOrder"] = (timelineTypes["drawOrder"] ?? 0) + 1;
    if (a.drawOrderFolders.length)
      timelineTypes["drawOrderFolders"] =
        (timelineTypes["drawOrderFolders"] ?? 0) + 1;
    if (a.events.length)
      timelineTypes["events"] = (timelineTypes["events"] ?? 0) + 1;
  }
  const attTypes = {};
  const scanSkin = (skin) => {
    for (const k of Object.keys(skin.attachments)) {
      for (const { attachment } of skin.attachments[k].attachments) {
        attTypes[attachment.type] = (attTypes[attachment.type] ?? 0) + 1;
        if (attachment.sequence)
          attTypes["sequence"] = (attTypes["sequence"] ?? 0) + 1;
      }
    }
  };
  if (model.defaultSkin) scanSkin(model.defaultSkin);
  for (const s of model.skins) scanSkin(s);
  return {
    version: model.version,
    bones: model.bones.length,
    slots: model.slots.length,
    constraints: cons,
    skins: [
      model.defaultSkin ? "default" : null,
      ...model.skins.map((s) => s.name),
    ].filter(Boolean),
    events: model.events.map((e) => e.name),
    animations: model.animations.map((a) => a.name),
    attachmentTypes: attTypes,
    timelineTypes,
    nonessential: model.nonessential,
    referenceScale: model.referenceScale,
  };
}
