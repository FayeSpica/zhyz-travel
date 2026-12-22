# 珠海一中校园漫游 · 私服二创版

> **特别说明：本项目是基于热心校友的素材进行的二次开发，非常感谢热心校友的无私分享与支持！**

仓库保存可运行的前后端源码；部署相关的地址、签名链接等均作为本地配置项，不纳入 Git。

## 目录

- `server/app.py` — aiohttp 服务：静态站点、统一 WebSocket 联机、道具事件、大资源分流
- `server/requirements.txt` — Python 依赖（`aiohttp>=3.9,<4`）
- `server/oss_urls.json` — 本地配置文件（**不提交 Git**）：大资源的对象存储签名地址
- `site/index.html` — 页面入口，按访问来源自动选择本地资源或对象存储资源
- `site/tour-f8237b7dca60.js` — 主程序（3D 场景、蓝精灵/红蓝校服形象、我的奶娃菜单等）
- `site/campus-net.js` — 单条 `/campus/ws` WebSocket 连接复用与重连
- `site/firecracker.js` — 鞭炮/水枪玩法、声音、移动端按钮与提示
- `site/rocket.js` — 火箭玩法：在地图上选点放置 3D 火箭，3 秒后点火升空并逐渐消失
- `site/car-mode.js` — 人物/汽车形象切换（在「我的奶娃」子菜单内）、汽车惯性滑行、引擎声
- `site/name-prompt.js` — 进入游戏时弹出改昵称提示框
- `site/large/` — 本地/局域网访问用的校园与汽车 GLB 模型（已包含在仓库中）

## 本地配置

大文件（地图、汽车、主脚本）在本地/局域网模式下由服务端直接吐流，互联网模式下从对象存储签名地址加载。对象存储地址通过本地未提交文件 `server/oss_urls.json` 配置：

```json
{
  "/local-assets/campus-29745ccb16c05480.glb": "<signed-url>",
  "/local-assets/car-benchi.glb": "<signed-url>",
  "/tour-f8237b7dca60.js": "<signed-url>"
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

## 联机通信

- 前端所有实时通信统一走单条 WebSocket：`/campus/ws`（`site/campus-net.js` 负责连接复用与重连）
  - 漫游的 `join/move/look/say/emote` 与聊天、名单、玩家位置
  - 道具的 `spray`（水枪）、`throw`（鞭炮）、`rocket`（火箭）及其广播
- 旧的 `/campus/live`、`/campus/fun`、`/api/spray`、`/api/throw` 接口仍保留以兼容旧页面
- 鞭炮限流：0.5 秒一个
- 水枪喷水广播优化：
  - 水柱起点或落点相对上次广播变化不超过 0.1 米时，不发送、不广播
  - 广播限频到 5Hz（200ms 一次），快速变化会合并并在间隔到达后补发最新状态
  - 停止喷水始终立即广播
