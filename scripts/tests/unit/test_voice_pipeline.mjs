// 语音资产管线纯逻辑：拖拽 CV 候选展开、bank/cue 需求汇总、模型落盘规划、
// vgmstream-cli 参数与解码器定位。全部合成数据，不访问设备或真实解码器。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { suite } from "../helpers/suite.mjs";
import {
  buildDecodeArgs,
  dragCueNames,
  neededCueNames,
  planVoiceCopies,
  resolveDecoder,
} from "../../pull_voice.js";

const { eq, check, section, finish } = suite("voice pipeline");

const MANIFEST = {
  group_index: 3,
  banks: { main: "cv-10226", battle: "cv-10226-battle", gift: "cv-10226-gift" },
  cues: {
    login: { bank: "main", names: ["login_3", "login"] },
    battle: { bank: "battle", names: ["warcry_3", "warcry"] },
    gift_prefer: { bank: "gift", names: ["present_like"] },
  },
};

section("dragCueNames：action_cv/finish_cv 展开变体与基础名");
{
  const meta = {
    dragData: {
      config: [
        { actionCv: ["cloth", "x"], finishCv: "y" },
        { actionCv: "cloth" },
        { action: "drag" },
      ],
    },
  };
  eq("group_index=3 变体在前并去重", dragCueNames(meta, 3), [
    "cloth_3",
    "cloth",
    "x_3",
    "x",
    "y_3",
    "y",
  ]);
  eq("group_index=0 只取基础名", dragCueNames(meta, 0), [
    "cloth",
    "x",
    "y",
  ]);
  eq("无 dragData 空数组", dragCueNames(null, 3), []);
}

section("neededCueNames：manifest cues + 拖拽 CV 汇总到 bank");
{
  const needed = neededCueNames(MANIFEST, ["cloth_3", "cloth"]);
  eq("main bank 合并词条候选与拖拽 CV", needed["cv-10226"], [
    "cloth",
    "cloth_3",
    "login",
    "login_3",
  ]);
  eq("battle bank", needed["cv-10226-battle"], ["warcry", "warcry_3"]);
  eq("gift bank", needed["cv-10226-gift"], ["present_like"]);
  eq("无 voice bank 时返回空对象", neededCueNames({ cues: {} }, ["x"]), {});
}

section("planVoiceCopies：仅落盘已解码存在的候选");
{
  const available = new Set([
    "cv-10226/login_3.wav",
    "cv-10226/cloth.wav",
    "cv-10226-gift/present_like.wav",
  ]);
  const paths = planVoiceCopies(MANIFEST, ["cloth_3", "cloth"], (bank, name) =>
    available.has(`${bank}/${name}.wav`),
  );
  eq("命中文件按相对路径输出", paths, [
    "voice/cv-10226-gift/present_like.wav",
    "voice/cv-10226/cloth.wav",
    "voice/cv-10226/login_3.wav",
  ]);
  eq(
    "无可用文件返回空数组",
    planVoiceCopies(MANIFEST, [], () => false),
    [],
  );
}

section("解码参数与解码器定位");
{
  eq("vgmstream 解码参数（忽略循环 + 全部 subsong + ?n 命名）", buildDecodeArgs(
    join("cache", "cv-1.acb"),
    join("cache", "wav"),
  ), [
    "-i",
    "-S",
    "0",
    "-o",
    join(join("cache", "wav"), "?n.wav"),
    join("cache", "cv-1.acb"),
  ]);
  eq("显式路径存在时采用", resolveDecoder({ explicit: process.execPath }), process.execPath);
  eq("显式路径不存在返回 null", resolveDecoder({ explicit: join("no-such-dir", "vgm") }), null);
  eq(
    "VGMSTREAM_CLI 环境变量",
    resolveDecoder({
      root: join("no-such-root", "voice-test"),
      env: { VGMSTREAM_CLI: process.execPath, PATH: "" },
    }),
    process.execPath,
  );
  check(
    "无 bunded/环境变量/显式时返回 null",
    resolveDecoder({
      root: join("no-such-root", "voice-test"),
      env: { PATH: "" },
    }) === null,
  );
  const bundledRoot = mkdtempSync(join(tmpdir(), "vgm-bundled-"));
  const bundledDir = join(bundledRoot, "tools", "vgmstream");
  mkdirSync(bundledDir, { recursive: true });
  const bundledName =
    process.platform === "win32" ? "vgmstream-cli.exe" : "vgmstream-cli";
  const bundledExe = join(bundledDir, bundledName);
  writeFileSync(bundledExe, "");
  eq(
    "tools/vgmstream 随仓解码器可被定位",
    resolveDecoder({ root: bundledRoot, env: { PATH: "" } }),
    bundledExe,
  );
  rmSync(bundledRoot, { recursive: true, force: true });
}

finish();
