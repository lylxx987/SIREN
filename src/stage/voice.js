/**
 * 状态触发面板语音播放：按 <id>.voice.json 的 cues/banks 解析模型目录下的 WAV。
 * 文件约定：模型同目录 voice/<bankName>/<cue>.wav（bankName = voice.json 的 banks[bank]，
 * 如 cv-10226 / cv-10226-battle）；候选按 names 优先序逐个尝试，缺文件自动回落下一个。
 */
import { resolveAssetUrl, siblingModelUrl } from "../platform/assets.js";

/** 由词条 key 解析候选播放地址；无清单/无 bank/词条无语音时返回空数组 */
export function voiceUrls(modelUrl, manifest, key) {
  const cue = manifest?.cues?.[key];
  const bankName = manifest?.banks?.[cue?.bank];
  if (!modelUrl || !cue || !bankName) return [];
  return (cue.names ?? []).map((name) =>
    resolveAssetUrl(siblingModelUrl(modelUrl, `voice/${bankName}/${name}.wav`)),
  );
}

let current = null;
let session = 0;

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
