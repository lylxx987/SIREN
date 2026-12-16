# 语音（CRI ACB / cue 解析）

提取管线只烘焙语音清单与本地播放资产约定，不内置音频解码；游戏侧语音是 CRI ACB，路径解析与 cue 命名规则如下。

## 设备侧目录契约

- 语音目录固定在 `files/AssetBundles/cue/`（包名同提取契约 `com.bilibili.azurlane`），与 `live2d/`、`spinepainting/`、`changeskin/` 平级；设备索引是 `files/hashes-cv.csv` / `files/version-cv.txt`（实测 2817 个 cv bank 与 `hashes-cv.csv` 行数一致）。
- 每个舰船语音组一套 bank：`cv-<voice_key>.b`（主语音）、`cv-<voice_key>-battle.b`（战斗语音）、`cv-<voice_key>-gift.b`（礼物语音）；另有 `se-skin.b`、`se-skininteractive.b` 等通用音效与 `bgm-*.b`。
- 设备缺某个 bank 属正常：`lafei_12` 的 `cv-10117.b` 在设备与 `hashes-cv.csv` 均不存在，但 `cv-10117-gift.b` 存在。

## CRI ACB 容器

- `cue/*.b` 是 CRI ACB（`@UTF` 头 + 内嵌 AWB `AFS2`，流数据加密），cue 名表内嵌在 ACB 中；不能当普通音频直接播放。
- `vgmstream-cli` 按扩展名分流：需把 `.b` 复制/改名为 `.acb` 才能打开；每个 cue 是对应一个 subsong（`-s N`），`-I`/`-m` 元数据的 `stream name` 即 cue 名；`-o out.wav` 输出 PCM16 WAV。实测解码样本：`cv-10117-gift.b`、`cv-10226.b`（`login_3`/`main_1_3`/`touch_1_3`）等。

## Lua 侧 bank 与 cue 解析

- bank 来源：`pg.CriMgr.GetCVBankName(ShipWordHelper.RawGetCVKey(skinId))` → `cv-<voice_key>`（`view/ship/live2d.lua`、`live2dpainting.lua`、`spinepainting.lua` 的 PlayCv 同源）。
- `voice_key` 取 `ship_skin_words[skinId].voice_key`：非默认皮肤常写 `0`（继承同舰组默认皮肤 `skin_type = -1` 最低 id 的 `voice_key`）；`voice_key_2` 在快照中恒为 `-1`；负值表示无语音。`ship_skin_words` 全量条目只在 `sharecfgdata/` 侧（`sharecfg/` 侧是 `__stream__` 存根）。
- cue 主名取 `character_voice[key].resource_key`，不是 `key`（例：`touch → touch_1`、`main1 → main_1`、`mission → task`、`battle → warcry`、`win_mvp → mvp`、`hp_warning → hp`、`gift_prefer → present_like`）。
- 皮肤变体后缀：`group_index > 0` 时主 cue 为 `<resource_key>_<group_index>`，缺变体时回落基础 `<resource_key>`；基皮肤无 `_0`（实测 `cv-10226.b` 有 `login`/`login_3`、`touch_1`/`touch_1_3`；`cv-10713.b` 有 `_1` 与基础；`cv-30514.b` 有 `_1`/`_2`/`_3`）。
- 战斗 bank cue 无统一皮肤后缀：`cv-10226-battle.b`/`cv-10713-battle.b` 为 `warcry/mvp/lose/skill/hp/link1..3`，`cv-30514-battle.b` 额外有 `mvp_2`（对应 `group_index = 2` 的皮肤变体），候选仍按 `_<group_index>` 优先、基础回落。
- 礼物 bank：`cv-10226-gift.b` 有 `present_like`；`gift_dislike` 对应 `present_dislike`（`cv-30514.b` 主 bank 亦含 `present_like`/`present_dislike`，`cv-10117-gift.b` 实测可解）。
- 差分 Ex cue：`<resource_key>_ex<阈值>`，阈值取 `ship_skin_words_extra` 档位（快照只有 `100` / `1100` 两档），不带 `group_index` 后缀（实测 `cv-10713.b`、`cv-10000.b`、`cv-30514.b` 的 `touch_1_ex1100`/`main_1_ex1100`/`main_4_ex1100` 等；战斗 bank 有 `warcry_ex1100`）。`main_extra` 追加主界面词槽位 `slot = words.main 段数 + 序号` 的 Ex cue 为 `main_<slot>_ex<阈值>`（如 `main_4_ex1100`）。

## 查看器实现

- 烘焙：`scripts/extract/core/voiceBake.js` `bakeVoiceFromSources()` → `<id>.voice.json`（api.js 在 L2D 与 spine 皮肤分支均触发，快照缺表时跳过）。产物含 `skin_id`/`painting`/`ship_group`/`group_index`/`voice_key`、三套 `banks`（`main`/`battle`/`gift`，无 voice_key 时为 null）与 `cues` 映射。皮肤引用解析走 `scripts/extract/core/lua.js` `resolveSkinRef()`（l2d/profile/voice 烘焙共用）。
- `cues` 键对齐 profile.json 的 `key`：普通词条用 `character_voice.key`，差分 Ex 用 `<key>_ex`，追加主界面段用 `main_<slot>`；值为 `{ bank, names }`，`names` 按优先序给候选 cue 名（变体在前、基础在后），供运行时播放时按 bank 查 cue。
- 本地播放资产约定：模型同目录 `voice/<bankName>/<cue>.wav`，`bankName` 取 `voice.json.banks[bank]`（`main`/`battle`/`gift` 分别对应 `cv-<voice_key>` / `cv-<voice_key>-battle` / `cv-<voice_key>-gift`），文件名为 `cues[key].names` 的 cue 候选名。仓库与提取管线不落任何游戏音频资产，音频需用户本机按清单解码/转码后按该结构放置（`models/` 为 gitignore 目录）。
- 语音规划与落盘共用件：`scripts/voicePlan.js` 提供 `dragCueNames()`/`neededCueNames()`/`planVoiceCopies()`/`voiceEntryComplete()` 及 `VOICE_COMPLETE_MARKER`/`VOICE_CACHE_DIR`/`VOICE_BANKS_DIR`；dev 状态判定与 CLI 不再互相 import。`scripts/pull_voice.js` `runVoice()` 逐模型记录实际写入 WAV 与复制失败，仅当全部所需 bank（`neededCueNames()` 的键）都有文件落盘且无复制失败才写 `voice/.complete`，内容为 `{ completedAt, files }` 清单；不满足时删除旧标记。
- dev 就绪判定：`scripts/dev/voiceStatus.js` `voiceStatus()` 不盲信 `.complete`——JSON 标记的 `files` 需非空、覆盖主 bank（存在主 bank 词条时）且逐文件在盘；旧版纯时间戳标记同样要求实际主 bank WAV 在盘；空标记或仅 gift bank 文件不视为已下载。`voiceAssetPaths()`/`voiceNeedsDevice()`/`voiceStateOf()` 复用同一规划件。
- 播放链：`src/l2d/mount/l2dMount.js` 并行加载 `<id>.profile.json` 与 `<id>.voice.json`，并随 `motions` 事件上报；`src/App.vue` `onStageMotions()` 保存清单，`playTrigger()` 以词条 `key` 经 `src/stage/voice.js` `voiceUrls()` 解析候选 WAV，`playVoice()` 按优先序尝试、缺文件/解码失败回落下一候选，`stopVoice()` 在重播、切皮肤、切形态与卸载时打断。`src/platform/assets.js` `resolveAssetUrl()` 为 Audio 提供与 `fetchAsset()` 同一虚拟路径翻译。
- 人物交互点点击语音：`src/l2d/mount/l2dMount.js` 把 `{ url, manifest: voice }` 挂到 `ctx.voice`；`src/l2d/motion/actions.js` `handleHitAreas()` 在反应动作实际起播后以动作组名经 `voiceActionUrls()`（`voiceKeyForAction()` + `voiceUrls()`）解析候选并 `playVoice()`（`touch_head`/`touch_body`/`touch_special` 分别映射 `headtouch`/`touch`/`touch2`），无对应词条的动作组不打断在播语音。spine 拖拽条目的 `action_cv`/`finish_cv` 由 `src/spine/interaction.js` `playAction()` 经 `onVoice` 回调交 `src/spine/mount/spineMount.js` 以 `voiceDragUrls()` 播放。
- 口型元数据：`scripts/extract/l2d/extract.js` 收集 `CubismMouthController`/`CubismCriSrcMouthInput`/`CubismMouthParameter` 烘焙 `<id>.mouth.json`（`params`/`blendMode`/`gain`/`smoothing`，模板 `lip_sync_gain`/`lip_smoothing` 非零时覆盖 prefab 值）；缺失时 `src/l2d/fx/lipsync.js` `detectMouthParams()` 按参数名识别口参数。
- 运行时口型层：`src/l2d/fx/lipsync.js` `createLipSync()` 在 `src/l2d/mount/l2dMount.js` 注册到 `afterMotionUpdate`，用 `voiceAmplitude()` 覆写口参数（无语音不落笔，交由动作曲线）。振幅经软饱和 `1 - exp(-amp * gain)` 映射，不硬钳成 1；默认非对称包络平滑（张嘴 τ=40ms、闭嘴 τ=120ms）；`mouth.json` 的 `smoothing` 按每档 100ms 折算附加时间常数（`META_SMOOTHING_TAU_SCALE = 0.1`）：张嘴 τ += smoothing×50ms、闭嘴 τ += smoothing×100ms，0 档保留默认。语音结束后渐闭至默认再停止写参，非 Override 混合模式停止时不回写默认值。
- 口型振幅与播放时钟：`src/stage/voice.js` `wavRmsAt()` 默认窗口按采样率取约 25ms（不再固定 256 采样）；`voiceAmplitude()` 经 `playbackSeconds()` 取播放位置，`currentTime` 未变化时用墙钟外推（上限 0.25s），变化即重新对齐。
- 恒 0 根 `MouthOpening` 迁移曲线不得覆盖原生口参数曲线：提取侧 `scripts/extract/l2d/motion3.js` `convertClip()` 丢弃与原生曲线同 id 的恒 0 迁移曲线，旧烘焙产物加载期由 `src/l2d/motion/patches.js` `pruneShadowedConstantCurves()` 清理。
- dev 语音接口：`/api/voice`、`/api/voice/status`、`/api/device?mode=voice` 先校验目录白名单（含双形态 `altPaintings`）；`/api/job/cancel` 接受可选 body `{ startedAt }`，由 `scripts/dev/api.js` `resolveCancelRequest()` 裁决（仅语音任务可取消，不匹配返回 `{ ok:false, reason:"stale" }` 且不调用 `cancelJob`）。`src/components/VoiceDownloadCard.vue` `start()` 对迟到响应补发取消时只带该次响应 `job.startedAt`，避免误杀新任务。

## 探针记录

- 端到端样本：`linuo_3`（`cv-10226.b`）解码 `login_3`/`main_1_3`/`touch_1_3`；`lafei_12` 用 `cv-10117-gift.b` 验证。UI 验证样本置于 `models/linuo/linuo_3/voice/cv-10226/`（gitignore），临时工具链与探针脚本放 `.tmp/`，验证完删除。
