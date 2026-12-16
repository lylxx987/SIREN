/**
 * 语音口型层：复刻游戏 CubismCriSrcMouthInput + CubismMouthController（Override）——
 * afterMotionUpdate（动作曲线求值后、saveParameters 前）按当前语音振幅写口参数，
 * 盖住动作里的口型曲线；无语音播放时不落笔，让动作嘴部动画正常接管。
 */
import { voiceAmplitude } from "../../stage/voice.js";

// 已知由 CubismMouthParameter 标记但名称不含统一 open/kai 词根的特例参数（全库扫描）
const SPECIAL_MOUTH_PARAMS = new Set([
  "ParamMouthOpenY1",
  "ParamMouthOpenYSD",
  "ParamMouthKaiBiwawa",
  "ParamMouthOpenAuto",
  "ParamELMouthOpenAuto",
  "zidongkoukaibi",
  "ParamZ22",
  "ParamMouthForm2",
  "ParamMouthForm",
]);
const OPEN_MOUTH_RE =
  /(?:mouth|elmouth).*(?:open|kai)|(?:open|kai).*mouth|zidong.*kou|koukaibi/i;

/** 无 mouth.json 的已烘焙旧模型：按参数 id 清单识别口型参数 */
export function detectMouthParams(rawIds) {
  const ids = Array.isArray(rawIds) ? rawIds : [];
  if (ids.includes("ParamMouthOpenY")) return ["ParamMouthOpenY"];
  const open = ids.filter(
    (id) => typeof id === "string" && OPEN_MOUTH_RE.test(id),
  );
  if (open.length) return open;
  const special = ids.filter(
    (id) => typeof id === "string" && SPECIAL_MOUTH_PARAMS.has(id),
  );
  return special;
}

function parameterIds(core) {
  const raw = core?.getModel?.();
  const ids = raw?.parameters?.ids;
  return Array.isArray(ids) ? ids : [];
}

function resolveIds(core, meta) {
  const metaParams = Array.isArray(meta?.params)
    ? meta.params.filter((id) => typeof id === "string" && id)
    : [];
  if (metaParams.length) return metaParams;
  return detectMouthParams(parameterIds(core));
}

// 张嘴快、闭嘴慢的非对称时间常数（秒）：原始振幅逐帧抖动经包络平滑后才有连续过渡
const DEFAULT_ATTACK_TAU = 0.04;
const DEFAULT_RELEASE_TAU = 0.12;
// mouth.json 的 smoothing 是 prefab 档位（0 表示关闭）：按每档 100ms 折算附加时间常数，
// 叠加在默认包络之上（attack 取半），任意非 0 档位都能放宽张嘴/闭嘴过渡
const META_SMOOTHING_TAU_SCALE = 0.1;
const RELEASE_EPSILON = 0.004;

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/**
 * @param core CubismModel 包装层
 * @param meta <id>.mouth.json；缺失时按参数名识别
 * @param opts.readAmplitude 振幅读取器（0..1 或 null=无语音），默认 voiceAmplitude
 * @param opts.now 时钟（ms），默认 performance.now
 */
export function createLipSync(core, meta = null, opts = {}) {
  const readAmplitude = opts.readAmplitude ?? voiceAmplitude;
  const now = opts.now ?? (() => performance.now());
  const gainRaw = Number(meta?.gain);
  const gain = Number.isFinite(gainRaw) && gainRaw > 0 ? gainRaw : 4;
  const smoothRaw = Number(meta?.smoothing);
  const smoothing =
    Number.isFinite(smoothRaw) && smoothRaw > 0 ? smoothRaw : 0;
  // 元数据 smoothing 非 0 时在默认包络上放宽时间常数，为 0 仍保留默认攻击/释放平滑
  const metaTau = smoothing > 0 ? smoothing * META_SMOOTHING_TAU_SCALE : 0;
  const attackTau = DEFAULT_ATTACK_TAU + metaTau * 0.5;
  const releaseTau = DEFAULT_RELEASE_TAU + metaTau;
  const blendModeRaw = Number(meta?.blendMode);
  const blendMode =
    Number.isInteger(blendModeRaw) && blendModeRaw >= 0 && blendModeRaw <= 2
      ? blendModeRaw
      : 0;

  const buildBindings = (ids) => {
    const count =
      typeof core.getParameterCount === "function"
        ? core.getParameterCount()
        : Infinity;
    return ids
      .map((id) => {
        const index = core.getParameterIndex(id);
        if (!(index >= 0 && index < count)) return null;
        const def =
          typeof core.getParameterDefaultValue === "function"
            ? Number(core.getParameterDefaultValue(index)) || 0
            : 0;
        return { id, index, default: def };
      })
      .filter(Boolean);
  };
  let ids = resolveIds(core, meta);
  let bindings = buildBindings(ids);
  if (!bindings.length) {
    const fallback = detectMouthParams(parameterIds(core));
    if (fallback.join("\0") !== ids.join("\0")) {
      ids = fallback;
      bindings = buildBindings(ids);
    }
  }

  let smooth = 0;
  let lastT = null;
  let speaking = false;

  function write(binding, value) {
    if (blendMode === 1) {
      core.addParameterValueByIndex(binding.index, value, 1);
    } else if (blendMode === 2) {
      core.multiplyParameterValueByIndex(binding.index, value, 1);
    } else {
      core.setParameterValueByIndex(binding.index, value, 1);
    }
  }

  function approach(target, dt) {
    const tau = target > smooth ? attackTau : releaseTau;
    smooth += (target - smooth) * (1 - Math.exp(-dt / tau));
    return smooth;
  }

  function rest() {
    if (blendMode === 0) {
      for (const binding of bindings) {
        core.setParameterValueByIndex(binding.index, binding.default, 1);
      }
    }
    speaking = false;
    smooth = 0;
    lastT = null;
  }

  function apply() {
    const amp = readAmplitude();
    const t = now();
    const dt =
      lastT === null ? 1 / 60 : Math.min(0.1, Math.max(0, (t - lastT) / 1000));
    lastT = t;
    if (amp == null) {
      if (!speaking) return;
      // 语音结束不硬回默认：按释放时间常数闭口，贴近默认值后再交还动作曲线
      const value = approach(0, dt);
      if (value <= RELEASE_EPSILON) {
        rest();
        return;
      }
      for (const binding of bindings) write(binding, clamp01(value));
      return;
    }
    speaking = true;
    const raw = Number(amp);
    const ampValue = Number.isFinite(raw) && raw > 0 ? raw : 0;
    // 软饱和替代 gain 线性钳位：避免大量帧贴在 1 上变成硬切满张口
    const target = ampValue > 0 ? 1 - Math.exp(-ampValue * gain) : 0;
    const value = approach(target, dt);
    for (const binding of bindings) write(binding, clamp01(value));
  }

  return {
    apply,
    ids,
    bindings,
    gain,
    smoothing,
    blendMode,
    attackTau,
    releaseTau,
  };
}
