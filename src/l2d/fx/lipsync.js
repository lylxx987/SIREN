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

  function apply() {
    const amp = readAmplitude();
    const t = now();
    const dt =
      lastT === null ? 1 / 60 : Math.min(0.1, Math.max(0, (t - lastT) / 1000));
    lastT = t;
    if (amp == null) {
      if (speaking) {
        // 语音结束回落默认值一帧，之后动作曲线重新接管口参数
        for (const binding of bindings) {
          core.setParameterValueByIndex(binding.index, binding.default, 1);
        }
        speaking = false;
        smooth = 0;
        lastT = null;
      }
      return;
    }
    speaking = true;
    const target = Math.min(1, Math.max(0, Number(amp) * gain || 0));
    if (smoothing > 0) {
      const tau = Math.max(1e-4, smoothing * 0.1);
      smooth += (target - smooth) * (1 - Math.exp(-dt / tau));
    } else {
      smooth = target;
    }
    for (const binding of bindings) write(binding, smooth);
  }

  return { apply, ids, bindings, gain, smoothing, blendMode };
}
