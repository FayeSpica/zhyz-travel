# 和平三角洲 - 珠海一中 · 私服二创版

> **特别说明：本项目是基于热心校友的素材进行的二次开发，非常感谢热心校友的无私分享与支持！**

仓库保存可运行的前后端源码；部署相关的地址、账号、签名链接等均作为本地配置项，不纳入 Git。

## 目录

**后端**

- `server/app.py` — aiohttp 服务：静态站点、统一 WebSocket 联机、房间/模式、道具事件、随机金币、NPC、组队、姜诗模式（僵尸）、管理后台、大资源分流
- `server/requirements.txt` — Python 依赖（`aiohttp>=3.9,<4`）
- `server/npc_points.json` — 校园可行走点池（从校园地图烘焙，用于 NPC / 姜诗刷新与移动）
- `server/schedule.json` — 上课铃声时间表
- `server/oss_urls.json` — 本地配置文件（**不提交 Git**）：大资源的对象存储签名地址
- 运行期数据文件（均不提交 Git）：`admin.json`（管理员配置）、`coin_scores.json`（积分）、`teams.json`（队伍）、`chat_history.jsonl`（聊天记录）

**前端 `site/`**

- `index.html` — 页面入口：大资源预取、入口使用声明、模式选择弹窗、按来源选择本地/对象存储资源
- `tour-3c5557f5aaed.js` — 主程序（3D 场景、角色形象、「我的奶娃」/聊天/在线面板、按需渲染）
- `campus-net.js` — 单条 `/campus/ws` WebSocket 连接复用与重连
- `health.js` — 血量与倒地/复活、受击提示、队伍基地回血、远程血条
- `firecracker.js` — 鞭炮 / 水枪玩法、声音、移动端按钮与提示
- `rocket.js` — 火箭玩法：选点放置 3D 火箭，点火升空并逐渐消失
- `basketball.js` — 3D 篮球：第三人称瞄准、抛物线轨迹、砸中他人提示、落地弹跳音效
- `gas.js` — 未名气体尾迹：移动/原地持续释放、云团精灵池、吸入提示
- `coin.js` — 随机掉落金币：走近拾取、音效、个人积分与总榜
- `team.js` — 组队面板：创建/加入/退出、队长踢人与入队审核、改队名、队伍排行、基地
- `zombie.js` — 姜诗模式客户端：四种「姜诗」程序化 3D 模型、技能动画与特效、模式 HUD
- `status-hud.js` — 状态条与所在区域显示、在线名单区域刷新
- `ice-shield.js` / `laser-eyes.js` — 冰盾 / 激光眼道具（全服同步）
- `car-mode.js` — 人物/汽车形象切换、惯性滑行、引擎声
- `speed-control.js` / `memory-control.js` / `school-bell.js` — 加速、内存控制、上下课铃声
- `name-prompt.js` — 进入游戏时的改昵称提示
- `admin.html` — 管理后台页面
- `site/large/` — 本地/局域网访问用的校园、汽车、冰盾 GLB 模型（已包含在仓库中）

## 本地配置

大文件（地图、汽车、冰盾）在本地/局域网模式下由服务端直接吐流，互联网模式下从对象存储签名地址加载。对象存储地址通过本地未提交文件 `server/oss_urls.json` 配置：

```json
{
  "/local-assets/campus-29745ccb16c05480.glb": "<signed-url>",
  "/local-assets/car-benchi.glb": "<signed-url>",
  "/local-assets/ice-shield.glb": "<signed-url>",
  "/tour-3c5557f5aaed.js": "<signed-url>"
}
```

- `server/oss_urls.json` 已加入 `.gitignore`，不会提交到仓库
- 运行期由 `/deploy-config.js` 动态注入页面，`index.html` 中不包含任何签名地址
- 服务端根据客户端 IP 判断来源：局域网/本地直出本地文件，互联网请求重定向到配置的签名地址

## 运行（本地 / 局域网）

Windows：

```bat
start.cmd
```

macOS / Linux：

```bash
python3 -m venv .venv
.venv/bin/pip install -r server/requirements.txt
.venv/bin/python server/app.py --host 0.0.0.0 --port 4173
```

默认 `server/app.py` 监听 `4173`；`start.cmd` 默认监听 `80`，本机浏览器打开对应地址即可，局域网设备用本机局域网 IP 访问。可用 `--host` / `--port` 或环境变量 `HOST` / `PORT` 覆盖。

大模型文件位于 `site/large/campus-29745ccb16c05480.glb`、`site/large/car-benchi.glb`、`site/large/ice-shield.glb`：

- 本地/局域网模式：由 `server/app.py` 的 `/local-assets/...` 路由直接吐流（校园模型以 `Content-Encoding: gzip` 返回预压缩文件）
- 互联网模式：如果本地配置了 `server/oss_urls.json`，则从其中的签名地址加载

## 大资源预加载规范

**所有 >1MB 的模型/音频必须在启动阶段统一预加载，禁止运行时按需下载。** 当前清单：

| 资源 | 路径 | 大小 | 用途 |
|------|------|------|------|
| 校园地图 | `/local-assets/campus-29745ccb16c05480.glb` | ~25MB (gzip) | 主场景 |
| 汽车模型 | `/local-assets/car-benchi.glb` | ~2MB | 汽车形象 |
| 冰盾模型 | `/local-assets/ice-shield.glb` | ~2.6MB | 冰盾道具 |
| 学校铃声 | `/audio/jianyue-march-15s.m4a` | ~200KB | 铃声播放 |

**新增大资源步骤（缺一不可）：**

1. 文件放入 `site/large/`（或 `site/audio/`）
2. `server/app.py` 添加 `/local-assets/<name>` 路由（参照 `car_model` / `ice_shield_model`）
3. `site/index.html` 内联脚本中添加预取（`window.__campus<Prefetch>`），存入 `window.__campus<Buffer>`
4. `site/tour-3c5557f5aaed.js` 的 `ry()` boot 序列中添加 `await window.__campus<Prefetch>`
5. 如需互联网加速：上传文件到对象存储，在本地 `server/oss_urls.json` 添加映射
6. 道具模块使用时优先读缓存 buffer（`window.__campus<Buffer>`），避免重复下载

**加载进度**：启动封面显示下载百分比 + 实时速度（MB/s），全部资源就绪后才移除封面进入游戏。

## 房间与模式

- 后端按**房间**隔离：每个房间有独立的世界状态（实体、道具事件、金币/气体、队伍），`Room` + `GameMode` 抽象支持多玩法。
  - 房间 0「自由漫游」：现有全部玩法（道具、金币、散步 NPC、组队与基地）
  - 房间 1「姜诗模式」：僵尸玩法（见下文）
  - 用户自建房能力已在架构中预留（`USER_ROOMS_ENABLED=False`），首页「创建房间」按钮置灰未开放
- 入口流程：使用声明 → 模式选择弹窗（自由漫游 / 姜诗模式（试玩版）/ 置灰的创建房间）→ 进入游戏；也可通过 URL 参数 `?room=1` 预选姜诗模式
- `GET /api/rooms` 可查看房间列表与在线人数
- 协议：`join` 支持可选 `roomId`，服务端回 `room_info`；房间切换 = 离开当前房间后带 `roomId` 重新 `join`；队伍按房间隔离（`/api/teams?room=N`）
- 所有广播（名单、位置、道具事件、聊天、队伍状态、模式事件）均按房间隔离，铃声等系统事件全服广播

## 姜诗模式（试玩版）

- 地图随机刷新 Q 版清代小僵尸「姜诗」，纯程序化 3D 模型、无新增下载资源；僵尸会自动巡逻并追踪、扑击附近玩家（默认每 1 秒 6 点伤害，冰盾可减伤）
- 数量随在线人数伸缩（默认 4~32 只），在远离玩家的位置刷新，被击败后约 6 秒在远处重生
- 玩家攻击：鞭炮（25）、篮球（10）、火箭（50）、未名气体（每秒 2 点）；击杀获得积分（默认 +5，计入总榜与队伍积分），模式内显示剩余数量与击杀榜
- 4 种僵尸类型按权重随机刷新，各有独立模型与特殊能力：

| 类型 | 特殊能力 | 特点 | 模型 |
|---|---|---|---|
| 小姜诗 | 普通追击与扑击 | 均衡基准 | 藏青官服 + 红顶珠官帽 + 小辫子 |
| 跳跳姜诗 | 蓄力大跳（下蹲后跃起扑击，约 6.5 米） | 血少、跳得高 | 矮小体型 + 歪帽 + 红色飘带 |
| 胖姜诗 | 震地重击（波及身边约 3 米内所有玩家） | 血厚、伤害高、行动慢、奖励 2 倍 | 大肚子 + 粗眉 + 大帽绿顶珠 + 木槌 |
| 疾风姜诗 | 疾风冲刺（定时直线高速冲刺） | 速度极快、血少、奖励 1.5 倍 | 瘦高青色官服 + 长飘带 + 腰间小葫芦 |

- 模式内不刷新随机金币、不刷散步 NPC；保留道具与组队
- 房间里的僵尸（位置、血量、类型、编号）与击杀榜会持续保留：房间无人时僵尸冻结不清空，重新进入或服务重启后会接着上次的状态继续，不会重新生成；持久化到本地未提交文件 `server/room_state.json`
- 手机竖屏下统计信息收纳在「我的奶娃」菜单的「姜诗」子项中
- 管理后台「姜诗模式」标签页可配置数量/节奏、属性参数与类型分布权重

## NPC 系统（自由漫游）

- 最多 200 个，性格分布权重可在管理后台配置（飞毛腿 / 散步党 / 好奇宝宝 / 跳跳糖 / 佛系）
- 每个 NPC 随机生成校园可行走目的地并持续流动，彼此有软排斥避免聚集，全图随机出生
- 存活满 3 分钟后自动死亡，3 秒后在原地附近复活

## 随机金币（自由漫游）

- 全场同时最多 50 枚金币；每 60 秒为一个投放周期，按周期开始时在线玩家数计算，投放 `max(1, floor(在线玩家数 / 3))` 枚（至少 1 枚），在周期内均匀刷新；单枚存在 75 秒
- 金币位置来自 `server/app.py` 中的 `COIN_ANCHORS`：20 个校园地标（胜券广场、田径场、图书馆前、东门等），每个地标附近取 5 个候选点，共 100 个
- 玩家走到约 2 米内自动收集，服务器校验距离、是否存在及是否过期，每枚 +1 分
- 金币全服共享，积分按浏览器本地 `zhyz.playerId.v1` 关联并持久化到本地未提交文件 `server/coin_scores.json`
- 拾取时播放 WebAudio 合成的金币音效，并显示 `+1` 提示；点击左上角金币胶囊可查看总榜前 10
- 调试接口：`GET /api/coin/status` 可查看当前金币、积分榜、本周期投放配额与已投放数量

## 组队系统

- 创建 / 加入 / 退出队伍，队伍积分排行（成员积分之和），同队互相免疫伤害
- 队长可踢人、改队名、设置加入是否需要审核（同意 / 拒绝申请）
- 每个队伍可设置一处基地（半径 1.5 米回血圈，每秒恢复 20 HP；移动冷却 60 秒），全服可见并带队名浮标；队友可见圈内跳动的十字标识，回血时有上升小十字粒子
- 成员离线保留席位 3 分钟，重连同名自动恢复；全员离线 3 分钟后队伍解散；队伍数据持久化到本地未提交文件 `server/teams.json`
- 头顶名牌显示 `[队名] 昵称`，队友名字显示绿色；队伍面板显示成员所在区域与直线距离

## 联机通信

- 前端所有实时通信统一走单条 WebSocket：`/campus/ws`（`site/campus-net.js` 负责连接复用与重连）
  - 漫游的 `join/move/look/say/emote` 与聊天、名单、玩家位置
  - 道具的 `spray`（水枪）、`throw`（鞭炮）、`rocket`（火箭）、`basketball`（篮球）、`gas`（未名气体）、`shield` / `laser` 及其广播
  - 篮球投掷冷却：0.8 秒一个；鞭炮限流：0.5 秒一个
  - 金币的 `coin_who`、`coin_collect` 及金币广播
  - 组队的 `team_create/team_join/team_leave/team_kick/team_approve/team_reject/team_join_approval/team_rename/team_base_set/team_base_clear` 与 `team_state` / `team_error` / `team_notice`
  - 姜诗模式的 `mode_state`、`zombie_attack`、`zombie_action`、僵尸 `hp` 事件
- 旧的 `/campus/live`、`/campus/fun`、`/api/spray`、`/api/throw` 接口仍保留以兼容旧页面
- 道具效果统一距离过滤：鞭炮、水枪、火箭、篮球和金币距离玩家超过 50 米时不再渲染，直接忽略
- 水枪喷水广播优化：起点/落点相对上次变化不超过 0.1 米时不发送；广播限频 5Hz（200ms 一次）；停止喷水立即广播

## 管理后台

- 访问 `/admin`，账号与密码本地配置（`server/admin.json`，不提交 Git，不在本文档记录）；首次登录强制修改初始密码
- 分为两个标签页：
  - **常规模式**：在线玩家（含所在区域/房间）、聊天记录（1 秒自动刷新）、群公告、NPC 数量、组队上限、NPC 性格权重与说明
  - **姜诗模式**：僵尸数量与节奏、属性参数、僵尸类型分布权重与类型说明
- 在线玩家列表与聊天记录均自动刷新；管理员会话保存在服务端内存，服务重启后需重新登录
