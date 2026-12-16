// dev server 的皮肤目录 API：/api/* 仅存在于本机 dev server（vite 默认绑 127.0.0.1）。
// 执行参数只接受 public/catalog.json 白名单内的 painting 名（含双形态 altPaintings），
// 杜绝任意参数注入 adb/extract/pull_voice 命令行。

import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";

import {
  queryDevices as queryAdbDevices,
  scanEmulatorPorts,
} from "../adb/connect.js";
import { ROOT, scanModels } from "./models.js";
import { voiceNeedsDevice, voiceStateOf, voiceStatus } from "./voiceStatus.js";

const BUNDLES_DIR = resolve(ROOT, ".tmp", "bundles");
const CATALOG_PATH = resolve(ROOT, "public", "catalog.json");
const MODELS_DIR = resolve(ROOT, "models");

const PAINTING_RE = /^[a-z0-9_]+$/;
// 下拉菜单回传的设备号白名单形态（防注入；真伪由在线设备表校验）
const SERIAL_RE = /^[\w.:=-]+$/;
const ADB_TIMEOUT = 5000;
const PULL_TIMEOUT = 120_000;
const EXTRACT_TIMEOUT = 600_000;
const VOICE_TIMEOUT = 300_000;
const LOG_LIMIT = 200;

function json(res, code, body) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-cache");
  res.statusCode = code;
  res.end(JSON.stringify(body));
}

/** 目录条目状态分类：baked=已烘焙可加载 / cached=bundle 已拉未烘焙 / remote=需从设备拉取。 */
export function classifyState(bakedIds, painting, bundleExists) {
  if (bakedIds.has(painting)) return "baked";
  return bundleExists ? "cached" : "remote";
}

/**
 * painting 名 -> 目录条目（含形态判定）。双形态皮肤在目录里合并为单条目，
 * altPaintings 存其余形态的 bundle 名（基底恒为 l2d，alt 恒为 spine 侧），
 * 因此按 altPaintings 命中的名字也合法且必为 ani。
 */
export function resolveCatalogEntry(catalog, painting) {
  return (
    catalog?.entries?.find(
      (e) => e.painting === painting || e.altPaintings?.includes(painting),
    ) ?? null
  );
}

/** painting 名是否走 spinepainting 拉取路径：经 altPaintings 命中（spine 侧）或条目 l2d:false（纯 ani 基底）。双形态基底的 ani:true 只表示该皮肤有 spine 版，基底 bundle 名仍走 live2d。 */
export function isAniPainting(catalog, painting) {
  const entry = resolveCatalogEntry(catalog, painting);
  return entry ? entry.painting !== painting || entry.l2d === false : false;
}

/** 待烘焙清单的 bundle 是否全部就绪（可跳过设备直接烘焙）。除存在性外还要与索引的
 * 远端大小一致——判据与 pull_bundles 的"大小一致即跳过"同源，否则设备侧重导过
 * （如 9.8 全量重导出）时本地旧包会以"在盘"名义混过烘焙（实测 aluomangshi_2 混版本，
 * parseSkel 头部即炸）。索引查不到远端大小时保守视为不就绪。
 * ani 特殊：9.8 重导出后骨架并入主包（单主包结构），_res 是旧结构依赖对——本地 _res
 * 必须与设备索引对账，索引无此条目而本地存在 = 设备侧已删除的过期残留（会毒化烘焙，
 * extract 优先读 _res），判不就绪交给拉取链清理。bundlesDir / remoteSizeOf 可注入（单测）。 */
export function bundlesReady(
  catalog,
  paintings,
  bundlesDir = BUNDLES_DIR,
  remoteSizeOf = bundleRemoteSize,
) {
  return paintings.every((painting) => {
    const local = join(bundlesDir, painting);
    const remoteMain = remoteSizeOf(painting, false);
    if (
      remoteMain == null ||
      !existsSync(local) ||
      statSync(local).size !== remoteMain
    )
      return false;
    if (!isAniPainting(catalog, painting)) return true;
    const remoteRes = remoteSizeOf(painting, true);
    const localRes = join(bundlesDir, `${painting}_res`);
    if (remoteRes != null)
      return existsSync(localRes) && statSync(localRes).size === remoteRes;
    return !existsSync(localRes);
  });
}

function readCatalog() {
  return JSON.parse(readFileSync(CATALOG_PATH, "utf8"));
}

/** 按 id（忽略大小写）在已烘焙模型清单里定位目录；不命中返回 null。 */
function bakedModelOf(painting) {
  const target = String(painting).toLowerCase();
  const model = scanModels(MODELS_DIR).find(
    (m) => m.id.toLowerCase() === target,
  );
  if (!model) return null;
  const dir = resolve(MODELS_DIR, ...model.url.split("/").slice(2, -1));
  return { model, dir };
}

/**
 * 取消请求裁决：仅语音任务可取消；带 expectedStartedAt 时只在服务端当前任务仍是
 * 该次请求启动的任务时才取消，迟到响应不会误杀之后启动的新任务。
 */
export function resolveCancelRequest(current, expectedStartedAt = null) {
  if (!current || current.status !== "running")
    return {
      status: 200,
      body: { ok: false, status: current?.status ?? "idle" },
    };
  if (current.kind !== "voice")
    return { status: 409, body: { error: "当前任务不是语音下载任务" } };
  if (expectedStartedAt != null && current.startedAt !== expectedStartedAt)
    return {
      status: 200,
      body: { ok: false, reason: "stale", status: current.status },
    };
  return { status: 200, body: { ok: true, job: current } };
}

// 端口扫描节流：无在线设备时最快 30s 扫一轮（connect 挂死端口单次最长 ADB_TIMEOUT，不节流会拖死每次查询）；
// 逐口 connect 的端口清单与扫描在 Connect 层 scanEmulatorPorts
let lastScanAt = 0;

// 设备查询走 Connect 连接层（含多端口同设备去重）。软失败：adb 不存在/超时一律空列表
// （没设备不是服务器错误）。
function queryDevices() {
  let devices = queryAdbDevices({ timeout: ADB_TIMEOUT });
  if (devices.some((d) => d.state === "device")) return devices;
  if (Date.now() - lastScanAt > 30_000) {
    lastScanAt = Date.now();
    scanEmulatorPorts({ timeout: ADB_TIMEOUT });
    devices = queryAdbDevices({ timeout: ADB_TIMEOUT });
  }
  return devices;
}

// 单任务槽：同一时刻只跑一条"拉取 -> 烘焙"链，前端轮询 /api/job 展示进度。
let job = null;
/** 当前可取消任务的终止函数（仅语音任务注册）；由 /api/job/cancel 调用 */
let cancelJob = null;

/** bundle 索引里该 painting 的远端字节大小（live2d 走 hashes-live2d.csv；Ani 进度盯 _res 依赖对——骨架数据所在的大文件），查不到返回 null（pull 进度条退化为不定态）。 */
function bundleRemoteSize(painting, ani = false) {
  for (const [file, prefix] of [
    ["hashes-live2d.csv", "live2d/"],
    ["hashes.csv", "spinepainting/"],
  ]) {
    try {
      const name = ani ? `${painting}_res` : painting;
      for (const line of readFileSync(
        resolve(ROOT, ".tmp", file),
        "utf8",
      ).split("\n")) {
        if ((line.split(",")[0] ?? "") === prefix + name) {
          return Number(line.split(",")[1]) || null;
        }
      }
    } catch {}
  }
  return null;
}

/** 终止子进程树：Windows 上 child.kill 只杀 node，adb/vgmstream 孙子进程会遗留并继续写缓存。 */
function killChildTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
  } else {
    child.kill("SIGTERM");
  }
}

/** 跑一条子进程步骤，stdout/stderr 按行进 push（环形截断），onLine 额外解析 stdout 行（进度提取），失败 reject 带 stderr 尾部。 */
function runStep(args, timeout, push, onLine = null, registerCancel = null) {
  return new Promise((resolveStep, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: ROOT,
      windowsHide: true,
    });
    const errLines = [];
    let timedOut = false;
    let aborted = false;
    const abort = () => {
      if (aborted) return;
      aborted = true;
      killChildTree(child);
    };
    registerCancel?.(abort);
    const timer = setTimeout(() => {
      timedOut = true;
      killChildTree(child);
    }, timeout);
    const wire = (stream, sink) => {
      stream.setEncoding("utf8");
      let buf = "";
      stream.on("data", (chunk) => {
        buf += chunk;
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const line of lines) if (line.trim()) sink(line);
      });
      stream.on("end", () => {
        if (buf.trim()) sink(buf);
      });
    };
    wire(child.stdout, (line) => {
      push(line);
      onLine?.(line);
    });
    wire(child.stderr, (line) => {
      push(line);
      errLines.push(line);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (aborted) return reject(new Error("任务已取消"));
      if (timedOut)
        return reject(
          new Error(`${args[0]} 超时（>${timeout / 1000}s），已终止`),
        );
      if (code !== 0) {
        const tail = errLines.slice(-3).join("\n").trim() || "无输出";
        return reject(
          new Error(`${args[0]} 失败（退出码 ${code}）：\n${tail}`),
        );
      }
      resolveStep();
    });
  });
}

/** 一次拉取任务的 painting 列表：双形态条目（altPaintings 非空）基底与 alt 一次拉全，去重并跳过已烘焙的侧。 */
export function pullPaintings(entry, bakedIds) {
  const names = [entry.painting, ...(entry.altPaintings ?? [])];
  return names.filter(
    (name, i) => names.indexOf(name) === i && !bakedIds.has(name),
  );
}

function startJob(paintings, catalog, serial = null) {
  const push = (line) => {
    job.log.push(line);
    if (job.log.length > LOG_LIMIT)
      job.log.splice(0, job.log.length - LOG_LIMIT);
  };
  // bundle 全部在盘时无需设备：跳过 pull 阶段直接烘焙（pull_bundles 无设备会 die，
  // 不能靠它内部的"已存在跳过"兜底）
  const ready = bundlesReady(catalog, paintings);
  job = {
    paintings,
    phase: ready ? "extract" : "pull",
    status: "running",
    log: [],
    error: null,
    startedAt: Date.now(),
    progress: ready
      ? { percent: 40, label: "解包烘焙" }
      : { percent: 2, label: "准备拉取" },
  };
  // pull 阶段进度：按本地 bundle 文件增长对比索引里的远端大小轮询（多 painting 求和）；
  // 任一大小查不到则不定态。Ani 皮肤盯 _res 依赖对（骨架数据所在的大文件，主 bundle 只有几 KB 的 UI 预制体）
  const targets = paintings.map((painting) => {
    const isAni = isAniPainting(catalog, painting);
    return {
      localPath: join(BUNDLES_DIR, isAni ? `${painting}_res` : painting),
      remoteSize: bundleRemoteSize(painting, isAni),
    };
  });
  const totalSize = targets.reduce((s, t) => s + (t.remoteSize ?? 0), 0);
  const sizeKnown = targets.every((t) => t.remoteSize);
  const poll = setInterval(() => {
    try {
      let size = 0;
      for (const t of targets) {
        try {
          size += statSync(t.localPath).size;
        } catch { }
      }
      job.progress =
        sizeKnown && totalSize
          ? {
              percent: 2 + Math.min(38, (38 * size) / totalSize),
              label: `拉取 bundle ${Math.min(100, Math.round((100 * size) / totalSize))}%`,
            }
          : { percent: null, label: "拉取 bundle" };
    } catch {
      job.progress = { percent: null, label: "拉取 bundle" };
    }
  }, 800);
  const stopPoll = () => clearInterval(poll);
  // pull_bundles 支持多 skin_id 一趟拉全（本地已存在且大小一致即跳过），烘焙逐条跑；
  // 指定设备时透传 --serial（多设备下拉菜单的选中项）；
  // 逐条烘焙：进度按 painting 均分切片，解包占 40-95%（pull 分支的拉取占前 40%）
  const extractAll = () =>
    paintings.reduce(
      (chain, painting, i) =>
        chain.then(() => {
          job.progress = {
            percent: 40 + Math.round((55 * i) / paintings.length),
            label: `解包烘焙 ${painting}`,
          };
          return runStep(
            ["scripts/extract.js", painting],
            EXTRACT_TIMEOUT,
            push,
            (line) => {
              const m = line.match(/^\[progress\] (\d+) (.+)$/);
              if (m)
                job.progress = {
                  percent: 40 + Math.round(
                    (55 * (i + Number(m[1]) / 100)) / paintings.length,
                  ),
                  label: m[2],
                };
            },
          );
        }),
      Promise.resolve(),
    );
  // 语音资产尽力而为：设备在线且找到 vgmstream-cli 时顺带拉取/解码并写入模型 voice/，
  // 缺失设备/解码器只记日志不失败（模型本身已烘焙完成）；缓存命中时几乎无开销
  const voiceAll = () =>
    runStep(
      [
        "scripts/pull_voice.js",
        ...(serial ? ["--serial", serial] : []),
        ...paintings,
      ],
      VOICE_TIMEOUT,
      push,
    ).catch((err) => {
      push(`[voice] 跳过语音资产: ${err.message.split("\n")[0]}`);
    });

  // bundle 已全在盘：不跑 pull_bundles（无设备会 die），直接进烘焙
  if (ready) {
    stopPoll();
    push("bundle 全部在盘，跳过设备拉取");
    return extractAll()
      .then(() => {
        job.phase = "voice";
        job.progress = { percent: 96, label: "语音资产" };
        return voiceAll();
      })
      .then(() => {
        job.phase = "done";
        job.status = "done";
        job.progress = { percent: 100, label: "完成" };
      })
      .catch((err) => {
        job.status = "error";
        job.error = err.message;
      });
  }

  runStep(
    [
      "scripts/pull_bundles.js",
      ...(serial ? ["--serial", serial] : []),
      ...paintings,
    ],
    PULL_TIMEOUT,
    push,
  )
    .then(() => {
      stopPoll();
      job.phase = "extract";
      return extractAll();
    })
    .then(() => {
      job.phase = "voice";
      job.progress = { percent: 96, label: "语音资产" };
      return voiceAll();
    })
    .then(() => {
      stopPoll();
      job.phase = "done";
      job.status = "done";
      job.progress = { percent: 100, label: "完成" };
    })
    .catch((err) => {
      stopPoll();
      job.status = "error";
      job.error = err.message;
    });
}

function startVoiceJob(modelId, serial = null) {
  // 局部持有任务对象与取消函数：取消后旧子进程收尾（close/catch/finally）可能晚于
  // 新任务启动，不能再去改模块级 job/cancelJob，否则会覆盖新任务状态或清掉新取消钩子
  const currentJob = {
    paintings: [modelId],
    kind: "voice",
    phase: "voice",
    status: "running",
    log: [],
    error: null,
    startedAt: Date.now(),
    progress: { percent: 2, label: "准备语音资源" },
  };
  job = currentJob;
  const push = (line) => {
    currentJob.log.push(line);
    if (currentJob.log.length > LOG_LIMIT)
      currentJob.log.splice(0, currentJob.log.length - LOG_LIMIT);
  };
  let cancelled = false;
  let cancelThis = null;
  cancelJob = null;
  runStep(
    [
      "scripts/pull_voice.js",
      ...(serial ? ["--serial", serial] : []),
      "--progress",
      modelId,
    ],
    VOICE_TIMEOUT,
    push,
    (line) => {
      if (cancelled) return;
      const m = line.match(/^\[progress\] (\d+) (.+)$/);
      if (m)
        currentJob.progress = { percent: Number(m[1]), label: m[2] };
    },
    (abort) => {
      cancelThis = () => {
        if (cancelled) return;
        cancelled = true;
        currentJob.status = "cancelled";
        currentJob.error = null;
        currentJob.progress = { percent: 0, label: "已取消" };
        abort();
      };
      if (job === currentJob) cancelJob = cancelThis;
    },
  )
    .then(() => {
      if (cancelled) return;
      currentJob.phase = "done";
      currentJob.status = "done";
      currentJob.progress = { percent: 100, label: "完成" };
    })
    .catch((err) => {
      if (cancelled) {
        currentJob.status = "cancelled";
        currentJob.error = null;
        return;
      }
      currentJob.status = "error";
      currentJob.error = err.message;
    })
    .finally(() => {
      if (cancelJob === cancelThis) cancelJob = null;
    });
}

export function catalogApi() {
  let catalog = null; // 白名单是执行参数的唯一合法来源，静态产物只在首次请求时读一次
  return {
    name: "catalog-api",
    configureServer(server) {
      server.middlewares.use("/api", (req, res, next) => {
        const route = req.url.split("?")[0];
        if (route === "/catalog" && req.method === "GET") {
          if (!catalog) catalog = readCatalog();
          const models = scanModels(MODELS_DIR);
          const bakedIds = new Set(models.map((m) => m.id));
          const byId = new Map(models.map((m) => [m.id.toLowerCase(), m]));
          const entries = catalog.entries.map((entry) => {
            const state = classifyState(
              bakedIds,
              entry.painting,
              existsSync(join(BUNDLES_DIR, entry.painting)),
            );
            let voice = null;
            if (state === "baked") {
              const model = byId.get(entry.painting.toLowerCase());
              if (model) {
                const dir = resolve(
                  MODELS_DIR,
                  ...model.url.split("/").slice(2, -1),
                );
                voice = voiceStateOf(dir, model.id);
              }
            }
            return { ...entry, state, voice };
          });
          return json(res, 200, { version: catalog.version, entries });
        }
        if (route === "/device" && req.method === "GET") {
          // painting 查询参数：顺带判定该皮肤的 bundle 是否全在盘——全在盘时烘焙无需
          // 设备，前端弹层据此放行确认按钮（needPull 缺省 true 保持要求设备的保守语义）；
          // mode=voice 时改判语音 bank 本地缓存是否齐全
          const query = new URLSearchParams(req.url.split("?")[1] ?? "");
          const painting = query.get("painting");
          let needPull = true;
          if (painting) {
            if (query.get("mode") === "voice") {
              if (!catalog) catalog = readCatalog();
              const found = resolveCatalogEntry(catalog, painting)
                ? bakedModelOf(painting)
                : null;
              needPull = found
                ? voiceNeedsDevice(found.dir, found.model.id)
                : true;
            } else {
              if (!catalog) catalog = readCatalog();
              const entry = resolveCatalogEntry(catalog, painting);
              if (entry) {
                const bakedIds = new Set(
                  scanModels(MODELS_DIR).map((m) => m.id),
                );
                needPull = !bundlesReady(catalog, pullPaintings(entry, bakedIds));
              }
            }
          }
          // 本地资源已就绪（无需设备）时不探测 adb，避免缓存 bank 直接解码还要等待设备扫描
          const devices = needPull ? queryDevices() : [];
          return json(res, 200, { devices, needPull });
        }
        if (route === "/voice/status" && req.method === "GET") {
          const query = new URLSearchParams(req.url.split("?")[1] ?? "");
          const painting = query.get("painting");
          if (typeof painting !== "string" || !PAINTING_RE.test(painting))
            return json(res, 400, { error: `非法皮肤名: ${painting}` });
          if (!catalog) catalog = readCatalog();
          if (!resolveCatalogEntry(catalog, painting))
            return json(res, 400, { error: `皮肤不在目录中: ${painting}` });
          const found = bakedModelOf(painting);
          if (!found)
            return json(res, 404, { error: `模型尚未烘焙: ${painting}` });
          return json(res, 200, voiceStatus(found.dir, found.model.id));
        }
        if (route === "/job" && req.method === "GET") {
          return json(res, 200, job ?? { status: "idle" });
        }
        if (route === "/job/cancel" && req.method === "POST") {
          let body = "";
          req.on("data", (chunk) => {
            body += chunk;
          });
          return req.on("end", () => {
            let expectedStartedAt = null;
            if (body.trim()) {
              try {
                const data = JSON.parse(body);
                if (Number.isFinite(data?.startedAt))
                  expectedStartedAt = data.startedAt;
              } catch {
                return json(res, 400, { error: "请求体不是合法 JSON" });
              }
            }
            const result = resolveCancelRequest(job, expectedStartedAt);
            if (result.body.ok) cancelJob?.();
            return json(res, result.status, result.body);
          });
        }
        if (route === "/extract" && req.method === "POST") {
          let body = "";
          req.on("data", (chunk) => {
            body += chunk;
          });
          return req.on("end", () => {
            let painting;
            let serial;
            try {
              const data = JSON.parse(body);
              painting = data.painting;
              serial = data.serial;
            } catch {
              return json(res, 400, { error: "请求体不是合法 JSON" });
            }
            if (typeof painting !== "string" || !PAINTING_RE.test(painting)) {
              return json(res, 400, { error: `非法皮肤名: ${painting}` });
            }
            // 设备号双重白名单：形态校验 + 必须是当前在线设备的代表端口
            if (serial !== undefined) {
              if (typeof serial !== "string" || !SERIAL_RE.test(serial)) {
                return json(res, 400, { error: `非法设备号: ${serial}` });
              }
              const online = queryDevices().filter(
                (d) => d.state === "device",
              );
              if (!online.some((d) => d.serial === serial)) {
                return json(res, 400, { error: `设备不在线: ${serial}` });
              }
            }
            if (!catalog) catalog = readCatalog();
            // 白名单含双形态条目的 altPaintings（spine 侧 bundle 名，形态开关按需拉取用）
            const entry = resolveCatalogEntry(catalog, painting);
            if (!entry) {
              return json(res, 400, { error: `皮肤不在目录中: ${painting}` });
            }
            const bakedIds = new Set(scanModels(MODELS_DIR).map((m) => m.id));
            // 双形态条目一次拉全（基底 + altPaintings，已烘焙的侧跳过），切形态不再二次提醒
            const paintings = pullPaintings(entry, bakedIds);
            if (!paintings.length)
              return json(res, 409, {
                error: "该皮肤已烘焙，直接点击加载即可",
              });
            if (job && job.status === "running")
              return json(res, 409, {
                error: "已有烘焙任务进行中，请稍候",
                job,
              });
            startJob(paintings, catalog, serial ?? null);
            return json(res, 200, { ok: true, job });
          });
        }
        if (route === "/voice" && req.method === "POST") {
          let body = "";
          req.on("data", (chunk) => {
            body += chunk;
          });
          return req.on("end", () => {
            let painting;
            let serial;
            try {
              const data = JSON.parse(body);
              painting = data.painting;
              serial = data.serial;
            } catch {
              return json(res, 400, { error: "请求体不是合法 JSON" });
            }
            if (typeof painting !== "string" || !PAINTING_RE.test(painting)) {
              return json(res, 400, { error: `非法皮肤名: ${painting}` });
            }
            if (serial !== undefined) {
              if (typeof serial !== "string" || !SERIAL_RE.test(serial)) {
                return json(res, 400, { error: `非法设备号: ${serial}` });
              }
              const online = queryDevices().filter(
                (d) => d.state === "device",
              );
              if (!online.some((d) => d.serial === serial)) {
                return json(res, 400, { error: `设备不在线: ${serial}` });
              }
            }
            if (!catalog) catalog = readCatalog();
            if (!resolveCatalogEntry(catalog, painting))
              return json(res, 400, { error: `皮肤不在目录中: ${painting}` });
            const found = bakedModelOf(painting);
            if (!found)
              return json(res, 404, { error: `模型尚未烘焙: ${painting}` });
            if (job && job.status === "running")
              return json(res, 409, {
                error: "已有任务进行中，请稍候",
                job,
              });
            startVoiceJob(found.model.id, serial ?? null);
            return json(res, 200, { ok: true, job });
          });
        }
        return next();
      });
    },
  };
}
