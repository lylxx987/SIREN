# 提取管线

提取/烘焙链路为纯 Node 工具链：`extract.js` + `scripts/extract/`。用法与产物以 docs/unpack.md 为准，游戏资源格式原理见 docs/azurlane.md。

## 格式要点

- Unity bundle 解包、ASTC 纹理直解、typetree 解析均在 scripts/extract/（core/bundle.js、core/texture.js）；typetree 整数字段一律 BigInt（int64），比较时注意类型。
- core/bundle.js `loadBundle()`：readFileSync 结果必须包一层 `new Uint8Array(buffer)` 拷出精确 ArrayBuffer——小文件走 8KB Buffer 池，直接传 Buffer 时 unityfs-js 取 `source.buffer` 带池内偏移，解析出 undefined。
- 提取日志里 unityfs-js 的 `While parsing type <X>: Range error` 是空警报：读取入口先触摸强类型类（旧 Unity 字段序硬编码）失败被其内部 catch，随即走按 typetree 通用解析成功——新旧客户端 bundle 均如此，数据无损，无需处理。
- texture.js `decodeAstcTexture()`：flip 默认 true 出标准 top-down PNG，flip=false 保留 Unity 自底向上原始行序（spine atlas 用 top-down，两解码路径须统一翻转口径，见 spine.md）。
- moc3 版本字节 1/2（Cubism 3 世代）与 4/5 节表完全同构：头部 0x40 起递增 u32 节偏移表，表[51/52/53] = max/min/defaults 三张 n_f32（仅节表项数不同：81/101/102 vs 117~149），`moc3ParamTables()` 全版本放行。对账基准 = 捆绑 Core 的 `model.parameters.{maximumValues,minimumValues,defaultValues}`（tests/helpers/cubism.mjs 可在 Node 直读），全量回归在 asset/test_moc3_params.mjs（21 模型 × 3 表逐字段 0 分歧）。版本字节 3（Cubism 4.0）无样本未开放。
- bundle 内中文文本是 GBK 编码，读字符串时需转码。
- 9.8 客户端（0.0.1701）把 UnityFS 头与 SerializedFile 头的引擎版本串蓄意抹成 `0.0.0`（旧包 2022.3.51f1/62f3）——容器格式未变（fmt 8 / SFile v22 / typetree 内嵌），纯反逆向清洗。spine 全链切 4.3 见 spine.md；设备侧 ani bundle 全量重导出，存量 3.8 产物需重提取。
- 设备侧目录契约经 9.8 实测未变：`files/AssetBundles/{live2d,spinepainting,changeskin}/` + hashes.csv / hashes-live2d.csv / version-live2d.txt、包名 com.bilibili.azurlane。changeskin/ 类别 pull_bundles 不支持，adb 直拉到 .tmp/bundles/（见 spine.md）。

## 烘焙注入与剔除（extract.js 行为约定）

- physics3.json 必须注入 Normalization 段：游戏运行时读 `_rig` 私有格式，缺 Normalization 则物理输出全部趴平（l2d/physics.js `injectPhysicsNormalization()`）。
- 根对象 MouthOpening 的曲线是口参数覆写，已迁移到参数组末位，不再作为独立动作曲线导出（l2d/motion3.js `CRC_MOUTH` 相关分支）。
- 首末值均为 0 的开关曲线会被剔除——节点学不到回零边，因此 runtime 侧 interaction/runtime.js `applyEnd()` 有对应补账；修改剔除逻辑（l2d/motion3.js `constantKeys()` / l2d/motionState.js `boundarySwitchLike()`）必须与该补账联动。
- 未解析的哈希路径 = 跨版本死绑定，对查看器无影响，可离线撞库定案（core/bundle.js `resolveHashBindings()`，inventory.json）。

## l2d.json 烘焙（extract/l2d/l2dBake.js `bakeL2dFromSources()`）

- `live2d_offset` 与机器条目解耦：`ship_l2d_id` 为空的老皮肤照常落 l2d.json（entries 为空数组）——游戏端对无 offset 皮肤按 Live2DPainting 默认语义取景（根缩放 52 + 原点位移），缺 offset 查看器只能退回 ROI 拟合。
- ship_l2d 键 = skinId 直接连缀序号，序号宽度不定（老皮肤 1 位如 4990521、新皮肤 2 位补零如 81801101）——按模板 `ship_l2d_id` 的精确 id 直查，不做宽度启发式（l2d/l2dBake.js `parseShipL2d()`）。
- 模板有、快照缺的机器条目：warn 后按已有条目降级烘焙，缺键过滤不落 null 条目。
- `mainui_shift` 烘焙自 sharecfg/ship_skin_newmainui_shift.lua（主页 mellow 主题 per-skin 容器位移表，皮肤未收录落 null）；`painting` 一并烘焙，供取景侧半身像名单匹配（l2d/l2dBake.js `readMainuiShift()`）。

## profile.json 烘焙（extract/l2d/profileBake.js `bakeProfileFromSources()`）

- 状态触发面板的游戏档案页滤网产物，数据源 = pull_lua.js `PROFILE` 组三张表（character_voice / sharecfgdata/ship_skin_words 全量 / sharecfg/ship_skin_words_extra），快照缺表时单独跳过（不影响 l2d.json）。语义与已知近似见 profile.md。
- ship_skin_words 的 sharecfg 侧是 `__stream__` 偏移存根，全量条目只在 sharecfgdata 侧，读错侧拿不到数据。
- 台词数据缺皮肤条目回退同舰组默认皮肤（`skin_type === -1` 最低 id，core/lua.js `findDefaultSkinId()`）。

## voice.json 烘焙（extract/core/voiceBake.js `bakeVoiceFromSources()`）

- 语音清单产物，api.js `emitVoiceManifest()` 在 L2D 与 spine 皮肤分支均触发（快照缺 character_voice/ship_skin_words 时跳过）；数据源同 profile.json 三张表，语义与设备侧契约见 voice.md。
- 产物含 `voice_key`/`group_index`、`banks`（main/battle/gift 三套 CRI bank 名）与 `cues`（键对齐 profile.json 的 key，值为 `{ bank, names }` 候选 cue 名列表）。
- 只烘焙清单，不解码/不落盘音频资产。

## 皮肤目录（gen_catalog.js / update.js）

- 一键更新：`npm run update`（scripts/update.js）串 `pull_lua.js --force` → `pull_bundles.js --index` → `gen_catalog.js`，末尾 diff 报版本变化与新增/移除皮肤；任一步失败即中止。代理取值优先级：`--proxy` 显式值 > `HTTPS_PROXY` 环境 > 本机端口探测（7890/7892/7897）。
- 大版本更新后的标准流程：`npm run clear`（scripts/clear.js，清 bundle 缓存 + 设备索引 + models/ 烘焙产物，`--lua` 连 Lua 快照；列清单确认后删除，只动管线自管路径，models/ 保留 .gitkeep）→ `npm run update` → 设备在线逐皮肤重拉重烘。动机：重导出后本地旧缓存按旧版本对账失效，混版本对会毒化烘焙（traps.md Ani 节）。
- UI 拉取缓存直烘：`/api/extract` 对 bundle 全部就绪的皮肤跳过 pull_bundles 直接烘焙（`bundlesReady()`：主包在盘且大小与设备索引一致；ani 的 `_res` 与索引对账，索引无条目而本地残留判不就绪）；`/api/device?painting=` 返回 `needPull`，PullDialog 据此放行「无需设备直接烘焙」。
- 判据：`painting ∈ hashes`，**大小写不敏感**（模板 painting 可含大写如 Z46_2；core/lua.js `readTemplateByPainting()`）。
- 阵营取 `ship_group`：扫 statistics 的 nationality 字段；模板 id 尾数不可靠（qiye_9 教训）。值域：1-9 / 11 郁金 / 96 风暴 / 97 META / 其余归其他（src/catalog.js `CAMP_LABELS`）。
- `{namecode:N}` 占位由 name_code.lua 代换。
- `_hx` 和谐变体整层剔除，查看器一律非和谐；目录提交时纯名字条目豁免审核。
- 索引/目录错位陷阱：UI 拉取（api.js `/api/extract` → pull_bundles）无条件顺带刷新设备索引但不刷目录——catalog 落后于 .tmp 索引不是 gen_catalog 的 bug，重跑 update.js 平账。目录同时是 UI 执行白名单（api.js `/api/extract` 校验 painting ∈ catalog），新皮肤必须先进目录才可在 UI 拉取。
- 「新增」语义 = 设备侧新出现的 L2D/Ani bundle：游戏内未触发下载的皮肤不进目录，属正常。ani 动态皮肤走 `spinepainting/` 类别、不在 live2d 索引内——拉取与索引经 hashes.csv 全类别总索引（pull_bundles.js `readSpineIndex()`，`syncIndex()` 已前移到拉取之前），提取/烘焙/目录接入见 spine.md（例：新奥尔良 103122 深夜的亲密触诊、jianwu_2/3）。
- scripts/dev/api.js 有接口白名单与单任务槽约束，新增接口先过白名单。
- Lua 快照（社区明文仓库）是 UTF-8；GBK 约束只适用于 bundle 内文本，搜索模板前先确认编码。

## 硬边界

- 落盘代码与正式文档不出现任何工具溯源话术（如「移植自 / ported from」），只写行为与格式约定本身。
- 探针与临时验证脚本不进仓库：必须以 resolveSkin 参数化、不写死默认皮肤表，验证完成后删除（见 testing.md）。
