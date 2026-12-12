# -*- coding: utf-8 -*-
"""房间中枢：WebSocket 玩家、房间生命周期与联机编排。

服务器权威状态：客户端只发意图（出牌/移动等），由这里校验并广播状态。
各游戏的具体规则由 minigames/games/ 下的具体游戏类实现（均继承 BaseGame）；
本文件只负责房间工厂、生命周期分发、ticker 驱动与公开接口的兼容导出。
"""
from __future__ import print_function

import threading
import time

from .games.base import (COLORS, NAMES, SYMBOLS, Player, make_deck,
                         new_code)
from .games.drawguess import DrawGuessGame
from .games.fish import FishGame
from .games.snake import SnakeGame
from .games.uno import UnoGame, _card_points

# 重新导出：保证 from minigames.rooms import Player, Room 等旧接口仍可用。
__all__ = ['HUB', 'Room', 'Hub', 'BaseGame', 'UnoGame', 'SnakeGame',
           'DrawGuessGame', 'FishGame', 'Player', 'COLORS', 'SYMBOLS',
           'NAMES', 'new_code', 'make_deck', '_card_points']

GAME_CLASSES = {
    'uno': UnoGame,
    'snake': SnakeGame,
    'drawguess': DrawGuessGame,
    'fish': FishGame,
}


def Room(code, kind, host, name):
    """房间工厂：按游戏种类实例化对应的具体游戏类。

    保留旧签名 ``Room(code, kind, host, name)``，调用方无需改动。
    """
    cls = GAME_CLASSES.get(kind)
    if cls is None:
        raise ValueError('未知游戏类型: %s' % kind)
    return cls(code, kind, host, name)


class Hub(object):
    """全局房间表，定时驱动贪吃蛇 / 你画我猜 / 大鱼吃小鱼房间推进。"""

    def __init__(self):
        self.rooms = {}
        self.lock = threading.RLock()
        self.running = False
        self.observers = set()

    def add_observer(self, conn):
        with self.lock:
            self.observers.add(conn)

    def remove_observer(self, conn):
        with self.lock:
            self.observers.discard(conn)

    def broadcast_rooms(self):
        """向所有连接推送房间列表变化（广场实时刷新用）。"""
        with self.lock:
            message = {'type': 'rooms', 'rooms': self._detail_locked()}
            observers = list(self.observers)
        for conn in observers:
            conn.send(message)

    def start(self):
        if self.running:
            return
        self.running = True
        threading.Thread(target=self._loop, name='game-ticker', daemon=True).start()

    def create(self, kind, conn, name):
        with self.lock:
            code = new_code()
            while code in self.rooms:
                code = new_code()
            room = Room(code, kind, conn, name)
            self.rooms[code] = room
        self.broadcast_rooms()
        return room

    def join(self, code, conn, name):
        with self.lock:
            room = self.rooms.get(code.strip().upper())
            if room and not room.started and room.count < room.capacity():
                room.add(conn, name)
                # 老玩家立刻刷新大厅；新玩家由 dispatch() 在 joined 之后单独发送，
                # 保证「先知道自己的 id，再渲染大厅」且每人只收到一份。
                state = room.lobby_state()
                for player in room.players:
                    if player.conn is not conn:
                        player.conn.send(state)
                result = room
            else:
                result = None
        self.broadcast_rooms()
        return result

    def drop(self, room):
        with self.lock:
            if self.rooms.get(room.code) is room:
                self.rooms.pop(room.code, None)
        self.broadcast_rooms()

    def detail(self):
        """联机广场用：所有游戏的房间摘要，含游戏名与成员列表。"""
        with self.lock:
            return self._detail_locked()

    def _detail_locked(self):
        from minigames import GAME_BY_ID
        result = []
        for room in self.rooms.values():
            game = GAME_BY_ID.get(room.kind)
            result.append({
                'code': room.code,
                'kind': room.kind,
                'title': game.title if game else room.kind,
                'accent': game.accent if game else '#7fa9a0',
                'count': room.count,
                'capacity': room.capacity(),
                'started': room.started,
                'finished': room.finished,
                'host': room.host.name if room.host else '',
                'players': [p.name for p in room.players],
            })
        return result

    def summary(self):
        with self.lock:
            return [{'code': r.code, 'kind': r.kind, 'count': r.count,
                     'capacity': r.capacity(), 'started': r.started}
                    for r in self.rooms.values() if not r.started]

    def _loop(self):
        while self.running:
            time.sleep(0.05)
            with self.lock:
                rooms = list(self.rooms.values())
            for room in rooms:
                # 各游戏原有的推进条件保持不变：snake 用 running，其余用 started。
                if room.finished or not (room.started or getattr(room, 'running', False)):
                    continue
                try:
                    room.step_room()
                except Exception:
                    room.finished = True


HUB = Hub()
