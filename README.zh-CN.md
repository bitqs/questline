<div align="center">

# ⚔️ Slime（史莱姆）

**既然已经上瘾了,何不更上瘾一点。**

你的目标就是 Boss,你的插件就是装备。看着 Claude 替你战斗 —— 跑在你真实的工作之上,对工作本身零影响。

**别的工具只让你「看着」AI agent 闲逛。Slime 是唯一一个让你「真刀真枪打赢」的** —— 有赌注、有连胜,还有一份你真会想晒出去的周报。

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Claude Code Plugin](https://img.shields.io/badge/Claude%20Code-Plugin-blueviolet)](https://docs.anthropic.com/claude-code)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](package.json)

[English](README.md) · **中文**

![Slime 竞技场 —— 一场战斗、一串连击、一场胜利](docs/media/arena.gif)

</div>

---

Claude Code 本身就是个回合制游戏:你下一道 prompt(出招),Claude 走一个回合,你等着。Slime 把这场游戏**画出来** —— 在你真实的 session 之上叠一层完整的 RPG,而且**对工作零影响**。

它就活在你终端的状态栏里 —— Boss、token 余量、连胜、下一个任务,一眼尽收。那个 **`[HUD]`** 是个可点链接,直通实时竞技场:

![终端里的 Slime HUD —— Cmd/Ctrl+点击 [HUD] 打开竞技场](docs/media/open-hud.png)

## 全景体验

在终端里写码,在浏览器里看打架 —— 同一个真实 session,对工作零影响。状态栏始终盯着 Boss 和你的余量,竞技场把每一击完整演给你看。

![Slime —— 终端与竞技场并排](docs/media/full-experience.png)

## 怎么看懂这场仗

| 屏幕上 | 含义 |
|---|---|
| 🗡️ Boss | 当前任务 —— 由你的 prompt 锻造,体型 = 预估 token 量 |
| ❤️ Boss 血条 | 随 todo 完成而下降;归零时 Boss 跪地,session 停机时自动击杀 |
| 🟢 小怪 | 你的 todo 列表 —— 每勾掉一个 todo 就斩杀一只史莱姆 |
| ⚡ Token | 你的真实资源 —— 五小时用量窗口,休息即回复 |
| 🔥 连击 | 连续成功的工具调用 |
| 🍖 喂养 | 计划与问答会喂 Boss,它会长大 |
| 🐺 召唤兽 | subagent 派遣,在你身边一起战斗 |
| 💥 反噬 | 工具失败 = Boss 反击,连击中断,骑士挨一下 |

## 状态栏

竞技场顶部那块面板就是你的角色卡 —— 真实的 session 数据,分三列:token 余量、本场进度、本回合的战斗输出。

![Slime 竞技场状态栏](docs/media/statusbar.png)

| 字段 | 含义 |
|---|---|
| ⚡ **Dtk** / **Dtk CD** | 当日 token 余量(5 小时速率窗口)以及距离重置的分钟数 |
| 🏕️ **Wtk** / **Wtk CD** | 每周 token 余量(7 天窗口)以及距离重置的小时数 |
| 🧠 **Ctx** | 上下文窗口占用 —— 当前对话有多满 |
| 💰 **Spent** | 本会话至今的真实花费(美元) |
| ⚔️ **Weapon** | 当前使用的模型(Opus / Sonnet / Haiku) |
| ⏳ **Time** · ⏲ **Pace** | 会话时长,以及每回合的平均墙钟时间 |
| 🔄 **Turn** | 本会话出招(prompt)次数 |
| 🗡️ **Atk** · 💥 **Dmg** | 本回合增 / 删行数,以及累计改动行数 |
| 🔥 **Combo** · 💀 **Kills** | 连续成功的工具调用,以及通过的测试数 |
| 🐺 **Summon** | subagent 派遣次数 |
| 🔼 **Tokens** | ↑ 上行(输入/上下文)与 ↓ 下行(输出)token 数 |
| 🔥 **Streak** | 连续出击天数(括号里是最佳记录) |

## Token 流动

竞技场顶部两条进度条,把你的 token 消耗变成一场实时燃烧:**↑ 上行**(输入/上下文)不断填充、升温 —— 金 → 橙 → 🔥 红,燃烧边缘有火苗,快满时红色脉冲;**↓ 下行**(模型输出)在下方以冷青色流动。每条都带实时数值,每回合烧掉的 token 会从边缘溅出火星。

![Slime token 流动 —— 上行与下行进度条在燃烧](docs/media/token-bars.gif)

## 周报 Wrapped

跑 `/slime:wrapped` 看你过去 7 天的战报 —— 还会在状态目录旁生成一张**可分享的战绩卡**（`wrapped.svg`），随手就能晒：

![Slime 周报 —— 可分享的战绩卡](docs/media/wrapped-card.png)

## 快速开始

```
/plugin marketplace add bitqs/slime
/plugin install slime@slime
/reload-plugins
```

**HUD 会自己启用。** Slime 的「会话开始」钩子会自动把状态栏写进你的设置,所以下次开 session 游戏就直接在那了 —— 不用手动设置。(已经有自己的状态栏?Slime 绝不覆盖 —— 跑 `/slime:setup` 选 **combine(合并)**:你的状态栏原样保留,Slime HUD 加在下一行。想关掉自动 HUD,在 `~/.claude/slime/config.json` 里设 `"autoHud": false`。)

打开自动更新,这样每次改进都能到你这:`/plugin` → Marketplaces → slime → Enable auto-update(第三方 marketplace 默认是关的)。

就这样 —— 照常工作即可,游戏会自己玩起来。

## 第一次运行 —— 打开竞技场

下次开 session,HUD 就出现在终端底部(如上图)。想在浏览器里打开完整竞技场,**Cmd+点击**(macOS)或 **Ctrl+点击**(Windows / Linux)那个 **`[HUD]`** 链接 —— 或者跑 **`/slime:arena`**。把那个标签页摆在终端旁边,一边干活一边看打架。

## 排错

- **`/plugin` 用不了?** Claude Code 太旧了 —— 更新(任何系统都能用 `claude update`,或 `brew upgrade claude-code` / `npm i -g @anthropic-ai/claude-code@latest`)再重启。
- **HUD 没出现?** 跑 `/reload-plugins`(或重启 Claude Code)。如果你本来就有状态栏,Slime 不会覆盖它 —— 跑 `/slime:setup` 选 **combine(合并)** 两个都显示(或 **replace 替换**;**restore 还原** 换回你的)。
- **「找不到插件」/ marketplace 过期?** `/plugin marketplace update slime`,再重装。
- **`[HUD]` 链接点不开 / 竞技场打不开?** 本地竞技场服务在首次 session 启动;跑 **`/slime:arena`** 重新拉起。
- **想关掉自动 HUD:** 在 `~/.claude/slime/config.json` 里设 `"autoHud": false`。

## 你能得到什么

| | |
|---|---|
| ⚡ **实时战斗播报** | 每次工具调用都用 JRPG 风格喊出来:`🔮 用 [WebSearch] 占卜…` —— 真实工具名,实时审计 |
| ⚡ **Token = 真实用量** | 五小时窗口就是你的 Token 储备 —— 归零时贤者会告诉你具体几点回满 |
| 🧙 **贤者(The Sage)** | 每回合一句真建议:Token 低了去休息、上下文重了喝药(`/compact`)、节奏预警 |
| 🗡️ **Boss = 你的目标** | prompt 给怪命名,todo 列表就是它的血条 |
| 💀 **击杀自动确认** | 勾完所有 todo,Boss 在 session 结束时自己倒下 —— 自动记录里程碑,不用多敲一个字 |
| 🏆 **回合报告** | Claude 停手时评级 S/A/B/C:伤害(改动行数)、击杀(通过测试)、最高连击 |
| ✦ **升级** | 确认击杀给 XP → 等级、称号、可解锁徽章(`/slime:achievements`) |
| 🏛️ **里程碑墙** | 每个被击败的 Boss,带日期 —— 你的项目编年史 |
| 💡 **加载页提示** | 长时间等待时,教你真正的 Claude Code 技巧 |
| 🎬 **电影级竞技场** | Boss 登场、胜利爆发、连击升级、游戏化选择、按 token 预估分级的 Boss 锻造 —— PixiJS,内置打包,依然零 npm 依赖。加 `?calm=1`(或开系统的减弱动效)即得无闪光竞技场 |
| 🎁 **宝箱开奖** | 每只 boss 出生时封定一只宝箱(银 / 金 / 头奖),击杀才揭晓,老虎机式演出。前六箱自带新手运 |
| 🥚 **史莱姆蛋** | 击杀有概率掉永久微强化(+1% XP、+0.2% 掉率、+0.5% 暴击、稀有 +2% 连击上限),无限累积,转生不清零 |
| 🔥 **连击狂潮** | boss 掉血随连击滚雪球:前期磨血,连上了越打越疼;一次失败回到磨血期 |

## 观察者原则(The Observer Principle)

Slime **绝不**影响真实用量。不阻塞、不注入上下文、默认不调用任何 LLM、不自动执行。装了 Slime 的 Claude 与没装时**行为逐字节一致**。纯视觉、纯数据、纯反馈。

可选的 Haiku 起名器**默认关闭**,每个新 Boss 才花一次极小的模型调用(在 `~/.claude/slime/config.json` 里设 `"haikuNaming": true`)。

## 会说你的语言

Slime 会观察你用哪种语言 prompt,并用同种语言回应 —— 目前支持 English 与中文。想强制一种,在 `~/.claude/slime/config.json` 里设 `"lang": "zh"`。

## 命令

| 命令 | 作用 |
|---|---|
| `/slime:setup` | 安装状态栏 HUD —— 与你自己的状态栏**合并**、替换、跳过或还原 |
| `/slime:achievements` | 你的等级、称号与徽章墙 |
| `/slime:milestones` | 显示里程碑墙 |
| `/slime:battlelog` | 回放本次 session 的回合报告 |
| `/slime:wrapped` | 你这一周的战斗 —— 可分享卡片 |
| `/slime:arena` | 在浏览器里打开像素竞技场 |
| `/slime:prestige` | 转生(New Game+):等级/经验清零,换永久经验加成(会先确认) |
| `/slime:update` | 更新到最新版 Slime |
| `/slime:stream` | 直播模式：大字横屏 / 竖屏 / OBS 透明叠加层，隐私默认开，打印三个直播地址 |
| `/slime:replay` | 把一场战斗渲染成 9:16 竖屏战报视频（MP4 + 封面） |
| `/slime:gear` | 你的插件、技能、MCP 就是装备：角色卡 + 职业 + 五维 |
| `/slime:oracle` | Token 预言家：本周用量账单 + 额度见底时间预测 |
| `/slime:bestiary` | Boss 图鉴：8 种 Boss，按你手上的任务类型出现 |

### 直播模式

`/slime:stream` 启动竞技场并打印地址。为手机观众设计：大字、一句话中文实况、隐私默认开（隐藏路径、文件名、提示词、花费）。

- 整屏游戏画面（窗口采集）：`http://127.0.0.1:4117/?stream=1`
- 竖屏：`http://127.0.0.1:4117/?stream=1&layout=portrait`
- OBS 浏览器源透明叠加层：`http://127.0.0.1:4117/?stream=1&overlay=1`
- 选项：`&privacy=0` 显示真名、`&lang=en`、`&legend=0`、`&calm=1`

### Claude Code 内嵌面板

装上 `slime-panel` 后，战斗面板直接停靠在 Claude Code 聊天旁边，不用开浏览器：

```
/plugin install slime-panel@slime
```

### 更多页面

`/world` 项目地下城地图 · `/gallery` 本周 Boss 图鉴（可选本地显卡 AI 肖像，默认关闭）· 竞技场里按 `o` 打开 Token 预言、按 `g` 打开装备、按 `b` 打开图鉴。

### 终端顶部战斗窗格(tmux)

仅 macOS / Linux(tmux 没有原生 Windows 版 —— Windows 上请用浏览器竞技场 `/slime:arena`)。

```bash
tmux split-window -bv -l 6 "node \"$(pwd)/scripts/watch.js\""
```

只读的实时监视器:Boss 血条、你的 Token、连击、最近三次出招 —— 每秒刷新。

### 像素竞技场(浏览器)

```
/slime:arena
```

本地像素风战斗舞台 —— Claude 工作时,你的骑士实时出招。100% 本地(127.0.0.1),只读。

同时开了好几个终端?竞技场顶栏会出现 📡 选台器 —— 钉住任意一场战斗(钉在 URL 里,每个浏览器标签可以看不同的 session),或让它自动跟随最新的。

## 工作原理

```
 你下 prompt ──► UserPromptSubmit ──► ⚡ Boss 出现
 Claude 工作 ─► Pre/PostToolUse ───► ⚔️ 战斗播报(状态栏)
 Claude 停手 ─► Stop ─────────────► 🏆 回合报告卡片
 todo 全勾  ─► 停机时 Boss 倒下 ──► 🏛️ 里程碑墙
```

Hook 把真实事件翻译成 `~/.claude/slime/` 下的游戏状态;状态栏、tmux 窗格、浏览器竞技场负责渲染。零 npm 依赖,全程离线可用。

## 开发

```bash
node --test test/        # 全套测试
npm run typecheck        # tsc --checkJs 严格模式(首次需 `npm install` 装 devDeps)
npm run demo             # 本地假 session + 竞技场: http://127.0.0.1:4118
```

无构建步骤、无 `.ts` 源码 —— TypeScript 仅用 JSDoc 注解,由 `tsc` 检查。

## 环境要求

- Claude Code(插件系统)
- Node.js ≥ 18(Claude Code 本身已要求)
- 无 npm 依赖、无网络调用(唯一例外是需手动开启的 Haiku 起名)、无需账号
- 支持 Windows 11、macOS、Linux —— Windows 上 Claude Code 通过 Git Bash(或 PowerShell)运行状态栏,Slime 的配置两者都能用

## 卸载

```
/plugin uninstall slime@slime
```

Hook 会被自动移除。两处可选残留:

- 游戏数据:`rm -rf ~/.claude/slime`(Windows PowerShell:`Remove-Item -Recurse -Force "$HOME\.claude\slime"`)
- 状态栏:卸载**之前**跑 `/slime:setup restore` 换回你原来的状态栏。忘了也不会坏 —— `settings.json` 指向 `~/.claude/slime/bin/` 里的一个小垫片,Slime 不在了它就显示你原来的状态栏(或什么都不显示);插件更新也不会再让状态栏失效。

## 许可

MIT —— 见 [LICENSE](LICENSE)。

<div align="center">

**开始你的征途 →** `/plugin marketplace add bitqs/slime`

</div>
