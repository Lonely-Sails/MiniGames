# -*- coding: utf-8 -*-
"""zipapp 顶层入口：`python minigames.pyz` 从这里启动。

源码运行时用 `python -m minigames`（minigames/__main__.py），
两者最终都调用 minigames.serve()，行为保持一致。
"""
from __future__ import print_function

from minigames import __version__, serve


def main():
    print('离线小游戏合集 v%s · 无需联网' % __version__)
    serve()


if __name__ == '__main__':
    main()
