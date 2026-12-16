// 语音口型：WAV PCM 解析/振幅窗口、语音振幅状态、口型参数识别与口型覆写层、
// 提取器根 MouthOpening 迁移恒 0 曲线的去重。全部合成数据，不依赖真实资产与 Audio。
import { suite } from "../helpers/suite.mjs";
import { makeCoreModel } from "../helpers/fakes.mjs";
import {
  parseWavPcm,
  wavRmsAt,
  voiceAmplitude,
  playVoice,
  stopVoice,
  DEFAULT_VOICE_VOLUME,
  setVoiceVolume,
} from "../../../src/stage/voice.js";
import {
  createLipSync,
  detectMouthParams,
} from "../../../src/l2d/fx/lipsync.js";
import {
  convertClip,
  CRC_MOUTH,
  CRC_VALUE,
} from "../../../scripts/extract/l2d/motion3.js";

const { check, eq, section, finish } = suite("mouth lip sync");

function buildWavPcm16(samples, sampleRate = 8000, channels = 1) {
  const dataSize = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  const tag = (off, s) => {
    for (let i = 0; i < s.length; i++) u8[off + i] = s.charCodeAt(i);
  };
  tag(0, "RIFF");
  dv.setUint32(4, 36 + dataSize, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, channels, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * channels * 2, true);
  dv.setUint16(32, channels * 2, true);
  dv.setUint16(34, 16, true);
  tag(36, "data");
  dv.setUint32(40, dataSize, true);
  for (let i = 0; i < samples.length; i++) {
    dv.setInt16(44 + i * 2, Math.round(samples[i] * 32767), true);
  }
  return buf;
}

section("WAV PCM 解析与短窗 RMS");
{
  const samples = new Float32Array(64);
  for (let i = 0; i < samples.length; i++)
    samples[i] = i < 32 ? 0.5 : 0;
  const wav = parseWavPcm(buildWavPcm16(samples, 8000));
  check("解析 mono PCM16 WAV", wav?.sampleRate === 8000 && wav.channels === 1);
  eq("采样帧数", wav.samples.length, 64);
  check("采样值还原", Math.abs(wav.samples[0] - 0.5) < 0.001);
  check("前段 0.5 振幅 RMS", Math.abs(wavRmsAt(wav, 0.002, 16) - 0.5) < 0.01);
  eq("后段静音 RMS 为 0", wavRmsAt(wav, 0.006, 16), 0);
  eq("非法数据返回 null", parseWavPcm(new Uint8Array([1, 2, 3, 4])), null);

  const stereo = parseWavPcm(
    buildWavPcm16(new Float32Array([1, -1, 0.5, 0.5]), 8000, 2),
  );
  eq("立体声混单声道", Array.from(stereo.samples), [0, 0.5]);
}

section("voiceAmplitude 跟随音频播放进度");
{
  const created = [];
  class FakeAudio {
    constructor(url) {
      this.url = url;
      this.volume = 1;
      this.paused = false;
      this.ended = false;
      this.currentTime = 0;
      created.push(this);
    }
    addEventListener() {}
    play() {
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    removeAttribute() {}
    load() {}
  }
  const prevAudio = globalThis.Audio;
  const prevFetch = globalThis.fetch;
  globalThis.Audio = FakeAudio;
  const signal = new Float32Array(8000);
  for (let i = 0; i < signal.length; i++) signal[i] = 0.25;
  globalThis.fetch = async () => ({
    ok: true,
    arrayBuffer: async () => buildWavPcm16(signal, 8000),
  });
  setVoiceVolume(DEFAULT_VOICE_VOLUME, false);
  eq("无语音时振幅为 null", voiceAmplitude(), null);
  playVoice(["/models/x/voice/a.wav"]);
  created[0].currentTime = 0.25;
  const beforeLoad = voiceAmplitude();
  check(
    "解析未就绪先返回合成包络",
    typeof beforeLoad === "number" && beforeLoad > 0 && beforeLoad <= 1,
  );
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
  check(
    "PCM 就绪后按播放位置取 RMS",
    Math.abs(voiceAmplitude() - 0.25) < 0.01,
  );
  created[0].ended = true;
  eq("播放结束后返回 null", voiceAmplitude(), null);
  stopVoice();
  eq("停止后返回 null", voiceAmplitude(), null);
  if (prevAudio === undefined) delete globalThis.Audio;
  else globalThis.Audio = prevAudio;
  if (prevFetch === undefined) delete globalThis.fetch;
  else globalThis.fetch = prevFetch;
}

section("口型参数识别与语音驱动覆写");
{
  eq("优先 ParamMouthOpenY", detectMouthParams(["ParamMouthForm", "ParamMouthOpenY"]), [
    "ParamMouthOpenY",
  ]);
  eq("正则识别 open/kai 特例", detectMouthParams(["ParamELMouthOpenAuto", "X"]), [
    "ParamELMouthOpenAuto",
  ]);
  eq("识别非常规命名口参数", detectMouthParams(["ParamZ22", "ParamMouthForm"]), [
    "ParamZ22",
    "ParamMouthForm",
  ]);

  const core = makeCoreModel({
    ParamMouthOpenY: { default: 0, min: 0, max: 1 },
  });
  let amp = 0.2;
  let now = 0;
  const lip = createLipSync(core, { params: ["ParamMouthOpenY"], gain: 4 }, {
    readAmplitude: () => amp,
    now: () => now,
  });
  check("绑定到口参数", lip.bindings.length === 1 && lip.bindings[0].index === 0);
  lip.apply();
  check("0.2 * Gain 4 写入 0.8", Math.abs(core.getParameterValueByIndex(0) - 0.8) < 1e-9);
  amp = 0.6;
  lip.apply();
  eq("振幅超量程钳制 1", core.getParameterValueByIndex(0), 1);
  amp = 0;
  lip.apply();
  eq("语音停顿开口归零", core.getParameterValueByIndex(0), 0);
  amp = 0.1;
  lip.apply();
  check("再次出声恢复张口", core.getParameterValueByIndex(0) > 0);
  amp = null;
  lip.apply();
  eq("语音结束回落默认值", core.getParameterValueByIndex(0), 0);
  core.setParameterValueByIndex(0, 0.33);
  lip.apply();
  eq("无语音后不再干预动作曲线", core.getParameterValueByIndex(0), 0.33);

  // 旧模型无 mouth.json：从 moc 参数名表自动识别
  const oldCore = makeCoreModel({
    ParamMouthOpenY: { default: 0, min: 0, max: 1 },
    Other: { default: 0, min: 0, max: 1 },
  });
  oldCore.getModel = () => ({ parameters: { ids: oldCore._ids } });
  const fallback = createLipSync(oldCore, null, {
    readAmplitude: () => 0.25,
  });
  check("无元数据时按参数名识别", fallback.bindings[0]?.id === "ParamMouthOpenY");
}

section("提取器：恒 0 根 MouthOpening 迁移曲线不覆盖原生口型");
{
  const bindings = [
    { path: 1, attribute: CRC_VALUE },
    { path: 0, attribute: CRC_MOUTH },
  ];
  const pathHash = new Map([[1, "Parameters/ParamMouthOpenY"]]);
  const rootTargets = new Map([
    [CRC_MOUTH, ["ParamMouthOpenY", "Parameter"]],
  ]);
  const dense = (samples) => ({
    m_StreamedClip: { data: [] },
    m_DenseClip: {
      m_CurveCount: 2,
      m_SampleArray: samples,
      m_SampleRate: 4,
      m_BeginTime: 0,
    },
    m_ConstantClip: { data: [] },
  });
  const animatedWithZero = convertClip(
    dense([0, 0, 1, 0, 0, 0, 1, 0]),
    { m_StopTime: 1 },
    bindings,
    pathHash,
    "t",
    () => {},
    rootTargets,
  );
  eq("原生曲线保留且恒 0 迁移曲线被丢弃", animatedWithZero.curves.length, 1);
  eq("保留的是原生口型曲线", animatedWithZero.curves[0].Id, "ParamMouthOpenY");
  check(
    "原生口型仍有非零关键值",
    animatedWithZero.curves[0].Segments.some((v) => v === 1),
  );

  const animatedWithNonZero = convertClip(
    dense([0, 0.5, 1, 0.5, 0, 0.5, 1, 0.5]),
    { m_StopTime: 1 },
    bindings,
    pathHash,
    "t",
    () => {},
    rootTargets,
  );
  eq("迁移曲线非恒 0 时保留并排在末位覆写", animatedWithNonZero.curves.length, 2);
  check(
    "末位为迁移曲线值 0.5",
    animatedWithNonZero.curves[1].Segments.some((v) => v === 0.5),
  );
}

finish();
