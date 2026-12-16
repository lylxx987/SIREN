// 已烘焙模型的语音资产就绪判定与本地 bank 缓存判定：
// 打开皮肤时由 /api/voice/status 决定是否弹下载确认，/api/device?mode=voice 决定是否需要 adb。

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  dragCueNames,
  neededCueNames,
  VOICE_BANKS_DIR,
  VOICE_COMPLETE_MARKER,
} from "../voicePlan.js";

export { VOICE_BANKS_DIR };

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

export function voiceManifestOf(modelDir, modelId) {
  return readJson(join(modelDir, `${modelId}.voice.json`));
}

export function voiceDragNamesOf(modelDir, modelId, manifest) {
  const spineMeta = readJson(join(modelDir, `${modelId}.spine.json`));
  return spineMeta
    ? dragCueNames(spineMeta, Number(manifest?.group_index ?? 0) || 0)
    : [];
}

/** 模型需要落盘的候选 WAV 相对路径（含拖拽 CV 候选），用于判断语音资产是否已在盘。 */
export function voiceAssetPaths(manifest, dragNames = []) {
  const out = [];
  for (const [bankName, names] of Object.entries(
    neededCueNames(manifest, dragNames),
  )) {
    for (const name of names) out.push(`voice/${bankName}/${name}.wav`);
  }
  return out;
}

function readMarkerFiles(path) {
  try {
    const data = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(data?.files) ? data.files : null;
  } catch {
    return null;
  }
}

/**
 * 打开皮肤时的语音资产状态：
 * needsDownload = 该皮肤存在可下载的语音清单（manifest 缺省视为待回填，先跑一次语音任务）
 * ready = 完成标记清单里的文件都在盘，或本地已有覆盖主 bank 的预期 WAV；
 * 空标记 / 只剩非主 bank 文件（如仅 gift）不视为已下载
 */
export function voiceStatus(modelDir, modelId, exists = existsSync) {
  const manifest = voiceManifestOf(modelDir, modelId);
  if (!manifest)
    return { needsDownload: true, ready: false, reason: "missing-manifest" };
  if (!manifest.banks?.main)
    return { needsDownload: false, ready: true, reason: "no-voice" };
  const dragNames = voiceDragNamesOf(modelDir, modelId, manifest);
  const paths = voiceAssetPaths(manifest, dragNames);
  if (!paths.length)
    return { needsDownload: false, ready: true, reason: "no-cues" };
  const mainPrefix = `voice/${manifest.banks.main}/`;
  const needsMain = paths.some((rel) => rel.startsWith(mainPrefix));
  const isMain = (rel) => rel.startsWith(mainPrefix);
  const assetExists = (rel) => exists(join(modelDir, rel));
  const present = paths.filter(assetExists);
  const assetsReady =
    present.length > 0 && (!needsMain || present.some(isMain));
  const markerPath = join(modelDir, "voice", VOICE_COMPLETE_MARKER);
  if (exists(markerPath)) {
    const listed = readMarkerFiles(markerPath);
    if (listed) {
      const expected = new Set(paths);
      const valid = listed.filter(
        (rel) => typeof rel === "string" && expected.has(rel),
      );
      if (
        valid.length > 0 &&
        (!needsMain || valid.some(isMain)) &&
        valid.every(assetExists)
      )
        return { needsDownload: true, ready: true, reason: "complete" };
    } else if (assetsReady) {
      // 旧版纯时间戳标记同样要实际文件校验，不单独信任标记本身
      return { needsDownload: true, ready: true, reason: "complete" };
    }
  }
  if (assetsReady) return { needsDownload: true, ready: true, reason: "assets" };
  return { needsDownload: true, ready: false, reason: "missing-assets" };
}

/** 侧栏语音标记：none=无语音资源 / ready=已下载 / missing=缺语音待下载。 */
export function voiceStateOf(modelDir, modelId, exists = existsSync) {
  const status = voiceStatus(modelDir, modelId, exists);
  if (!status.needsDownload) return "none";
  return status.ready ? "ready" : "missing";
}

/** 语音拉取是否需要 adb 设备：有任一所需 bank 本地缓存缺失/为空即需要；清单缺失保守返回 true。 */
export function voiceNeedsDevice(
  modelDir,
  modelId,
  banksDir = VOICE_BANKS_DIR,
  exists = existsSync,
) {
  const manifest = voiceManifestOf(modelDir, modelId);
  if (!manifest) return true;
  if (!manifest.banks?.main) return false;
  const dragNames = voiceDragNamesOf(modelDir, modelId, manifest);
  const banks = Object.keys(neededCueNames(manifest, dragNames));
  if (!banks.length) return false;
  return banks.some((bank) => {
    const file = join(banksDir, `${bank}.b`);
    if (!exists(file)) return true;
    try {
      return statSync(file).size <= 0;
    } catch {
      return true;
    }
  });
}
