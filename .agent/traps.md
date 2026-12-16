# 已知根因对照（现象 → 机制）

## 提取 / 解析类

- bundle 解析出 undefined → 小文件走 8KB Buffer 池，Buffer 的 `.buffer` 带池内偏移；loadBundle() 已包 Uint8Array 拷出精确 ArrayBuffer（scripts/extract/core/bundle.js `loadBundle()`）。
- 提取日志 `While parsing type <X>: Range error` 空警报 → unityfs-js 读取入口先触摸强类型类（旧 Unity 字段序硬编码）失败被其内部 catch，随即走 typetree 通用解析成功——新旧 bundle 皆然，数据无损，无需处理。
- .skel/.atlas 解析出坏二进制 → TextAsset 走了 typetree m_Script（UTF-8 解码毁二进制段），必须经 `info.object.data` 取原始字节（spineBake.js）。
- defaults.json 缺失、提取日志报「moc3 参数表解析失败」→ moc3 版本字节曾被检查限制为 4/5，v1/v2（Cubism 3 老皮肤）被拒；实际 1/2/4/5 节表同构，已放行（extract/l2d/moc3.js `moc3ParamTables()`，对账 test_moc3_params.mjs）。版本 3 无样本仍未开放。

## 输出「趴平」/ 全 0 类

- 物理输出全趴 → physics3.json 缺 Normalization：烘焙注入在 scripts/extract/l2d/physics.js `injectPhysicsNormalization()`。注意区分：合法 0 = 输入被 key 成 0，不是 bug。
- 动作「不全」、引导环不亮 → 曲线目标混排（内核求值遇类型切换即停），extract 双层修复：scripts/extract/l2d/motion3.js `convertClip()` + 运行时侧 src/l2d/motion/patches.js `normalizeCurveTargetOrder()`；同类现象先排除混排。

## 姿态类

- 双小臂等夸张变形 → 越界曲线值是合法姿态，框架 setParameterValue* 钳位曾把它压回去（去钳位补丁见 runtime.md）。
- 张臂姿态滞留不回正 → 视线松手回正的游戏语义（gestures.js `resetGaze()`），非 bug。
- 开关分支吸附 → Core 开关参数一次写入永久切换关键形态分支，复位不解吸；排查此类先重建基线。

## 取景类

- 皮肤加载偏小/裁切/位置错（老皮肤尤甚）→ 两条已知根因：l2d.json 缺失连带 live2d_offset 丢失，取景退回 ROI 拟合（烘焙解耦见 extract.md）；或主页容器位移层缺失（mellow 主题二级位移，见 runtime.md 取景链）。窗口露出画布矩形边界 → 全局 fill 缩放（游戏语义 fill=1）或按高适配宽窗口越出画布；按宽适配 + fill=1 下任意宽高比不露边。
- 半身像老皮肤（mingshi 等）站位异常 → 容器 y 走半身公式且随视口宽高比变，不是常量位移（runtime.md 取景链）。

## 交互 / 触点类

- 状态触发面板只有动作组清单、没有游戏词条按钮 → 皮肤缺 `<id>.profile.json`（Lua 快照缺 PROFILE 组三张表或旧产物），面板回退动作组清单；重拉 `pull_lua.js` 后重烘焙即恢复词条清单（滤网语义见 profile.md）。
- 触点全灭 → 两条已知根因：canPlay 前置是 moc 默认不可满足的姿态顺带值；或节点因 motionStart 竞态滞留默认值（补账点 mount/l2dMount.js 末尾）。
- 「框无点」→ 分区路由缓存键须含姿态维度（interaction/hints.js `resolveRoute()`）。
- 巨大判定框（数千像素）→ 背景板网格分区本体，非 bug（interaction/hitTest.js `meshHitTest()` 对整块网格照常命中，如 wuzang_3 touch_drag4）。
- 交互配置条目序号与分区名错位 → 条目号 ≠ 分区命名号，逐条核对（配置源 scripts/extract/l2d/l2dBake.js `parseShipL2d()`）。
- 摆位机同支动作重播被引擎拒绝 → 次序须先切变体后播（actions.js `playMotion()`）。
- 摸头/摸身起播回不到正面 → 表外补账只跳过 applyEnd 真正落账的表项，carryPids 类参数须照写不照表（interaction/runtime.js `applyEnd()` 内 seq 守卫段）。

## 逆向 / 原文读取类

- 反编译里 `onEventCallback(EVENT, nil, callback)` 的 `if slot0 then … end` 回调副作用看着会执行、实际恒不执行 → 控制层调用回调一律传固定 nil（live2d.lua 控制层 EVENT_ACTION_APPLY 分支尾部，局部 slot12 从未赋值）：type 16 清终局 result、type 3 收尾清标记等分支游戏本体从未跑过；type 16 防重发实际靠重复 idle 豁免兜住，不靠清账。读 Lua 遇同款 callback + if-guard 结构按「永不执行」理解，port 时按意图实现须另行取舍（机制详述 docs/azurlane.md §6.3）。

## Ani / spine 类

- spine 皮肤烘焙炸 parseSkel（头部即错位）→ 本地 `_res` 是旧客户端包：9.8 重导出后 spine 主包自包含（骨架内嵌），设备索引已无 `_res` 条目，本地残留是 9.8 前旧包；处理链 = pull_bundles 按设备索引清理残留 + extract 主包自包含分流（api.js `embeddedSkel`，双结构并存见 spine.md 9.8 节）。
- 同名 atlas 二次 add 抛 "already exists" → pixi-spine ESM import 已自动注册 Loader 插件，手动再挂即重复（mount/spineMount.js `mountSpineModel()`）。
- spine 皮肤取景错位/翻转 → spine.json 画布头是导出估算值，与真实网格存在 Y 镜像/偏移，不可作取景依据；须走 fitSpine() 渲染包围盒（src/spine/mount/spineMount.js）。
- spine 皮肤身体不可见 → 骨架多套皮肤且 initialSkin 为空，人物部件普遍不在 default 皮肤，挂载层须回落 skins[1]（mount/spineMount.js `applySkin()`）。
- 4.1 JSON 加载抛错而游戏正常 → 美术迭代改附件名留下悬挂引用（槽位 setup 名与动画 attachment/deform 引用脱节）：游戏读取器静默跳过、官方 JSON 读取器严格解析不跳；4.3 解析链未做旧名修补（3.8 时代有 repairName，已随旧链删除），遇到此类先核对 bundle 内附件名与动画引用。
- 会话中途页面报 deps 文件不存在 → @pixi-spine/all-4.1 是 CJS 且 import 有模块级副作用，冷发现式预构建中途重跑使旧 ？v= 哈希失效；optimizeDeps.include 随启动预构建规避（vite.config.js）。
- twoColor 时间轴逐帧 `null.set` 崩 → 槽位 JSON 缺 `dark` 键（pixi-spine 的 Slot.darkColor 可空，spine-unity C# 非空结构体无此分歧）；转换器侧修复见 spine.md 转换方言。
- spine 事件监听永远不触发、静默退化兜底无报错 → pixi-spine 的 AnimationStateListener `event` 回调是 `(entry, event)` 双参（runtime `entry.listener.event(entry, event_3)`），单参实现会把 TrackEntry 当事件对象取不得名；complete/end 是单参无此坑。
- 换挂/卸载后整帧渲染崩死（卡帧循环）→ SpineBase.destroy 走到最后才把自己摘离父节点，销毁中途抛错会把半销毁对象滞留渲染树被 ticker 逐帧渲染（`transform` 已置 null）；且 `app.destroy(true)` 内部 `stage.destroy` 还会再清一遍子树。纪律：所有销毁点**先摘离再 destroy + try 包裹**，卸载钩子保证 `app.destroy` 恒被执行（components/stage/Stage.vue `onBeforeUnmount`、spine/mount/spineMount.js 换挂段、stage/reveal.js `reveal()`）。
- 转场/atlas 加载抛 "frame does not fit inside the base Texture" → atlas 文本声明尺寸与实际贴图尺寸不一致（美术 2x 导出）；spine-unity 归一化 UV 无碍、pixi-spine 像素框裁剪即崩，烘焙缩写修复见 spine.md 烘焙（`scaleAtlasPages()`）。
- 加载全绿但渲染期每帧崩 `skeletonBones[bones[v]].matrix` 越界 → 加权顶点按 3 float（x,y,w）直灌了 JSON 的 4 元组字段（[boneIdx,x,y,w]），骨骼索引整体错位；加载期不报错、探针验不到，只有实机渲染才暴露（spineSkel.js `weightedJson()`）。
- 整体过亮 + 半透明区域白色锯齿块 → atlas 的 `pma: true` 是编辑器假声明（spine-unity 真实 PMA 开关在材质上），4.x 贴图实测直通 alpha 却被 pixi-spine 按预乘混合；烘焙剥离 pma 行（判定法：预乘则 RGB ≤ A 恒成立，RGB > A 即直通铁证）。
- 应用失焦再回焦，spine 动画冻结且重置无效 → pixi-spine autoUpdate 用 Date.now() 墙钟差且默认不钳制（GLOBAL_DELAY_LIMIT=0），回焦首帧把离开时长灌进 state.update，零时长循环轨（表情 track 1）NaN 扩散全骨骼；挂载层 `localDelayLimit = 0.2` 钳制（spineMount.js / changeskin.js）。
- 变体贴图错乱、改了 atlas 产物却不生效 → 4.x 导出的 atlasAssets 接线错挂（bawu_2：非 hx SkeletonDataAsset 指向 hx Atlas），按 `<变体>.atlas` 名纠偏（spineBake.js 变体循环）。
- 换挂瞬间转场可见顿帧 → 两笔主线程开销砸在换挂帧：旧模型 GPU 销毁（几十 ms，先摘离后销毁、destroy 推迟一帧）+ 覆盖层预热回填重解析（~300ms，切换进行中不预热、切完回填）；预热缓存见 changeskin.md。
- spine 皮肤播完一轮待机后定格（渲染活着、控制台干净）→ prefab 的 `startingLoop` 序列化为 false 被照抄，起播待机单播一轮后轨道锁死末帧；游戏对 Lua 接管后的待机恒循环直写，prefab 值只在首帧生效。起播恒循环（spineMount.js `startPart()`，在册全部皮肤 prefab 均为 false）。
- spine 皮肤配件（眼镜/挂件等）漂移或倾斜到错误位置 → transform 约束 mix 旗标语义错位：4.3 二进制 mix 旗标未置位 = 0（该属性不生效），而 4.1 JSON 的 mix 缺省值是 1（完全生效）——照缺省落 1 会把只做位置跟随的约束变成旋转/缩放全跟随。两层都要修：约束 setup（spineSkel.js `toSpine41Json()` 约束段）与动画期时间轴（未映射属性钉 0）；当时全面审计由此立。
- path 约束链（飘带/身体链）末端乱动 → path mix 时间轴三值键漏写：jsonFrames 只写 mixRotate/mixX，mixY 键缺失被 pixi 回落成 mixX，链的 Y 向跟随错混合（yunlong_2 136 条 mix 轴全中招）。修复后审计器全绿（scripts/tests/probe/spine_audit.mjs）。
- 提取 spine 皮肤报 `.skel` 解析越界、头部即错位 → 设备侧缓存了旧格式 bundle：aluomangshi_2 实测是 spine 3.8.99 旧包（9.8 更新前下载，游戏未重下），4.3 解析链不认。先读版本串鉴别（偏移 8 起），让游戏内进一次该皮肤触发重下后重拉。
