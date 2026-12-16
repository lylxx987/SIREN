# Ani（spine）皮肤兼容

游戏另有一类动态皮肤（ani 类）不是 Cubism 而是 spine 骨架动画。本文件覆盖其资源形态、解析语法、烘焙产物与浏览器挂载链。L2D 管线约定见 extract.md，目录判据见 extract.md 皮肤目录节。ani 皮肤的交互状态机与拖拽配置见 spine-interaction.md。

**2026-12-10 起（CN 9.8 客户端大更新）全链切 spine 4.3**：设备侧全部 ani bundle（含老皮肤）重导出为 spine 4.3.23；提取链 4.3 → 4.1 JSON，运行时 @pixi-spine/all-4.1。旧 3.8 链（spineSkel.js / all-3.8 / test_spine_skel.mjs）已整体删除；models/ 里的 3.8 时代存量产物不再可加载，需要时用新客户端 bundle 重提取。

**9.8 重导出后 bundle 双结构并存**（实测 aluomangshi_2 / jianwu_3）：

- 新结构：骨架/图集/贴图**内嵌主包**（`<painting>.skel/.atlas` + Texture2D 全在主 bundle，与 changeskin 转场 bundle 同构），设备索引不再有 `<painting>_res` 条目；旧结构：主包仍是 UI 预制体壳 + 伴生 `_res`。
- 判据与分流（api.js spine 分支 `embeddedSkel`）：主包 TextAsset 内嵌 `.skel` = 自包含铁证，bakeSpine 以主包同时充当骨架源；无内嵌 `.skel` 且 `_res` 缺失才报「缺资源对」。本地残留旧 `_res`（设备索引已无条目）不得喂进解析链——9.8 前拉取的旧包会以 3.8 格式毒化 parseSkel。
- 残留清理：pull_bundles.js 派 `_res` 拉取 job 前对账设备索引，索引无条目而本地存在即删除并告警；dev 侧 bundlesReady 同判据把「主包新 + `_res` 残留」判为不就绪（走拉取链清理）。大版本更新批量失效场景用 scripts/clear.js 一把清（见 extract.md）。

## 资源对与判据

- 设备侧类别目录 `files/AssetBundles/spinepainting/`：旧结构主 bundle `spinepainting/<painting>` 只含 SkeletonGraphic UI 预制体（几 KB 壳），骨架/图集/贴图在伴生 `<painting>_res` bundle（SkeletonDataAsset / SpineAtlasAsset / .skel / .atlas / Texture2D）；9.8 重导出后新结构见上节。
- 判据：主 bundle 的 MonoScript 表含 `SkeletonGraphic` 即 spine 皮肤（spine/bake.js `isSpineBundle()`）。
- 拉取：pull_bundles.js `readSpineIndex()` 解析 hashes.csv（全类别总索引）的 spinepainting/ 条目，按名拉取连带 `_res`（仅设备索引有该条目时派 job，索引无条目按残留清理，见上节）；`syncIndex()` 已前移到拉取之前，首个 ani 皮肤拉取前需先跑过一次 `--index`。changeskin/ 类别（换装转场覆盖层）不在 pull_bundles 支持内，用 adb 直拉到 `.tmp/bundles/`。

## .skel 二进制语法（spine/skel/parse.js `parseSkel()`，读取原语见 skel/reader.js `SkelReader()`）

- spine 4.3.23 二进制，语法权威 = 官方 spine-ts/spine-libgdx 4.3 SkeletonBinary（对 mosike_2/daofeng_8/bawu_2 实测逐字段吻合，**未见游戏魔改**——3.8 时代的 nonessential 占位 int 在 4.3 骨架不存在）。
- 头部：int64 hash（低/高各 int32）+ 版本串 + AABB 四 float + referenceScale + nonessential bool + strings 表（官方 4.2 起格式；referenceScale 所有运行时实现均为 data-only，转换忽略）。float/int32 大端（C# BinaryWriter 语义），varint 无符号 7 位续位编码，zigzag 仅事件 int。
- 关键口径：mesh 的 uvs = 2×vertexCount 个 float、三角形数 = (2N − hull − 2)×3 个 varint（Java 版口径）；加权顶点在 vertexCount 后还有**总条目数 n**（= 顶点数 + 骨骼引用数），循环按 n 走；附件 path 的 strRef 紧跟 flags（region/mesh/linkedmesh 同序）；加权与否由附件 flag 位决定（4.3 流内无 bool）；骨骼时间轴 type/frameCount 后必读 bezierCount；时间轴帧间 time2+值+曲线一次读入向后携带（不逐帧重复读 time）。path 附件 lengths 数 = vertexCount/3。
- 附件类型 0..6（region/boundingbox/mesh/linkedmesh/path/point/clipping）；约束统一循环类型字节 0..4（ik/path/transform/physics/slider）。4.2+ 独有（physics/slider 约束、inherit 时间轴、drawOrder 文件夹时间轴）实测骨架未用，解析器保留解码、转换层降级并经 warn 上报。
- 读取器带 guard 包装，抛错带偏移 + 十六进制上下文；解析完强制校验 `pos === bytes.length`（残留即语法分歧，宁可爆错不静默）。

## 转换方言（spine/skel/json41.js `toSpine41Json()`）

- 落笔方言 = 官方 spine 4.1 JSON（`skeleton.spine` 必须以 "4.1" 开头，pixi-spine 读取器硬校验），由 @pixi-spine/runtime-4.1 的 SkeletonJson 加载。
- 官方口径要点：events 是事件名为键的对象（无 name 字段）；时间轴颜色帧用十六进制串（rgba/rgb → `color`，rgba2/rgb2 → `light`+`dark`，alpha → `value`）；单值时间轴帧键为 `value`；deform 帧只存跨度值 + 可选 `offset`；drawOrder offsets 的 `slot` 是槽名；sequence 附件键 `{count, start, digits, setup}`，时间轴 mode 为枚举名（hold/once/loop/pingpong）；linkedmesh 的 `timelines` 键 = inheritTimelines（默认 true 省略）；曲线 = 按值拼接的平铺控制点数组（`[c1x,c1y,c2x,c2y,...]`，stepped 用字符串）。
- 4.3 → 4.1 降级点：transform 约束的属性映射表仅支持「同名线性映射」标准形（max 只在 clamp 开启时生效，clamp 关闭忽略）；inherit 时间轴丢弃（骨骼按 setup inherit 落 `transform` 键）；physics/slider 时间轴、drawOrder 文件夹时间轴丢弃——均经 warn 上报不静默。
- 加权顶点落 JSON 时必须转 4 元组（`[count, boneIdx, x, y, weight, ...]`，skel/json41.js `weightedJson()`）——二进制权重是每骨 3 float（x,y,w），pixi-spine 4.1 的 readVertices 按 4 元组切分，3 元组直灌会让骨骼索引整体错位、渲染期 `skeletonBones[bones[v]].matrix` 越界崩帧（加载期不报错，只有实机渲染才暴露）；
- 槽位两色暗色落 `dark` 键（二进制 rgb888 整数，-1 哨兵省略）；twoColor 时间轴目标槽位必须有 dark，缺键每帧崩（jianwu_3 的 login/touch_special 曾中招，4.1 同样适用）。

## 烘焙（spine/bake.js `bakeSpine()`）

- 变体表 = res 内全部 SkeletonDataAsset。4.x 导出的 atlasAssets 接线可能错挂（bawu_2 实测：非 hx SkeletonDataAsset 指向 hx Atlas）——atlasFile 与变体名不匹配时按 `<变体>.atlas` 名纠偏（warn 上报），匹配不到沿用原引用。预制体两种路由：分层 `resolveComposition()`（根 GameObject 的 RectTransform 子层级按序挂多个 SkeletonGraphic，共享坐标系，返回有序分区表）与单骨架 `resolveDefaultVariant()`（prefabItem[0] → SkeletonGraphic → skeletonDataAsset）。
- 产物（models/<角色>/<皮肤>/，与 L2D 皮肤同目录约定）：
  - `<皮肤>.spine.json` 元数据：`{type:"spine", painting, name, default, variants:[{variant, skeleton, atlas, raw, canvas, startingAnimation, startingLoop, initialSkin, default}], parts?}`（分层预制体才有 parts 有序分区名数组）；交互还原新增 `hitAreas`（预制体触区命名矩形）与 `dragData`（ship_drag_datas 解析产物，见 spine-interaction.md）；
  - 每变体：`<变体>.json`（spine 4.1 JSON）+ `<变体>.skel`（原始字节归档）+ `.atlas` + 贴图 PNG（按 atlas 页原始名落盘）。
- 贴图行序统一 top-down：ASTC 与 exportFile 两路径翻转口径一致（texture.js `decodeAstcTexture()` flip 默认 true；flip=false 保留 Unity 自底向上原始行序）。pixi-spine 无 spine-unity 的内部 UV 转换，必须给标准 top-down PNG。
- 坑：.skel/.atlas 的 TextAsset 必须经 `info.object.data` 取原始字节；typetree 的 m_Script 经 UTF-8 解码已毁二进制段。
- 贴图 alpha 语义（4.x）：逐像素实测（半透明像素 RGB vs A）为**直通 alpha**——4.x 编辑器会按导出设置把 `pma: true` 写进 .atlas 文本，但 spine-unity 的真实 PMA 开关在材质 shader 上不读该行，属假声明（bawu_2 实测声明 true 而贴图直通）；pixi-spine 却信该行——烘焙时剥离 `pma:` 行（CRLF/LF 通吃），一律按默认 UNPACK 加载。3.8 时代相反：贴图是真预乘且 atlas 无此行（需注入）。判定方法：预乘则 RGB ≤ A 恒成立，出现 RGB > A 即直通铁证。
- atlas 页面声明尺寸与实际贴图尺寸不一致时（美术 2x 导出、贴图减半导入）按贴图实际尺寸等比缩写该页坐标（spine/bake.js `scaleAtlasPages()`，正则含 4.x 的 `bounds:` 键）；9.8 客户端新导出的 atlas 页尺寸与贴图一致，缩写为空操作。
- atlas 文本格式 4.x：区域键从 `xy:/size:/orig:/offset:` 变为 `bounds:x,y,w,h` + `rotate:90`；pixi-spine base 的 AtlasReader 两代键都认（regionFields["bounds"] 原生支持），atlas 文本原样落盘即可。
- 转场镜头安全区 `cameraCoverRects()`：4.3 模型口径（skins 附件表按槽位索引、骨骼 parent 是索引、骨骼时间轴 frames 帧值在 `values` 数组），链上 scale/translate 时间轴展平采样。
- 入口：extract.js `main()` spine 分支——isSpineBundle 命中则要求 BUNDLE_DIR 下存在 `<modelId>_res`（缺失即报错），显示名经 lua.js `readTemplateByPainting()` 取自 ship_skin_template.lua，`bakeSpine()` 后直接 return，不走 L2D 管线。
- 烘焙进度走 `[progress] <pct> <label>` stdout 协议（dev server 解析成进度条）。

## 挂载（src/spine/mount/spineMount.js）

- 分流点 stage/mount.js `mountModel()`：url 以 `.spine.json` 结尾即动态 import spine/mount/spineMount.js 走独立挂载链。
- `mountSpineModel()`：pixi Loader + @pixi-spine/all-4.1 加载变体 JSON；解析 scale 固定 0.01（`SKELETON_SCALE`，loader-base 的 `spineSkeletonScale` 元数据对 4.1 同样生效）。Loader 插件由 ESM import 自动注册，不得手动重复挂（否则同名 atlas 二次 add 抛 "already exists"）。
- 失焦冻结防护：pixi-spine 的 autoUpdate 用 Date.now() 墙钟差驱动且默认不钳制（settings.GLOBAL_DELAY_LIMIT=0 → delayLimit 退化为 MAX_VALUE）——失焦期间 RAF 停摆，回焦首帧把整个离开时长灌进 state.update 打坏时间轴，且零时长循环轨（表情层 track 1）会把 NaN 扩散进整套骨骼变换，冻结连重置都无法挽回。挂载层对所有 Spine（分区 + 单骨架 + changeskin 覆盖层）设 `localDelayLimit = 0.2` 钳制 dt。
- 皮肤激活 `applySkin()`：spine-unity initialSkinName 语义；空值且骨架有多套皮肤时回落 skins[1]——人物部件普遍不在 default 皮肤（如常规/誓约两套着装），激活后 `setSlotsToSetupPose()`。
- 分层预制体（meta.parts > 1）：按序把全部分区同时挂进一个 Container，各分区 SkeletonGraphic 独立 state、各按自身 startingAnimation 起播；单骨架挂 default/指定变体（`startPart()`，缺省 'normal' 循环，查不到退回首个动画）。
- 取景 `fitSpine()`（mount/spineFit.js）：按真实渲染包围盒——spine.json 画布头是导出估算值，与真实网格存在 Y 镜像/偏移，不可作取景依据；取景推迟一帧（pixi-spine mesh 顶点缓冲首次 update 前是全零）。
- 交互全旁路：ctx.runtime / ctx.orch / ctx.l2dOffset 保持 null；gestures 的 followGaze/resetGaze 走可选链旁路，onPointerUp 命中段对无 internalModel 直接 return；HUD 差分采样仅挂 Live2D internalModel，spine 整段跳过。
- 宿主钩子：`ctx._spineFit`（stage/camera.js `fitModel()` 的 spine 分支转发）与 `ctx._spinePlay`（Stage.vue `play(group)` 的 spine 分支，变体切换）。上报触发组：单骨架 = 变体名列表，分层 = 空数组（重挂即复位）。
- 揭幕语义：加载完成即上台（无 L2D 入场硬切）。
- 换装形态开关的转场覆盖层（changeskin/<action>）走独立链路，机制/标定/坑见 changeskin.md（探查纪要，未定案）。
- vite.config.js `optimizeDeps.include: ["@pixi-spine/all-4.1"]`：该包 CJS 且 import 有模块级副作用（自动注册 Loader 插件），冷发现式预构建会在会话中途重跑使旧 ？v= 哈希失效。

## 目录与 dev 伺服

- gen_catalog.js `parseSpinePaintings()`：解析 hashes.csv 的 spinepainting/ 行，剔除 `_res`/`_asmr`（依赖与伴生 bundle），_hx 在 buildCatalog 层剔除；`buildCatalog()` 接 spinePaintings 名单——名单内条目落 `ani: true`、仅 spine 存在落 `l2d: false`、两栖皮肤单条目双形态。
- 撞名语义：同 name|ship_group 合并为单条目（动态皮肤在游戏数据里是两条独立模板 + 两个 bundle，如 jianwu_2/3），被并入的 painting 落 `altPaintings` 数组供形态开关；基底取文件序首条（live2d 名单先遍历，有 l2d 形态时基底必为 l2d bundle）。
- dev/models.js `scanModels()` 双形态识别：`<皮肤>.spine.json` 在位即收录（条目 `type: 'spine'`）；dev/api.js `bundleRemoteSize(painting, ani)` 进度盯 hashes.csv 的 `spinepainting/<painting>_res`（主 bundle 只有几 KB），`startJob()` 按 catalog 条目 ani 标记选 bundle 路径。

## 测试

- 4.3 解析链无独立单测：整链（解析→4.1 JSON→pixi-spine 加载）由 `.tmp/spine43ref/probe_json43.mjs` 探针验证（mosike_2 645 骨骼 / daofeng_8 / bawu_2 三副骨架全绿），探针不入测试入口；语法权威核对用 `.tmp/spine43ref/SkeletonBinary.ts|java`（4.3 分支官方规格）。仓库不留特化探针的纪律不适用于 .tmp（gitignore 工作区）。
- **转换语义验收 = 差分审计器**：scripts/tests/probe/spine_audit.mjs——parseSkel(4.3) vs 转换 JSON 全类别逐字段对账（骨骼/约束/附件/时间轴含曲线逐段），0 分歧 = 语义一致；语义分歧与排查纪律见 spine-interaction.md 审计节、traps.md spine 类。改 skel/parse.js、skel/animation.js、skel/json41.js、spine/bake.js 转换逻辑后必跑。
