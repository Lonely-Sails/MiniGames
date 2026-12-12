# -*- coding: utf-8 -*-
"""游戏模块共享定义：常量、玩家对象、游戏基类与通用工具。

这里的内容原本都位于 rooms.py；拆出后仍由 rooms.py 重新导出，
外部 ``from minigames.rooms import Player, COLORS, SYMBOLS, NAMES`` 保持可用。
"""
from __future__ import print_function

import random
import threading
import time
import uuid

COLORS = ('red', 'yellow', 'blue', 'green')
SYMBOLS = ('skip', 'reverse', 'draw2', 'wild', 'wild4')
NAMES = ('小蓝', '小葵', '小橘', '小星')


def new_code():
    return uuid.uuid4().hex[:6].upper()


def make_deck():
    deck = []
    for color in COLORS:
        deck.append((color, '0'))
        for n in range(1, 10):
            deck.extend([(color, str(n)), (color, str(n))])
        for symbol in ('skip', 'reverse', 'draw2'):
            deck.extend([(color, symbol), (color, symbol)])
    for _ in range(4):
        deck.append(('wild', 'wild'))
        deck.append(('wild', 'wild4'))
    random.shuffle(deck)
    return deck


class Player(object):
    def __init__(self, conn, pid, name):
        self.conn = conn
        self.id = pid
        self.name = name
        self.ready = False
        self.hand = []
        self.alive = True
        self.score = 0
        self.direction = {'x': 0, 'y': 0}
        self.pending = None
        self.body = []
        self.color = ''
        # 你画我猜：本轮猜对得分、提示消耗
        self.round_score = 0
        self.hint_used = False
        # 大鱼吃小鱼：位置、体积、技能与复活
        self.pos = {'x': 0.0, 'y': 0.0}
        self.mass = 20.0
        self.energy = 100.0
        self.shield_until = 0.0
        self.growth_until = 0.0
        self.dash_until = 0.0
        self.respawn_at = 0.0
        self.target = None


class BaseGame(object):
    """所有联机游戏的基类：房间生命周期、玩家管理与消息分发骨架。

    具体游戏（UnoGame / SnakeGame / DrawGuessGame / FishGame）继承本类，
    只需实现 ``init_game`` / ``start_game`` / ``handle_action`` / ``leaving`` /
    ``step_room`` 这几个钩子，不再靠多个 mixin 拼装。
    """

    #: 房间人数上限，具体游戏可覆盖。
    max_players = 8

    def __init__(self, code, kind, host, name):
        self.code = code
        self.kind = kind
        self.host = host
        self.lock = threading.RLock()
        self.players = []
        self.started = False
        self.finished = False
        self.created = time.time()
        self.add(host, name)
        self.host = self.players[0]
        self.init_game()

    # ---------- 子类钩子 ----------
    def init_game(self):
        """创建房间时初始化游戏私有状态。"""
        pass

    def start_game(self):
        """开局：子类负责置 started 并广播初始状态。"""
        self.started = True

    def handle_action(self, player, action, msg):
        """处理本游戏的动作；基类不认识任何动作。"""
        pass

    def leaving(self, player):
        """对局中有人离开：默认判负并结束，具体游戏可覆盖。"""
        self.finished = True
        self._send_all({'type': 'gameover',
                        'reason': player.name + ' 离开了房间',
                        'winner': next((p.name for p in self.players if p is not player), '')})

    def step_room(self):
        """由 HUB 的 ticker 周期性调用；默认无需推进。"""
        pass

    # ---------- 通用房间能力 ----------
    @property
    def count(self):
        return len(self.players)

    def capacity(self):
        return self.max_players

    def add(self, conn, name):
        pid = uuid.uuid4().hex[:8]
        player = Player(conn, pid, name)
        player.color = COLORS[len(self.players) % len(COLORS)]
        self.players.append(player)
        conn.player_id = pid
        conn.room = self
        conn.name = name
        return player

    def player_by_id(self, pid):
        for player in self.players:
            if player.id == pid:
                return player
        return None

    def remove(self, conn):
        with self.lock:
            player = self.player_by_id(conn.player_id)
            if not player:
                return
            if self.started and not self.finished:
                # 对局中离开：判负，游戏结束，避免留下无法继续的残局。
                self.leaving(player)
            self.players.remove(player)
            conn.room = None
            if self.players and player is self.host:
                self.host = self.players[0]
                self._send_all(self.lobby_state())
            elif not self.players:
                from ..rooms import HUB
                HUB.drop(self)

    def _send_all(self, message):
        for player in list(self.players):
            player.conn.send(message)

    def _send_player(self, player, message):
        player.conn.send(message)

    # ---------- 大厅 ----------
    def lobby_state(self):
        return {
            'type': 'lobby', 'code': self.code, 'kind': self.kind,
            'capacity': self.capacity(), 'started': self.started, 'finished': self.finished,
            'host': self.host.id if self.host else '',
            'players': [{'id': p.id, 'name': p.name, 'ready': p.ready, 'score': p.score}
                        for p in self.players],
        }

    def handle_message(self, conn, msg):
        with self.lock:
            player = self.player_by_id(conn.player_id)
            if not player:
                return
            action = msg.get('action')
            if action == 'start':
                if player is not self.host or self.started or self.count < 2:
                    return
                self.started = True
                self.start_game()
                self._send_all(self.lobby_state())
                from ..rooms import HUB
                HUB.broadcast_rooms()
            elif action == 'again':
                if player is not self.host:
                    return
                self.started = False
                self.finished = False
                for p in self.players:
                    p.ready = False
                self._send_all(self.lobby_state())
                from ..rooms import HUB
                HUB.broadcast_rooms()
            elif action == 'ready':
                player.ready = not player.ready
                self._send_all(self.lobby_state())
            else:
                self.handle_action(player, action, msg)
