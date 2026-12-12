# -*- coding: utf-8 -*-
"""贪吃蛇的服务器权威逻辑。

继承自 BaseGame，实现 16×16 网格、食物、转向与判负规则。
"""
from __future__ import print_function

import random
import time

from .base import BaseGame


class SnakeGame(BaseGame):
    """16×16 网格的贪吃蛇规则与状态广播。"""

    # 与单机版保持一致的 16×16 棋盘
    ARENA = 16

    # ---------- BaseGame 钩子 ----------
    def init_game(self):
        self._init_snake()

    def start_game(self):
        self.snake_start()

    def handle_action(self, player, action, msg):
        if action == 'turn':
            direction = msg.get('direction')
            if isinstance(direction, dict):
                self.snake_turn(player, direction)

    def step_room(self):
        if self.running and not self.finished:
            if time.time() - self.last_step >= self.interval:
                self.last_step = time.time()
                self.snake_step()

    # ---------- 贪吃蛇规则 ----------
    def _init_snake(self):
        self.tick = 0
        self.last_step = time.time()
        self.running = False
        self.food = []
        self.winner = None
        self.interval = 0.18

    def snake_start(self):
        if self.count < 2:
            return
        with self.lock:
            self._init_snake()
            for player in self.players:
                self._spawn(player)
            while len(self.food) < max(3, self.count):
                spot = {'x': random.randint(0, self.ARENA - 1), 'y': random.randint(0, self.ARENA - 1)}
                if all(spot != part for p in self.players for part in p.body) and spot not in self.food:
                    self.food.append(spot)
            self.running = True
            self.last_step = time.time()
            self._broadcast_snake()

    def _spawn(self, player):
        idx = self.players.index(player)
        slots = [(3, 4), (12, 4), (3, 11), (12, 11), (7, 4), (7, 11), (3, 7), (12, 7)]
        x, y = slots[idx % len(slots)]
        player.body = [{'x': x, 'y': y}, {'x': x - 1, 'y': y}, {'x': x - 2, 'y': y}]
        player.direction = {'x': 1, 'y': 0}
        player.pending = None
        player.alive = True

    def snake_turn(self, player, direction):
        x, y = direction.get('x', 0), direction.get('y', 0)
        if (x, y) in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            with self.lock:
                player.pending = {'x': x, 'y': y}

    def snake_step(self):
        with self.lock:
            if not self.running or self.finished:
                return
            while len(self.food) < max(3, self.count):
                spot = {'x': random.randint(0, self.ARENA - 1), 'y': random.randint(0, self.ARENA - 1)}
                if all(spot != part for p in self.players for part in p.body) and spot not in self.food:
                    self.food.append(spot)
            alive_count = 0
            for player in self.players:
                if not player.alive:
                    continue
                if player.pending:
                    # 禁止 180 度掉头
                    if not (player.pending['x'] == -player.direction['x'] and
                            player.pending['y'] == -player.direction['y']):
                        player.direction = player.pending
                    player.pending = None
                head = {'x': player.body[0]['x'] + player.direction['x'],
                        'y': player.body[0]['y'] + player.direction['y']}
                hit = (head['x'] < 0 or head['x'] >= self.ARENA or
                       head['y'] < 0 or head['y'] >= self.ARENA)
                hit = hit or any(part == head for p in self.players for part in p.body)
                if hit:
                    player.alive = False
                    continue
                player.body.insert(0, head)
                ate = head in self.food
                if ate:
                    self.food.remove(head)
                    player.score += 1
                else:
                    player.body.pop()
                alive_count += 1
            self.tick += 1
            if alive_count <= 1:
                self.running = False
                self.finished = True
                survivors = [p for p in self.players if p.alive]
                self.winner = survivors[0].name if survivors else '无人'
                self._send_all({'type': 'gameover', 'winner': self.winner, 'reason': '决出胜负'})
            self._broadcast_snake()

    def snake_state(self, private_to=None):
        state = {
            'type': 'state', 'kind': 'snake', 'code': self.code,
            'started': self.started, 'finished': self.finished, 'running': self.running,
            'tick': self.tick, 'food': self.food,
            'players': [{'id': p.id, 'name': p.name, 'color': p.color, 'score': p.score,
                         'alive': p.alive, 'direction': p.direction, 'body': p.body}
                        for p in self.players],
            'host': self.host.id if self.host else '',
        }
        if private_to is not None:
            state['me'] = private_to.id
        return state

    def _broadcast_snake(self):
        for player in self.players:
            self._send_player(player, self.snake_state(private_to=player))
