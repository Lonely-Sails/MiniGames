# AGENT.md — 离线小游戏合集服务器

面向接手本项目的 AI 代理与开发者。目标：在**不重新发现整体架构**的前提下，安全、正确地修改本仓库。

---

## 1. 项目是什么

一个 **零额外依赖、便携、离线运行** 的局域网小游戏合集服务器：

- 后端：仅 Python 标准库，最低 **Python 3.6+**
- 前端：原生 HTML / CSS / ES5 JavaScript，图形全部用 CSS / SVG / Canvas 自绘，**不请求任何外部资源**
- 分发：单个 `minigames.pyz`，Windows 上双击即可运行（需已安装 Python 并关联 `.pyz`）
- 联机：默认监听 `0.0.0.0`，同一 WiFi 下设备可访问；房间实时对战走**原生 WebSocket**，不使用 HTTP 轮询
- 当前收录：`uno`（UNO 纸牌）、`snake`（贪吃蛇）、`drawguess`（你画我猜，仅联机）、`fish`（大鱼吃小鱼，单机 + 联机）

最终交付物永远是重新构建后的 `minigames.pyz`。

---

## 2. 目录结构

```
.
├── AGENT.md                # 本文件
├── README.md               # 面向用户的使用说明
├── __main__.py             # .pyz 顶层入口（复制到 zipapp 根目录）
├── build.py                # 打包脚本 -> minigames.pyz
├── minigames.pyz           # 最终产物（每次改源码后必须重建）
└── minigames/
    ├── __init__.py         # HTTP 服务、WebSocket 升级、路由、游戏注册表
    ├── __main__.py         # python -m minigames 入口
    ├── net.py              # 纯标准库 RFC 6455 WebSocket（握手/帧/分片/Ping）
    ├── rooms.py            # 房间中枢 + 生命周期编排（薄层）；re-export Player/常量
    ├── games/              # 按游戏拆分的服务器权威逻辑（全部继承 BaseGame）
    │   ├── __init__.py     # 分包说明与游戏类导出
    │   ├── base.py         # BaseGame 游戏基类、共享常量 COLORS/SYMBOLS/NAMES、Player、new_code/make_deck
    │   ├── uno.py          # UnoGame：发牌/出牌/跳过/反转/+2/wild/+4
    │   ├── snake.py        # SnakeGame：16×16 网格、食物、转向、判负
    │   ├── drawguess.py    # DrawGuessGame：出题/画笔/提示/接棒（含 WORDS）
    │   └── fish.py         # FishGame：洋流/冲刺/护盾/复活（含 FISH_W/FISH_H）
    └── web/                # 所有静态资源（用 pkgutil.get_data 从包内读）
        ├── index.html      # 主页 / 游戏库
        ├── home.css/js     # 主页样式、读取 /api/games 渲染卡片
        ├── plaza.html/css/js  # 联机广场（所有游戏的所有房间）
        ├── shared.css      # 设计变量、通用组件、顶栏
        ├── compat.js       # 老浏览器 ES5 补丁
        ├── net.js          # 浏览器 WebSocket 客户端封装
        ├── room.css/js     # 通用联机大厅 UI + RoomClient
        ├── favicon.svg
        └── games/
            ├── uno/{index.html,style.css,game.js}
            ├── snake/{index.html,style.css,game.js}
            ├── drawguess/{index.html,style.css,game.js}
            └── fish/{index.html,style.css,game.js}
```

`minigames.pyz` 内是 `minigames/` 包 + 顶层 `__main__.py` 的 zipapp。

---

## 3. 不可违反的约束

1. **零依赖**：后端只能 import Python 标准库；不许引入 pip 包。
2. **Python 3.6 兼容**：后端和打包脚本**禁止 f-string、类型注解、`pathlib` 等 3.6+ 之外的语法**。用 `from __future__ import print_function`、`str.format()` / `%`。
3. **浏览器 ES5**：前端 JS 保持 `var` + IIFE 风格；不要用 `let/const`、箭头函数、`Array.prototype.find/findIndex` 等。需要时用 `compat.js` 里的补丁。
4. **资源必须登记**：
   - 站点根目录可访问的文件必须加进 `minigames/__init__.py` 的 `ROOT_FILES`。
   - 游戏私有资源必须列进对应 `Game.files` 元组。
   - 否则 `/games/<id>/<file>` 会因白名单校验返回 404。
5. **无外部请求**：不引用 CDN、外部字体/图片、分析脚本；图标用内联 SVG 或 CSS。
6. **服务器权威**：客户端只发操作意图，游戏状态由 `minigames/games/` 下的具体游戏类计算并由 `rooms.py` 编排广播；不要在前端决定胜负。
7. **联机只走 WebSocket**：创建/加入/开始/出牌/转向等全部通过 `/ws`，不要退回 HTTP 轮询。
8. **改完必须重建 `.pyz`**：`python build.py`，并做语法 + HTTP + WebSocket 冒烟测试。

---

## 4. 后端架构与关键约定

### 4.1 HTTP（`minigames/__init__.py`）

- `serve(host='0.0.0.0', port=8765, open_browser=True)` 是唯一正式入口；端口被占用时向后找 20 个候选端口，**绑定成功后才调用 `HUB.start()`**，避免绑定失败留下空转 ticker。
- `resource(name)` 按需读取包内静态资源并缓存到内存（进程内不变），避免每次请求都解压 `.pyz`；动态 JSON 不要走这个缓存。
- `build_server()` 只创建实例，**不启动 HUB**，测试时若需要 ticker 要手动 `HUB.start()`。
- `resolve(path)` 把 URL 映射为 `(status, body, ctype)`：
  - `/`、`/plaza`、`/shared.css` 等 → `ROOT_FILES`
  - `/api/games` → `game_list_json()`
  - `/api/rooms` → `room_list_json()` → `HUB.detail()`（广场用）
  - `/play/<id>` 或 `/game/<id>` → 游戏 `index.html`
  - `/games/<id>/<file>` → 仅在 `Game.files` 白名单内才放行
  - URL 末尾的单个 `/` 会被归一化（如 `/play/uno/` 与 `/play/uno` 等价）。
- 只实现 `do_GET` / `do_HEAD`，服务只读，无写操作。

### 4.2 WebSocket（`minigames/net.py` + `__init__.py` 的 `do_GET`）

- `handshake(handler)` 校验 `Upgrade` / `Connection` / `Sec-WebSocket-Key` / `Version: 13`，响应 `101`。
- `Connection(handler)` 用 `handler.rfile` 读帧、用 `handler.wfile` 发帧；`settimeout` 必须设在 `handler.connection` 上（不是 rfile）。
- `Connection.serve(on_message, on_close, timeout=300)` 处理文本帧、分片、Ping/Pong、关闭帧，结束回调 `on_close`。
  - `recv_frame_ex()` 返回 FIN 位，只有 `FIN=1` 才把分片拼成完整 JSON；`recv_frame()` 保留旧的两元组接口。
  - 单条（可分片）消息上限 `MAX_MESSAGE = 1 MB`，超限关闭连接；控制帧必须 `FIN=1` 且负载不超过 125 字节。
  - 非对象 JSON 消息回 `error` 后忽略；`on_message` 抛出的 `KeyError/TypeError/ValueError/AttributeError` 会被吞掉并回 `error`，**单个坏消息不会断开连接或终止对局**。
- 每个新连接都会：
  1. `HUB.add_observer(conn)`
  2. 立即收到 `{'type': 'rooms', 'rooms': HUB.detail()}`
  3. 由 `dispatch()` 处理消息；关闭时 `HUB.remove_observer(conn)` 并离开房间。
- 客户端 → 服务端动作：`create` / `join` / `list` / `start` / `play` / `draw` / `turn` / `ready` / `again`
- 服务端 → 客户端类型：`rooms` / `joined` / `lobby` / `state` / `gameover` / `error`

### 4.3 房间与游戏逻辑（`minigames/rooms.py` + `minigames/games/`）

- `HUB` 是全局单例 `HUB`，持有 `rooms`、`lock`（RLock）、`observers` 和 ticker 线程。
- `Hub.create/join/drop/start/again` 都会调用 `broadcast_rooms()`，让广场实时刷新。
- `Room` 是按游戏种类返回具体游戏类的工厂：`Room(code, kind, host, name)` 从 `GAME_CLASSES` 中选出 `UnoGame` / `SnakeGame` / `DrawGuessGame` / `FishGame` 之一实例化。四种游戏全部继承 `BaseGame`（`games/base.py`），由基类统一提供房间生命周期、玩家管理、大厅状态与消息分发；游戏类只实现 `init_game` / `start_game` / `handle_action` / `leaving` / `step_room` 钩子，**不再使用 mixin 多重继承**。
- `BaseGame` 提供 `add`/`remove`/`player_by_id`/`_send_all`/`_send_player`/`capacity`/`lobby_state`/`handle_message`，以及 `start`/`again`/`ready` 通用动作分发；每个游戏通过覆盖 `capacity`（或 `max_players`）与上述钩子定义自己的规则。
- `rooms.py` 只保留房间工厂与 `HUB`，并 re-export `Player`、`COLORS`、`SYMBOLS`、`NAMES`、`new_code`、`make_deck`、`_card_points` 及四个游戏类，保证 `from minigames.rooms import HUB, Room, Player` 等旧接口全部可用。
- 各游戏的规则实现按文件拆分：
  - `games/base.py`：`BaseGame` 基类、共享常量、`Player`（所有游戏字段集中一处）、`new_code()`、`make_deck()`。
  - `games/uno.py`：`UnoGame._init_uno` / `uno_start` / `uno_can_play` / `uno_legal` / `uno_state` / `uno_advance` / `uno_draw` / `uno_play` / `uno_pass` / `_broadcast_uno` / `_card_points`。
  - `games/snake.py`：`SnakeGame.ARENA` / `_init_snake` / `snake_start` / `_spawn` / `snake_turn` / `snake_step` / `snake_state` / `_broadcast_snake`。
  - `games/drawguess.py`：`DrawGuessGame.WORDS` / `_init_drawguess` / `drawguess_start` / `_dg_pick_word` / `_dg_next_round` / `_dg_reveal` / `_end_drawguess` / `drawguess_state` / `_broadcast_drawguess` / `_dg_normalize_stroke` / `stroke`/`clear`/`undo`/`hint`/`guess`/`drawguess_tick` 等。
  - `games/fish.py`：`FishGame.FISH_W` / `FISH_H` / `_init_fish` / `fish_start` / `_fish_add_neutral` / `_fish_add_powerup` / `_fish_change_current` / `fish_move` / `fish_dash` / `fish_step` / `_fish_dist` / `_fish_eat` / `_end_fish` / `fish_state` / `_broadcast_fish`。
- 消息协议（`type`/字段）一字不变：`uno_state` 风格字段、`snake_state`、`drawguess_state`、`fish_state`、`stroke`/`clear`/`undo`/`chat`/`gameover`/`rooms` 等。
- `Room` 有 `lock`、`players`、`host`、`started`、`finished`；`capacity()` 为 UNO 4 人，其余 8 人。
- UNO：每人 7 张牌，首张弃牌强制为数字牌；`uno_state(private_to=player)` 给每个玩家**私下发手牌**，避免泄露他人手牌。通用规则：`+2`/`+4` 可叠加（+4 可叠 +2）：被罚者手里有 +2/+4 时必须打出以累加罚张并顺延（`pending_draw` 累计），只有出不了罚牌才按累计张数摸牌，摸完照常出牌；只有出不了牌才能摸牌；出倒数第二张前要喊 UNO，否则强制摸一张。
- 贪吃蛇：16×16 网格，`interval=0.18` 秒，由 `HUB._loop` 的 daemon 线程推进；初始食物 `max(3, count)` 个；撞墙/撞身判负，最后存活者胜。
- 你画我猜：仅联机；`drawguess_state(private_to)` 只把 `word` 发给画师；猜对者得分并在下一轮接棒当画师，画师花 2 分可买提示；猜错扣 2 秒；`drawguess_tick` 由 ticker 驱动换轮。画板容量受 `MAX_STROKES` / `MAX_STROKE_POINTS` 限制，超限时拒绝新笔迹并回 `error`（不丢旧笔迹，避免各端画面不一致）。
- 大鱼吃小鱼：`fish_step()` 由 ticker 驱动（150 秒），服务器计算移动/捕食/复活/道具；`fish_state()` 广播全部位置；单机版完全在前端模拟，规则保持一致。
- `HUB._loop` 同时驱动 snake / drawguess / fish 三类房间，ticker 必须是 daemon 线程。
- 房主离开会转移给下一位；对局中离开判负并结束对局；最后一人离开则 `HUB.drop()`。
- `Room.summary()` 仍保留旧接口（仅未开始房间），但 `/api/rooms` 与广场用的是 `HUB.detail()`（所有房间）。

---

## 5. 前端架构与关键约定

### 5.1 共用层

- `shared.css`：设计变量（`--paper` / `--surface` / `--ink` / `--accent` / `--line` / `--radius` 等）、`.topbar`、`.btn`、`.badge`、`.spacer` 等。
  - `.topbar` 是 `position: sticky; top: 0; z-index: 40`，配合 `html { scrollbar-gutter: stable; }` 保持导航栏不跳动。
  - **游戏页顶栏保留模式切换（单机/联机）与暂停**；重开、冲刺、速度等操作按钮放游玩区下方/旁边的固定面板，不要新增横条工具栏。玩法介绍放封面/侧栏，不再加规则弹层或导航入口。
  - `.nav-placeholder` 用于切换模式时保留占位（`visibility: hidden`），避免顶栏按钮增减导致布局跳动。
  - 动效幅度刻意很小：按钮/卡片 hover 只改变边框、背景、阴影，不使用 `transform: translateY(...)`。
- `compat.js`：补齐 `Element.closest/matches`、`DOMTokenList.toggle(token, force)` 等。
- `net.js`：`GameSocket(onMessage, onStatus)`，`ws(s)://<location.host>/ws`，断线重连上限 3 秒，消息在 `open` 前进入队列（最多 20 条）后 flush。
- `room.js`：`RoomClient(kind, hooks)`，绑定 `#create-room-btn`、`#join-room-btn`、`#copy-code-btn`、`#start-btn`、`#leave-btn`、`#again-btn`、`#result-leave-btn`；`joinFromQuery()` 支持从广场深链自动加入。
  - hooks：`onMessage`（每条消息先过它，返回 `true` 表示游戏自己处理，例如你画我猜的 stroke/chat）、`onJoined` / `onLobby` / `onState` / `onError` / `onGameOver` / `onStatus`
  - `showResult()` 只有房主能看到「再来一局」按钮。

### 5.2 页面

- **主页** `/`：`index.html` + `home.css/js`，从 `/api/games` 动态渲染卡片；静态卡片是 JS 失效时的后备。
- **联机广场** `/plaza`：`plaza.html/css/js`，连接 `/ws`，收到 `rooms` 消息后按游戏分组渲染所有房间；显示房主、人数、玩家昵称；对局中/已满不能加入；点「加入房间」跳转 `/play/<kind>?room=<CODE>&name=<NAME>`。
- **游戏页** `/play/uno`、`/play/snake`、`/play/fish`：各自 `index.html` + `style.css` + `game.js`，共用 `/room.css`、`/net.js`、`/room.js`。
  - `#mode-switch`（单机/联机）和暂停按钮保留在顶栏；重开、冲刺等放游玩区旁固定面板；URL 带 `room=` 时自动切到联机并调用 `joinFromQuery()`。
  - 键盘事件要判断当前 view 是否 hidden，避免单机和联机同时响应方向键/空格。
- **你画我猜** `/play/drawguess`：**仅联机**，没有 `#mode-switch`；用 `hooks.onMessage` 处理 `chat/stroke/clear/undo`；画师只在 `state.word` 收到题目，答案在 `reveal` 阶段通过 `state.answer` 公开。

### 5.3 视觉方向

淡雅配色、小圆角、留白充足、动效克制。新增 UI 沿用 `shared.css` 变量，不要引入新配色体系；不要加鼠标悬浮位移/卡片浮起动画。

---

## 6. 常见修改路径（cheat sheet）

### 6.1 新增一个小游戏

1. 在 `minigames/web/games/<id>/` 放 `index.html`、`style.css`、`game.js`。
2. 在 `minigames/__init__.py` 的 `GAMES` 增加一行：
   ```python
   Game(id='tetris', title='俄罗斯方块', subtitle='...', description='...',
        accent='#...', icon='blocks', files=('index.html', 'style.css', 'game.js'))
   ```
3. 若支持联机：在 `minigames/games/` 下新增一个 `<id>.py`，定义 `class <Id>Game(BaseGame)`（沿用唯一方法前缀，如 `uno_` / `fish_`），实现 `init_game` / `start_game` / `handle_action` / `leaving` / `step_room` 钩子；在 `rooms.py` 的 `GAME_CLASSES` 注册表中挂上该游戏类，并在前端引用 `/room.css`、`/net.js`、`/room.js`。
4. 若新增根目录资源，同步加入 `ROOT_FILES`。
5. 若要在广场分组显示，在 `minigames/web/plaza.js` 的 `GAMES` 数组里加一项。
6. `python build.py` 重建并测试。

### 6.2 改联机规则 / 状态字段

- 服务端的 `*_state()` 与 `BaseGame.handle_message()` / 各游戏的 `handle_action()`；若字段影响广场，改 `Hub._detail_locked()`。
- 客户端：`room.js` 的 hooks 与各游戏 `game.js` 的 `onState` / `onLobby` / `onGameOver` 回调。
- 保持向后兼容：新增字段可以，删除/改名字段要同步所有消费方。

### 6.3 改导航 / 顶栏

- 共用样式在 `shared.css` 的 `.topbar`；各页面 `index.html` 的 `<header class="topbar">` 里增删链接。
- **游戏页顶栏保留模式切换、暂停**；重开、冲刺、速度等放游玩区下方/旁边的固定面板，不新增横条工具栏。
- 玩法介绍写在封面、侧栏面板或房间入口，不再单独加规则弹层。
- 顶栏元素数量变化时用 `.nav-placeholder` 占位，避免导航栏跳动；顶栏保持 `sticky` + `scrollbar-gutter: stable`。

---

## 7. 构建与测试流程

### 7.1 构建

```bash
python build.py                  # 生成 minigames.pyz
python build.py --out demo.pyz   # 指定输出
```

`build.py` 会把 `minigames/` 与顶层 `__main__.py` 复制到临时目录，用 `zipapp.create_archive(..., compressed=True, filter=include)` 打包，排除 `__pycache__` / `.pyc` / 隐藏文件（含 `.DS_Store`）。打包前会校验源码目录与入口文件，缺失时给出明确错误而不是复制到一半失败。

`.pyz` 是构建产物，默认被 `.gitignore` 的 `*.py[codz]` 忽略；需要随仓库分发时手动 `git add -f minigames.pyz`。

### 7.2 语法检查

```bash
python3 -c "import ast; [ast.parse(open(f,encoding='utf-8').read()) for f in ['build.py','__main__.py','minigames/__init__.py','minigames/net.py','minigames/rooms.py','minigames/games/__init__.py','minigames/games/base.py','minigames/games/uno.py','minigames/games/snake.py','minigames/games/drawguess.py','minigames/games/fish.py']]"
for f in minigames/web/games/uno/game.js minigames/web/games/snake/game.js \
         minigames/web/games/drawguess/game.js minigames/web/games/fish/game.js \
         minigames/web/net.js minigames/web/room.js minigames/web/plaza.js \
         minigames/web/home.js minigames/web/compat.js; do node --check $f || exit 1; done
```

### 7.3 冒烟测试（从 `.pyz` 加载，模拟真实运行）

在 Python 脚本中：

```python
import sys
sys.path.insert(0, 'minigames.pyz')
import minigames
from minigames.rooms import HUB

srv = minigames.build_server('0.0.0.0', 0)   # 0 = 系统分配空闲端口
threading.Thread(target=srv.serve_forever, daemon=True).start()
HUB.start()                                   # build_server 不会自动启动 ticker
port = srv.server_address[1]
```

必测项：

- HTTP 200：`/`、`/plaza`、`/api/games`、`/api/rooms`、`/net.js`、`/room.js`、`/room.css`、`/plaza.css`、`/plaza.js`、`/play/uno`、`/play/snake`、`/games/uno/game.js`、`/games/snake/game.js`
- WebSocket：握手返回 `101`；连接后立即收到 `rooms`；`create` → `joined`；另一连接 `join` → 双方收到 `lobby`；双方收到 `rooms` 广播；`start` / `again` 后 `rooms` 状态正确；UNO `state` 带私有 `hand`；贪吃蛇 `state` 有 `food` 与 `players`。
- 浏览器（可选）：无头 Chromium + CDP 检查 `/plaza` 的 WebSocket 状态、`/plaza` 分组数量、主页顶栏 `position` 与卡片 `transition`。

注意：测试脚本里 `srv.shutdown()` 后进程必须能退出——ticker 线程已设为 daemon，不要改回非 daemon。

---

## 8. 已踩过的坑（不要重复）

- **`Connection.stream` 必须是 `handler.rfile`**，不是 `handler.connection`（socket 没有 `.read()`）。
- **`settimeout` 必须设在 `handler.connection`**，不是 `rfile`（BufferedReader 没有 `settimeout`）。
- **`Room.__init__` 里 `self.host` 要在 `add(host, name)` 之后再取 `self.players[0]`**，否则 host 还没进 players。
- **UNO 开局必须 `_broadcast_uno()` 私下发牌**，直接群发 `uno_state()` 会泄露所有人的手牌，且客户端拿不到 `current_player_id`。
- **贪吃蛇开局要初始化食物**，`while len(self.food) < max(3, self.count)`，否则多人局一开始没东西吃。
- **`[hidden] { display: none !important; }`** 在 `room.css` 中是必需的，否则结果遮罩会在加载时显示。
- **静态资源白名单**：根目录文件必须进 `ROOT_FILES`，游戏文件必须进 `Game.files`，否则 404。
- **`Hub.join` 只调用一次 `room._send_all(lobby_state())`**：`_send_all` 已包含新加入的玩家，再单发一次会让新玩家收到两份大厅状态。
- **`Player` 的游戏字段要有默认值**：`fish_state()` 会直接读取 `p.dash_until` 等字段，漏初始化会在未开局取状态时 `AttributeError`。
- **你画我猜拖动时只画增量**：`drawStrokeTail()` 只补最新一段，不要在每个 pointermove 里 `redraw()` 整块画板（最多 400 条笔迹会明显卡顿）。
- **静态资源缓存只缓存 `bytes`**：`resource()` 缓存的是包内不可变资源，`/api/*` 这类动态响应不要缓存。
- **构建脚本 staging**：`build.py` 必须同时复制 `minigames/` 和顶层 `__main__.py`，只复制其中一个会导致 `.pyz` 无法运行。
- **ticker 必须是 daemon 线程**，否则测试脚本 `srv.shutdown()` 后进程挂住。
- **前端 ES5**：`Array.prototype.find` / `findIndex` 在老浏览器不可用，用循环或 `compat.js` 补丁。
- **模式切换键盘串扰**：单机/联机共用一个 `keydown` 监听，必须先判断当前 view 是否 hidden。
- **游戏类的方法名要带唯一前缀**：新增游戏逻辑时方法名须带唯一前缀（如 `uno_` / `fish_`），避免与 `BaseGame` 或其他游戏类的方法同名（虽然现在是单继承，但统一前缀便于定位和扩展）。
- **游戏页顶栏**：保留模式切换、暂停；重开、冲刺、速度等放游玩区旁固定面板；玩法介绍放封面/侧栏，不要另建横条工具栏或规则弹层。顶栏保持 `sticky` + `scrollbar-gutter: stable`。

---

## 9. 当前版本状态

- `minigames/__init__.py` 的 `__version__ = '1.2.1'`
- 已实现：单机/联机 UNO、单机/联机贪吃蛇、联机你画我猜、单机/联机大鱼吃小鱼、联机广场、WebSocket 房间列表推送、深链自动加入、稳定导航栏、克制动效。
- 后端已按游戏拆分为 `minigames/games/` 下的独立游戏类（全部继承 `BaseGame`）；`rooms.py` 变为工厂 + 编排层，所有公开接口与消息协议不变（2026-12-06 后端重构为游戏基类架构，移除 mixin 多重继承）。
- 2026-12-12 优化：补齐 zipapp 顶层 `__main__.py`，`build.py` 可正常产出 `.pyz`；静态资源内存缓存；修正 `Hub.join` 大厅重复下发与顺序；`Player.dash_until` 默认值；WebSocket 分片总量/控制帧校验、坏消息不再断开连接；UNO/Snake/Fish 输入校验（NaN/Infinity、缺字段）；你画我猜画板容量上限与增量绘制；联机玩家列表按内容签名跳过重建。
- 2026-12-12 视觉优化：重绘四款游戏图标（统一 120×120 画布、软边圆角、修复鱼尾/气泡越界，UNO 卡面改为「7」）；主页 hero 卡组与特性图标改用内联 SVG，卡片补充强调色光环、箭头胶囊与悬停细节；`shared.css` 增加纸面底色微光、按钮投影与输入框焦点环；修复手机窄屏顶栏溢出与 761–880px 贪吃蛇棋盘横向溢出。
- 最近一次完整验证（2026-12-12）：Python 全量语法检查与 Python 3.6 `ast` 兼容检查通过；前端 JS 全部通过解析检查；从 `minigames.pyz` 加载的冒烟测试全部通过（HTTP 200/404、静态资源、WebSocket 握手与 rooms 推送、create/join/start、UNO 私有手牌、坏消息与未知游戏类型不断连、fish 未开局取状态、画板容量/撤销/清空）。
- `.pyz` 已在优化后重建（2026-12-12，约 106 KB）；源码改动需重建 `.pyz` 后才能通过冒烟测试反映出来。

接手后若修改源码，请重复第 7 节流程，并重新生成 `minigames.pyz`。
