// 语音资产拉取与解码：设备 files/AssetBundles/cue/<bank>.b（CRI ACB）经 adb 拉到缓存，
// 用 vgmstream-cli 解码为 WAV，再按 <id>.voice.json 的 cues 候选清单硬链接到模型目录
// voice/<bankName>/<cue>.wav（与查看器播放约定一致，文件本身不入库）。
//
// 用法:
//     node scripts/pull_voice.js [skin_id...]       # 不给 skin_id 则处理 models/ 下全部皮肤
//     node scripts/pull_voice.js linuo_3 --server CN
//
// 选项:
//     --server CN         Lua 快照服务器目录（缺失的 <id>.voice.json 先用快照补齐）
//     --decoder PATH      vgmstream-cli 路径（缺省按 VGMSTREAM_CLI > tools/vgmstream/ > PATH 查找）
//     --serial ADDR       指定 adb -s 设备；多台不同设备时按报错列表指定
//     --host host:port    先 adb connect（模拟器地址）
//     --package PKG       手动指定游戏包名（默认自动匹配 azurlane）
//     --force             忽略本地 bank/解码缓存，重拉重解
//     --progress          输出 [progress] <percent> <label> 供 dev server 进度条解析
//     --cache DIR         工作缓存目录（默认 .tmp/voice）
//
// 说明:
//     - 设备缺某个 bank（如无主语音只有 -gift）属正常，逐 bank 告警跳过；
//     - 只在模型目录写 WAV（models/ 为 gitignore 目录），缓存与中间 .acb 均在 .tmp/voice/；
//     - 解码器 vgmstream-cli（非 npm 依赖）：Windows 版随仓库放在 tools/vgmstream/，
//       其他平台放入 PATH、tools/vgmstream/ 或用 --decoder / VGMSTREAM_CLI 指定；
//       找不到时在需要解码的 bank 前报错退出。

import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

import {
  ADB_PATH,
  adbRun,
  connectHost,
  resolveSerial as resolveDevice,
} from "./adb/connect.js";
import { backfillVoiceModels } from "./bake_voice.js";
import { scanModels } from "./dev/models.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MODELS_DIR = resolve(ROOT, "models");
const REMOTE_CUE_DIR = "files/AssetBundles/cue";
/** 语音资产落盘完成标记（位于模型 voice/ 下）：dev server 打开皮肤时据此判断已下载过 */
export const VOICE_COMPLETE_MARKER = ".complete";

function die(msg) {
  console.error(`错误: ${msg}`);
  process.exit(1);
}

function parseArgs(argv) {
  const args = {
    ids: [],
    server: "CN",
    decoder: null,
    serial: null,
    host: null,
    package: null,
    force: false,
    progress: false,
    cache: resolve(ROOT, ".tmp", "voice"),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case "--server":
        args.server = argv[++i];
        break;
      case "--decoder":
        args.decoder = argv[++i];
        break;
      case "--serial":
        args.serial = argv[++i];
        break;
      case "--host":
        args.host = argv[++i];
        break;
      case "--package":
        args.package = argv[++i];
        break;
      case "--force":
        args.force = true;
        break;
      case "--progress":
        args.progress = true;
        break;
      case "--cache":
        args.cache = resolve(argv[++i]);
        break;
      default:
        if (a.startsWith("--")) die(`未知参数: ${a}`);
        args.ids.push(a);
    }
  }
  return args;
}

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

/** vgmstream-cli 解码参数：忽略循环、全部 subsong、输出文件名用内部 stream name（即 ACB cue 名）。 */
export function buildDecodeArgs(acbPath, outDir) {
  return ["-i", "-S", "0", "-o", join(outDir, "?n.wav"), acbPath];
}

/** 定位 vgmstream-cli：显式路径 > VGMSTREAM_CLI > tools/vgmstream/ > PATH。找不到返回 null。 */
export function resolveDecoder({ explicit = null, root = ROOT, env = process.env } = {}) {
  const existsFile = (p) => {
    try {
      return statSync(p).isFile();
    } catch {
      return false;
    }
  };
  if (explicit) return existsFile(explicit) ? explicit : null;
  if (env.VGMSTREAM_CLI && existsFile(env.VGMSTREAM_CLI))
    return env.VGMSTREAM_CLI;
  const names =
    process.platform === "win32"
      ? ["vgmstream-cli.exe", "vgmstream-cli"]
      : ["vgmstream-cli"];
  for (const name of names) {
    const bundled = resolve(root, "tools", "vgmstream", name);
    if (existsFile(bundled)) return bundled;
  }
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = join(dir, name);
      if (existsFile(candidate)) return candidate;
    }
  }
  return null;
}

function listWavCues(dir) {
  try {
    return new Set(
      readdirSync(dir)
        .filter((f) => f.toLowerCase().endsWith(".wav"))
        .map((f) => f.slice(0, -4)),
    );
  } catch {
    return new Set();
  }
}

function linkOrCopy(src, dest) {
  mkdirSync(dirname(dest), { recursive: true });
  try {
    linkSync(src, dest);
  } catch {
    copyFileSync(src, dest);
  }
}

function detectPackage(serial, override) {
  if (override) return override;
  const out = adbRun(["shell", "pm", "list", "packages"], { serial });
  const pkgs = out
    .replace(/\r/g, "")
    .split("\n")
    .filter(
      (ln) =>
        ln.startsWith("package:") && ln.toLowerCase().includes("azurlane"),
    )
    .map((ln) => ln.split(":", 2)[1]);
  if (!pkgs.length)
    throw new Error(
      "未在 pm list packages 中找到 azurlane 相关包名，请用 --package 手动指定",
    );
  if (pkgs.length > 1)
    throw new Error(`找到多个候选包名 [${pkgs.join(", ")}]，请用 --package 指定其一`);
  return pkgs[0];
}

function modelDirOf(model) {
  return resolve(MODELS_DIR, ...model.url.split("/").slice(2, -1));
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function runVoice(args) {
  const report = (percent, label) => {
    if (!args.progress) return;
    console.log(`[progress] ${Math.max(0, Math.min(100, Math.round(percent)))} ${label}`);
  };
  report(0, "准备语音资源");
  const allModels = scanModels(MODELS_DIR);
  const byId = new Map(allModels.map((m) => [m.id.toLowerCase(), m]));
  const targets = [];
  if (args.ids.length) {
    for (const id of args.ids) {
      const model = byId.get(String(id).toLowerCase());
      if (!model) die(`models/ 中没有已烘焙皮肤: ${id}`);
      if (!targets.includes(model)) targets.push(model);
    }
  } else {
    targets.push(...allModels);
  }
  if (!targets.length) {
    console.log("models/ 下没有可处理的皮肤。");
    return;
  }

  // 存量模型先补齐缺失的 voice.json（新提取产物已有；快照缺失时只跳过缺清单的模型）
  const missingManifest = targets.filter(
    (m) => !existsSync(join(modelDirOf(m), `${m.id}.voice.json`)),
  );
  if (missingManifest.length) {
    try {
      backfillVoiceModels({
        root: ROOT,
        server: args.server,
        ids: missingManifest.map((m) => m.id),
        log: console,
      });
    } catch (err) {
      console.warn(`警告: 补齐 voice.json 失败（${err.message}），仅使用已有清单`);
    }
  }

  const entries = [];
  for (const model of targets) {
    const dir = modelDirOf(model);
    const manifest = readJson(join(dir, `${model.id}.voice.json`));
    if (!manifest) {
      console.warn(`警告: 跳过 ${model.id}（缺少 voice.json）`);
      continue;
    }
    if (!manifest.banks?.main) continue;
    const spineMeta = readJson(join(dir, `${model.id}.spine.json`));
    const dragNames = spineMeta
      ? dragCueNames(spineMeta, Number(manifest.group_index ?? 0) || 0)
      : [];
    entries.push({ model, dir, manifest, dragNames });
  }
  if (!entries.length) {
    console.log("没有需要拉取语音的皮肤（清单缺失或 voice_key 无语音）。");
    report(100, "无可下载语音");
    return;
  }

  const needed = new Map(); // bankName -> Set(cueName)
  for (const entry of entries) {
    for (const [bank, names] of Object.entries(
      neededCueNames(entry.manifest, entry.dragNames),
    )) {
      const set = needed.get(bank) ?? new Set();
      for (const name of names) set.add(name);
      needed.set(bank, set);
    }
  }

  const bankDir = join(args.cache, "banks");
  const acbDir = join(args.cache, "acb");
  const wavRoot = join(args.cache, "wav");

  const banks = [...needed.keys()].sort();
  const plan = banks.map((bank) => {
    const bankFile = join(bankDir, `${bank}.b`);
    const outDir = join(wavRoot, bank);
    const cachedBank =
      !args.force &&
      existsSync(bankFile) &&
      (() => {
        try {
          return statSync(bankFile).size > 0;
        } catch {
          return false;
        }
      })();
    return {
      bank,
      bankFile,
      outDir,
      willPull: !cachedBank,
      willDecode: !cachedBank || listWavCues(outDir).size === 0,
    };
  });

  let decoder = null;
  if (plan.some((p) => p.willDecode)) {
    decoder = resolveDecoder({
      explicit: args.decoder,
      root: ROOT,
      env: process.env,
    });
    if (!decoder)
      die(
        "未找到 vgmstream-cli（可放入 tools/vgmstream/、加入 PATH，或用 --decoder / VGMSTREAM_CLI 指定）",
      );
  }
  mkdirSync(bankDir, { recursive: true });
  mkdirSync(acbDir, { recursive: true });
  mkdirSync(wavRoot, { recursive: true });
  report(5, "准备语音资源");

  let device = null;
  const ensureDevice = () => {
    if (device) return device;
    if (!existsSync(ADB_PATH)) throw new Error(`未找到 ${ADB_PATH}`);
    if (args.host) {
      const out = connectHost(args.host);
      if (out?.trim()) console.log(out.trim());
    }
    const resolved = resolveDevice({
      serial: args.serial,
      host: args.host,
      scan: true,
    });
    if (resolved.converged)
      console.log(
        `多路连接收敛到 ${resolved.serial}（其余: ${resolved.others.join(", ")}）`,
      );
    const pkg = detectPackage(resolved.serial, args.package);
    console.log(`包名: ${pkg}`);
    device = { serial: resolved.serial, pkg };
    return device;
  };

  const stats = {
    banksDecoded: 0,
    banksCached: 0,
    banksMissing: 0,
    banksFailed: 0,
    filesCopied: 0,
    filesUnchanged: 0,
  };
  const decodedCues = new Map();

  for (let ji = 0; ji < plan.length; ji++) {
    const job = plan[ji];
    const sliceStart = 5 + (85 * ji) / plan.length;
    const sliceSpan = 85 / plan.length;
    const stepLabel = `${ji + 1}/${plan.length}`;
    if (job.willPull) {
      const pullTemp = `${job.bankFile}.part`;
      try {
        report(sliceStart, `拉取语音 ${job.bank}（${stepLabel}）`);
        const { serial, pkg } = ensureDevice();
        rmSync(pullTemp, { force: true });
        adbRun(
          [
            "pull",
            `/sdcard/Android/data/${pkg}/${REMOTE_CUE_DIR}/${job.bank}.b`,
            pullTemp,
          ],
          { serial },
        );
        if (!existsSync(pullTemp) || statSync(pullTemp).size <= 0)
          throw new Error("拉取结果为空");
        // 先落临时名再改名：取消/中断不会留下半截 .b 让下次误判为缓存命中
        renameSync(pullTemp, job.bankFile);
        console.log(
          `拉取 ${job.bank}.b（${(statSync(job.bankFile).size / 1e6).toFixed(1)} MB）`,
        );
      } catch (err) {
        rmSync(pullTemp, { force: true });
        stats.banksMissing++;
        console.warn(`警告: 设备无 ${job.bank}.b 或拉取失败，跳过（${err.message.split("\n")[0]}）`);
        report(sliceStart + sliceSpan, `跳过 ${job.bank}`);
        continue;
      }
    }
    if (job.willDecode) {
      report(sliceStart + (job.willPull ? sliceSpan * 0.45 : 0), `解码语音 ${job.bank}（${stepLabel}）`);
      const acbPath = join(acbDir, `${job.bank}.acb`);
      const decodeTemp = `${job.outDir}.part`;
      copyFileSync(job.bankFile, acbPath);
      rmSync(decodeTemp, { recursive: true, force: true });
      mkdirSync(decodeTemp, { recursive: true });
      const r = spawnSync(decoder, buildDecodeArgs(acbPath, decodeTemp), {
        encoding: "utf8",
        windowsHide: true,
        maxBuffer: 64 * 1024 * 1024,
      });
      const cues = listWavCues(decodeTemp);
      if (r.error || r.status !== 0 || cues.size === 0) {
        rmSync(decodeTemp, { recursive: true, force: true });
        stats.banksFailed++;
        const tail = (r.stderr || r.stdout || r.error?.message || "")
          .toString()
          .trim()
          .split("\n")
          .slice(-2)
          .join(" | ");
        console.warn(
          `警告: ${job.bank} 解码失败（exit ${r.status ?? "?"}）：${tail || "无输出"}`,
        );
        decodedCues.set(job.bank, cues);
        report(sliceStart + sliceSpan, `${job.bank} 失败`);
        continue;
      }
      // 解码成功再替换正式目录：取消/中断留下的 .part 不影响缓存判定
      rmSync(job.outDir, { recursive: true, force: true });
      renameSync(decodeTemp, job.outDir);
      stats.banksDecoded++;
      decodedCues.set(job.bank, cues);
      console.log(`解码 ${job.bank}: ${cues.size} 个 cue`);
      report(sliceStart + sliceSpan, `${job.bank} 完成`);
    } else {
      stats.banksCached++;
      decodedCues.set(job.bank, listWavCues(job.outDir));
      report(sliceStart + sliceSpan, `${job.bank} 缓存命中`);
    }
  }
  report(92, "写入语音文件");

  for (const entry of entries) {
    const hasCue = (bank, name) => decodedCues.get(bank)?.has(name) ?? false;
    const rels = planVoiceCopies(entry.manifest, entry.dragNames, hasCue);
    for (const rel of rels) {
      const src = join(wavRoot, rel.slice("voice/".length));
      const dest = join(entry.dir, rel);
      try {
        if (
          existsSync(dest) &&
          statSync(dest).size === statSync(src).size
        ) {
          stats.filesUnchanged++;
          continue;
        }
        linkOrCopy(src, dest);
        stats.filesCopied++;
      } catch (err) {
        console.warn(`警告: 写入 ${dest} 失败: ${err.message}`);
      }
    }
  }

  if (stats.banksFailed === 0) {
    for (const entry of entries) {
      try {
        const voiceDir = join(entry.dir, "voice");
        mkdirSync(voiceDir, { recursive: true });
        writeFileSync(join(voiceDir, VOICE_COMPLETE_MARKER), new Date().toISOString());
      } catch (err) {
        console.warn(`警告: 写入 ${entry.model.id} 语音完成标记失败: ${err.message}`);
      }
    }
  }
  report(100, "语音资源完成");
  console.log(
    `完成: 模型 ${entries.length}，bank 解码 ${stats.banksDecoded}/缓存 ${stats.banksCached}/设备缺失 ${stats.banksMissing}/失败 ${stats.banksFailed}，语音文件写入 ${stats.filesCopied}/未变 ${stats.filesUnchanged} -> models/<角色>/<皮肤>/voice/`,
  );
  if (stats.banksFailed) process.exit(1);
}

function main() {
  try {
    runVoice(parseArgs(process.argv.slice(2)));
  } catch (err) {
    die(err.message);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
