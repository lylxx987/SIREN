// spine 4.x .skel 动画时间轴段解析：单支动画的槽位/骨骼/约束/附件/绘制顺序/事件时间轴。
// 该段只消费 SkelReader 原语与事件定义表，不依赖骨架结构状态；骨架结构段在 parse.js。
// 各时间轴的语义与降级策略见 json41.js（4.2+ 独有特性触发即经 warn 上报，不静默丢弃）。

// 单支动画时间轴解析。r 是 SkelReader（已读完骨架结构段），events 是事件定义表
//（事件时间轴按序号引用，携带 audioPath 时帧内多读 volume/balance），
// nonessential 决定动画颜色尾巴是否出现。返回单个动画对象。
export function readAnimation(r, { events, nonessential }) {
  const u8 = r.u8,
    f32 = r.f32,
    i32 = r.i32,
    int = r.int,
    intSigned = r.intSigned,
    str = r.str,
    strRef = r.strRef,
    curve1 = r.curve1,
    curveN = r.curveN;

  // 单帧颜色分量（u8/255）
  const colorFrame = (n) => {
    const vals = [];
    for (let k = 0; k < n; k++) vals.push(u8() / 255);
    return vals;
  };
  // 首帧读 time+值；帧间读 time2+值+曲线（time2 向后携带，不重复读）
  const readTimelineFrames = (frameCount, valueCount) => {
    const frames = [];
    let time = f32();
    let values = [];
    for (let k = 0; k < valueCount; k++) values.push(f32());
    for (let frame = 0; frame < frameCount; frame++) {
      const f = { time, values };
      frames.push(f);
      if (frame === frameCount - 1) break;
      time = f32();
      values = [];
      for (let k = 0; k < valueCount; k++) values.push(f32());
      f.next = { time, values, curve: curveN(valueCount) };
    }
    return frames;
  };

  const name = str();
  const slotTimelines = [];
  const boneTimelines = [];
  const ikTimelines = [];
  const transformTimelines = [];
  const pathTimelines = [];
  const physicsTimelines = [];
  const sliderTimelines = [];
  const attachmentTimelines = [];
  const drawOrder = [];
  const drawOrderFolders = [];
  const eventFrames = [];
  int(); // 时间轴总数（冗余计数，逐段各读）

  // 槽位时间轴
  for (let i = 0, n = int(); i < n; i++) {
    const slotIndex = int();
    for (let ii = 0, nn = int(); ii < nn; ii++) {
      const type = u8();
      const frameCount = int();
      if (type === 0) {
        // attachment
        const frames = [];
        for (let f = 0; f < frameCount; f++)
          frames.push({ time: f32(), name: strRef() });
        slotTimelines.push({ slotIndex, type: "attachment", frames });
      } else if (
        type === 1 ||
        type === 2 ||
        type === 3 ||
        type === 4 ||
        type === 5
      ) {
        // rgba(4)/rgb(3)/rgba2(7)/rgb2(6)/alpha(1)
        const comp = { 1: 4, 2: 3, 3: 7, 4: 6, 5: 1 }[type];
        const kind = {
          1: "rgba",
          2: "rgb",
          3: "rgba2",
          4: "rgb2",
          5: "alpha",
        }[type];
        const bezierCount = int();
        const frames = [];
        let time = f32();
        let vals = colorFrame(comp);
        for (let f = 0; ; f++) {
          frames.push({ time, values: vals });
          if (f === frameCount - 1) break;
          time = f32();
          vals = colorFrame(comp);
          const curve = curveN(comp);
          frames[frames.length - 1].next = {
            time,
            values: vals,
            curve,
          };
        }
        slotTimelines.push({ slotIndex, type: kind, bezierCount, frames });
      } else {
        throw new Error(`spineSkel: 未知槽位时间轴类型 ${type}${r.ctx()}`);
      }
    }
  }

  // 骨骼时间轴
  for (let i = 0, n = int(); i < n; i++) {
    const boneIndex = int();
    for (let ii = 0, nn = int(); ii < nn; ii++) {
      const type = u8();
      const frameCount = int();
      if (type === 10) {
        // inherit：4.2+ 独有，4.1 无法表达，转换时降级
        const frames = [];
        for (let f = 0; f < frameCount; f++)
          frames.push({ time: f32(), inherit: u8() });
        boneTimelines.push({ boneIndex, type: "inherit", frames });
        continue;
      }
      const kind = [
        "rotate",
        "translate",
        "translatex",
        "translatey",
        "scale",
        "scalex",
        "scaley",
        "shear",
        "shearx",
        "sheary",
      ][type];
      if (!kind)
        throw new Error(`spineSkel: 未知骨骼时间轴类型 ${type}${r.ctx()}`);
      const valueCount = kind === "rotate" ? 1 : 2;
      const bezierCount = int();
      const boneTimeline = {
        boneIndex,
        type: kind,
        bezierCount,
        frames: readTimelineFrames(frameCount, valueCount),
      };
      boneTimelines.push(boneTimeline);
    }
  }

  // IK 约束时间轴：每帧 flags 位标记 mix/softness 有值与曲线
  for (let i = 0, n = int(); i < n; i++) {
    const index = int();
    const frameCount = int();
    const bezierCount = int();
    const frames = [];
    let flags = u8();
    let time = f32();
    let mix = (flags & 1) !== 0 ? ((flags & 2) !== 0 ? f32() : 1) : 0;
    let softness = (flags & 4) !== 0 ? f32() : 0;
    for (let f = 0; ; f++) {
      const frameData = {
        time,
        mix,
        softness,
        bendPositive: (flags & 8) !== 0,
        compress: (flags & 16) !== 0,
        stretch: (flags & 32) !== 0,
      };
      if (f === frameCount - 1) {
        frames.push(frameData);
        break;
      }
      frames.push(frameData);
      flags = u8();
      const time2 = f32();
      const mix2 = (flags & 1) !== 0 ? ((flags & 2) !== 0 ? f32() : 1) : 0;
      const softness2 = (flags & 4) !== 0 ? f32() : 0;
      let curve = undefined;
      if ((flags & 64) !== 0) curve = "stepped";
      else if ((flags & 128) !== 0)
        curve = [
          [f32(), f32(), f32(), f32()],
          [f32(), f32(), f32(), f32()],
        ];
      frames[frames.length - 1].next = { time: time2, curve };
      time = time2;
      mix = mix2;
      softness = softness2;
    }
    ikTimelines.push({ index, bezierCount, frames });
  }

  // transform 约束时间轴：固定 6 值（mixRotate/mixX/mixY/mixScaleX/mixScaleY/mixShearY）
  for (let i = 0, n = int(); i < n; i++) {
    const index = int();
    const frameCount = int();
    const bezierCount = int();
    const frames = [];
    let cur = [f32(), f32(), f32(), f32(), f32(), f32()];
    let time = f32();
    for (let f = 0; ; f++) {
      frames.push({ time, values: cur });
      if (f === frameCount - 1) break;
      const time2 = f32();
      const cur2 = [f32(), f32(), f32(), f32(), f32(), f32()];
      frames[frames.length - 1].next = {
        time: time2,
        values: cur2,
        curve: curveN(6),
      };
      time = time2;
      cur = cur2;
    }
    transformTimelines.push({ index, bezierCount, frames });
  }

  // path 约束时间轴
  for (let i = 0, n = int(); i < n; i++) {
    const index = int();
    for (let ii = 0, nn = int(); ii < nn; ii++) {
      const type = u8();
      const frameCount = int();
      const bezierCount = int();
      const kind = { 0: "position", 1: "spacing", 2: "mix" }[type];
      if (!kind)
        throw new Error(`spineSkel: 未知 path 时间轴类型 ${type}${r.ctx()}`);
      const valueCount = kind === "mix" ? 3 : 1;
      pathTimelines.push({
        index,
        type: kind,
        bezierCount,
        frames: readTimelineFrames(frameCount, valueCount),
      });
    }
  }

  // physics 约束时间轴（实测骨架未用）
  for (let i = 0, n = int(); i < n; i++) {
    const index = int() - 1;
    for (let ii = 0, nn = int(); ii < nn; ii++) {
      const type = u8();
      const frameCount = int();
      if (type === 8) {
        const frames = [];
        for (let f = 0; f < frameCount; f++) frames.push({ time: f32() });
        physicsTimelines.push({ index, type: "reset", frames });
        continue;
      }
      const kind = {
        0: "inertia",
        1: "strength",
        2: "damping",
        4: "mass",
        5: "wind",
        6: "gravity",
        7: "mix",
      }[type];
      if (!kind)
        throw new Error(`spineSkel: 未知 physics 时间轴类型 ${type}${r.ctx()}`);
      const bezierCount = int();
      physicsTimelines.push({
        index,
        type: kind,
        bezierCount,
        frames: readTimelineFrames(frameCount, 1),
      });
    }
  }

  // slider 时间轴（实测骨架未用）
  for (let i = 0, n = int(); i < n; i++) {
    const index = int();
    for (let ii = 0, nn = int(); ii < nn; ii++) {
      const type = u8();
      const frameCount = int();
      const bezierCount = int();
      const kind = { 0: "time", 1: "mix" }[type];
      if (!kind)
        throw new Error(`spineSkel: 未知 slider 时间轴类型 ${type}${r.ctx()}`);
      sliderTimelines.push({
        index,
        type: kind,
        bezierCount,
        frames: readTimelineFrames(frameCount, 1),
      });
    }
  }

  // 附件时间轴（deform / sequence）
  for (let i = 0, n = int(); i < n; i++) {
    const skinIndex = int();
    for (let ii = 0, nn = int(); ii < nn; ii++) {
      const slotIndex = int();
      for (let iii = 0, nnn = int(); iii < nnn; iii++) {
        const attachmentName = strRef();
        const type = u8();
        const frameCount = int();
        if (type === 0) {
          // deform：帧内 [spanEnd, spanStart, 值...]；end=0 表示整顶点集
          const bezierCount = int();
          const frames = [];
          let time = f32();
          for (let f = 0; ; f++) {
            const end = int();
            let deform;
            if (end === 0) deform = { full: true };
            else {
              const start = int();
              const values = [];
              for (let v = start; v < end + start; v++) values.push(f32());
              deform = { start, values };
            }
            frames.push({ time, deform });
            if (f === frameCount - 1) break;
            const time2 = f32();
            frames[frames.length - 1].next = { time: time2, curve: curve1() };
            time = time2;
          }
          attachmentTimelines.push({
            skinIndex,
            slotIndex,
            attachmentName,
            type: "deform",
            bezierCount,
            frames,
          });
        } else if (type === 1) {
          // sequence
          const frames = [];
          for (let f = 0; f < frameCount; f++) {
            const modeAndIndex = i32();
            frames.push({
              time: f32(),
              mode: modeAndIndex & 0xf,
              index: modeAndIndex >> 4,
              delay: f32(),
            });
          }
          attachmentTimelines.push({
            skinIndex,
            slotIndex,
            attachmentName,
            type: "sequence",
            frames,
          });
        } else {
          throw new Error(`spineSkel: 未知附件时间轴类型 ${type}${r.ctx()}`);
        }
      }
    }
  }

  // 绘制顺序时间轴：帧内变更对（原始槽位序号, 偏移）
  const drawOrderCount = int();
  for (let i = 0; i < drawOrderCount; i++) {
    const time = f32();
    const changes = [];
    const changeCount = int();
    let originalIndex = 0;
    for (let k = 0; k < changeCount; k++) {
      const slotIndex = int();
      while (originalIndex !== slotIndex) originalIndex++;
      const offset = int();
      changes.push([slotIndex, offset]);
      originalIndex++;
    }
    drawOrder.push({ time, changes });
  }

  // 绘制顺序文件夹时间轴（4.3 独有，4.1 无法表达，转换时降级）
  const folderCount = int();
  for (let i = 0; i < folderCount; i++) {
    const slotCount3 = int();
    const slots3 = [];
    for (let k = 0; k < slotCount3; k++) slots3.push(int());
    const keyCount = int();
    const keys = [];
    for (let k = 0; k < keyCount; k++) {
      const time = f32();
      const changes = [];
      const changeCount = int();
      let originalIndex = 0;
      for (let c = 0; c < changeCount; c++) {
        const slotIndex = int();
        while (originalIndex !== slotIndex) originalIndex++;
        const offset = int();
        changes.push([slotIndex, offset]);
        originalIndex++;
      }
      keys.push({ time, changes });
    }
    drawOrderFolders.push({ slots: slots3, keys });
  }

  // 事件时间轴
  const eventFrameCount = int();
  for (let i = 0; i < eventFrameCount; i++) {
    const time = f32();
    const eventIndex = int();
    const frame = {
      time,
      eventIndex,
      int: intSigned(),
      float: f32(),
      string: str(),
    };
    const e = events[frame.eventIndex];
    if (e && e.audioPath) {
      frame.volume = f32();
      frame.balance = f32();
    }
    eventFrames.push(frame);
  }

  if (nonessential) {
    i32(); // animation color
  }
  return {
    name,
    slotTimelines,
    boneTimelines,
    ikTimelines,
    transformTimelines,
    pathTimelines,
    physicsTimelines,
    sliderTimelines,
    attachmentTimelines,
    drawOrder,
    drawOrderFolders,
    events: eventFrames,
  };
}
