# -*- coding: utf-8 -*-
"""python -m minigames 的入口。"""
from . import serve, __version__


def main():
    print('离线小游戏合集 v%s · 无需联网' % __version__)
    serve()


if __name__ == '__main__':
    main()
