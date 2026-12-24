# 和平三角洲 - 珠海一中 · 私服二创版

> **特别说明：本项目是基于热心校友的素材进行的二次开发，非常感谢热心校友的无私分享与支持！**

仓库保存可运行的前后端源码；部署相关的地址、签名链接等均作为本地配置项，不纳入 Git。

## 目录

- `server/app.py` — aiohttp 服务：静态站点、统一 WebSocket 联机、道具事件、随机金币调度与积分持久化、大资源分流
- `server/requirements.txt` — Python 依赖（`aiohttp>=3.9,<4`）
- `server/oss_urls.json` — 本地配置文件（**不提交 Git**）：大资源的对象存储签名地址
- `site/index.html` — 页面入口，按访问来源自动选择本地资源或对象存储资源
- `site/tour-3c5557f5aaed.js` — 主程序（3D 场景、蓝精灵/红蓝校服形象、我的奶娃菜单等）
- `site/campus-net.js` — 单条 `/campus/ws` WebSocket 连接复用与重连
- `site/firecracker.js` — 鞭炮/水枪玩法、声音、移动端按钮与提示
- `site/rocket.js` — 火箭玩法：在地图上选点放置 3D 火箭，3 秒后点火升空并逐渐消失
- `site/basketball.js` — 3D 篮球道具：第三人称瞄准——准星跟随鼠标/手指，准星射线命中地面处为落点，从模型实际高度出手并按抛物线计算轨迹；投掷到公共空间全服可见，落地弹跳后 5 秒淡化消失；砸中其他玩家时对方屏幕边缘出现淡出的红框并提示「你被篮球砸了」；投篮出手与落地弹跳都有音效
- `site/gas.js` — 未名气体尾迹道具：开关式释放，移动时按轨迹采样气体点，原地不动时也会持续释放，客户端用预渲染云团精灵池渲染，超过 50 米忽略；进入他人气体范围会提示「你吸入了未名气体」
- `site/coin.js` — 随机掉落金币：走近自动拾取、音效、个人积分与总榜前 10
- `site/car-mode.js` — 人物/汽车形象切换（在「我的奶娃」子菜单内）、汽车惯性滑行、引擎声
- `site/name-prompt.js` — 进入游戏时弹出改昵称提示框
- `site/large/` — 本地/局域网访问用的校园与汽车 GLB 模型（已包含在仓库中）

## 本地配置

大文件（地图、汽车、主脚本）在本地/局域网模式下由服务端直接吐流，互联网模式下从对象存储签名地址加载。对象存储地址通过本地未提交文件 `server/oss_urls.json` 配置：

```json
{
  "/local-assets/campus-29745ccb16c05480.glb": "<signed-url>",
  "/local-assets/car-benchi.glb": "<signed-url>",
  "/tour-3c5557f5aaed.js": "<signed-url>"
}
```

- `server/oss_urls.json` 已加入 `.gitignore`，不会提交到仓库
- 运行期由 `/deploy-config.js` 动态注入页面，`index.html` 中不包含任何签名地址
- 服务端根据客户端 IP 判断来源：局域网/本地直出本地文件，互联网请求重定向到配置的签名地址

## 运行（Windows 本地 / 局域网）

```bat
start.cmd
```

默认监听 `0.0.0.0:80`，本机打开 <http://127.0.0.1/>，局域网设备用本机局域网 IP 访问。

或手动：

```powershell
.venv\Scripts\python.exe server\app.py --host 0.0.0.0 --port 80
```

可用环境变量 `HOST` / `PORT` 覆盖监听地址和端口；首次运行 `start.cmd` 会自动创建 `.venv` 并安装依赖。

大模型文件位于 `site/large/campus-29745ccb16c05480.glb`、`site/large/car-benchi.glb`：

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
5. 如需互联网 OSS 加速：上传文件到 OSS，在 `server/oss_urls.json` 添加映射
6. 道具模块使用时优先读缓存 buffer（`window.__campus<Buffer>`），避免重复下载

**加载进度**：启动封面显示下载百分比 + 实时速度（MB/s），全部资源就绪后才移除封面进入游戏。

## 联机通信

- 前端所有实时通信统一走单条 WebSocket：`/campus/ws`（`site/campus-net.js` 负责连接复用与重连）
  - 漫游的 `join/move/look/say/emote` 与聊天、名单、玩家位置
  - 道具的 `spray`（水枪）、`throw`（鞭炮）、`rocket`（火箭）及其广播
  - 篮球投掷冷却：0.8 秒一个
  - 金币的 `coin_who`（绑定本地玩家 ID）、`coin_collect`（拾取）及 `coin_spawn`/`coin_remove`/`coin_board`/`coin_state` 广播
- 旧的 `/campus/live`、`/campus/fun`、`/api/spray`、`/api/throw` 接口仍保留以兼容旧页面
- 道具效果统一距离过滤：鞭炮、水枪、火箭、篮球和金币距离玩家超过 50 米时不再渲染，直接忽略
- 鞭炮限流：0.5 秒一个
- 水枪喷水广播优化：
  - 水柱起点或落点相对上次广播变化不超过 0.1 米时，不发送、不广播
  - 广播限频到 5Hz（200ms 一次），快速变化会合并并在间隔到达后补发最新状态
  - 停止喷水始终立即广播

## 随机金币

- 全场同时最多 50 枚金币；每 60 秒为一个投放周期，按周期开始时在线玩家数计算，投放 `max(1, floor(在线玩家数 / 3))` 枚（至少 1 枚），在周期内均匀刷新；单枚存在 75 秒
- 金币位置来自 `server/app.py` 中的 `COIN_ANCHORS`：20 个校园地标（胜券广场、田径场、图书馆前、东门等），每个地标附近取 5 个候选点，共 100 个
- 玩家走到约 2 米内自动收集，服务器校验距离、是否存在及是否过期，每枚 +1 分
- 金币全服共享，积分按浏览器本地 `zhyz.playerId.v1` 关联并持久化到本地未提交文件 `server/coin_scores.json`
- 拾取时播放 WebAudio 合成的金币音效，并显示 `+1` 提示；点击左上角金币胶囊可查看总榜前 10
- 调试接口：`GET /api/coin/status` 可查看当前金币、积分榜、本周期投放配额与已投放数量

## 房间与模式（架构预留）

- 后端按房间隔离：房间 0「自由漫游」为现有全部玩法；房间 1「姜诗模式」为新玩法；用户自建房能力已在代码架构中预留（`USER_ROOMS_ENABLED=False`，本期不开放入口）
- `GET /api/rooms` 可查看房间列表与在线人数；客户端可通过 URL 参数 `?room=1` 内部进入姜诗模式
- 房间切换 = 离开当前房间后带 `roomId` 重新 `join`；队伍数据按房间隔离（`/api/teams?room=N`）

## 姜诗模式

- 地图随机刷新 Q 版清代小僵尸「姜诗」（`姜诗·001` 起，纯程序化 3D 模型、无新增下载资源），会自动追踪并扑击附近玩家（默认每 1 秒 6 点伤害，冰盾可减伤）
- 数量随在线人数伸缩（默认 4~32 只），在远离玩家的位置刷新，被击败后 6 秒远处重生
- 鞭炮 / 篮球 / 火箭 / 未名气体可对姜诗造成伤害；击杀 +5 积分（计入总榜与队伍积分），模式内 HUD 实时显示剩余数量与击杀榜
- 僵尸分 4 种类型，按权重随机刷新，每种有独立模型与特殊能力：
  - 小姜诗：均衡型，普通追击与扑击；经典藏青官服 + 红顶珠官帽 + 小辫子
  - 跳跳姜诗：蓄力大跳（短暂下蹲后高高跃起扑向玩家，约 6.5 米跳距）；矮小体型 + 歪帽 + 红色飘带
  - 胖姜诗：震地重击（举锤砸地，波及身边约 3 米内所有玩家）；大肚子 + 粗眉 + 大帽绿顶珠 + 木槌，奖励 2 倍
  - 疾风姜诗：疾风冲刺（定时直线高速冲刺）；瘦高青色官服 + 长青色飘带 + 腰间小葫芦，奖励 1.5 倍
- 管理后台「姜诗模式」标签页（与常规模式分开展示）可配置僵尸数量/节奏、属性参数、血量、追击速度、攻击伤害、击杀奖励以及类型分布权重
