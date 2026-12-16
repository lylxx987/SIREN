<div align="center">

# SIREN

_SIREN Is Redressing the Entire Navy_

<img src="public/logo.png" width="96" height="96" alt="SIREN" />&nbsp;<img src="public/divider.svg" width="4" height="96" alt="" />&nbsp;<img src="public/vue.svg" width="96" height="96" alt="Vue 3" />

![Vue 3](https://img.shields.io/badge/Vue_3-4FC08D?style=flat-square&logo=vuedotjs&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=flat-square&logo=vite&logoColor=white)
![PixiJS](https://img.shields.io/badge/PixiJS-E72264?style=flat-square)
![Node](https://img.shields.io/badge/Node-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![adb](https://img.shields.io/badge/adb-3DDC84?style=flat-square&logo=android&logoColor=white)

</div>

_SIREN_ 全称 _SIREN Is Redressing the Entire Navy_ 。碧蓝航线（Azur Lane）皮肤查看工具，只需游戏下载所有资源文件即可。

还在因为电脑上需要安装模拟器来游玩的烦恼吗？感觉玩皮肤的时候关卡等功能都很多余？没有角色还想玩皮肤？

使用本项目即可解决这些问题，只需要连接你的手机(使用数据线或者远程调试都可以)，开启adb调试之后，就可以Enjoy这个外置的Dressing系统！

想在手机上直接跑、连电脑都省掉？`mobile` 分支还提供了独立的 Android 应用版（见 [使用](#使用) 的「Android 应用」一节）。

## 目录

- [资源要求](#资源要求)
- [版权说明](#版权说明)
- [技术栈](#技术栈)
- [查看器实现](#查看器实现)
- [项目结构](#项目结构)
- [使用](#使用)
- [测试](#测试)
- [贡献](#贡献)
- [致谢](#致谢)

## 资源要求

![游戏内「资源管理」界面](public/requirement.png)

请保持资源最新状态：游戏内「资源管理」处各资源更新完成后再拉取。

## 版权说明

- 本项目为非官方的粉丝工具，与《碧蓝航线》的开发商及发行方（蛮啾网络、勇仕网络、Yostar 等）无任何关联，未获得其授权或背书。
- 本仓库仅包含代码与文档，**不包含任何游戏资源**。相关资源需使用者自行从本人合法获取的游戏客户端中提取，提取产物仅供本地学习交流，**不得再分发**。
- 自游戏客户端提取的资源归原权利方所有，不受本仓库 MIT 许可证约束；MIT 仅覆盖本项目自身的代码与文档。
- `tools/` 内的第三方工具随仓库分发：`tools/adb/` 来自 Android platform-tools（Apache 2.0，`NOTICE.txt` 随目录保留）；`tools/Il2CppDumper/` 来自 [Perfare/Il2CppDumper](https://github.com/Perfare/Il2CppDumper)（MIT）；`tools/vgmstream/` 来自 [vgmstream](https://github.com/vgmstream/vgmstream)（许可与归属见目录内 `COPYING`），各自归其原作者所有，遵循其自身许可证。
- 提取游戏资源可能违反游戏用户协议，由此产生的风险由使用者自行承担。
- 如权利方认为本项目侵犯其合法权益，请通过 Issue 联系，核实后会及时移除相关内容。

## 技术栈

| 层         | 技术                               | 用途                                                                   |
| ---------- | ---------------------------------- | ---------------------------------------------------------------------- |
| 前端框架   | Vue 3 + Vite                       | 图鉴页面与皮肤清单                                                     |
| 渲染       | PixiJS + pixi-live2d-display       | L2D 舞台渲染（Cubism 4/5 模型）                                        |
| 提取工具链 | Node + unityfs-js                  | 解包 UnityFS、读 moc3/贴图/动画曲线（ASTC 贴图 texture2ddecoder-wasm） |
| 动画转换   | Unity AnimationClip → motion3.json | 关键帧曲线换算 Cubism 贝塞尔段                                         |
| 逆向参考   | Il2CppDumper                       | dump 游戏 C# 程序集（逆向期语义参考，使用流程不需要）                  |
| 资源采集   | adb                                | 从模拟器/设备拉取游戏资源                                              |
| 语音解码   | vgmstream-cli                      | 解码 CRI ACB 语音为 WAV（可选，语音下载用）                            |

## 查看器实现

游戏资源的目录、文件职责与开发技术见 [azurlane.md](docs/azurlane.md)；提取、解析以及如何将结果还原为可运行模型见 [unpack.md](docs/unpack.md)。查看器本身只保留以下几条实现纲领：

- 前端使用 Vue 3 + Vite，PixiJS 与 pixi-live2d-display 负责模型加载和渲染；bundled 的 Cubism Core 为 5.x，向后兼容加载 4/5 两代 moc3。
- dev server 实时扫描 `models/<角色>/<皮肤id>/`，前端按模型入口加载皮肤，无需手工登记。
- 标准 Cubism 资源负责渲染，`char.json`、`interaction.json`、`l2d.json` 和 `profile.json` 作为本项目扩展数据，分别承载基础交互参数、动作状态信息、参数机配置和档案页词条按钮清单。
- `fades.json` 保存 Unity Animator 按动作提取的 AnyState 转场时长；查看器按 clip 应用交叉渐变，并让交互参数复位使用同一时长，缺失时回退到 300ms。
- 状态触发面板对齐游戏舰船档案页：按钮清单按游戏词条表（`character_voice`）与台词数据筛选烘焙为 `profile.json`，主界面词条按台词数截断、差分 Ex 按钮齐全；未烘焙时回退为动作组清单。
- 动作库补丁对齐游戏本体运行时语义：曲线目标分组序归一、参数落笔去钳位（游戏直写原值，越出 moc3 量程的值是合法姿态）。
- `idle` 动作支持先切换变体再播放，适用于用背景网格切换待机摆位的皮肤；被新动作顶掉的旧反应不会遗留“播放中”状态。
- `src/stage/` 负责皮肤类型无关的舞台共享层（挂载分流、揭幕、手势、取景），`src/l2d/` 与 `src/spine/` 是两条平行的皮肤链，拖拽参数机与交互状态机（`src/l2d/dragmachine/`、`src/l2d/interaction/`）属 L2D 语义；详细还原规则以 [unpack.md](docs/unpack.md) 为准。
- ani（spine）皮肤走独立挂载链（spine 4.3 → 官方 4.1 JSON，pixi-spine all-4.1），贴图按直通 alpha 渲染（4.x 导出实测，atlas 文本的 `pma:` 假声明剥离）；拖拽交互对齐游戏 SpinePainting 状态机（`ship_drag_datas` 烘焙为 `dragData`，hit_area 白名单 + 触区可见性门控后按 Unity 射线口径分发）；提取与烘焙见 [unpack.md](docs/unpack.md) 3.4 节。
- 双形态皮肤（L2D 与 ani 并存，或 ani↔ani 两段动态皮肤）提供形态开关：切换动画由独立的 changeskin 转场覆盖层播放（事件驱动换挂与换入时机），拉取链对配对条目整组拉取；实现细节与已知限制见 [unpack.md](docs/unpack.md) 3.5 节。
- 未烘焙 `l2d.json` 的皮肤仍可加载，但会跳过参数机层，退回基础交互路径。
- 未烘焙 `profile.json` 的皮肤状态触发面板回退为动作组清单，不影响加载与交互。
- 语音播放按 `<id>.voice.json` 的词条候选解析本机 `voice/<bank>/<cue>.wav`（缺候选依次回落），播放振幅驱动口参数覆写（`mouth.json` / 参数名兜底），音量与静音持久化；语音资产需在界面点击下载或运行 `scripts/pull_voice.js` 由 vgmstream 从设备 CRI ACB 解码到模型目录（音频不入库）。

## 项目结构

```
scripts/              # 提取脚本：update.js（目录一键更新）、pull_bundles.js（资源拉取）、pull_lua.js（Lua 快照拉取）、pull_voice.js / bake_voice.js（语音解码与清单回填）、clear.js（缓存清理）、extract.js + extract/（解包重组并烘焙交互配置、词条清单、语音/口型元数据与 fades.json）、gen_catalog.js（皮肤目录生成）；adb/（adb Connect 连接层：命令执行、设备发现、多端口同设备去重）、voicePlan.js（语音候选/落盘规划共享件）；pull_cs.js / disasm.js 为逆向期 C# 语义核对（使用流程不需要）
tools/adb/            # Android 平台工具（Apache 2.0，NOTICE 随目录分发）
tools/Il2CppDumper/   # 游戏 C# 程序集 dump 工具（MIT，逆向期参考，仅保留 x64 主程序与 config.json）
tools/vgmstream/      # CRI ACB 解码器 vgmstream-cli（许可与归属见 COPYING/README；仅语音下载使用）
models/               # 导出的标准 Cubism 模型（moc3 v4/v5），按 <角色>/<皮肤id> 两级目录组织（不入库）；changeskin/ 顶级目录例外，存放双形态换装转场覆盖层（跨皮肤共享，不入侧栏）
src/                  # Vue 前端（图鉴 + 舞台 + 交互层）
├── catalog.js        # 皮肤清单与目录（MODELS/CATALOG，唯一带 Vue 依赖的模块）
├── components/       # UI：stage/（Stage 双类型通用舞台壳 + ctx 装配 + 生命周期）、hud/（HUD 面板：壳 + 工具排 + 折叠组壳 + 6 面板组 + 共享样式）、sidebar/（SkinTab/StateTab 侧栏 + 筛选状态）
├── stage/            # 皮肤类型无关的舞台共享层（普通模块 + ctx 对象，不依赖 vue）：mount（挂载总入口，按 url 分流两条皮肤链）、reveal（揭幕时序）、gestures（指针手势）、camera（取景）、clickEffect（触点涟漪）、voice（语音清单解析、WAV PCM 振幅、音量与播放）
├── l2d/              # L2D 皮肤链：mount/（挂载链 + 诊断）、motion/（动作库补丁、播放 API、曲线差分）、hud/（每帧读数、参数注入）、fx/（氛围层、调色板、誓约戒指、语音口型 lipsync）、dragmachine/（拖拽参数机）、interaction/（交互状态机）
├── spine/            # spine 皮肤链：mount/（挂载链 + 取景几何 + 停格诊断）、interaction（触区交互状态机）、expressions（表情覆盖层）、changeskin（双形态换装转场覆盖层）
└── platform/         # 资源寻址（皮肤目录、changeskin 覆盖层 URL）
```

`.tmp/` 为管线工作目录（gitignore），由脚本按需自动创建：`pull_bundles.js` 建 `.tmp/bundles/`，游戏 Lua 参考快照由 `pull_lua.js` 拉到 `.tmp/lua/`，语音 bank/WAV 缓存位于 `.tmp/voice/`（见下）。

## 使用

### 图形界面（推荐）

```bash
npm install
npm run dev
```

打开页面后左侧皮肤列表展示全部皮肤的显示名（来自仓库内 `public/catalog.json` 目录），可按阵营（白鹰/皇家/重樱等，对齐游戏内筛选）与资源状态（已烘焙/已缓存/未拉取）过滤：资源在盘的条目为绿色，点击直接加载；未拉取条目点击后弹层确认（展示当前 adb 连接的设备，同一设备的多路 adb 端口自动去重，多台不同设备时以下拉菜单选择目标），确认后 dev server 自动完成"设备拉取 bundle → 解包烘焙 → 加载"全流程，完成后条目转绿并自动上屏。需要模拟器/手机以 adb 连接。

### 命令行

想用命令行把脚本按顺序跑一遍也可以，文件处理全程自动，无需手工登记：

```bash
# 1. 安装依赖
npm install

# 2. 从设备拉取皮肤 bundle（模拟器开着即可，未指定 --serial/--host 时自动扫描常见模拟器端口；同一设备的多路 adb 端口自动去重）
#    如果不知道皮肤id是什么就使用 --list <关键词>
#    资源关键词就直接是拼音拼的
#    比如: node scripts/pull_bundles.js --list wuzang
node scripts/pull_bundles.js <skin_id>

# 3. 拉取游戏 Lua 快照（路径固定 .tmp/lua/<服务器>/，extract.js 自动读取；
#    默认 CN，--server JP 拉日本服；
#    文件清单与目录结构见 docs/azurlane.md 第 1 节；来源 AzurLaneLuaScripts，
#    需要代理时用 --proxy 或 HTTPS_PROXY 环境变量）
node scripts/pull_lua.js

# 4. 解包重组为标准 Cubism 模型（v4/v5），并自动烘焙 ship_l2d 交互配置
node scripts/extract.js <skin_id>

# 5. （可选）从设备拉取并解码语音资产到模型目录（需要 vgmstream-cli；
#    图形界面打开缺语音皮肤时会自动提示下载，也可单独重烘焙清单）
node scripts/pull_voice.js <skin_id>

# 6. 启动查看
npm run dev       # dev server 实时扫描 models/ 生成皮肤清单，新增皮肤刷新页面即生效
```

以上流程不涉及 `tools/Il2CppDumper/`：它是逆向期理解游戏 C# 语义的参考工具（见 [azurlane.md](docs/azurlane.md)“逆向参考文件”），跑通查看器用不到，`tools/adb/` 则由第 2 步的 `pull_bundles.js` 调用。

### 皮肤目录维护

`public/catalog.json`（显示名 → bundle 名映射，纯名字元数据）由 `scripts/gen_catalog.js` 从游戏 Lua 快照与设备侧 live2d 索引生成。目录只收录非和谐版本：`_hx` 后缀的 CN 审核和谐变体 bundle 不拉取不收录。

游戏版本更新后一条命令完成重生成，末尾自动对比新旧目录、列出新增/移除的皮肤名：

```bash
npm run update    # 串 pull_lua --force → pull_bundles --index → gen_catalog，任一步失败即中止
```

需要指定代理时用 `npm run update -- --proxy http://127.0.0.1:端口` 或设 `HTTPS_PROXY` 环境变量（缺省自动探测本机常见代理端口）。注意目录收录的是设备侧已下载的 L2D bundle：游戏内未预览过的皮肤、以及 ani 类动态皮肤（会动但无交互）不会出现，属正常。

单独重排目录也可以按步骤跑：

```bash
node scripts/pull_bundles.js --index   # 刷新 .tmp/hashes-live2d.csv 等索引
node scripts/pull_lua.js               # 刷新 .tmp/lua/ 快照
node scripts/gen_catalog.js            # 重新生成 public/catalog.json
```

### 游戏大版本更新后

设备侧资源全量重导出/换格式后，本地缓存的 bundle 与烘焙产物按旧版本对账失效（混版本对会让烘焙炸在解析期），一条命令清空重来：

```bash
npm run clear       # 列清单确认后删除：bundle 缓存 + 设备索引 + models/ 烘焙产物（--lua 连 Lua 快照）
npm run update      # 重拉 Lua 快照 + 刷新设备索引 + 重排目录
# 之后设备在线逐皮肤重拉重烘（UI 点选或 pull_bundles.js <skin_id>）
```

清理只动管线自管路径，`.tmp/` 下的手工排查文件不碰；`models/` 删除时保留 `.gitkeep`。

### Android 应用（mobile 分支）

`mobile` 分支在主分支之上叠加 Capacitor Android 壳，把查看器打包为独立 Android 应用：整条"拉取 → 解包烘焙 → 上屏"链路在手机本地闭环，无需电脑、模拟器或 adb 数据线。详见该分支的 README。

## 测试

测试位于 `scripts/tests/`，覆盖模型扫描、交互状态机、拖拽参数机和氛围层等逻辑。在仓库根目录执行：

```bash
# 运行全部测试
npm test

# 或直接调用测试入口
node scripts/tests/run_all.mjs

# 只运行文件名包含指定字符串的测试，例如交互相关测试
node scripts/tests/run_all.mjs interaction
```

测试入口会自动发现并串行运行全部 `test_*.mjs` 文件，最后按退出码汇总结果。

`scripts/tests/probe/` 另有不进测试入口的诊断 CLI——交互管线场景重放与分区审计（drive.mjs）、复位/姿态差分（diff.mjs）、moc3 资产与配置阅读（moc3.mjs / config.mjs）等，排查“点击不触发/播错动作/扭曲错位”类运行时问题时手动运行，用法见 [docs/test.md](docs/test.md)。

## 贡献

欢迎以 Issue 反馈问题、以 Pull Request 提交改进。环境准备、测试要求、提交规范与版权红线见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 致谢

- [Perfare/Il2CppDumper](https://github.com/Perfare/Il2CppDumper)（MIT）—
  dump 游戏 Il2Cpp 程序集，交互逻辑还原（`Live2dChar` 等 C# 侧语义）由此入手
- [AzurLaneTools/AzurLaneLuaScripts](https://github.com/AzurLaneTools/AzurLaneLuaScripts) —
  社区自动解密发布的游戏明文 Lua 脚本，交互配置（`ship_l2d`）与控制层
  （`live2d`/`live2ddrag`）语义的权威参照
