// 语音资产就绪判定（打开皮肤是否弹下载弹层）与本地 bank 缓存判定（是否需要 adb）。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { suite } from "../helpers/suite.mjs";
import {
  voiceAssetPaths,
  voiceNeedsDevice,
  voiceStateOf,
  voiceStatus,
} from "../../dev/voiceStatus.js";
import { VOICE_COMPLETE_MARKER } from "../../pull_voice.js";

const { eq, check, section, finish } = suite("voice status");

const root = mkdtempSync(join(tmpdir(), "voice-status-"));
const model = (name) => join(root, name);
const writeJson = (path, data) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(data));
};

const baseManifest = {
  skin_id: "linuo_3",
  painting: "linuo_3",
  ship_group: 1,
  group_index: 0,
  voice_key: 10226,
  banks: { main: "cv-10226", battle: null, gift: null },
  cues: {
    login: { bank: "main", names: ["login", "main_1"] },
    touch: { bank: "main", names: ["touch_body"] },
  },
};

section("voiceAssetPaths");
{
  const paths = voiceAssetPaths(baseManifest);
  check("含普通词条候选", paths.includes("voice/cv-10226/login.wav"));
  check("含全部候选变体", paths.includes("voice/cv-10226/main_1.wav"));
  eq("路径来自 banks 值而非 key", paths.some((p) => p.includes("/main/")), false);

  const drag = voiceAssetPaths(baseManifest, ["touch_cloth"]);
  check("含 spine 拖拽候选", drag.includes("voice/cv-10226/touch_cloth.wav"));
}

section("voiceStatus");
{
  const missing = model("case-missing-manifest");
  mkdirSync(missing, { recursive: true });
  eq("无 voice.json 视为待下载", voiceStatus(missing, "linuo_3"), {
    needsDownload: true,
    ready: false,
    reason: "missing-manifest",
  });

  const noVoice = model("case-no-voice");
  writeJson(join(noVoice, "x.voice.json"), {
    ...baseManifest,
    banks: {},
    cues: {},
  });
  eq("无主语音 bank 视为无需下载", voiceStatus(noVoice, "x"), {
    needsDownload: false,
    ready: true,
    reason: "no-voice",
  });

  const noCues = model("case-no-cues");
  writeJson(join(noCues, "x.voice.json"), {
    ...baseManifest,
    cues: {},
  });
  eq("有主 bank 但无词条候选视为无需下载", voiceStatus(noCues, "x"), {
    needsDownload: false,
    ready: true,
    reason: "no-cues",
  });

  const missingAssets = model("case-missing-assets");
  writeJson(join(missingAssets, "x.voice.json"), baseManifest);
  eq("有清单但从没落盘 WAV 视为待下载", voiceStatus(missingAssets, "x"), {
    needsDownload: true,
    ready: false,
    reason: "missing-assets",
  });

  const marker = model("case-marker");
  writeJson(join(marker, "x.voice.json"), baseManifest);
  mkdirSync(join(marker, "voice"), { recursive: true });
  writeFileSync(join(marker, "voice", VOICE_COMPLETE_MARKER), "");
  eq("完成标记视为已下载", voiceStatus(marker, "x"), {
    needsDownload: true,
    ready: true,
    reason: "complete",
  });

  const assets = model("case-assets");
  writeJson(join(assets, "x.voice.json"), baseManifest);
  mkdirSync(join(assets, "voice", "cv-10226"), { recursive: true });
  writeFileSync(join(assets, "voice", "cv-10226", "main_1.wav"), "RIFF");
  eq("已有任一预期 WAV 视为已下载", voiceStatus(assets, "x"), {
    needsDownload: true,
    ready: true,
    reason: "assets",
  });

  const spineDrag = model("case-spine-drag");
  writeJson(join(spineDrag, "x.voice.json"), {
    ...baseManifest,
    group_index: 3,
  });
  writeJson(join(spineDrag, "x.spine.json"), {
    dragData: { config: [{ actionCv: "touch_cloth" }] },
  });
  mkdirSync(join(spineDrag, "voice", "cv-10226"), { recursive: true });
  writeFileSync(join(spineDrag, "voice", "cv-10226", "touch_cloth_3.wav"), "RIFF");
  eq("spine 拖拽候选 WAV 也计入已下载", voiceStatus(spineDrag, "x"), {
    needsDownload: true,
    ready: true,
    reason: "assets",
  });
}

section("voiceStateOf 侧栏标记");
{
  const ready = model("state-ready");
  writeJson(join(ready, "x.voice.json"), baseManifest);
  mkdirSync(join(ready, "voice"), { recursive: true });
  writeFileSync(join(ready, "voice", VOICE_COMPLETE_MARKER), "");
  eq("已下载标 ready", voiceStateOf(ready, "x"), "ready");

  const missing = model("state-missing");
  writeJson(join(missing, "x.voice.json"), baseManifest);
  eq("缺语音标 missing", voiceStateOf(missing, "x"), "missing");

  const none = model("state-none");
  writeJson(join(none, "x.voice.json"), {
    ...baseManifest,
    banks: {},
    cues: {},
  });
  eq("无语音资源标 none", voiceStateOf(none, "x"), "none");
}

section("voiceNeedsDevice");
{
  const dir = model("case-banks");
  writeJson(join(dir, "x.voice.json"), baseManifest);
  const banksA = model("banks-a");
  const banksB = model("banks-b");
  const banksC = model("banks-c");
  mkdirSync(banksA, { recursive: true });
  mkdirSync(banksB, { recursive: true });
  mkdirSync(banksC, { recursive: true });
  writeFileSync(join(banksB, "cv-10226.b"), "");
  writeFileSync(join(banksC, "cv-10226.b"), "ACB");

  eq("无 bank 缓存需要设备", voiceNeedsDevice(dir, "x", banksA), true);
  eq("空 bank 缓存需要设备", voiceNeedsDevice(dir, "x", banksB), true);
  eq("bank 缓存齐备无需设备", voiceNeedsDevice(dir, "x", banksC), false);

  const noManifest = model("banks-no-manifest");
  mkdirSync(noManifest, { recursive: true });
  eq("清单缺失保守要求设备（供回填后拉取）", voiceNeedsDevice(noManifest, "x", banksC), true);

  const noVoice = model("banks-no-voice");
  writeJson(join(noVoice, "x.voice.json"), {
    ...baseManifest,
    banks: {},
    cues: {},
  });
  eq("无语音清单无需设备", voiceNeedsDevice(noVoice, "x", banksA), false);
}

rmSync(root, { recursive: true, force: true });
finish();
