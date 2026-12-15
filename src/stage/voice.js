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
let session = 0;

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
      return;
    }
    const audio = new Audio(url);
    audio.volume = voiceGain();
    current = audio;
    let settled = false;
    const fail = () => {
      if (settled || ticket !== session || current !== audio) return;
      settled = true;
      current = null;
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
