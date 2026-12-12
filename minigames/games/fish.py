# -*- coding: utf-8 -*-
"""大鱼吃小鱼（单机 + 联机）的服务器权威逻辑。

继承自 BaseGame，实现洋流、冲刺、护盾与复活规则。
"""
from __future__ import print_function

import math
import random
import time

from .base import BaseGame


class FishGame(BaseGame):
    """洋流、冲刺、护盾与复活规则，以及世界状态广播。"""

    # 创新点：洋流会周期性改向推动所有鱼；冲刺消耗体力；护盾可反吃大鱼；
    # 被吃后 3 秒复活，比纯淘汰制更适合轻松局；稀有「缓流」让其他鱼变慢。
    FISH_W = 1600
    FISH_H = 1000
    SLOW_CHANCE = 0.07       # 缓流道具生成概率（稀有）
    SLOW_SECONDS = 5.0       # 缓流持续时间
    SLOW_FACTOR = 0.32       # 其他玩家/中立鱼速度倍率（拾取者不变）

    # ---------- BaseGame 钩子 ----------
    def init_game(self):
        self._init_fish()

    def start_game(self):
        self.fish_start()

    def handle_action(self, player, action, msg):
        if action == 'move':
            self.fish_move(player, msg.get('x'), msg.get('y'))
        elif action == 'dash':
            self.fish_dash(player)

    def leaving(self, player):
        self._end_fish(player.name + ' 离开了房间', player.id)

    def step_room(self):
        self.fish_step()

    # ---------- 大鱼吃小鱼规则 ----------
    def _init_fish(self):
        self.fish_round_end = 0.0
        self.fish_current = {'x': 0.0, 'y': 0.0}
        self.fish_current_target = {'x': 0.0, 'y': 0.0}
        self.fish_change_at = 0.0
        self.fish_last_step = 0.0
        self.fish_neutral = []
        self.fish_powerups = []
        self.fish_next_id = 1
        self.fish_broadcast_at = 0.0
        self.fish_slow_owner = None
        self.fish_slow_until = 0.0

    def _fish_spot(self, margin=60):
        return {'x': float(random.randint(margin, self.FISH_W - margin)),
                'y': float(random.randint(margin, self.FISH_H - margin))}

    def fish_start(self):
        if self.count < 2:
            return
        with self.lock:
            self._init_fish()
            positions = [
                {'x': 240.0, 'y': 200.0}, {'x': 1360.0, 'y': 800.0},
                {'x': 240.0, 'y': 800.0}, {'x': 1360.0, 'y': 200.0},
                {'x': 800.0, 'y': 500.0}, {'x': 800.0, 'y': 200.0},
                {'x': 800.0, 'y': 800.0}, {'x': 400.0, 'y': 500.0},
            ]
            for i, player in enumerate(self.players):
                spot = positions[i % len(positions)]
                player.pos = dict(spot)
                player.mass = 20.0
                player.energy = 100.0
                player.score = 0
                player.shield_until = 0.0
                player.growth_until = 0.0
                player.dash_until = 0.0
                player.respawn_at = 0.0
                player.target = None
            for _ in range(max(22, self.count * 5)):
                self._fish_add_neutral()
            self._fish_separate()
            for _ in range(max(5, self.count)):
                self._fish_add_powerup()
            self._fish_change_current()
            self.fish_current = dict(self.fish_current_target)  # 开局即成型，避免慢慢起步
            self.fish_round_end = time.time() + 150
            self.fish_last_step = time.time()
            self.started = True
            self.finished = False
            self._broadcast_fish()

    def _fish_add_neutral(self):
        spot = self._fish_spot()
        self.fish_neutral.append({
            'id': self.fish_next_id, 'x': spot['x'], 'y': spot['y'],
            'mass': float(random.randint(5, 55)),
            'color': random.choice(('#88a9c1', '#a8bfa9', '#c8a5a0', '#b9a7c1', '#c9bb92')),
        })
        self.fish_next_id += 1

    def _fish_add_powerup(self):
        spot = self._fish_spot()
        if random.random() < self.SLOW_CHANCE:
            kind = 'slow'
        else:
            kind = random.choice(('shield', 'growth'))
        self.fish_powerups.append({
            'id': self.fish_next_id, 'type': kind,
            'x': spot['x'], 'y': spot['y'],
        })
        self.fish_next_id += 1

    def _fish_change_current(self):
        # 只小幅偏转方向，沿最短弧转过去，避免反向造成的大旋转
        cur_ang = math.atan2(self.fish_current['y'], self.fish_current['x'] or 0.0001)
        delta = random.uniform(-0.85, 0.85)  # ±约 49°
        target_ang = cur_ang + delta
        mag = math.sqrt(self.fish_current['x'] ** 2 + self.fish_current['y'] ** 2) or 26.0
        self.fish_current_target = {'x': round(math.cos(target_ang) * mag, 2),
                                    'y': round(math.sin(target_ang) * mag, 2)}
        self.fish_change_at = time.time() + random.randint(14, 26)

    def fish_move(self, player, x, y):
        try:
            x = float(x)
            y = float(y)
        except (TypeError, ValueError):
            return
        # NaN / Infinity 会让状态 JSON 变成非法值，直接忽略。
        if not (math.isfinite(x) and math.isfinite(y)):
            return
        with self.lock:
            if not self.started or self.finished or not player.alive:
                return
            player.target = {'x': max(0, min(self.FISH_W, x)),
                             'y': max(0, min(self.FISH_H, y))}

    def fish_dash(self, player):
        with self.lock:
            if not self.started or self.finished or not player.alive:
                return
            if player.energy >= 30:
                player.energy -= 30
                player.shield_until = max(player.shield_until, time.time() + 0.45)
                player.dash_until = time.time() + 0.5

    def _fish_gain(self, player, amount):
        grew = amount * (2 if player.growth_until > time.time() else 1)
        player.mass = min(200.0, player.mass + grew)
        player.score += 1
        player.energy = min(100.0, player.energy + 4)

    def _fish_radius(self, mass):
        """鱼身碰撞半径（比客户端可视半径略小一点，避免误判）。"""
        return 6.0 + math.sqrt(max(1.0, mass)) * 2.4 * 0.92

    def _fish_separate(self):
        """两两推开中立鱼，保证任何两条鱼都不会视觉重叠。"""
        fs = self.fish_neutral
        for i in range(len(fs)):
            a = fs[i]
            ra = self._fish_radius(a['mass'])
            for j in range(i + 1, len(fs)):
                b = fs[j]
                rb = self._fish_radius(b['mass'])
                min_d = ra + rb
                dx = b['x'] - a['x']
                dy = b['y'] - a['y']
                d2 = dx * dx + dy * dy
                if d2 >= min_d * min_d:
                    continue
                d = math.sqrt(d2)
                if d < 0.001:
                    dx, dy, d = 1.0, 0.0, 1.0
                push = (min_d - d) / d * 0.5
                ox, oy = dx * push, dy * push
                a['x'] -= ox
                a['y'] -= oy
                b['x'] += ox
                b['y'] += oy
                for fish, r in ((a, ra), (b, rb)):
                    fish['x'] = max(r + 2, min(self.FISH_W - r - 2, fish['x']))
                    fish['y'] = max(r + 2, min(self.FISH_H - r - 2, fish['y']))

    def fish_step(self):
        now = time.time()
        with self.lock:
            if not self.started or self.finished or now >= self.fish_round_end:
                return
            dt = min(0.2, now - self.fish_last_step) if self.fish_last_step else 0.1
            self.fish_last_step = now
            if now >= self.fish_change_at:
                self._fish_change_current()
            # 洋流沿最短弧按角速度转向，幅度恒定 → 原地转，不经过零点
            cur_ang = math.atan2(self.fish_current['y'], self.fish_current['x'] or 0.0001)
            tgt_ang = math.atan2(self.fish_current_target['y'], self.fish_current_target['x'] or 0.0001)
            diff = (tgt_ang - cur_ang) % (math.pi * 2)
            if diff > math.pi:
                diff -= math.pi * 2
            step = 0.45 * dt  # 约 2~4 秒完成偏转
            if diff > step:
                diff = step
            if diff < -step:
                diff = -step
            new_ang = cur_ang + diff
            mag = math.sqrt(self.fish_current['x'] ** 2 + self.fish_current['y'] ** 2) or 26.0
            self.fish_current['x'] = math.cos(new_ang) * mag
            self.fish_current['y'] = math.sin(new_ang) * mag
            slow_active = now < self.fish_slow_until
            for player in self.players:
                if not player.alive and now >= player.respawn_at:
                    player.alive = True
                    player.mass = 20.0
                    player.pos = self._fish_spot(150)
                    player.energy = 100.0
                    player.target = None
                    player.shield_until = now + 3.0
                    player.dash_until = 0.0
                if not player.alive:
                    continue
                speed = max(52.0, 145.0 - player.mass * 0.6)
                if player.shield_until > now:
                    speed += 22
                # 缓流：拾取者自身不减速，其他玩家变慢
                factor = 1.0
                if slow_active and player.id != self.fish_slow_owner:
                    factor = self.SLOW_FACTOR
                speed *= factor
                target = player.target
                vx, vy = 0.0, 0.0
                if target:
                    dx, dy = target['x'] - player.pos['x'], target['y'] - player.pos['y']
                    dist = math.sqrt(dx * dx + dy * dy)
                    if dist < 6:
                        player.target = None
                    else:
                        vx, vy = dx / dist * speed, dy / dist * speed
                player.pos['x'] = max(8, min(self.FISH_W - 8, player.pos['x'] + (vx + self.fish_current['x']) * 0.12 * factor))
                player.pos['y'] = max(8, min(self.FISH_H - 8, player.pos['y'] + (vy + self.fish_current['y']) * 0.12 * factor))
                player.energy = min(100.0, player.energy + 0.25)

            # 中立鱼缓慢游动、顺着洋流，并保持彼此不重叠
            nf = self.SLOW_FACTOR if slow_active else 1.0
            for fish in self.fish_neutral:
                fish['x'] += (self.fish_current['x'] * 0.25 + math.sin(now + fish['id']) * 0.6) * nf
                fish['y'] += (self.fish_current['y'] * 0.25 + math.cos(now * 0.7 + fish['id']) * 0.6) * nf
                pad = 8.0 + math.sqrt(max(1.0, fish['mass'])) * 2.2
                fish['x'] = max(pad, min(self.FISH_W - pad, fish['x']))
                fish['y'] = max(pad, min(self.FISH_H - pad, fish['y']))
            self._fish_separate()
            while len(self.fish_neutral) < max(22, self.count * 5):
                self._fish_add_neutral()
            while len(self.fish_powerups) < max(5, self.count):
                self._fish_add_powerup()

            # 碰撞：吃鱼 / 玩家互吃 / 道具
            for player in self.players:
                if not player.alive:
                    continue
                shielded = player.shield_until > now
                for fish in list(self.fish_neutral):
                    if self._fish_dist(player.pos, fish) < max(12.0, player.mass * 0.65):
                        if player.mass > fish['mass'] * 0.85 or shielded:
                            self._fish_gain(player, max(1.5, fish['mass'] * 0.3))
                            self.fish_neutral.remove(fish)
                for power in list(self.fish_powerups):
                    if self._fish_dist(player.pos, power) < 22:
                        if power['type'] == 'shield':
                            player.shield_until = now + 8
                        elif power['type'] == 'slow':
                            self.fish_slow_owner = player.id
                            self.fish_slow_until = now + self.SLOW_SECONDS
                        else:
                            player.growth_until = now + 8
                        self.fish_powerups.remove(power)
                        label = {'shield': '护盾', 'growth': '生长', 'slow': '缓流'}.get(power['type'], '增益')
                        self._send_all({'type': 'chat', 'system': True,
                                        'text': player.name + ' 拾取了' + label})

            for i in range(len(self.players)):
                for j in range(len(self.players)):
                    if i == j:
                        continue
                    a, b = self.players[i], self.players[j]
                    if not a.alive or not b.alive:
                        continue
                    if self._fish_dist(a.pos, b.pos) >= max(14.0, a.mass * 0.7):
                        continue
                    a_shield, b_shield = a.shield_until > now, b.shield_until > now
                    if (a.mass > b.mass * 1.15 and not b_shield) or (a_shield and b.mass > a.mass):
                        self._fish_eat(a, b, now)

            if now - self.fish_broadcast_at >= 0.1:
                self.fish_broadcast_at = now
                self._broadcast_fish()
            if now >= self.fish_round_end:
                self._end_fish('时间到')

    @staticmethod
    def _fish_dist(a, b):
        return math.sqrt((a['x'] - b['x']) ** 2 + (a['y'] - b['y']) ** 2)

    def _fish_eat(self, eater, prey, now):
        self._fish_gain(eater, max(3.0, prey.mass * 0.45))
        prey.alive = False
        prey.respawn_at = now + 3.0
        prey.target = None
        self._send_all({'type': 'chat', 'system': True,
                        'text': eater.name + ' 吃掉了 ' + prey.name})

    def _end_fish(self, reason, leave_id=None):
        self.finished = True
        ranked = sorted(self.players, key=lambda p: (p.score, p.mass), reverse=True)
        winner = ranked[0].name if ranked else '无人'
        scores = dict((p.id, p.score) for p in self.players)
        if leave_id:
            scores[leave_id] = 0
        self._send_all({'type': 'gameover', 'winner': winner, 'reason': reason, 'scores': scores})
        self._broadcast_fish()

    def fish_state(self, private_id=None):
        now = time.time()
        slow_active = now < self.fish_slow_until
        state = {
            'type': 'state', 'kind': 'fish', 'code': self.code,
            'started': self.started, 'finished': self.finished,
            'host': self.host.id if self.host else '',
            'remaining': max(0, int(math.ceil(self.fish_round_end - now))),
            'slow': slow_active,
            'slowOwner': self.fish_slow_owner if slow_active else None,
            'world': {'w': self.FISH_W, 'h': self.FISH_H},
            'current': self.fish_current,
            'players': [{
                'id': p.id, 'name': p.name, 'color': p.color,
                'x': round(p.pos['x'], 1), 'y': round(p.pos['y'], 1),
                'mass': round(p.mass, 1), 'score': p.score,
                'shield': p.shield_until > now,
                'growth': p.growth_until > now,
                'dash': p.dash_until > now,
                'slow': slow_active and p.id == self.fish_slow_owner,
                'slowRemaining': max(0, int(math.ceil(self.fish_slow_until - now)))
                                 if (slow_active and p.id == self.fish_slow_owner) else 0,
                'energy': int(p.energy), 'alive': p.alive,
                'respawnIn': max(0, int(math.ceil(p.respawn_at - now))) if not p.alive else 0,
            } for p in self.players],
            'fish': self.fish_neutral,
            'powerups': self.fish_powerups,
        }
        if private_id is not None:
            state['me'] = private_id
        return state

    def _broadcast_fish(self):
        for p in self.players:
            self._send_player(p, self.fish_state(private_id=p.id))
