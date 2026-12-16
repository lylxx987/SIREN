// spine 4.x .skel 骨架结构段解析：头部与 strings 表、骨骼、槽位、约束、附件（默认皮肤 +
// 命名皮肤）、事件定义，随后逐支调 animation.js 读动画时间轴。
// 头部 = int64 hash + 版本串 + AABB + referenceScale + nonessential + strings 表（官方 4.2 起格式）；
// 4.2+ 独有特性（physics/slider 约束、inherit 时间轴等）保留完整解码，转换时降级（见 json41.js）。
// 读取原语见 reader.js；parseSkel(bytes) -> 解析树。

import { SkelReader } from "./reader.js";
import { readAnimation } from "./animation.js";

const INHERIT_NAMES = [
  "Normal",
  "OnlyTranslation",
  "NoRotationOrReflection",
  "NoScale",
  "NoScaleOrReflection",
];
const BLEND_NAMES = ["normal", "additive", "multiply", "screen"];
const POSITION_MODES = ["Fixed", "Percent"];
const SPACING_MODES = ["Length", "Fixed", "Percent"];
const ROTATE_MODES = ["Tangent", "Chain", "ChainScale"];
const FROM_PROPS = ["rotate", "x", "y", "scaleX", "scaleY", "shearY"];

export function parseSkel(bytes) {
  const r = new SkelReader(bytes);
  const {
    u8,
    f32,
    i32,
    int,
    intSigned,
    bool,
    str,
    strRef,
    readVertices,
    readFloatArray,
    readShortArray,
  } = r;
  const ctx = () => r.ctx();

  // ---- 头部与 strings 表 ----
  const lowHash = i32();
  const highHash = i32();
  const version = str();
  const x = f32(),
    y = f32(),
    width = f32(),
    height = f32();
  const referenceScale = f32();
  const nonessential = bool();
  let fps, imagesPath, audioPath;
  if (nonessential) {
    fps = f32();
    imagesPath = str();
    audioPath = str();
  }
  const strCount = int();
  for (let i = 0; i < strCount; i++) {
    const s = str();
    if (s === null)
      throw new Error(`spineSkel: strings 表第 ${i} 项为 null ${ctx()}`);
    r.strings.push(s);
  }

  // ---- 骨骼 ----
  const boneCount = int();
  const bones = [];
  for (let i = 0; i < boneCount; i++) {
    const name = str();
    const parent = i === 0 ? null : int();
    const rotation = f32(),
      bx = f32(),
      by = f32(),
      scaleX = f32(),
      scaleY = f32(),
      shearX = f32(),
      shearY = f32();
    const inherit = u8();
    const length = f32();
    const skinRequired = bool();
    let color, icon, visible;
    if (nonessential) {
      color = i32();
      icon = str();
      const iconSize = f32();
      const iconRotation = f32();
      visible = bool();
    }
    bones.push({
      name,
      parent,
      rotation,
      x: bx,
      y: by,
      scaleX,
      scaleY,
      shearX,
      shearY,
      inherit: INHERIT_NAMES[inherit] ?? inherit,
      length,
      skinRequired,
      color,
      icon,
      visible,
    });
  }

  // ---- 槽位 ----
  const slotCount = int();
  const slots = [];
  for (let i = 0; i < slotCount; i++) {
    const name = str();
    const bone = int();
    const color = i32();
    const darkColor = i32();
    const attachment = strRef();
    const blendMode = BLEND_NAMES[int()] ?? int();
    if (nonessential) u8(); // visible
    slots.push({ name, bone, color, darkColor, attachment, blendMode });
  }

  // ---- 约束（统一循环，类型字节分派）----
  const constraintCount = int();
  const constraints = [];
  const parseTransformProps = (flags) => {
    // flags>>5 个属性映射：from 属性 -> [to 属性列表（offset/max/scale）]
    const propCount = flags >> 5;
    const properties = [];
    for (let k = 0; k < propCount; k++) {
      const from = u8();
      const fromOffset = f32();
      const toCount = u8();
      const to = [];
      for (let t = 0; t < toCount; t++) {
        const type = u8();
        const offset = f32();
        const max = f32();
        const scale = f32();
        to.push({ type, offset, max, scale });
      }
      properties.push({ from, fromOffset, to });
    }
    return properties;
  };
  for (let i = 0; i < constraintCount; i++) {
    const name = str();
    const type = u8();
    if (type === 0) {
      // IK
      const boneCount2 = int();
      const bones2 = [];
      for (let k = 0; k < boneCount2; k++) bones2.push(int());
      const target = int();
      const flags = u8();
      const scaleYMode = (flags & 2) !== 0 ? u8() : null;
      const mix = (flags & 32) !== 0 && (flags & 64) !== 0 ? f32() : null;
      const softness = (flags & 128) !== 0 ? f32() : null;
      constraints.push({
        type: "ik",
        name,
        bones: bones2,
        target,
        skinRequired: (flags & 1) !== 0,
        bendPositive: (flags & 4) === 0,
        compress: (flags & 8) !== 0,
        stretch: (flags & 16) !== 0,
        scaleYMode,
        mix,
        softness,
      });
    } else if (type === 1) {
      // path
      const boneCount2 = int();
      const bones2 = [];
      for (let k = 0; k < boneCount2; k++) bones2.push(int());
      const targetSlot = int();
      const flags = u8();
      constraints.push({
        type: "path",
        name,
        bones: bones2,
        target: targetSlot,
        skinRequired: (flags & 1) !== 0,
        positionMode: POSITION_MODES[(flags >> 1) & 1],
        spacingMode: SPACING_MODES[(flags >> 2) & 3],
        rotateMode: ROTATE_MODES[(flags >> 4) & 3],
        offsetRotation: (flags & 128) !== 0 ? f32() : 0,
        position: f32(),
        spacing: f32(),
        mixRotate: f32(),
        mixX: f32(),
        mixY: f32(),
      });
    } else if (type === 2) {
      // transform
      const boneCount2 = int();
      const bones2 = [];
      for (let k = 0; k < boneCount2; k++) bones2.push(int());
      const source = int();
      const flags = u8();
      const properties = parseTransformProps(flags);
      const offFlags = u8();
      const offsets = [];
      for (const bit of [1, 2, 4, 8, 16, 32])
        offsets.push((offFlags & bit) !== 0 ? f32() : 0);
      const mixFlags = u8();
      const mixes = [];
      for (const bit of [1, 2, 4, 8, 16, 32])
        mixes.push((mixFlags & bit) !== 0 ? f32() : null);
      constraints.push({
        type: "transform",
        name,
        bones: bones2,
        source,
        skinRequired: (flags & 1) !== 0,
        localSource: (flags & 2) !== 0,
        localTarget: (flags & 4) !== 0,
        additive: (flags & 8) !== 0,
        clamp: (flags & 16) !== 0,
        properties,
        offsets,
        mixes,
      });
    } else if (type === 3) {
      // physics（官方 4.3 语义；实测游戏骨架未使用，保留完整解码供校验）
      const bone = int();
      const flags = u8();
      const c = {
        type: "physics",
        name,
        bone,
        skinRequired: (flags & 1) !== 0,
        x: (flags & 2) !== 0 ? f32() : 0,
        y: (flags & 4) !== 0 ? f32() : 0,
        rotate: (flags & 8) !== 0 ? f32() : 0,
        scaleX: (flags & 16) !== 0 ? f32() : 1,
        shearX: (flags & 32) !== 0 ? f32() : 0,
        limit: (flags & 64) !== 0 ? f32() : 5000,
        step: 1 / u8(),
        inertia: f32(),
        strength: f32(),
        damping: f32(),
        massInverse: (flags & 128) !== 0 ? f32() : 1,
        wind: f32(),
        gravity: f32(),
      };
      const flags2 = u8();
      c.mix = (flags2 & 128) !== 0 ? f32() : 1;
      constraints.push(c);
    } else if (type === 4) {
      // slider（官方 4.3 语义；fromType 越界时读取器直接跳到下一条约束）
      const flags = u8();
      const c = {
        type: "slider",
        name,
        skinRequired: (flags & 1) !== 0,
        loop: (flags & 2) !== 0,
      };
      if ((flags & 8) !== 0) {
        const value = f32();
        if (nonessential && (flags & 64) !== 0) c.max = value;
        else c.time = value;
      }
      if ((flags & 16) !== 0) c.mix = (flags & 32) !== 0 ? f32() : 1;
      if ((flags & 64) !== 0) {
        c.local = (flags & 128) !== 0;
        c.bone = int();
        const offset = f32();
        const fromType = u8();
        if (fromType > 5) {
          constraints.push(c);
          continue;
        }
        c.property = FROM_PROPS[fromType];
        c.offset = offset;
        c.offset2 = f32();
        c.scale = f32();
      }
      constraints.push(c);
    } else {
      throw new Error(`spineSkel: 未知约束类型 ${type}（${name}）${ctx()}`);
    }
  }

  // ---- 附件（默认皮肤 + 命名皮肤）----
  const readSequence = () => {
    const count = int();
    const start = int();
    const digits = int();
    const setupIndex = int();
    return { count, start, digits, setupIndex };
  };
  const readAttachment = (slotIndex, placeholder) => {
    const flags = u8();
    const type = flags & 7;
    const name = (flags & 8) !== 0 ? strRef() : placeholder;
    if (type === 0) {
      // region
      const hasPath = (flags & 16) !== 0;
      const path = hasPath ? strRef() : name;
      const color = (flags & 32) !== 0 ? i32() : -1;
      const sequence = (flags & 64) !== 0 ? readSequence() : null;
      const rotation = (flags & 128) !== 0 ? f32() : 0;
      const ax = f32(),
        ay = f32(),
        scaleX = f32(),
        scaleY = f32(),
        aw = f32(),
        ah = f32();
      return {
        type: "region",
        name,
        path,
        color,
        sequence,
        rotation,
        x: ax,
        y: ay,
        scaleX,
        scaleY,
        width: aw,
        height: ah,
      };
    }
    if (type === 1) {
      // bounding box
      const vertices = readVertices((flags & 16) !== 0);
      const color = nonessential ? i32() : 0;
      return { type: "boundingbox", name, vertices, color };
    }
    if (type === 2) {
      // mesh：uvs 为 2N 个 float（每顶点 u,v），三角形数 = (2N - hull - 2)×3（官方口径）
      const hasPath = (flags & 16) !== 0;
      const path = hasPath ? strRef() : name;
      const color = (flags & 32) !== 0 ? i32() : -1;
      const sequence = (flags & 64) !== 0 ? readSequence() : null;
      const hullLength = int();
      const vertices = readVertices((flags & 128) !== 0);
      const uvs = readFloatArray(vertices.vertexCount * 2);
      const triangles = readShortArray(
        (vertices.vertexCount * 2 - hullLength - 2) * 3,
      );
      let timelineSlots = null;
      const slotCount2 = int();
      if (slotCount2 > 0) {
        timelineSlots = [];
        for (let k = 0; k < slotCount2; k++) timelineSlots.push(int());
      }
      let edges = null,
        mw = 0,
        mh = 0;
      if (nonessential) {
        edges = readShortArray(int());
        mw = f32();
        mh = f32();
      }
      return {
        type: "mesh",
        name,
        path,
        color,
        sequence,
        hullLength,
        vertices,
        uvs,
        triangles,
        timelineSlots,
        edges,
        width: mw,
        height: mh,
      };
    }
    if (type === 3) {
      // linked mesh：skinIndex + slotIndex + 占位名定位源网格
      const hasPath = (flags & 16) !== 0;
      const path = hasPath ? strRef() : name;
      const color = (flags & 32) !== 0 ? i32() : -1;
      const sequence = (flags & 64) !== 0 ? readSequence() : null;
      const inheritTimelines = (flags & 128) !== 0;
      const sourceSlotIndex = int();
      const sourceSkinIndex = int();
      const source = strRef();
      let mw = 0,
        mh = 0;
      if (nonessential) {
        mw = f32();
        mh = f32();
      }
      return {
        type: "linkedmesh",
        name,
        path,
        color,
        sequence,
        inheritTimelines,
        sourceSlotIndex,
        sourceSkinIndex,
        source,
        width: mw,
        height: mh,
      };
    }
    if (type === 4) {
      // path
      const vertices = readVertices((flags & 64) !== 0);
      const lengths = readFloatArray(vertices.vertexCount / 3);
      const color = nonessential ? i32() : 0;
      return {
        type: "path",
        name,
        closed: (flags & 16) !== 0,
        constantSpeed: (flags & 32) !== 0,
        vertices,
        lengths,
        color,
      };
    }
    if (type === 5) {
      // point
      const rotation = f32();
      const px = f32(),
        py = f32();
      const color = nonessential ? i32() : 0;
      return { type: "point", name, rotation, x: px, y: py, color };
    }
    if (type === 6) {
      // clipping
      const endSlotIndex = int();
      const vertices = readVertices((flags & 16) !== 0);
      const color = nonessential ? i32() : 0;
      return {
        type: "clipping",
        name,
        endSlotIndex,
        convex: (flags & 32) !== 0,
        inverse: (flags & 64) !== 0,
        vertices,
        color,
      };
    }
    throw new Error(`spineSkel: 未知附件类型 ${type}${ctx()}`);
  };
  const readSkin = (defaultSkin) => {
    let slotCount2;
    const skin = {
      name: "default",
      bones: [],
      constraints: [],
      attachments: {},
    };
    if (defaultSkin) {
      slotCount2 = int();
      if (slotCount2 === 0) return null;
    } else {
      skin.name = str();
      if (nonessential) skin.color = i32();
      const nb = int();
      for (let k = 0; k < nb; k++) skin.bones.push(int());
      const nc = int();
      for (let k = 0; k < nc; k++) skin.constraints.push(int());
      slotCount2 = int();
    }
    for (let s = 0; s < slotCount2; s++) {
      const slotIndex = int();
      const nn = int();
      const entry = { slotIndex, attachments: [] };
      for (let k = 0; k < nn; k++) {
        const placeholder = strRef();
        try {
          entry.attachments.push({
            placeholder,
            attachment: readAttachment(slotIndex, placeholder),
          });
        } catch (e) {
          // 带上槽位与占位名，定位最后一个成功附件
          throw new Error(
            `spineSkel: 附件解析失败（槽位 ${slotIndex} 占位 ${placeholder}）: ${e.message}`,
          );
        }
      }
      skin.attachments[slotIndex] = entry;
    }
    return skin;
  };
  const defaultSkin = readSkin(true);
  const skins = [];
  const namedSkinCount = int();
  for (let i = 0; i < namedSkinCount; i++) skins.push(readSkin(false));

  // ---- 事件定义 ----
  const events = [];
  const eventCount = int();
  for (let i = 0; i < eventCount; i++) {
    const name = str();
    const e = {
      name,
      int: intSigned(),
      float: f32(),
      string: str(),
      audioPath: str(),
    };
    if (e.audioPath) {
      e.volume = f32();
      e.balance = f32();
    }
    events.push(e);
  }

  // ---- 动画 ----
  const animations = [];
  const animationCount = int();
  for (let ai = 0; ai < animationCount; ai++) {
    animations.push(readAnimation(r, { events, nonessential }));
  }

  if (r.p !== bytes.length) {
    throw new Error(
      `spineSkel: 解析残留 ${bytes.length - r.p} 字节 ${ctx()}——语法分歧或魔改未覆盖`,
    );
  }

  return {
    hash: (highHash >>> 0).toString(16) + (lowHash >>> 0).toString(16),
    version,
    x,
    y,
    width,
    height,
    referenceScale,
    nonessential,
    fps,
    imagesPath,
    audioPath,
    strings: r.strings,
    bones,
    slots,
    constraints,
    defaultSkin,
    skins,
    events,
    animations,
  };
}
