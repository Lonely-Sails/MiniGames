# -*- coding: utf-8 -*-
"""你画我猜（仅联机）的服务器权威逻辑。

继承自 BaseGame，实现轮流当画师、猜对者接棒与提示规则。
"""
from __future__ import print_function

import math
import random
import time

from .base import BaseGame

WORDS = (
    '苹果', '雨伞', '自行车', '冰淇淋', '台灯', '风筝', '企鹅', '钢琴',
    '火山', '沙漠', '灯塔', '滑板', '熊猫', '向日葵', '小提琴', '热气球',
    '闹钟', '电风扇', '汉堡', '长颈鹿', '潜水艇', '彩虹', '雪人', '咖啡杯',
    '公交车', '水母', '望远镜', '消防车', '摩天轮'
)

# 画板容量上限：限制单房间内存，也避免整份 state 无限膨胀。
MAX_STROKES = 400
MAX_STROKE_POINTS = 60000


class DrawGuessGame(BaseGame):
    """轮流当画师、猜对者接棒的房间逻辑。"""

    # 创新点：猜对的人也能"接棒"画下一题；猜错全队扣时间；画师可用积分买提示，
    # 提示会把某个字直接写出来，但相应地自己的奖励会减少。
    WORDS = WORDS

    # ---------- BaseGame 钩子 ----------
    def init_game(self):
        self._init_drawguess()

    def start_game(self):
        self.drawguess_start()

    def handle_action(self, player, action, msg):
        if action == 'guess':
            self.drawguess_guess(player, msg.get('text', ''))
        elif action == 'stroke':
            self.drawguess_stroke(player, msg.get('stroke'))
        elif action == 'clear':
            self.drawguess_clear(player)
        elif action == 'undo':
            self.drawguess_undo(player)
        elif action == 'hint':
            self.drawguess_hint(player)

    def leaving(self, player):
        self._end_drawguess(player.name + ' 离开了房间', player.id)

    def step_room(self):
        self.drawguess_tick()

    # ---------- 你画我猜规则 ----------
    def _init_drawguess(self):
        self.dg_round = 0
        self.dg_total = 0
        self.dg_phase = 'idle'
        self.dg_deadline = 0.0
        self.dg_drawer = None
        self.dg_word = ''
        self.dg_mask = ''
        self.dg_strokes = []
        self.dg_points = 0
        self.dg_hints = 0
        self.dg_order = []
        self.dg_answer_time = 0.0
        self.dg_last_words = []

    def drawguess_start(self):
        if self.count < 2:
            return
        with self.lock:
            self._init_drawguess()
            for p in self.players:
                p.score = 0
            self.dg_total = max(4, 2 * self.count)
            self.dg_order = list(self.players)
            random.shuffle(self.dg_order)
            self.started = True
            self.finished = False
            self._dg_next_round()

    def _dg_pick_word(self):
        pool = [w for w in self.WORDS if w not in self.dg_last_words]
        if not pool:
            pool = list(self.WORDS)
            self.dg_last_words = []
        word = random.choice(pool)
        self.dg_last_words.append(word)
        if len(self.dg_last_words) > 6:
            self.dg_last_words.pop(0)
        return word

    def _dg_next_round(self):
        if self.dg_round >= self.dg_total:
            self._end_drawguess('全部题目结束')
            return
        self.dg_round += 1
        self.dg_drawer = self.dg_order[(self.dg_round - 1) % self.count]
        self.dg_word = self._dg_pick_word()
        self.dg_mask = '_' * len(self.dg_word)
        self.dg_strokes = []
        self.dg_points = 0
        self.dg_hints = 0
        for p in self.players:
            p.round_score = 0
            p.hint_used = False
        self.dg_phase = 'draw'
        self.dg_deadline = time.time() + 60
        self._broadcast_drawguess()
        self._send_all({'type': 'chat', 'system': True,
                        'text': '第 %d/%d 题 · 画师：%s（猜对者可接棒下一题）' %
                                (self.dg_round, self.dg_total, self.dg_drawer.name)})

    def _dg_reveal(self, reason=''):
        self.dg_phase = 'reveal'
        self.dg_deadline = time.time() + 5
        message = {'type': 'chat', 'system': True,
                   'text': '答案是「%s」%s' % (self.dg_word, (' · ' + reason) if reason else '')}
        self._send_all(message)
        self._broadcast_drawguess()

    def _end_drawguess(self, reason, leave_id=None):
        self.finished = True
        self.dg_phase = 'idle'
        ranked = sorted(self.players, key=lambda p: p.score, reverse=True)
        winner = ranked[0].name if ranked else '无人'
        scores = dict((p.id, p.score) for p in self.players)
        if leave_id:
            scores[leave_id] = 0
        self._send_all({'type': 'gameover', 'winner': winner, 'reason': reason, 'scores': scores})
        self._broadcast_drawguess()

    def drawguess_state(self, private_to=None, private_id=None):
        drawer = self.dg_drawer
        state = {
            'type': 'state', 'kind': 'drawguess', 'code': self.code,
            'started': self.started, 'finished': self.finished,
            'host': self.host.id if self.host else '',
            'round': self.dg_round, 'totalRounds': self.dg_total,
            'phase': self.dg_phase,
            'remaining': max(0, int(math.ceil(self.dg_deadline - time.time()))),
            'drawer': drawer.id if drawer else '',
            'mask': self.dg_mask, 'hintCount': self.dg_hints,
            'strokes': self.dg_strokes,
            'scores': [{'id': p.id, 'name': p.name, 'score': p.score} for p in self.players],
        }
        if private_to is not None:
            state['me'] = private_to.id
            if drawer is private_to:
                state['word'] = self.dg_word
        elif private_id is not None:
            state['me'] = private_id
        if self.dg_phase == 'reveal':
            state['answer'] = self.dg_word
        return state

    def _broadcast_drawguess(self):
        for p in self.players:
            self._send_player(p, self.drawguess_state(private_to=p))

    def _dg_normalize_stroke(self, raw):
        """把归一化坐标压成整数并限量，防止恶意大包。"""
        if not isinstance(raw, dict):
            return None
        color = raw.get('color', '#333a44')
        if not isinstance(color, str) or len(color) > 20 or not color.startswith('#'):
            color = '#333a44'
        width = raw.get('width', 4)
        try:
            width = max(1, min(24, int(width)))
        except (TypeError, ValueError):
            width = 4
        points = []
        raw_points = raw.get('points') or []
        if not isinstance(raw_points, list) or len(raw_points) > 600:
            return None
        for point in raw_points:
            if not isinstance(point, (list, tuple)) or len(point) != 2:
                continue
            try:
                x = max(0, min(1000, int(point[0])))
                y = max(0, min(1000, int(point[1])))
            except (TypeError, ValueError, OverflowError):
                continue
            if points and points[-1] == [x, y]:
                continue
            points.append([x, y])
        if not points:
            return None
        return {'by': '', 'color': color, 'width': width, 'points': points}

    def drawguess_stroke(self, player, raw):
        with self.lock:
            if not self._dg_can_draw(player) or self.dg_phase != 'draw':
                return
            stroke = self._dg_normalize_stroke(raw)
            if not stroke:
                return
            # 超出容量就拒绝并提示清空，而不是丢弃旧笔迹（否则各端画面会不一致）。
            if (len(self.dg_strokes) >= MAX_STROKES or
                    self.dg_points + len(stroke['points']) > MAX_STROKE_POINTS):
                self._send_player(player, {'type': 'error',
                                           'message': '画板已满，请先点击「清除」。'})
                return
            stroke['by'] = player.id
            self.dg_strokes.append(stroke)
            self.dg_points += len(stroke['points'])
            self._send_all({'type': 'stroke', 'stroke': stroke})

    def drawguess_clear(self, player):
        with self.lock:
            if not self._dg_can_draw(player) or self.dg_phase != 'draw':
                return
            self.dg_strokes = []
            self.dg_points = 0
            self._send_all({'type': 'clear'})

    def drawguess_undo(self, player):
        with self.lock:
            if not self._dg_can_draw(player) or self.dg_phase != 'draw' or not self.dg_strokes:
                return
            removed = self.dg_strokes.pop()
            self.dg_points = max(0, self.dg_points - len(removed['points']))
            self._send_all({'type': 'undo'})

    def drawguess_hint(self, player):
        with self.lock:
            if not self._dg_can_draw(player) or self.dg_phase != 'draw':
                return
            # 提示可"赊账"：先把分数扣成负数，后续猜对得分时自然抵掉。
            player.score -= 2
            player.hint_used = True
            self.dg_hints += 1
            revealed = 0
            mask = list(self.dg_mask)
            for i, ch in enumerate(self.dg_word):
                if ch == '_':
                    continue
                if mask[i] != '_':
                    continue
                if revealed == self.dg_hints - 1:
                    revealed += 1
                    mask[i] = ch
                    break
            self.dg_mask = ''.join(mask)
            self._send_all({'type': 'chat', 'system': True,
                            'text': player.name + ' 买了一个提示（消耗 2 分）'})
            self._broadcast_drawguess()

    def _dg_can_draw(self, player):
        return (self.started and not self.finished and self.dg_phase == 'draw' and
                self.dg_drawer is player)

    def drawguess_guess(self, player, text):
        with self.lock:
            if not self.started or self.finished or self.dg_phase != 'draw':
                return
            if player is self.dg_drawer or not isinstance(text, str):
                return
            text = text.strip()[:20]
            if not text:
                return
            correct = text == self.dg_word
            self._send_all({'type': 'chat', 'name': player.name, 'text': text, 'correct': correct})
            if not correct:
                self.dg_deadline = max(time.time() + 1, self.dg_deadline - 2)
                return
            # 猜对者得 10 分，画师得 6 分；提示消耗已在积分里扣除。
            player.score += 10
            player.round_score = 10
            if self.dg_drawer:
                self.dg_drawer.score += 6
            # 接棒：本轮猜对者在下一轮担任画师（若有多人猜对，用 shift 轮换保证机会均沾）。
            idx = self.dg_order.index(player)
            self.dg_order.insert(0, self.dg_order.pop(idx))
            self._dg_reveal(player.name + ' 猜对了')

    def drawguess_tick(self):
        with self.lock:
            if not self.started or self.finished or self.dg_phase == 'idle':
                return
            if time.time() < self.dg_deadline:
                return
            if self.dg_phase == 'draw':
                self._dg_reveal('时间到')
            else:
                self._dg_next_round()
