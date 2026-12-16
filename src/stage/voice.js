/**
 * 状态触发面板语音播放：按 <id>.voice.json 的 cues/banks 解析模型目录下的 WAV。
 * 文件约定：模型同目录 voice/<bankName>/<cue>.wav（bankName = voice.json 的 banks[bank]，
 * 如 cv-10226 / cv-10226-battle）；候选按 names 优先序逐个尝试，缺文件自动回落下一个。
 */
import { resolveAssetUrl, siblingModelUrl } from "../platform/assets.js";

/**
 * 动作/动画名 -> character_voice 词条 key（游戏 character_voice 表的 l2d_action 映射）。
 * 未烘焙 profile.json 的回退清单与 spine 触发面板只有动作名，点击时靠本表找语音词条；
 * Ex 动作带 `_ex` 后缀，映射到对应词条的 `<key>_ex`（主界面 main_N -> mainN）。
 */
const ACTION_VOICE_KEYS = {
  unlock: "unlock",
  login: "login",
  detail: "detail",
  touch_body: "touch",
  touch_special: "touch2",
  touch_head: "headtouch",
  mission: "mission",
  mission_complete: "mission_complete",
  mail: "mail",
  home: "home",
  feeling1: "feeling1",
  feeling2: "feeling2",
  feeling3: "feeling3",
  feeling4: "feeling4",
  feeling5: "feeling5",
  wedding: "propose",
  complete: "expedition",
  upgrade: "upgrade",
  battle: "battle",
  win_mvp: "win_mvp",
  lose: "lose",
  skill: "skill",
  hp_warning: "hp_warning",
};

export function voiceKeyForAction(action) {
  if (typeof action !== "string" || !action) return null;
  const ex = action.endsWith("_ex");
  const base = ex ? action.slice(0, -3) : action;
  const main = /^main_(\d+)$/.exec(base);
  const key = main ? `main${main[1]}` : (ACTION_VOICE_KEYS[base] ?? null);
  if (!key) return null;
  return ex ? `${key}_ex` : key;
}

const toUrls = (modelUrl, bankName, names) =>
  [...new Set(names)].map((name) =>
    resolveAssetUrl(
      siblingModelUrl(modelUrl, `voice/${bankName}/${name}.wav`),
    ),
  );

/** 由词条 key 解析候选播放地址；无清单/无 bank/词条无语音时返回空数组 */
export function voiceUrls(modelUrl, manifest, key) {
  const cue = manifest?.cues?.[key];
  const bankName = manifest?.banks?.[cue?.bank];
  if (!modelUrl || !cue || !bankName) return [];
  return toUrls(modelUrl, bankName, cue.names ?? []);
}

/** 由动作/动画组名解析候选地址（点击反应等按动作名播报的共用入口；动作无对应词条时返回空数组） */
export function voiceActionUrls(modelUrl, manifest, action) {
  const key = voiceKeyForAction(action);
  return key ? voiceUrls(modelUrl, manifest, key) : [];
}

/**
 * spine 拖拽 CV（ship_drag_datas 的 action_cv/finish_cv）解析候选地址：
 * 游戏 SpinePainting.PlayCv 固定走主 bank，cue 为 <raw>_<group_index>（缺变体回落基础名），
 * raw 本身恰好是 manifest 词条 key 时优先按该词条候选解析。
 */
export function voiceDragUrls(modelUrl, manifest, rawCue) {
  if (!modelUrl || !manifest || typeof rawCue !== "string" || !rawCue)
    return [];
  if (Object.hasOwn(manifest.cues ?? {}, rawCue))
    return voiceUrls(modelUrl, manifest, rawCue);
  const bankName = manifest.banks?.main;
  if (!bankName) return [];
  const groupIndex = Number(manifest.group_index ?? 0) || 0;
  const names = groupIndex > 0 ? [`${rawCue}_${groupIndex}`, rawCue] : [rawCue];
  return toUrls(modelUrl, bankName, names);
}

let current = null;
let currentUrl = null;
let session = 0;
let wavState = { url: null, status: "idle", pcm: null };
let playbackClock = { media: null, wall: 0 };

const clockNow = () =>
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();

function resetPlaybackClock() {
  playbackClock = { media: null, wall: 0 };
}

/**
 * 播放位置（秒）：currentTime 更新间隔可能粗于渲染帧，值未变时用墙钟外推，
 * 上限 0.25s 防止暂停/缓冲时跑飞；currentTime 变化即重新对齐。
 */
function playbackSeconds() {
  if (!current) return 0;
  const media = Number(current.currentTime) || 0;
  const wall = clockNow();
  if (playbackClock.media === null || media !== playbackClock.media) {
    playbackClock = { media, wall };
    return media;
  }
  const elapsed = Math.min(
    0.25,
    Math.max(0, (wall - playbackClock.wall) / 1000),
  );
  let t = media + elapsed;
  const pcm = wavState.status === "ready" ? wavState.pcm : null;
  if (pcm?.samples?.length && pcm.sampleRate) {
    t = Math.min(t, pcm.samples.length / pcm.sampleRate);
  } else if (
    Number.isFinite(current.duration) &&
    current.duration > 0 &&
    t > current.duration
  ) {
    t = current.duration;
  }
  return t;
}

/** 解析 RIFF WAVE PCM（8/16/24/32-bit 整数或 32-bit float）为单声道 Float32 采样 */
export function parseWavPcm(input) {
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (u8.byteLength < 12) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const tag = (o) =>
    String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  let format = null;
  let dataOff = -1;
  let dataLen = 0;
  for (let pos = 12; pos + 8 <= u8.byteLength; ) {
    const id = tag(pos);
    const size = dv.getUint32(pos + 4, true);
    if (id === "fmt " && size >= 16 && pos + 24 <= u8.byteLength) {
      let fmt = dv.getUint16(pos + 8, true);
      const channels = dv.getUint16(pos + 10, true);
      const sampleRate = dv.getUint32(pos + 12, true);
      const blockAlign = dv.getUint16(pos + 20, true);
      const bits = dv.getUint16(pos + 22, true);
      // WAVE_FORMAT_EXTENSIBLE：真实格式在 SubFormat GUID 前 2 字节
      if (fmt === 0xfffe && size >= 40 && pos + 34 <= u8.byteLength) {
        fmt = dv.getUint16(pos + 32, true);
      }
      format = { fmt, channels, sampleRate, blockAlign, bits };
    } else if (id === "data") {
      dataOff = pos + 8;
      dataLen = Math.min(size, u8.byteLength - dataOff);
      break;
    }
    pos += 8 + size + (size & 1);
  }
  if (!format || dataOff < 0) return null;
  const { fmt, channels, sampleRate, bits } = format;
  const bytesPerSample = Math.floor(bits / 8);
  if (!channels || !sampleRate || !bytesPerSample) return null;
  if (!((fmt === 1 && [8, 16, 24, 32].includes(bits)) || (fmt === 3 && bits === 32)))
    return null;
  const blockAlign = format.blockAlign || bytesPerSample * channels;
  if (!blockAlign) return null;
  const frames = Math.floor(dataLen / blockAlign);
  const samples = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const base = dataOff + f * blockAlign;
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      const o = base + c * bytesPerSample;
      let v;
      if (fmt === 3) v = dv.getFloat32(o, true);
      else if (bits === 8) v = (u8[o] - 128) / 128;
      else if (bits === 16) v = dv.getInt16(o, true) / 32768;
      else if (bits === 24) {
        const s = u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16);
        v = (s & 0x800000 ? s - 0x1000000 : s) / 8388608;
      } else v = dv.getInt32(o, true) / 2147483648;
      sum += v;
    }
    samples[f] = sum / channels;
  }
  return { sampleRate, channels, samples };
}

/** 取播放时间点附近 windowSize 采样的 RMS（0..1），对齐 Cubism 口型输入的短窗采样口径 */
const RMS_WINDOW_SECONDS = 0.025;
export function wavRmsAt(wav, seconds, windowSize = 0) {
  const samples = wav?.samples;
  if (!samples?.length) return 0;
  const center = Math.round((Number(seconds) || 0) * (wav.sampleRate || 44100));
  const win =
    windowSize > 0
      ? Math.floor(windowSize)
      : Math.max(1, Math.round((wav.sampleRate || 44100) * RMS_WINDOW_SECONDS));
  const half = Math.floor(win / 2);
  const start = Math.max(0, Math.min(samples.length - 1, center - half));
  const end = Math.min(samples.length, start + win);
  let sum = 0;
  for (let i = start; i < end; i++) sum += samples[i] * samples[i];
  const n = end - start;
  return n > 0 ? Math.min(1, Math.sqrt(sum / n)) : 0;
}

function syntheticAmplitude(t) {
  return 0.12 + 0.14 * Math.abs(Math.sin(t * 13 + Math.sin(t * 3.7) * 0.8));
}

function ensureWavLoaded(url) {
  if (wavState.url === url && wavState.status !== "idle") return;
  wavState = { url, status: "idle", pcm: null };
  if (typeof fetch !== "function") {
    wavState.status = "failed";
    return;
  }
  wavState.status = "loading";
  const ticket = session;
  fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    })
    .then((buf) => {
      if (ticket !== session || wavState.url !== url) return;
      const pcm = parseWavPcm(buf);
      if (!pcm) {
        wavState.status = "failed";
        return;
      }
      wavState.pcm = pcm;
      wavState.status = "ready";
    })
    .catch(() => {
      if (ticket === session && wavState.url === url) wavState.status = "failed";
    });
}

/**
 * 当前语音的口型振幅 0..1；无语音播放时返回 null。
 * PCM 就绪按播放进度取约 25ms 窗口（按采样率缩放）的 RMS；解析不可用/未就绪时用合成包络兜底，保证有说话口型。
 */
export function voiceAmplitude() {
  if (!current) return null;
  if (current.ended || current.paused) return null;
  if (currentUrl && wavState.url !== currentUrl) ensureWavLoaded(currentUrl);
  const t = playbackSeconds();
  if (wavState.status === "ready") return wavRmsAt(wavState.pcm, t);
  return syntheticAmplitude(t);
}

/** 语音音量与静音：模块级状态，播放层与音量条 UI 共用；localStorage 持久化（默认 80%） */
export const DEFAULT_VOICE_VOLUME = 0.8;
const VOLUME_STORAGE_KEY = "l2d.voiceVolume";
const MUTE_STORAGE_KEY = "l2d.voiceMuted";

const clampVolume = (v) => Math.min(1, Math.max(0, v));

function readStoredVolume() {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_VOICE_VOLUME;
    const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
    if (raw === null) return DEFAULT_VOICE_VOLUME;
    const n = Number(raw);
    return Number.isFinite(n) ? clampVolume(n / 100) : DEFAULT_VOICE_VOLUME;
  } catch {
    return DEFAULT_VOICE_VOLUME;
  }
}

function readStoredMuted() {
  try {
    return (
      typeof localStorage !== "undefined" &&
      localStorage.getItem(MUTE_STORAGE_KEY) === "1"
    );
  } catch {
    return false;
  }
}

let volume = readStoredVolume();
let muted = readStoredMuted();

/** 当前生效增益（静音时为 0） */
export function voiceGain() {
  return muted ? 0 : volume;
}

/** 当前音量档位 0..1（静音时仍保留原档位，便于取消静音恢复） */
export function getVoiceVolume() {
  return volume;
}

export function isVoiceMuted() {
  return muted;
}

function applyVoiceGain() {
  if (!current) return;
  try {
    current.volume = voiceGain();
  } catch {
    /* 音频元素不可写 volume 时静默 */
  }
}

export function setVoiceVolume(value, persist = true) {
  const n = Number(value);
  if (!Number.isFinite(n)) return;
  volume = clampVolume(n);
  applyVoiceGain();
  if (!persist) return;
  try {
    localStorage.setItem(VOLUME_STORAGE_KEY, String(Math.round(volume * 100)));
  } catch {
    /* 隐私模式下写入失败不影响播放 */
  }
}

export function setVoiceMuted(value, persist = true) {
  muted = !!value;
  applyVoiceGain();
  if (!persist) return;
  try {
    localStorage.setItem(MUTE_STORAGE_KEY, muted ? "1" : "0");
  } catch {
    /* 隐私模式下写入失败不影响播放 */
  }
}

/** 停止当前语音并作废在途候选链 */
export function stopVoice() {
  session++;
  wavState = { url: null, status: "idle", pcm: null };
  currentUrl = null;
  resetPlaybackClock();
  if (!current) return;
  current.pause();
  current.removeAttribute("src");
  current.load();
  current = null;
}

/** 播放候选列表：失败/缺文件切下一条；被新调用打断则旧候选链作废 */
export function playVoice(urls) {
  stopVoice();
  const ticket = session;
  let i = 0;
  const tryNext = () => {
    if (ticket !== session) return;
    const url = urls[i++];
    if (!url) {
      current = null;
      currentUrl = null;
      wavState = { url: null, status: "idle", pcm: null };
      return;
    }
    const audio = new Audio(url);
    audio.volume = voiceGain();
    current = audio;
    currentUrl = url;
    wavState = { url: null, status: "idle", pcm: null };
    resetPlaybackClock();
    let settled = false;
    const fail = () => {
      if (settled || ticket !== session || current !== audio) return;
      settled = true;
      current = null;
      currentUrl = null;
      wavState = { url: null, status: "idle", pcm: null };
      resetPlaybackClock();
      tryNext();
    };
    audio.addEventListener("error", fail, { once: true });
    audio.play().catch((err) => {
      // 自动播放策略拒绝不是文件缺失，不切候选
      if (err?.name === "NotAllowedError") return;
      fail();
    });
  };
  tryNext();
}
