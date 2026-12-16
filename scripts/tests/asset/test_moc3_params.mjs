// moc3 参数表手工解析与 Cubism Core 真值的全量对账：models/ 下每个 moc3，无论版本字节
// （1/2 Cubism 3 世代 / 4/5 Cubism 4/5），moc3ParamTables 产出的 max/min/default 三表
// 必须与 core Model.parameters.{maximumValues,minimumValues,defaultValues} 逐字段一致。
// 参数数取 core 读数，同时校验调用侧按 moc 数据参数数传入的对位路径（v1/v2 与 v4/5 同构，
// 区别只在节表项数：81/101/102 vs 117~149）。需在仓库根目录跑。
import fs from "fs";
import path from "path";
import { suite } from "../helpers/suite.mjs";
import { loadCubismCore, CORE_PATH } from "../helpers/cubism.mjs";
import { moc3ParamTables } from "../../extract/l2d/moc3.js";

const { eq, finish } = suite("moc3 params vs core");

if (!fs.existsSync(CORE_PATH)) {
  console.log("-- 缺 public/libs/live2dcubismcore.min.js，整支跳过");
  process.exit(0);
}

const Core = await loadCubismCore();
// wasm 异步初始化：首个事件轮后才绑定完成
await new Promise((r) => setTimeout(r, 200));

const skins = [];
for (const role of fs.readdirSync("models", { withFileTypes: true })) {
  if (!role.isDirectory()) continue;
  for (const dir of fs.readdirSync(path.join("models", role.name))) {
    const full = path.join("models", role.name, dir);
    if (fs.existsSync(path.join(full, `${dir}.moc3`))) skins.push(dir);
  }
}
if (!skins.length) {
  console.log("-- 本机无 models/ 皮肤，整支跳过");
  process.exit(0);
}

let pass = 0;
let fail = 0;
for (const skin of skins) {
  const full = path.join("models", skin.replace(/_\d+$/, ""), skin);
  const bytes = fs.readFileSync(path.join(full, `${skin}.moc3`));
  const ab = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  );
  let model = null;
  for (let t = 0; t < 100 && !model; t++) {
    try {
      model = Core.Model.fromMoc(Core.Moc.fromArrayBuffer(ab));
    } catch {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  if (!model) {
    console.log(`\n== ${skin} ==`);
    fail++;
    console.log("  FAIL core 加载失败");
    continue;
  }
  const n = model.parameters.count;
  const tables = moc3ParamTables(bytes, n);
  console.log(`\n== ${skin}（v${bytes[4]}, n=${n}）==`);
  const cmp = (name, hand, core) => {
    let diff = 0;
    if (!hand) diff = n;
    else
      for (let i = 0; i < n; i++) if (hand[i] !== core[i]) diff++;
    eq(`${skin}: ${name} 逐字段一致`, diff, 0);
    if (diff) console.log(`  分歧 ${diff} 条`);
    diff === 0 ? pass++ : fail++;
  };
  cmp("max 表", tables?.maxs, Array.from(model.parameters.maximumValues));
  cmp("min 表", tables?.mins, Array.from(model.parameters.minimumValues));
  cmp("default 表", tables?.defs, Array.from(model.parameters.defaultValues));
}

console.log(`\n对账汇总: ${pass} 过 / ${fail} 败`);
finish();
