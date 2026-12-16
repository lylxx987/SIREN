// 语音资产规划共享件（无 CLI/设备副作用）：pull_voice.js 与 dev/voiceStatus.js 共用
// 拖拽 CV 候选展开、bank/cue 汇总、落盘规划与完成标记约定。

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** 语音资产落盘完成标记（位于模型 voice/ 下）：dev server 打开皮肤时据此校验已下载文件 */
export const VOICE_COMPLETE_MARKER = ".complete";
/** 语音工作缓存目录（默认 .tmp/voice）与已拉取 bank 缓存目录 */
export const VOICE_CACHE_DIR = resolve(ROOT, ".tmp", "voice");
export const VOICE_BANKS_DIR = join(VOICE_CACHE_DIR, "banks");

/** spine meta 拖拽条目里的 action_cv/finish_cv -> 按游戏 PlayCv 规则展开候选 cue 名。 */
export function dragCueNames(meta, groupIndex = 0) {
  const raws = [];
  for (const entry of meta?.dragData?.config ?? []) {
    for (const field of [entry.actionCv, entry.finishCv]) {
      if (typeof field === "string" && field) raws.push(field);
      else if (Array.isArray(field))
        for (const v of field) if (typeof v === "string" && v) raws.push(v);
    }
  }
  const names = [];
  for (const raw of raws) {
    if (groupIndex > 0) names.push(`${raw}_${groupIndex}`);
    names.push(raw);
  }
  return [...new Set(names)];
}

/** 单模型需要的 bank -> cue 候选名集合（普通条目按 manifest.cues + 拖拽 CV 补 main）。 */
export function neededCueNames(manifest, dragNames = []) {
  const out = {};
  const add = (bankName, names) => {
    if (!bankName) return;
    const set = (out[bankName] ??= new Set());
    for (const name of names ?? []) if (name) set.add(name);
  };
  const banks = manifest?.banks ?? {};
  for (const cue of Object.values(manifest?.cues ?? {})) {
    add(banks[cue?.bank], cue?.names);
  }
  if (dragNames.length) add(banks.main, dragNames);
  return Object.fromEntries(
    Object.entries(out).map(([bank, set]) => [bank, [...set].sort()]),
  );
}

/** 该模型实际可复制的语音相对路径列表（voice/<bank>/<cue>.wav），按磁盘上已解码的 cue 过滤。 */
export function planVoiceCopies(manifest, dragNames, hasCue) {
  const paths = [];
  for (const [bankName, names] of Object.entries(
    neededCueNames(manifest, dragNames),
  )) {
    for (const name of names) {
      if (hasCue(bankName, name)) paths.push(`voice/${bankName}/${name}.wav`);
    }
  }
  return [...new Set(paths)].sort();
}

/**
 * 该条目是否已拿到每个所需 bank 的语音文件：缺任一 bank（设备无该 bank、解码失败、
 * 候选用名全不匹配或写入失败）都不算完成，避免写入空/残缺完成标记。
 */
export function voiceEntryComplete(manifest, dragNames, rels) {
  const banks = Object.keys(neededCueNames(manifest, dragNames));
  if (!banks.length || !rels?.length) return false;
  return banks.every((bank) =>
    rels.some((rel) => rel.startsWith(`voice/${bank}/`)),
  );
}
