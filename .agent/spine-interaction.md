# spine 皮肤交互控制层（SpinePainting 状态机）

游戏 ani（spine）皮肤在主界面有一套独立于 L2D 控制层的交互状态机，本体在 Lua 侧（C# 只提供 SpineAnim/SpineAnimUI 壳，dump.cs 里 SetAction/SetActionCallBack 转发）。本文件记录其语义与配置结构；资源形态与挂载链见 spine.md，双形态切换覆盖层见 changeskin.md。

## 资料源

- 代码：社区全量快照 `.tmp/lua-community/CN/`（稀疏检出，只有 view/mgr/mod 等代码目录，无 sharecfg 配置表）。
- 配置表：`scripts/pull_lua.js` 的 SPINE 组已把下列文件并入固定清单，落 `.tmp/lua/CN/`：
  - `view/ship/spinepainting.lua` — SpinePainting 状态机
  - `view/ship/spinepaintingconst.lua` — ship_drag_datas 等配置表
  - `view/ship/spinepaintingdrag.lua` — 状态持久化
  - `view/ship/changeskinlink.lua` — 双形态 L2D→spine 联动数据
  - `view/newmain/view/painting/mainspinepainting.lua` — 主界面输入装配
  - `view/helper/shipexpressionhelper.lua` — 表情层
  - `sharecfg/ship_skin_expression.lua` / `_ex.lua` — 表情配置表

## SpinePainting 状态机（spinepainting.lua）

- 组件装配 `init()`：prefab 的 ItemList.prefabItem 全部挂 SpineAnimUI（分层预制体多分区，与 L2D 同约定）；末位分区为 mainSpineAnim。
- 待机变体：`_idleName` 初始取 `getNormalIdleName()`（HX 时用 hx_idle），拖拽项的 `change_idle` 在动作结束后经 `changePaintingIdle()` 切换待机——语义等价 L2D 的 idleIndex。
- 门控 `checkActionPlayAble()`：inAction 拦截；`lock_layer` 配置时拒层叠轨；lastPlayAction 非待机时拒 layer>0；`login` 仅 normal 待机可播；`_dragPassFlag`（动画事件 `drag_on`/`drag_off` 控制）；`action_enable` 按待机态列 ignore 名单。
- 播放器：`SetActionWithFinishCallback()` 走 mainSpineAnim 的事件回调——`"finish"` 收尾回落、`"action"` 中点回调、`bgm_*`/`bgmsingle_*` 触发 `PlayPaintingBgm("se-skin")`（与 L2D ParamBGM_loop 同一条 BGM 通路）、`effect_on/off` 显隐 effects 子节点、`drag_on/off` 切拖拽穿透。
- 全局互斥：`inAction` 同步写 `SpinePaintingConst.spine_painting_action`；界面按钮/计时器事件均先查 `isInAction()`。

## 拖拽配置 ship_drag_datas（spinepaintingconst.lua）

- painting 名键控（56 条：43 个在册 ani 皮肤条目 + `_asmr` 变体等）。`drag_data.type`：`drag_type_normal`（拖拽）与 `drag_type_list`（点击按队列播 clickActionList）。
- **查表键是游戏权威 painting 串**（`ship_skin_template.painting`，带原大小写如 `I404_2`/`zhuzi_2_DOA`/`yuekechengII_4`）；bundle 名与本地目录名被 Unity 全小写化。烘焙查表须大小写不敏感（表键无冲突，安全放宽）。
- 顶级字段：`hit_area`（**拖拽分发白名单**）、`multiple_face`（表情层数字动作偏移，见下）、`action_enable`（按待机态 ignore 名单）、`replace_word`（待机名命中时替换台词显示，I404_2/laimuhao_2）、`change_in_hit`（换入后补播拖拽项，仅 `_asmr`）、`hx_idle`（HX 待机变体，查看器非和谐旁路）。
- config_client 每项字段：门控 `hit`（hitArea 子物体名）/`skin`（当前 skeleton skin）/`idle`（当前待机名）/`favor`（好感度下限）/`click`（区分点击与拖拽）；动作 `action`（可数组随机）→ 结束后 `change_idle`（新待机）+ `skin_change`（切 skeleton skin，同值循环回 default）+ `action_cv`/`finish_cv`（CV，bank 名取 ShipWordHelper.RawGetCVKey，cue 名 `<事件>_<group_index>`）；辅项 `event`（转发 setEventTriggerCallback）、`fold`/`fold_chat`（折叠主界面面板）、`effect_hide`（动作期间隐特效件）、`alpha_data`（插槽 alpha 步进）、`clear_track`（SetEmptyAction 清轨）、`material`/`material_time`（spinematerials bundle 换材质定时还原）、`lit`/`lit_start`（拖动条分档联动）、`active`（触区可见性语义，见下）。
- 匹配器 `matchDragFlag()` 按序取第一个命中项；`doDragAction()` 组装 action/change_idle/cv 随机取值。
- 另有 `painting_lit_data`（qisheng_3 专属 lit UI 分档 `part_num = {0, 0.7, 1}`）、`ship_effect_action_able`（jianwu_3 login 动作隐特效）。

### hit_area 白名单与触区可见性门控

- **白名单**：拖拽分发只对 `hit_area` 名单内的 hitArea 子物体挂 EventTriggerListener（`getDragTouchAble()`）；名单缺省/空表 = 该皮肤无拖拽分发（触区走特殊触点/语音路径）。名单提到而预制体 hitArea 下无同名子物体的条目是游戏死条目（运行时打 `hit area <名> is not exist`，yunlong_2 的 touch_1/touch_2/detail 实测如此）。
- **可见性门控（updateHitArea）**：无 `active` 字段的 hit 条目逐条 `SetActive(触区, idle匹配 && skin匹配)`，同 hit 名后写胜——**UGUI 隐掉的物体不接射线**，故重叠触区的命中优先级由可见性决定。`active = true` 的条目不参与门控（触区恒可见，全表只出现 true）；`matchDragFlag` 本身不看 active。`active` 只在 updateHitArea 出现一次，语义 = 触区可见性门控而非条目开关。
- **重叠触区实例**：aluomangshi_2 的 skin_1/skin_2 触区完全重叠、按当前 skeleton skin 互补显示（点身体换装）；skin_1/skin_2 条目无 active（受门控），random 区条目 active=true 恒可见。
- **初始化即门控**：init 的 `setIdleName()` 调 `updateHitArea()`，挂载后（idle=normal）触区即按条目算可见性，不等首次交互。

### 死配置与机制全景（为什么有的 ani 皮肤有交互）

- catalog 224 个 ani 条目中仅 43 个有 ship_drag_datas 配置，**其余 ~180 个游戏里本就无拖拽交互**（查看器不响应 = 对齐）。
- 死配置实例：makesi 的 `config_client` 与 `hit_area` 均为空表（纯占位）；yunlong_2 的 touch_1/touch_2/detail 条目（名单提到、预制体无子物体）。
- 三层交互源：① 拖拽交互（上述，43 皮肤）；② 特殊触点（hitArea 子物体名 "1"/"2"/"3" 等命中 AssistantInfo `PaintingTouchParts` → TouchHead/TouchBody/TouchSpecial 语音事件，配合表情层）；③ 表情层语音映射（ship_skin_expression，说话时 track 1 叠表情）。②③ 查看器未还原（一期范围外）。

## multiple_face 定案（表情层数字动作偏移）

`multiple_face = {name: [painting, paintingM...], data: [[idle名, offset]...]}`——只作用于**表情层**（语音触发的 track 1 数字动作），与拖拽无关。`getMultipFaceAction(action)`：动作名可解析为 ≥0 数字且当前待机名命中 data 某行时，返回 `数字 + offset`（如 ex 待机档 offset=5 → 表情 "1" 播 "6"）。`multipleFaceFlag` 按当前分区名（mainSpineAnim.name）是否在 name 名单开启。

## 输入装配（mainspinepainting.lua）

- 命中不是网格射线：prefab 的 `hitArea/<名>` 子物体挂 EventTriggerListener；`getDragTouchAble()` 按 hit_area 白名单路由（白名单语义见上）。
- PointUp 时位移 <200px 判点击、≥200px 判拖拽；拖拽分发的唯一入口 = 白名单触区回调 → `readyDragAction(hit名, isDrag)`（另受 inAction/_displayWord/dragShipFlag 门控）；未命中拖拽时落到 `specialClickDic`（AssistantInfo 特殊触点，矩形 bounds 判定，与 L2D 助触同体系）。
- 表情层：`OnDisplayWorld()` 调 `ShipExpressionHelper.GetExpression(painting, word, intimacy, skinId)` → `SetAction(expr, 1)` 在 track 1 叠表情（说话时），结束 `SetEmptyAction(1)`。
- 双形态 spine 侧转场：`PlayChangeSkinActionIn/Out()` 播 `change_in`/`change_out`，`change_in_hit` 是换入后补播的拖拽项（**绕过 hit_area 白名单直达** `readyDragAction`；与 L2D 侧 changeskin 覆盖层对偶，见 changeskin.md）。

## 持久化（spinepaintingdrag.lua）

- 三组 PlayerPrefs 键：`spine_painting_idle_init_<painting>_<shipId>`（待机变体）、`spine_painting_skin_init_...`（skeleton skin）、`spine_painting_lite_...`（拖动条值）。
- 保存/恢复均受 `LIVE2D_STATUS_SAVE`（设置项 SaveL2dState）门控；隐藏时 applyVisible(false) 会按 lit_start 重置 lite 值。

## 双形态联动（changeskinlink.lua）

- `CHANGE_SKIN_LINK_DATA` 以 **L2D 侧皮肤 id** 为键（499024/107103/705023 三条），`link_id` 指向 spine 侧皮肤 id。
- spinepainting.lua `updateLink()`：按 link_type=L2D_TYPE 读 L2D 拖拽参数存档（`GetSaveL2dData` → `Live2dConst.GetDragData`），对 relations 逐条匹配 `link_parameter`（参数名+数值）：
  - `change_parameter_link_skin` → `SetSkeletonSkin()` 切骨架皮肤（499024：touch_drag1=0→skin "1"、=1→skin "2"）；
  - `change_parameter_link_slot` → slotOverride 每帧 `Skeleton:SetAttachment(槽, 附件)` 换挂（705023：touch_drag1/2/7 三参数组合 → `ab_sync_<组合>` 前缀的同步附件表，每次 UpdateLocal 重刷）。
- 即 L2D 形态的拖拽状态会把 spine 形态的姿态/着装同步成对应变体——双形态状态贯通的机制本体。

## 表情配置（ship_skin_expression.lua）

- painting 名键控；字段按语音类型（main_3/touch/home/mail/propose/feeling1..5/win_mvp/lose/expedition/battle 等）给表情动作名（"1"/"2" 等）；`main_ex` 与 `_ex` 表是好感度扩展（shipexpressionhelper.lua 的 ex 分支按 intimacy 取档）。
- 命中规则：按 `ShipWordHelper.GetMainSceneWordCnt` 与词编号比较决定取主档还是替换档。

## spine_use_live2d 定案

- ship_skin_template 全表 2907 条里仅 `ailunsamuna_3`（101452，char/ 类 L2D bundle）为 1。
- 唯一作用点 live2d.lua/live2dpainting.lua：**无视 SaveL2dState 设置强制保存/恢复交互状态**（它有 spine 双形态要读同一份状态）。不是"spine 皮肤复用 L2D 交互"——ani 皮肤的交互配置源是 ship_drag_datas，不走 ship_l2d。
- 该皮肤在 ship_l2d 有 3 条配置（10145201/02/03：TouchDrag1/2→Param88/89→touch_idle1/2，Param90 type5 const_fit 收束）。

## 与查看器的差距（还原路线备忘）

已还原：拖拽/点击主链（一期还原节）、表情覆盖层**识别与默认选择**（src/spine/expressions.js `expressionOverlays()`——纯 attachment 时间轴动画、数字名升序，挂载层常挂首个，单测 test_spine_expressions.mjs）、双形态 ani↔ani 开关。未还原（按价值排序）：

1. 表情语音映射：ship_skin_expression 表按语音类型选表情、经触发面板/动作事件在 track 1 切换（识别层已有，差映射）；`multiple_face` 数字动作偏移属此层。
2. 特殊触点语音事件：白名单外触区 → PaintingTouchParts（TouchHead/TouchBody/TouchSpecial）→ TriggerEvent 语音（查看器无音频链，落法可先接表情层）。
3. CV/BGM 音频、material 换装、alpha_data、qisheng_3 lit 分档、replace_word、状态持久化。
4. changeSkinLink 联动（L2D 拖拽状态贯通 spine 形态，见双形态联动节）。

## 第一期还原（2026-12-13 落地；同日修复三缺陷）

「拖拽/点击 → 动作 → 换待机/换骨架皮肤」主链已还原，以下为落点与 schema。

### 烘焙产物（spine.json 新增字段）

- `dragData`（scripts/extract/spine/drag.js `bakeSpineDragData()`，源 = spinepaintingconst.lua 的 `ship_drag_datas`）：`{hitArea: [白名单], type: "normal"|"list", lockLayer, actionEnable?, config[]}`；查表**大小写不敏感**（游戏权威 painting 串带原大小写 vs bundle 名全小写，见拖拽配置节）。config 条目 `hit/skin/click/idle/action/changeIdle/event/skinChange/actionCv/finishCv/fold/effectHide/clearTrack/active/isDefault/favor/lit...`，string|Array 原型保留（游戏 doDragAction 按源类型分流：同表成对随机 / idle 同位取动作 / 补账字符串直用与数组独立随机）；`active` 仅源条目显式给出时透传（缺省 = 无 active = 触区受门控，补 true 会把门控语义整个翻掉）。快照缺文件时字段缺省 = 全旁路。
- `hitAreas`（spine/geometry.js `resolveHitAreaRects()`）：预制体 hitArea 容器下全部命名子触区矩形 `{[名]: {cx, cy, width, height}}`（UGUI 坐标，只扫容器直接子节点——已逐棵探针验证与游戏 getDragTouchAble 枚举同口径）；单矩形 `hitArea` 保留取景用。
- 起播语义：`startPart()` 恒循环（prefab startingLoop 全为 false，照抄会停格，见 traps.md）。

### 运行时

- 状态机：src/spine/interaction.js `createSpineInteraction()`——`matchDragEntry`（hit/skin/idle/click 门控，favor 视为满足，不看 active）/ `resolveDragAction` / `canPlayAction`（inAction、dragPass、login 仅 normal、action_enable）；`zoneVisible`（updateHitArea 可见性：无 active 的同 hit 条目后写胜，idle/skin 匹配决定显示）；`resolveZoneAt`（**白名单 ∩ 可见触区 ∩ 后序胜**三重过滤，Unity 射线口径）；pixi 副作用层做单播收尾链（skinChange → changeIdle → 表情复位）、list 型点击队列、spine 事件协议（drag_on/off 联动、bgm_/effect_ 留痕）。单测 test_spine_interaction.mjs + test_spine_drag.mjs（合成配置）。
- 接线：spineMount.js 单骨架挂载尾段创建 `ctx.spineInteract`（分层预制体旁路 = 游戏复位语义），换挂与 ctx.runtime 同帧置 null；gestures.js onPointerUp spine 分支——指针 → 模型本地系 → resolveZoneAt → tap/drag 分派。
- 一期不做：CV/BGM 音频、material 换装、alpha_data、multiple_face、changeSkinLink 联动、表情语音映射、状态持久化。

### 2026-12-13 修复的三缺陷（深测前审计发现）

1. **查表大小写敏感**：i404_2 + 7 个 DOA 皮肤（`I404_2`/`*_DOA` 权威串）dragData 静默丢失——烘焙查表放宽为大小写不敏感。
2. **触区分发无门控**：`zoneAt` 旧实现"最后命中者赢、无穿透、无可见性"——aluomangshi_2 的重叠换肤触区（skin_1/skin_2 互补显示）点身体必落 skin_2 → 条目匹配失败 → 换肤必死。改为 resolveZoneAt 三重过滤（对齐 updateHitArea + UGUI 射线）。
3. **白名单缺失**：烘焙产物未存 `hit_area` 名单，任意子触区都分发条目——yunlong_2 的 `"1"` 区会误播 touch_special（游戏走语音路径，条目死）。`dragData.hitArea` 白名单落产物并在 resolveZoneAt 过滤。

注意：旧烘焙产物（active 全条目补 true、无 hitArea 字段）与新运行时不兼容——改语义后须对在用皮肤全部重跑 extract.js 重烘。

### 拉取链配对

双形态条目（catalog `altPaintings` 非空）任一侧被点名即整组拉取：UI 任务链 `pullPaintings()`（scripts/dev/api.js，拉全 + 逐条烘焙）；CLI `expandDualFormIds()`（scripts/pull_bundles.js，大小写不敏感、非 catalog 名字保留、catalog 缺失降级告警）。extract.js CLI 仍单皮肤粒度。单测 test_pull_pairs.mjs。

### 双形态（ani↔ani）

- `isDual` 放宽为 `entry.ani && entry.altPaintings`（原要求 l2d:true，漏掉 ani↔ani）：yunlong_2/3、tianjinfeng_2/3、i404_2/3、weikesibao_2/3 四对。
- FormToggle 文案按基底类型取 L2D/ANI 或双 ANI（spine↔spine 两段都是动态皮肤）；换入组 ani↔ani 走 change_in（进侧缺失回落 login，yunlong_3 实测只有 change_out）。
- 缺换出动画方向的黑幕补偿（对齐游戏黑屏再亮起）：App.vue setForm 回退分支 playAndWait 失败 → `stage.curtain(true)` 黑入 → 闸门放行换挂 → stage/mount.js `settle()` 撤幕；15s 兜底。

### 全面差分审计（转换链的验收标准）

- 探针：scripts/tests/probe/spine_audit.mjs——parseSkel(4.3) vs 转换 JSON 全类别逐字段对账（骨骼 inherit/层级、四类约束 order/bones/target/offsets/mixes、皮肤附件含加权流逐值还原、全部时间轴类型的帧时刻/值/**曲线逐段**）。0 分歧 = 转换语义与 4.3 解析一致。
- 纪律：**症状驱动的逐个修复 = 调查不全面**。转换链类问题先跑审计器拿完整分歧清单、对照官方 4.3 SkeletonBinary/BonePose/PathConstraint 逐类核实语义后统一敲定，不许修一个冒一个（该纪律来自 yunlong 皮肤排障：startingLoop 停格 → 约束 mix 错位 → path mixY 三个症状同根，审计后一次修全）。
- 运行时数学层的对照基准：官方 4.3 分支源码（BonePose.ts/PathConstraint.ts，.tmp/spine43ref/）；已验证骨骼 Normal/NRR 合成逐帧零分歧，path 约束仅弧长细分精度差（pixi 10 段 vs 官方 16 段，亚像素）。
