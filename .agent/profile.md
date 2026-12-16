# 档案页词条按钮（状态触发面板）

查看器右侧「状态触发」面板对齐游戏舰船档案页（图鉴收藏 → 档案 → 资料页）。游戏侧代码在社区明文 Lua 的 `view/ship/shipprofileview/`（`ShipProfileScene` → `ShipProfileInformationPage`），按钮清单从全局词条表出发、按 per-skin 台词数据筛选——**不是从模型动作组出发**。

## 游戏侧链路

数据三张表（pull_lua.js `PROFILE` 组拉取）：

- `sharecfg/character_voice.lua` — 按钮权威定义：`voice_name`（按钮文案）、`key`、`profile_index`（排序硬索引）、`l2d_action`（点击要播的动作名）、`sp_trans_l2d`、`unlock_condition`（`[类型, 阈值]`：0=无条件 / 1=好感度 / 2=誓约 / -1=永不显示）。
- `sharecfgdata/ship_skin_words.lua` — 每皮肤台词全文（sharecfg 侧同名文件是 `__stream__` 偏移存根，全量条目只在 sharecfgdata）。
- `sharecfg/ship_skin_words_extra.lua` — 差分/追加词：`{ [阈值, 文本] }` 档位数组，key 含 `main`（差分追加主界面词段）与 `main_extra`（好感度解锁追加段）；阈值小的档在前，取首个 ≤ 好感度的档。

清单构建（`AssistantInfo.GetCVListForProfile` + `UpdateCvList`）：

1. 遍历 `character_voice.all` 按 `profile_index` 排序，滤网：`unlock_condition[1] === -1` 隐藏、`l2d_action` 空隐藏（L2D 分支）、`sp_trans_l2d === 1` 词条在 `spine_use_live2d === 1` 混合形态皮肤隐藏（其 L2D 形态无战斗状态族动作）、`l2d_action === "get"` 走 `PaintingShowScene.GetSkinShowAble` 门控、`touch2` 受 AB 实验屏蔽。
2. 每词条出普通按钮（`ShipProfileCvBtn`）+ 差分 Ex 按钮（`ShipProfileExCvBtn`，words_extra 有该词条档位词才显示）。
3. main_N 按钮数 = `words.main` 按 `|` 分割段数（`GetMainSceneWordCnt`，皮肤无条目回退同舰组默认皮肤 `skin_type === -1` 最低 id）；`main_extra` 解锁段出「主界面NEx」按钮（`AddMainExBtn`），动作取 `character_voice.mainN` 的 `l2d_action`，超范围回退 `main_3`，插在普通触摸（profile_index 11）之前。
4. 显隐三道闸（`ShipProfileCvBtn.Update`）：uc -1 隐藏；无台词文本在非 L2D 隐藏、L2D 下只有 main_* 隐藏（非 main 允许无词只播动作）；锁定态（`ShipGroup.VoiceReplayCodition`：蓝图/META/好感度/誓约）按钮显示 `???`。

点击行为（`ShipProfileScene.OnCVBtnClick`）：Ex 按钮先试 `l2d_action + "_ex"` 动作、缺则回落基础动作；`l2d_voice_calibrate.use_event` 时语音走动作播完回调，否则并行播动作 + `voiceCalibrate` 延迟语音 + `l2d_se` 音效 + 台词气泡（3s 收起）。

## 查看器实现

- 烘焙：`scripts/extract/l2d/profileBake.js` `bakeProfileFromSources()` → `<id>.profile.json`（api.js 与 l2d.json 同段触发，快照缺表时跳过）。滤网照搬游戏 L2D 分支，解锁类门控按用户定案全部放开：好感度/誓约/蓝图/META 视为满档、touch2 与 get 门控放开，只保留 `-1` 隐藏；不烘焙台词气泡（只播动作）；非词条动作组（touch_idle/touch_drag/idle/change_* 等游戏档案页没有的）彻底不进面板。
- 前端：mount/l2dMount.js 加载 profile.json 并随 `motions` 事件第二参上报；App.vue `triggerItems` 词条优先，无 profile.json 回退动作组清单（TRIGGER_ORDER 序）；Ex 按钮 `action` 在模型缺 `_ex` 组时回落 `fallback` 基础动作（游戏 `checkActionExist` 同语义）；StateTab.vue 渲染差分小字角标（游戏 tag_diff，判据 `ExistDifferentWord`：非默认皮肤且写了该词）。
- Ex 语义注记：`_ex` 是语音差分（cvPath 后缀 `_exN`），本仓模型无任何 `_ex` 动作组，Ex 按钮点击实际都回落基础动作。

## 已知近似 / 待实测

- `ShipProfileInformationPage.GetCvList` 的三重嵌套返回是反编译噪声（照字面读所有分支落同一 `GetCVList()`，会让 asmr 词错显），真实逻辑推断为「L2D 开启 → `GetCVListForProfile(spine_use_live2d !== 1)`」——待游戏实测核验。
- main 槽位 Ex 按钮的显示判据（words_extra.main 存在即出，全槽位）是 `ExistExCv` 主界面分支的近似实现。
- feeling1~5 按钮文案未做 META/偶像联动的 `getIntimacyName` 替换（i18n 表不在快照），一律用 `voice_name`（失望/陌生/友好/喜欢/爱）。
- 获取（unlock）词 `l2d_action` 为空，滤网天然排除——游戏 L2D 档案页同款行为，非缺失。
