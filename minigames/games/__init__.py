# -*- coding: utf-8 -*-
"""游戏逻辑分包：所有游戏都继承 games.base.BaseGame。

公开接口（HUB、Room、Player、常量）仍由 minigames.rooms 提供，
这里只承载实现细节。每种游戏在一个独立模块里实现自己的规则。
"""

from .base import BaseGame, Player, COLORS, SYMBOLS, NAMES, new_code, make_deck
from .uno import UnoGame
from .snake import SnakeGame
from .drawguess import DrawGuessGame
from .fish import FishGame

__all__ = ['BaseGame', 'UnoGame', 'SnakeGame', 'DrawGuessGame', 'FishGame',
           'Player', 'COLORS', 'SYMBOLS', 'NAMES', 'new_code', 'make_deck']
