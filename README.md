# MiniGames

基于 Python 3.6+ 零依赖、可离线运行的局域网小游戏合集服务器。

内置 UNO 纸牌、贪吃蛇、你画我猜、大鱼吃小鱼；同一 WiFi 下的手机或电脑打开局域网地址即可联机，
也可以打包成单个 `minigames.pyz` 分发。

## 运行

从源码直接启动（需要 Python 3.6+）：

```bash
python -m minigames
```

或运行打包好的单文件：

```bash
python minigames.pyz
```

默认监听 `8765` 端口；端口被占用时会自动向后寻找可用端口。启动后控制台会打印本机与局域网地址，
按 `Ctrl+C` 停止。Windows 上安装 Python 并关联 `.pyz` 后，双击 `minigames.pyz` 即可运行。

## 打包

```bash
python build.py                 # 生成 minigames.pyz
python build.py --out demo.pyz  # 指定输出文件名
```

## 说明

- 后端只使用 Python 标准库，不请求任何外部资源。
- 联机房间通过原生 WebSocket 通信，服务器权威计算游戏状态。
- 修改源码后请重新执行 `python build.py`；开发约定与架构细节见 [AGENT.md](./AGENT.md)。
