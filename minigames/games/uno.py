# -*- coding: utf-8 -*-
"""UNO 纸牌的服务器权威逻辑。

继承自 BaseGame，实现 UNO 的发牌/出牌/跳过/反转/+2/wild/+4 规则。
外部方法与协议字段保持原样；该游戏没有 ticker 驱动的推进，故不实现 tick。

通用规则（与单机一致）：
- 匹配颜色 / 数字 / 符号即可出牌；万能牌可随时出并指定颜色。
- +2 / +4 可以叠加：被罚的玩家若能出 +2 / +4，就继续累加罚张并顺延给下家；
  只有出不了罚牌时才按累计张数摸牌，摸完照常出牌（不跳过回合）。
- 只有手里没有可出的牌时才必须摸牌；摸到能出的可以立刻打出。
- 打到剩最后一张牌要喊 UNO，忘记喊则强制摸一张。
"""
from __future__ import print_function

import random

from .base import COLORS, SYMBOLS, BaseGame, make_deck


def _card_points(card):
    symbol = card[1]
    if symbol in ('skip', 'reverse', 'draw2'):
        return 20
    if symbol in ('wild', 'wild4'):
        return 50
    return int(symbol)


class UnoGame(BaseGame):
    """UNO 规则与状态广播。所有公开方法供房间与测试直接调用。"""

    max_players = 4

    # ---------- BaseGame 钩子 ----------
    def init_game(self):
        self._init_uno()

    def start_game(self):
        self.uno_start()

    def handle_action(self, player, action, msg):
        if action == 'play':
            card = msg.get('card')
            # 客户端数据不可信：结构不对时只回错误，不能让异常终止连接。
            if (not isinstance(card, (list, tuple)) or len(card) != 2
                    or not all(isinstance(part, str) for part in card)):
                self._send_player(player, {'type': 'error', 'message': '出牌数据无效'})
                return
            self.uno_play(player, (card[0], card[1]), msg.get('color'))
        elif action == 'draw':
            self.uno_pass(player)
        elif action == 'uno':
            self.uno_call_uno(player)

    # ---------- UNO 规则 ----------
    def _init_uno(self):
        self.deck = []
        self.discard = []
        self.current = 0
        self.direction = -1
        self.active_color = ''
        self.pending_draw = 0
        self.said_uno = []

    def uno_start(self):
        if self.count < 2:
            return
        with self.lock:
            self._init_uno()
            self.deck = make_deck()
            self.said_uno = [False for _ in self.players]
            for player in self.players:
                player.hand = [self.deck.pop() for _ in range(7)]
                player.ready = True
            first = self.deck.pop()
            while first[1] in SYMBOLS:
                self.deck.insert(0, first)
                first = self.deck.pop()
            self.discard = [first]
            self.active_color = first[0]
            self.current = 0
            self.direction = -1
            self.started = True
            self.finished = False
            self._broadcast_uno()

    def uno_can_play(self, card):
        color, symbol = card
        if self.pending_draw:
            # 罚牌叠加中：只有 +2 / +4 能接上，普通牌和万能牌都不行。
            return symbol in ('draw2', 'wild4')
        if self.active_color == 'wild':
            return symbol in SYMBOLS or color == self.active_color
        # 无罚牌积压时：万能牌随时可出；+2/+4 只按颜色或符号匹配出牌。
        if symbol in ('wild', 'wild4'):
            return True
        return color == self.active_color or (self.discard and symbol == self.discard[-1][1])

    def uno_legal(self, player):
        return [card for card in player.hand if self.uno_can_play(card)]

    def uno_must_draw(self, player):
        """被罚且手里没有能叠加的罚牌时，才必须按累计数摸牌。"""
        return bool(self.pending_draw) and not self.uno_legal(player)

    def uno_state(self, private_to=None):
        hands = {}
        counts = []
        for i, player in enumerate(self.players):
            counts.append({'id': player.id, 'name': player.name, 'count': len(player.hand),
                           'active': i == self.current})
            if private_to is None or player is private_to:
                hands[player.id] = list(player.hand)
        state = {
            'type': 'state', 'kind': 'uno', 'code': self.code,
            'started': self.started, 'finished': self.finished,
            'players': counts, 'current': self.players[self.current].id if self.players else '',
            'direction': self.direction, 'active_color': self.active_color,
            'top': self.discard[-1] if self.discard else None,
            'deck_count': len(self.deck), 'pending_draw': self.pending_draw,
            'host': self.host.id if self.host else '',
        }
        if private_to is not None:
            state['hand'] = hands.get(private_to.id, [])
            state['current_player_id'] = private_to.id
            idx = 0
            for i, player in enumerate(self.players):
                if player is private_to:
                    idx = i
                    break
            state['my_count'] = len(private_to.hand)
            state['said_uno'] = bool(self.said_uno[idx]) if idx < len(self.said_uno) else False
            state['must_draw'] = (self.uno_must_draw(private_to)
                                  if self.current == idx else False)
            # 被罚但能叠加：提示玩家用罚牌顺延，而不是摸牌。
            state['pending_can_stack'] = (bool(self.pending_draw)
                                          and self.current == idx
                                          and not state['must_draw'])
        else:
            state['hands'] = hands
        return state

    def uno_advance(self, steps=1):
        self.current = (self.current + steps * self.direction) % self.count

    def uno_draw(self, player, count):
        drawn = []
        for _ in range(count):
            if not self.deck:
                self.deck = self.discard[:-1]
                random.shuffle(self.deck)
                if not self.deck:
                    break
            drawn.append(self.deck.pop())
        player.hand.extend(drawn)
        return drawn

    def _uno_announce(self, text):
        """把动作提示写进状态广播：用已有 state 消息承载，不新增协议类型。"""
        self.last_notice = text

    def uno_play(self, player, card, chosen_color=None):
        with self.lock:
            if not self.started or self.finished:
                return
            if self.players[self.current] is not player:
                return
            if card not in player.hand or not self.uno_can_play(card):
                # 轻量状态反馈：不新增/改动协议字段，沿用已有的 error 消息类型。
                self._send_player(player, {'type': 'error',
                                           'message': '这张牌现在不能出，已忽略。'})
                return
            idx = self.players.index(player)
            color, symbol = card
            player.hand.remove(card)
            if symbol in ('wild', 'wild4'):
                self.active_color = chosen_color if chosen_color in COLORS else random.choice(COLORS)
            else:
                self.active_color = color
            self.discard.append(card)

            if symbol in ('draw2', 'wild4'):
                # 罚牌叠加：普通出牌会清掉积压，只有罚牌可以继续累加。
                self.pending_draw += 2 if symbol == 'draw2' else 4
            else:
                self.pending_draw = 0

            if symbol == 'skip':
                self.uno_advance(2)
            elif symbol == 'reverse':
                self.direction *= -1
                self.uno_advance(self.direction)
            elif symbol == 'draw2':
                self.uno_advance()
                self._uno_announce(player.name + ' 打出 +2，罚牌累计 ' +
                                   str(self.pending_draw) + ' 张，' +
                                   self.players[self.current].name + ' 可叠加或摸牌。')
                # 叠加中不预先摸牌：轮到的玩家若能出罚牌就顺延，否则在 uno_pass 按累计数摸牌。
            elif symbol == 'wild4':
                self.uno_advance()
                self._uno_announce(player.name + ' 打出 +4，罚牌累计 ' +
                                   str(self.pending_draw) + ' 张，' +
                                   self.players[self.current].name + ' 可叠加或摸牌。')
                # 叠加中不预先摸牌：轮到的玩家按 uno_pass 规则决定摸牌或继续叠加。
            else:
                self.uno_advance(1)

            # 剩一张牌必须喊 UNO；没喊则强制摸一张。
            if len(player.hand) == 1 and not self.said_uno[idx]:
                self.uno_draw(player, 1)
                self._uno_announce(player.name + ' 忘了喊 UNO，强制摸 1 张。')
            if len(player.hand) > 1:
                self.said_uno[idx] = False

            if not player.hand:
                self.finished = True
                for p in self.players:
                    if p is not player:
                        p.score += sum(_card_points(c) for c in p.hand)
                player.score += 1
                self._send_all({'type': 'gameover', 'winner': player.name,
                                'score': player.score,
                                'scores': dict((p.id, p.score) for p in self.players)})
            self._broadcast_uno()

    def uno_call_uno(self, player):
        """玩家主动喊 UNO：轮到自己且手里只剩两张（即这一手打完就剩一张）时有效。"""
        with self.lock:
            if not self.started or self.finished:
                return
            idx = -1
            for i, p in enumerate(self.players):
                if p is player:
                    idx = i
                    break
            if idx < 0 or self.players[self.current] is not player or len(player.hand) != 2:
                return
            self.said_uno[idx] = True
            self._uno_announce(player.name + ' 喊了 UNO！')
            self._broadcast_uno()

    def uno_pass(self, player):
        """摸牌：没有可出的牌（或无法叠加罚牌）时才允许，摸完结束回合。

        被 +2/+4 罚牌叠加时，若手里没有能继续叠加的罚牌，必须一次摸完累计张数；
        摸到能出的牌不会自动打，交给玩家自己决定（服务端权威，等下一次 play）。
        """
        with self.lock:
            if not self.started or self.finished or self.players[self.current] is not player:
                return
            penalty = self.pending_draw
            if self.uno_legal(player):
                self._send_player(player, {'type': 'error',
                                           'message': '你还有能出的牌，先出牌再摸。'})
                return
            drawn = self.uno_draw(player, max(1, penalty))
            self.pending_draw = 0
            self.said_uno[self.players.index(player)] = False
            if penalty:
                self._uno_announce(player.name + ' 无法叠加，摸了 ' + str(len(drawn)) +
                                   ' 张罚牌，照常出牌。')
            else:
                self._uno_announce(player.name + ' 摸了一张牌，回合结束。')
            self.uno_advance()
            self._broadcast_uno()

    def _broadcast_uno(self):
        notice = getattr(self, 'last_notice', '')
        for player in self.players:
            state = self.uno_state(private_to=player)
            if notice:
                state['notice'] = notice
            self._send_player(player, state)
        self.last_notice = ''
