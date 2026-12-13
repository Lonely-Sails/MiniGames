/* UNO 纸牌 · 单机对战 + 联机对战
   通用规则：匹配颜色/数字/符号；+2/+4 可叠加：被罚者能出 +2/+4 就顺延并累加，
   否则按累计张数摸牌（摸完照常出牌）；只有出不了牌才摸牌；
   打到剩一张牌要喊 UNO，忘记喊强制摸一张。电脑启发式出牌，无外部依赖。 */
(function () {
  'use strict';

  var COLORS = ['red', 'yellow', 'blue', 'green'];
  var COLOR_NAMES = { red: '红色', yellow: '黄色', blue: '蓝色', green: '绿色' };
  var SYMBOLS = { skip: '⊘', reverse: '⇄', draw2: '+2', wild: '✦', wild4: '+4' };
  var BOT_NAMES = ['小蓝', '小葵', '小橘'];
  var BOT_STEP = 900;          // 电脑每步之间的停顿，给玩家看清摸牌/出牌

  var state = null;
  var $ = function (id) { return document.getElementById(id); };
  var botTurnTimer = null;     // 当前回合的定时器（重开/换模式时取消）
  var timerGen = 0;            // 定时器代际：旧代回调直接丢弃，彻底消除竞态卡死
  var handSignature = '';      // 手牌没变时不重建 DOM，避免选牌动画抽搐
  var discardSignature = '';   // 顶牌没变时不重建 DOM
  var localStarted = false;    // 单机牌局是否已由「开始游戏」启动
  var drawNotice = '';         // 摸牌提示，显示在状态栏，随下一次状态更新保留

  var SAVE_KEY = 'minigames.uno.local.v1';

  function saveLocal() {
    try {
      if (state.finished) localStorage.removeItem(SAVE_KEY);
      else localStorage.setItem(SAVE_KEY, JSON.stringify({ game: state, notice: drawNotice }));
    } catch (err) { /* 禁用本地存储时仍可正常玩牌 */ }
  }

  function restoreLocal() {
    var saved;
    try {
      saved = JSON.parse(localStorage.getItem(SAVE_KEY));
      if (!saved) return false;
      var game = saved.game;
      var keys = buildDeck().map(cardKey);
      function validPile(cards) {
        return Array.isArray(cards) && cards.every(function (card) {
          return typeof card.color === 'string' && typeof card.value === 'string' &&
            keys.indexOf(cardKey(card)) !== -1;
        });
      }
      if (game.finished || !validPile(game.deck) || !validPile(game.discard) || !game.discard.length ||
          !Array.isArray(game.players) || game.players.length !== 4 ||
          !game.players.every(function (player, i) {
            return player.name === (i ? BOT_NAMES[i - 1] : '你') && validPile(player.hand) && player.hand.length;
          }) || [0, 1, 2, 3].indexOf(game.turn) < 0 || COLORS.indexOf(game.currentColor) < 0 ||
          [1, -1].indexOf(game.direction) < 0 || typeof game.wins !== 'number' ||
          typeof game.round !== 'number' || typeof game.pendingDraw !== 'number' ||
          (game.unoGrace && !game.players[game.unoGrace.index]) ||
          (game.pendingWild !== null && game.players[0].hand[game.pendingWild].color !== 'wild')) return false;
    } catch (err) { return false; }
    state = saved.game;
    state.frozen = false;
    drawNotice = saved.notice || '';
    localStarted = true;
    dismissGate();
    render();
    if (state.unoGrace) scheduleUnoPenalty(state.unoGrace);
    if (state.pendingWild !== null) $('color-overlay').hidden = false;
    resumeTurn();
    return true;
  }

  function resumeTurn() {
    if (!state || state.finished) return;
    if (state.turn !== 0) scheduleBotTurn(BOT_STEP);
    else if (state.passAt) schedulePass();
  }

  // 规则遮罩是否仍在显示。可见时忽略一切游戏输入。
  function gateVisible() {
    var gate = $('start-gate');
    return !!gate && gate.hidden !== true;
  }

  function startLocal() {
    if (localStarted) return;
    localStarted = true;
    newRound(false);
  }

  function beginFromGate() {
    var gate = $('start-gate');
    if (gate) gate.hidden = true;
    startLocal();
  }

  function dismissGate() {
    var gate = $('start-gate');
    if (gate) gate.hidden = true;
  }

  function makeCard(color, value) { return { color: color, value: value }; }

  function buildDeck() {
    var deck = [];
    COLORS.forEach(function (color) {
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].forEach(function (n) {
        deck.push(makeCard(color, String(n)));
        if (n !== 0) deck.push(makeCard(color, String(n)));
      });
      ['skip', 'reverse', 'draw2'].forEach(function (symbol) {
        deck.push(makeCard(color, symbol));
        deck.push(makeCard(color, symbol));
      });
    });
    for (var i = 0; i < 4; i++) {
      deck.push(makeCard('wild', 'wild'));
      deck.push(makeCard('wild', 'wild4'));
    }
    return deck;
  }

  function shuffle(list) {
    for (var i = list.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = list[i]; list[i] = list[j]; list[j] = tmp;
    }
    return list;
  }

  function cardKey(card) { return card.color + ':' + card.value; }

  function indexOfCard(hand, card) {
    var key = cardKey(card);
    for (var i = 0; i < hand.length; i++) {
      if (cardKey(hand[i]) === key) return i;
    }
    return -1;
  }

  function canPlay(card, top) {
    if (!card || !top) return false;
    if (state && state.pendingDraw > 0) {
      // 罚牌叠加中：只有 +2 / +4 能接上，普通牌和万能牌都不行。
      return card.value === 'draw2' || card.value === 'wild4';
    }
    if (card.color === 'wild') return true;
    // 万能牌之后只认当选颜色（currentColor），不是 top.color === 'wild'。
    var activeColor = top.color === 'wild' && state ? state.currentColor : top.color;
    if (card.color === activeColor) return true;
    if (top.color === 'wild') return false;
    return card.value === top.value;
  }

  function hasPlayable(player, top) {
    for (var i = 0; i < player.hand.length; i++) {
      if (canPlay(player.hand[i], top)) return true;
    }
    return false;
  }

  /* ---------- DOM 渲染 ---------- */
  function cardElement(card, playable) {
    var el = document.createElement('div');
    var wild = card.color === 'wild';
    el.className = 'card ' + card.color + (playable ? ' playable' : '');
    el.dataset.key = cardKey(card);
    el.setAttribute('aria-label', wild ? '万能牌 ' + card.value : COLOR_NAMES[card.color] + ' ' + card.value);
    var text = SYMBOLS[card.value] || card.value;
    el.innerHTML =
      '<div class="card-face"></div>' +
      '<span class="corner">' + text + '</span>' +
      '<span class="value' + (text.length > 1 ? ' pair' : '') + '">' + text + '</span>' +
      '<span class="corner bottom">' + text + '</span>';
    return el;
  }

  function renderHand(top) {
    var hand = $('hand');
    var cards = state.players[0].hand;
    var signature = cards.map(cardKey).join('|') + '/' + (state.turn === 0 && !state.finished ? '1' : '0');
    if (signature === handSignature && hand.children.length === cards.length) {
      for (var i = 0; i < hand.children.length; i++) {
        var el = hand.children[i];
        var playable = !state.finished && state.turn === 0 && canPlay(cards[i], top);
        if (el.classList.contains('playable') !== playable) {
          if (playable) { el.classList.add('playable'); el.tabIndex = 0; }
          else { el.classList.remove('playable'); el.tabIndex = -1; }
        }
      }
      return;
    }
    handSignature = signature;
    hand.innerHTML = '';
    cards.forEach(function (card) {
      var el = cardElement(card, !state.finished && state.turn === 0 && canPlay(card, top));
      if (el.classList.contains('playable')) {
        el.tabIndex = 0;
        el.addEventListener('click', function () { playHuman(card); });
        el.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); playHuman(card); }
        });
      } else {
        el.tabIndex = -1;
      }
      hand.appendChild(el);
    });
  }

  function render() {
    saveLocal();
    $('round-num').textContent = state.round;
    $('wins-num').textContent = state.wins;
    var top = state.discard[state.discard.length - 1];
    if (!top) return;

    var discard = $('discard');
    var dSig = cardKey(top) + '/' + state.currentColor;
    if (dSig !== discardSignature) {
      discardSignature = dSig;
      discard.className = 'card discard ' + top.color + (state.currentColor !== top.color ? ' wild-active' : '');
      discard.innerHTML = cardElement(top, false).innerHTML;
    }

    var deck = $('deck');
    deck.className = 'card face-down' + (state.deck.length ? '' : ' deck-empty');
    deck.disabled = true;

    var opponents = $('opponents');
    opponents.innerHTML = '';
    state.players.forEach(function (player, index) {
      if (index === 0) return;
      var box = document.createElement('div');
      box.className = 'opponent' + (state.turn === index && !state.finished ? ' active' : '');
      var minis = '';
      var shown = Math.min(player.hand.length, 7);
      for (var i = 0; i < shown; i++) minis += '<span class="mini-card-back"></span>';
      box.innerHTML =
        '<span class="bot-name">' + player.name + '</span>' +
        '<span class="mini-hand">' + minis + '</span>' +
        '<span class="bot-count">' + player.hand.length + ' 张</span>' +
        (player.saidUno ? '<span class="uno-flag">UNO!</span>' : '');
      opponents.appendChild(box);
    });

    renderHand(top);
    $('my-count').textContent = '(' + state.players[0].hand.length + ')';

    var bar = $('status-bar');
    var status = $('status');
    var currentName = state.turn === 0 ? '你' : state.players[state.turn].name;
    $('turn-name-text').textContent = state.finished ? '本局结束' : currentName;
    $('turn-direction').textContent = state.direction === -1 ? '↺ 逆时针' : '↻ 顺时针';
    $('turn-color-name').textContent = COLOR_NAMES[state.currentColor] || '—';
    $('color-chip').className = 'color-chip ' + state.currentColor;
    bar.classList.toggle('my-turn', state.turn === 0 && !state.finished);

    var myCount = state.players[0].hand.length;
    var inGrace = state.unoGrace && state.unoGrace.index === 0;
    var canCallUno = !state.finished && !state.players[0].saidUno &&
      (inGrace && myCount === 1 || state.turn === 0 && myCount === 2);
    $('uno-btn').hidden = !canCallUno;
    $('my-uno-flag').hidden = !state.players[0].saidUno;

    if (state.finished) {
      status.textContent = state.message;
      $('deck-btn').hidden = true;
      $('pass-btn').hidden = true;
    } else if (state.turn === 0) {
      var playable = hasPlayable(state.players[0], top);
      if (state.pendingDraw > 0 && playable) {
        status.textContent = drawNotice || ('罚牌累计 ' + state.pendingDraw +
          '  张，请出 +2 或 +4 叠加顺延。');
      } else {
        status.textContent = drawNotice || (!playable
          ? (state.pendingDraw > 0
            ? '没有能叠加的罚牌，点「摸牌」抽 ' + state.pendingDraw + ' 张。'
            : '没有能出的牌，点「摸牌」抽一张。')
          : '轮到你了，点手牌出牌；只剩一张时记得喊 UNO。');
      }
      $('deck-btn').hidden = playable; // 有牌可出时不允许摸牌（叠加中有罚牌则必须能叠加）
      $('pass-btn').hidden = true; // 不需要过牌按钮：出不了就必须摸
    } else {
      status.textContent = drawNotice || (currentName + ' 正在思考…');
      $('deck-btn').hidden = true;
      $('pass-btn').hidden = true;
    }
  }

  /* 统一调度电脑出牌：代际计数保证重开/模式切换后旧回调永不触发。 */
  function scheduleBotTurn(delay, message) {
    if (botTurnTimer !== null) clearTimeout(botTurnTimer);
    var gen = ++timerGen;
    if (message) setStatus(message);
    botTurnTimer = setTimeout(function () {
      botTurnTimer = null;
      if (gen !== timerGen) return;      // 旧代回调，丢弃
      botTurn();
    }, delay);
  }

  function setStatus(text) { $('status').textContent = text; }

  /* ---------- 游戏逻辑 ---------- */
  function drawFromDeck(player, count) {
    var drawn = 0;
    for (var i = 0; i < count; i++) {
      if (!state.deck.length) {
        if (state.discard.length <= 1) break;
        var top = state.discard.pop();
        state.deck = shuffle(state.discard.slice());
        state.discard = [top];
        if (!state.deck.length) break;
      }
      player.hand.push(state.deck.pop());
      drawn++;
    }
    return drawn;
  }

  function newRound(keepWins) {
    if (botTurnTimer !== null) { clearTimeout(botTurnTimer); botTurnTimer = null; }
    timerGen++;                         // 让所有在途回调失效
    drawNotice = '';
    handSignature = '';
    discardSignature = '';
    var prevRound = state ? state.round : 0;
    var prevWins = state ? state.wins : 0;
    state = {
      deck: shuffle(buildDeck()),
      discard: [],
      players: [
        { name: '你', hand: [], saidUno: false },
        { name: BOT_NAMES[0], hand: [], saidUno: false },
        { name: BOT_NAMES[1], hand: [], saidUno: false },
        { name: BOT_NAMES[2], hand: [], saidUno: false }
      ],
      turn: 0, direction: -1, currentColor: null, pendingDraw: 0,
      drew: false, finished: false, frozen: false, pendingWild: null,
      round: keepWins ? prevRound + 1 : 1,
      wins: keepWins ? prevWins : 0,
      message: ''
    };
    state.players.forEach(function (p) { drawFromDeck(p, 7); });
    var first;
    do { first = state.deck.pop(); } while (first && first.color === 'wild' && state.deck.length);
    state.discard.push(first);
    state.currentColor = first.color;
    state.turn = 1;
    render();
    scheduleBotTurn(1200);
  }

  function advance(steps) {
    state.turn = (state.turn + state.direction * steps + state.players.length * 4) % state.players.length;
  }

  function applyCard(card, playerIndex, chosenColor) {
    var value = card.value;
    if (card.color === 'wild') {
      var color = chosenColor || chooseColorFor(playerIndex);
      if (!color) return false;
      state.currentColor = color;
      if (value === 'wild4') {
        state.pendingDraw += 4;
        var next = (playerIndex + state.direction + state.players.length) % state.players.length;
        drawNotice = state.players[next].name + ' 面对累计 ' + state.pendingDraw +
          ' 张罚牌（+4），可叠加或摸牌。';
        // 叠加中不预先摸牌，下家按 uno_pass 规则决定叠加或摸牌。
        advance(1);
      } else {
        state.pendingDraw = 0;
        advance(1);
      }
      return true;
    }
    state.currentColor = card.color;
    if (value === 'skip') {
      state.pendingDraw = 0;
      advance(2);
    } else if (value === 'reverse') {
      state.pendingDraw = 0;
      state.direction *= -1;
      advance(1);
    } else if (value === 'draw2') {
      state.pendingDraw += 2;
      var victim = (playerIndex + state.direction + state.players.length) % state.players.length;
      drawNotice = state.players[victim].name + ' 面对累计 ' + state.pendingDraw +
        ' 张罚牌（+2），可叠加或摸牌。';
      // 罚牌叠加：只有罚牌可以继续累加，否则下家在回合中按累计摸牌。
      advance(1);
    } else {
      state.pendingDraw = 0;
      advance(1);
    }
    return true;
  }

  function chooseColorFor(playerIndex) {
    var counts = { red: 0, yellow: 0, blue: 0, green: 0 };
    var player = state.players[playerIndex];
    if (player) {
      player.hand.forEach(function (c) {
        if (c && c.color !== 'wild') counts[c.color]++;
      });
    }
    return COLORS.reduce(function (best, color) {
      return counts[color] > counts[best] ? color : best;
    }, 'red');
  }

  function finishRound(player, playerIndex) {
    state.finished = true;
    state.message = playerIndexName(player) + ' 出完了手牌，本局结束！';
    if (player === state.players[0]) state.wins++;
    render();
    showInfo('本局结束', state.message + '<br><br>胜场累计：<strong>' + state.wins + '</strong> 局。',
      '再来一局', newRound.bind(null, true));
  }

  function scheduleUnoPenalty(grace) {
    setTimeout(function () {
      if (state.finished || state.unoGrace !== grace) return;
      applyUnoPenalty(state.players[grace.index]);
    }, Math.max(0, grace.expiresAt - Date.now()));
  }

  function applyUnoPenalty(player) {
    state.unoGrace = null;
    if (player.saidUno || player.hand.length !== 1) { saveLocal(); return; }
    var got = drawFromDeck(player, 1);
    drawNotice = playerIndexName(player) + ' 忘了喊 UNO，强制摸了 ' + got + ' 张牌。';
    setStatus(drawNotice);
    render();
  }

  function discardCard(player, index, card, chosenColor) {
    var playerIndex = state.players.indexOf(player);
    if (playerIndex < 0 || state.finished || player.hand[index] !== card) return false;
    player.hand.splice(index, 1);
    state.discard.push(card);
    state.drew = false;
    state.passAt = null;
    // 剩一张要喊 UNO：给 2 秒宽限，超时或忘记则强制摸一张。
    if (player.hand.length === 1 && !player.saidUno) {
      state.unoGrace = { index: playerIndex, expiresAt: Date.now() + 2000 };
      scheduleUnoPenalty(state.unoGrace);
      if (playerIndex === 0) {
        drawNotice = '只剩一张！点「喊 UNO」申报，否则 2 秒后强制摸牌。';
        setStatus(drawNotice);
      }
    }
    if (player.hand.length > 1) player.saidUno = false;
    if (player.hand.length === 0) {
      finishRound(player, playerIndex);
      return true;
    }
    applyCard(card, playerIndex, chosenColor);
    return true;
  }

  function playerIndexName(player) { return player === state.players[0] ? '你' : player.name; }

  function playHuman(card) {
    if (gateVisible()) return;
    if (state.finished || state.turn !== 0 || state.frozen) return;
    var top = state.discard[state.discard.length - 1];
    if (!canPlay(card, top)) return;
    var index = indexOfCard(state.players[0].hand, card);
    if (index < 0) return;
    if (card.color === 'wild') {
      state.pendingWild = index;
      saveLocal();
      $('color-overlay').dataset.onlineCard = '';
      $('color-overlay').hidden = false;
      return;
    }
    drawNotice = '';
    state.frozen = true;
    discardCard(state.players[0], index, card);
    state.frozen = false;
    if (!state.finished) {
      render();
      scheduleBotTurn(BOT_STEP);
    }
  }

  function humanDraw() {
    if (gateVisible()) return;
    if (!state || state.finished || state.turn !== 0 || state.drew) return;
    var top = state.discard[state.discard.length - 1];
    if (hasPlayable(state.players[0], top)) {
      setStatus('你还有能出的牌，先出牌；只有出不了才能摸牌。');
      return;
    }
    var penalty = state.pendingDraw;
    var got = drawFromDeck(state.players[0], penalty > 0 ? penalty : 1);
    state.drew = true;
    state.pendingDraw = 0;
    var drawn = state.players[0].hand[state.players[0].hand.length - 1];
    var playable = got && canPlay(drawn, top);
    drawNotice = '你摸了 ' + got + ' 张牌。' + (penalty
      ? '这是累计罚牌，摸完照常出牌。' : (playable
      ? '这张能出，点手牌打出。' : '仍然出不了，回合即将结束…'));
    state.passAt = playable ? null : Date.now() + 1400;
    render();
    if (state.passAt) schedulePass();
  }

  function schedulePass() {
    var gen = ++timerGen;
    if (botTurnTimer !== null) clearTimeout(botTurnTimer);
    botTurnTimer = setTimeout(function () {
      botTurnTimer = null;
      if (gen !== timerGen || state.finished || state.turn !== 0 || !state.passAt) return;
      state.passAt = null;
      state.drew = false;
      drawNotice = '你没能出牌，回合结束。';
      advance(1);
      render();
      scheduleBotTurn(BOT_STEP, drawNotice);
    }, Math.max(0, state.passAt - Date.now()));
  }

  function humanCallUno() {
    if (gateVisible()) return;
    if (!state || state.finished) return;
    var count = state.players[0].hand.length;
    var preCall = state.turn === 0 && count === 2;
    var graceCall = state.unoGrace && state.unoGrace.index === 0 && count === 1;
    if (!preCall && !graceCall) return;
    state.players[0].saidUno = true;
    state.unoGrace = null;
    drawNotice = '你喊了 UNO！';
    render();
    setStatus(drawNotice);
  }

  function humanPass() {
    if (gateVisible()) return;
    if (!state || state.finished || state.turn !== 0 || state.frozen) return;
    humanDraw(); // 没有单独的过牌：出不了牌就必须摸，摸完自动结束回合
    if (state.drew) {
      state.passAt = null;
      advance(1);
      state.drew = false;
      render();
      scheduleBotTurn(BOT_STEP);
    }
  }

  /* ---------- 电脑玩家 ---------- */
  function bestBotCard(hand, top) {
    var candidates = [];
    for (var i = 0; i < hand.length; i++) {
      if (canPlay(hand[i], top)) candidates.push({ card: hand[i], index: i });
    }
    if (!candidates.length) return null;

    function score(item) {
      var card = item.card;
      var s = 0;
      if (card.color === 'wild') s += 4;
      if (card.value === 'wild4') s += 6;
      if (card.value === 'draw2') s += 3;
      if (card.value === 'skip') s += 2;
      if (card.value === 'reverse') s += 1;
      if (hand.length <= 2) s += 10;
      return s + Math.random() * 3;
    }
    var best = candidates[0];
    var bestScore = score(best);
    for (var j = 1; j < candidates.length; j++) {
      var s = score(candidates[j]);
      if (s > bestScore) { best = candidates[j]; bestScore = s; }
    }
    return best;
  }

  function botTurn() {
    if (!state || state.finished) return;
    if (state.turn === 0) { render(); return; }  // 轮到玩家：刷新界面，避免“卡在电脑回合”
    var player = state.players[state.turn];
    if (!player) return;
    var top = state.discard[state.discard.length - 1];
    if (!top) return;
    var choice = bestBotCard(player.hand, top);

    if (!choice) {
      if (player.drew) {
        // 摸过一张还是出不了：结束回合（通用规则：只有出不了的人摸牌）。
        player.drew = false;
        drawNotice = player.name + ' 仍然没有能出的牌，过牌。';
        advance(1);
        render();                 // 先刷新回合，再排期（避免界面停在电脑回合）
        scheduleBotTurn(BOT_STEP, drawNotice);
        return;
      }
      // 出不了牌 → 摸一张（有罚牌积压则摸累计张数），停顿一下让玩家看清，再决定是否打出/结束回合。
      var penalty = state.pendingDraw;
      var got = drawFromDeck(player, penalty > 0 ? penalty : 1);
      if (!got) {
        state.finished = true;
        state.message = player.name + ' 无牌可出，牌堆也已见底，本局结束。';
        drawNotice = state.message;
        render();
        showInfo('本局结束', state.message + '<br><br>胜场累计：<strong>' + state.wins + '</strong> 局。',
          '再来一局', newRound.bind(null, true));
        return;
      }
      player.drew = true;
      state.pendingDraw = 0;
      drawNotice = player.name + ' 没有能叠加的牌，摸了 ' + got + ' 张牌' +
        (penalty ? '（累计罚牌）' : '') + '…';
      render();
      setStatus(drawNotice);
      // 关键：摸牌后必须重新排期，且用新代际；这是原先“小蓝摸牌后卡死”的修复点。
      scheduleBotTurn(BOT_STEP + 400);
      return;
    }

    player.drew = false;
    if (player.hand.length === 2 && !player.saidUno && Math.random() < 0.9) {
      player.saidUno = true; // 电脑有 90% 概率记得喊 UNO
    }
    var card = choice.card;
    drawNotice = '';
    render();
    // 亮牌前停一拍，然后由定时器统一执行出牌（单一 scheduler，不会双重排期）。
    var gen = ++timerGen;
    if (botTurnTimer !== null) clearTimeout(botTurnTimer);
    botTurnTimer = setTimeout(function () {
      botTurnTimer = null;
      if (gen !== timerGen || !state || state.finished) return;
      if (state.players[state.turn] !== player) {
        scheduleBotTurn(200);
        return;
      }
      discardCard(player, choice.index, card);
      if (!state.finished) {
        render();
        setStatus(player.name + ' 打出 ' + (SYMBOLS[card.value] || card.value) + '。');
        scheduleBotTurn(BOT_STEP);
      }
    }, BOT_STEP);
  }

  /* ---------- 弹窗与事件 ---------- */
  function showInfo(title, html, buttonText, onClose) {
    $('info-title').textContent = title;
    $('info-body').innerHTML = html;
    $('info-close').textContent = buttonText || '知道了';
    $('info-close').onclick = function () {
      $('info-overlay').hidden = true;
      if (onClose) onClose();
    };
    $('info-overlay').hidden = false;
  }

  var startBtn = $('start-game-btn');
  if (startBtn) startBtn.addEventListener('click', beginFromGate);

  $('restart-btn').addEventListener('click', function () {
    if (gateVisible()) return;
    $('info-overlay').hidden = true;
    newRound(false);
  });
  $('deck').addEventListener('click', function () {
    if (gateVisible()) return;
    if (!state || !state.deck.length || state.turn !== 0 || state.finished) return;
    humanDraw();
  });
  $('deck-btn').addEventListener('click', function () {
    if (gateVisible()) return;
    humanDraw();
  });
  $('pass-btn').addEventListener('click', function () {
    if (gateVisible()) return;
    humanPass();
  });
  $('uno-btn').addEventListener('click', function () {
    if (gateVisible()) return;
    humanCallUno();
  });
  document.querySelectorAll('.color-choice').forEach(function (button) {
    button.addEventListener('click', function () {
      if (gateVisible()) return;
      if (!$('color-overlay').hidden && $('color-overlay').dataset.onlineCard) return;
      $('color-overlay').hidden = true;
      var pending = state.pendingWild;
      state.pendingWild = null;
      if (pending === null || state.finished) return;
      state.frozen = true;
      discardCard(state.players[0], pending, state.players[0].hand[pending], button.dataset.color);
      state.frozen = false;
      if (!state.finished) {
        render();
        scheduleBotTurn(BOT_STEP);
      }
    });
  });

  document.addEventListener('keydown', function (ev) {
    if (gateVisible()) return;
    if ($('local-view').hidden) return;
    if (!$('info-overlay').hidden || !$('color-overlay').hidden || !state || state.turn !== 0 || state.finished) return;
    if (ev.key === ' ' || ev.code === 'Space') { ev.preventDefault(); humanDraw(); }
    if (ev.key === 'Enter') {
      var top = state.discard[state.discard.length - 1];
      var playable = null;
      state.players[0].hand.some(function (c) {
        if (canPlay(c, top)) { playable = c; return true; }
        return false;
      });
      if (playable) playHuman(playable);
    }
    if (ev.key.toLowerCase && ev.key.toLowerCase() === 'u') humanCallUno();
  });

  /* ---------- 联机模式（服务器权威状态） ---------- */
  var online = null;
  var onlineNotice = '';
  var unoPending = false;      // 已喊 UNO（防止重复点击）

  function canPlayOnline(card) {
    if (!online) return false;
    if (online.pending_draw) {
      // 罚牌叠加中：只有 +2 / +4 能继续累加。
      return card[1] === 'draw2' || card[1] === 'wild4';
    }
    var top = online.top || [];
    var color = online.active_color;
    var symbol = card[1];
    if (color === 'wild') return symbol in SYMBOLS || card[0] === color;
    if (symbol === 'wild' || symbol === 'wild4') return true;
    return card[0] === color || (top.length && symbol === top[1]);
  }

  function renderOnline(msg) {
    online = msg;
    if (!msg.started) return;
    if (msg.notice) onlineNotice = msg.notice;

    var discard = $('online-discard');
    var top = msg.top || ['wild', 'wild'];
    var face = { color: top[0], value: top[1] };
    if (discard.dataset.key !== cardKey(face)) {
      discard.dataset.key = cardKey(face);
      discard.className = 'card discard ' + face.color;
      discard.innerHTML = cardElement(face, false).innerHTML;
    }

    var me = msg.current_player_id || null;
    var opponents = $('online-opponents');
    opponents.innerHTML = '';
    msg.players.forEach(function (p) {
      if (p.id === me) return;
      var box = document.createElement('div');
      box.className = 'opponent' + (p.id === msg.current ? ' active' : '');
      var minis = '';
      for (var i = 0; i < Math.min(p.count, 7); i++) minis += '<span class="mini-card-back"></span>';
      box.innerHTML = '<span class="bot-name"></span><span class="mini-hand">' + minis +
        '</span><span class="bot-count">' + p.count + ' 张</span>';
      box.querySelector('.bot-name').textContent = p.name;
      opponents.appendChild(box);
    });

    var hand = $('online-hand');
    hand.innerHTML = '';
    var myTurn = msg.current === me;
    (msg.hand || []).forEach(function (card) {
      var playable = myTurn && canPlayOnline(card);
      var el = cardElement({ color: card[0], value: card[1] }, playable);
      if (playable) {
        el.tabIndex = 0;
        el.addEventListener('click', function () { playOnlineCard(card); });
        el.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            ev.stopPropagation();
            playOnlineCard(card);
          }
        });
      }
      hand.appendChild(el);
    });
    $('online-count').textContent = '(' + (msg.hand || []).length + ')';
    $('online-turn-dot').className = 'turn-dot' + (myTurn ? ' mine' : '');

    var currentName = '';
    for (var j = 0; j < msg.players.length; j++) {
      if (msg.players[j].id === msg.current) currentName = msg.players[j].name;
    }
    $('online-turn-name-text').textContent = myTurn ? '你' : (currentName || '—');
    $('online-turn-direction').textContent = msg.direction === -1 ? '↺ 逆时针' : '↻ 顺时针';
    $('online-turn-color-name').textContent = COLOR_NAMES[msg.active_color] || '—';
    $('online-color-chip').className = 'color-chip ' + msg.active_color;
    $('online-status-bar').classList.toggle('my-turn', myTurn);

    var count = (msg.hand || []).length;
    var canCallUno = myTurn && count === 2 && !msg.said_uno;
    $('online-uno-btn').hidden = !canCallUno;
    $('online-uno-flag').hidden = !msg.said_uno;

    var canDraw = myTurn && !(msg.hand || []).some(canPlayOnline);
    $('online-draw-btn').hidden = !canDraw;
    $('online-pass-btn').hidden = true; // 通用规则：不需要过牌，出不了才摸
    var stack = myTurn && msg.pending_can_stack;
    var statusText;
    if (stack) {
      statusText = '罚牌累计 ' + msg.pending_draw + ' 张，请出 +2 或 +4 叠加顺延。';
    } else if (msg.must_draw) {
      statusText = '没有能叠加的罚牌，点「摸牌」抽 ' + (msg.pending_draw || 1) + ' 张。';
    } else {
      statusText = canDraw ? '没有可出的牌，请摸牌。' : '点手牌出牌，出倒数第二张前记得喊 UNO。';
    }
    $('online-status').textContent = onlineNotice ||
      (myTurn ? statusText : (currentName || '对方') + ' 出牌中…');
  }

  function playOnlineCard(card) {
    if (!window.unoRoom) return;
    if (card[0] === 'wild') {
      $('color-overlay').dataset.onlineCard = JSON.stringify(card);
      $('color-overlay').hidden = false;
    } else {
      window.unoRoom.send({ action: 'play', card: card });
    }
  }

  function attachOnline() {
    if (window.unoRoom) return;
    window.unoRoom = new RoomClient('uno', {
      onLobby: function (msg) {
        if (!msg.started) {
          online = null;
          onlineNotice = '';
          $('online-table').hidden = true;
          $('lobby-actions').hidden = false;
        }
      },
      onState: function (msg) {
        window.unoRoom.setMe(msg.current_player_id);
        $('lobby-actions').hidden = true;
        $('room-view').hidden = true;
        $('online-table').hidden = false;
        renderOnline(msg);
      },
      onGameOver: function () { $('online-table').hidden = false; },
      onMessage: function (msg) {
        if (msg.type === 'error' && msg.message) {
          onlineNotice = msg.message;
          $('online-status').textContent = msg.message;
          return true;
        }
        return false;
      }
    });
    window.unoRoom.joinFromQuery();
  }

  var modeButtons = document.querySelectorAll('#mode-switch button');
  for (var mi = 0; mi < modeButtons.length; mi++) {
    (function (button) {
      button.addEventListener('click', function () {
        for (var i = 0; i < modeButtons.length; i++) modeButtons[i].classList.remove('active');
        button.classList.add('active');
        var onlineMode = button.dataset.mode === 'online';
        $('local-view').hidden = onlineMode;
        $('online-view').hidden = !onlineMode;
        $('restart-btn').hidden = onlineMode;
        if (botTurnTimer !== null) { clearTimeout(botTurnTimer); botTurnTimer = null; }
        timerGen++;
        if (onlineMode) {
          dismissGate();
          attachOnline();
        } else if (localStarted) {
          resumeTurn();
        } else if (!restoreLocal()) {
          var gate = $('start-gate');
          if (gate) gate.hidden = false;
        }
      });
    })(modeButtons[mi]);
  }

  if (/[?&](room=|mode=online(?:&|$))/.test(location.search)) {
    dismissGate();
    var onlineButton = document.querySelector('#mode-switch button[data-mode="online"]');
    if (onlineButton) onlineButton.click();
  } else {
    restoreLocal();
  }

  document.querySelectorAll('.color-choice').forEach(function (button) {
    button.addEventListener('click', function () {
      var raw = $('color-overlay').dataset.onlineCard;
      if (raw && window.unoRoom) {
        var card = JSON.parse(raw);
        $('color-overlay').dataset.onlineCard = '';
        window.unoRoom.send({ action: 'play', card: card, color: button.dataset.color });
      }
    });
  });

  $('online-draw-btn').addEventListener('click', function () {
    if (window.unoRoom) { onlineNotice = ''; window.unoRoom.send({ action: 'draw' }); }
  });
  $('online-uno-btn').addEventListener('click', function () {
    if (window.unoRoom && !unoPending) {
      unoPending = true;
      onlineNotice = '你喊了 UNO！';
      window.unoRoom.send({ action: 'uno' });
      setTimeout(function () { unoPending = false; }, 600);
    }
  });

  document.addEventListener('keydown', function (ev) {
    if ($('online-view').hidden || !window.unoRoom || !online) return;
    if (!$('color-overlay').hidden || !$('result-overlay').hidden) return;
    if (ev.key === ' ' || ev.code === 'Space') {
      ev.preventDefault();
      if (!$('online-draw-btn').hidden && online.current === online.current_player_id) {
        onlineNotice = '';
        window.unoRoom.send({ action: 'draw' });
      }
    }
    if (ev.key.toLowerCase && ev.key.toLowerCase() === 'u') {
      if (online.current === online.current_player_id && (online.hand || []).length === 2) {
        $('online-uno-btn').click();
      }
    }
  });
}());
