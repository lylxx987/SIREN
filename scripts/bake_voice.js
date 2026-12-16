// 语音清单回填：为 models/ 下已烘焙的皮肤补写 <id>.voice.json（不改模型与其他产物）。
// 新提取的皮肤由 extract.js 自动产出 voice.json；本脚本用于给分支升级前的存量产物补齐。
//
// 用法:
//     node scripts/bake_voice.js                    # 处理 models/ 下全部皮肤
//     node scripts/bake_voice.js <skin_id>...       # 只处理指定皮肤（目录名即 bundle 名）
//     ... --server CN                               # Lua 快照服务器目录（默认 CN）
//
// 说明:
//     - 只读 Lua 快照（.tmp/lua/<server>）与 models/<角色>/<皮肤>/，不访问设备、不解包 bundle；
//     - 快照缺失直接报错退出；单皮肤模板查不到时告警跳过，已有 voice.json 不会被删除。

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

import { scanModels } from "./dev/models.js";
import { loadLuaSources } from "./extract/core/nodeIo.js";
import { bakeVoiceFromSources } from "./extract/core/voiceBake.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const args = { ids: [], server: "CN" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--server") args.server = argv[++i];
    else if (a.startsWith("--")) {
      console.error(`错误: 未知参数 ${a}`);
      process.exit(1);
    } else args.ids.push(a);
  }
  return args;
}

/**
 * 回填语音清单。root/models 基于调用方根目录；返回统计：
 * { total, written, unchanged, failed }，并写 console 日志。
 */
export function backfillVoiceModels({
  root = ROOT,
  server = "CN",
  ids = null,
  log = console,
}) {
  const lua = loadLuaSources(root, server);
  if (!lua?.characterVoice || !lua?.skinWords) {
    throw new Error(
      `缺少 Lua 语音快照（.tmp/lua/${server}/ 需含 character_voice / ship_skin_words）`,
    );
  }
  const models = scanModels(resolve(root, "models")).map((m) => ({
    ...m,
    dir: resolve(root, "models", m.url.split("/")[2], m.id),
  }));
  const byId = new Map(models.map((m) => [m.id.toLowerCase(), m]));
  let targets;
  if (ids?.length) {
    targets = [];
    for (const id of ids) {
      const model = byId.get(String(id).toLowerCase());
      if (!model) {
        log.warn(`跳过未知皮肤（models/ 中无此模型）: ${id}`);
        continue;
      }
      if (!targets.includes(model)) targets.push(model);
    }
  } else {
    targets = models;
  }
  const stats = { total: targets.length, written: 0, unchanged: 0, failed: 0 };
  for (const model of targets) {
    try {
      const product = bakeVoiceFromSources(lua, model.id, {
        info() {},
        warn(msg) {
          log.warn(`[${model.id}] ${msg}`);
        },
      });
      const next = JSON.stringify(product, null, 2);
      const file = join(model.dir, `${model.id}.voice.json`);
      const prev = existsSync(file) ? readFileSync(file, "utf8") : null;
      if (prev === next) {
        stats.unchanged++;
      } else {
        writeFileSync(file, next);
        stats.written++;
        log.log(
          `voice: ${model.id}.voice.json（${product.banks?.main ?? "无 bank"}，${Object.keys(product.cues).length} 条 cue）`,
        );
      }
    } catch (err) {
      stats.failed++;
      log.warn(`[${model.id}] voice.json 烘焙失败，已跳过: ${err.message}`);
    }
  }
  log.log(
    `完成: 共 ${stats.total}，写入 ${stats.written}，未变 ${stats.unchanged}，失败 ${stats.failed}`,
  );
  return stats;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  try {
    const stats = backfillVoiceModels({
      root: ROOT,
      server: args.server,
      ids: args.ids.length ? args.ids : null,
      log: console,
    });
    if (stats.failed || (args.ids.length && stats.total === 0)) process.exit(1);
  } catch (err) {
    console.error(`错误: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
