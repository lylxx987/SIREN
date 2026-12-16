// spine 4.x .skel 二进制读取原语。碧蓝航线 9.8 客户端起 Ani 皮肤的骨架格式，
// 语法权威 = 官方 spine-ts 4.3 SkeletonBinary（对 4.3.23 实测骨架逐字段吻合，未见游戏魔改；
// 3.8 时代的 nonessential 占位 int 在 4.3 骨架中不存在）。
// 关键点：
//   - float/int32 大端（C# BinaryWriter 语义）；varint 无符号 7 位续位编码；zigzag 仅用于事件 int
//   - 字节必须是 bundle 内 TextAsset 的原始字节（typetree 的 m_Script 经 UTF-8 解码已毁二进制段，不可用）
//   - 字符串要么内联（readString：字节数-1），要么 strings 表引用（1 基，0 = null）
//
// 骨架结构段解析在 parse.js、动画时间轴段在 animation.js、4.1 JSON 转换在 json41.js。

export function toHexCtx(bytes, p) {
  const win = bytes.subarray(Math.max(0, p - 4), Math.min(bytes.length, p + 8));
  return Array.from(win, (b) => b.toString(16).padStart(2, "0")).join(" ");
}

// 逐字段读取器：每步读取前记位置，抛错时带上偏移与十六进制上下文，定位语法分歧点
export class SkelReader {
  constructor(bytes) {
    this.bytes = bytes;
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.p = 0;
    this.strings = []; // 头部 strings 表，strRef() 按 1 基引用（0 = null）
    const guard =
      (fn) =>
      (...args) => {
        try {
          return fn(...args);
        } catch (e) {
          throw new Error(`spineSkel: 读取出错 ${this.ctx()}（${e.message}）`);
        }
      };
    const u8 = guard(() => this.bytes[this.p++]);
    const f32 = guard(() => {
      const v = this.dv.getFloat32(this.p, false);
      this.p += 4;
      return v;
    });
    const i32 = guard(() => {
      const v = this.dv.getInt32(this.p, false);
      this.p += 4;
      return v;
    });
    const varint = guard(() => {
      let b = u8();
      let v = b & 0x7f;
      let sh = 0;
      while (b & 0x80) {
        b = u8();
        sh += 7;
        v |= (b & 0x7f) << sh;
      }
      return v;
    });
    const utf8 = new TextDecoder("utf-8");
    const str = guard(() => {
      const n = varint();
      if (n === 0) return null;
      if (n === 1) return "";
      const s = utf8.decode(this.bytes.subarray(this.p, this.p + n - 1));
      this.p += n - 1;
      return s;
    });
    this.u8 = u8;
    this.f32 = f32;
    this.i32 = i32;
    this.varint = varint;
    this.int = varint; // ReadInt(true)：非负计数与序号
    this.intSigned = guard(() => {
      const v = varint();
      return (v >> 1) ^ -(v & 1);
    }); // ReadInt(false)：zigzag 解码（事件 Int 用）
    this.bool = guard(() => u8() !== 0);
    this.str = str;
    this.strRef = guard(() => {
      const i = varint();
      return i === 0 ? null : this.strings[i - 1];
    });
    // 通用单值/双值时间轴帧：0/缺省=线性，1=stepped，2=bezier（每值 4 个控制点）
    this.curve1 = guard(() => {
      const t = u8();
      if (t === 1) return "stepped";
      if (t === 2) return [[f32(), f32(), f32(), f32()]];
      return undefined;
    });
    this.curveN = guard((n) => {
      const t = u8();
      if (t === 1) return "stepped";
      if (t === 2) {
        const c = [];
        for (let i = 0; i < n; i++) c.push([f32(), f32(), f32(), f32()]);
        return c;
      }
      return undefined;
    });
    // 加权与否由附件 flag 位决定（4.3 语义，流内无 bool）；
    // 加权时 vertexCount 后还有一个总条目数 n（骨骼计数表总长 = 顶点数 + 骨骼引用数），循环按 n 走
    this.readVertices = guard((weighted) => {
      const vertexCount = this.int();
      if (!weighted) {
        const v = [];
        for (let i = 0; i < vertexCount * 2; i++) v.push(f32());
        return { vertexCount, vertices: v, bones: null };
      }
      const n = this.int();
      const bones = [];
      const verts = [];
      for (let b = 0; b < n; ) {
        const bn = this.int();
        bones.push(bn);
        b++;
        for (let j = 0; j < bn; j++) {
          bones.push(this.int());
          b++;
          verts.push(f32(), f32(), f32());
        }
      }
      return { vertexCount, vertices: verts, bones };
    });
    this.readFloatArray = guard((n) => {
      const v = [];
      for (let i = 0; i < n; i++) v.push(f32());
      return v;
    });
    // 4.3 起三角形表每项是 varint（3.8 是大端 u16）
    this.readShortArray = guard((n) => {
      const v = [];
      for (let i = 0; i < n; i++) v.push(this.int());
      return v;
    });
  }

  ctx() {
    return `@${this.p}/${this.bytes.length}: ${toHexCtx(this.bytes, this.p)}`;
  }
}
