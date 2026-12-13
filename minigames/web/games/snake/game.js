/* 贪吃蛇 · 经典街机玩法
   Canvas 自绘棋盘，键盘与触摸操作，最高分保存在 localStorage。
   单机和联机共用同一块棋盘、同一套绘制与操作，联机只是把状态换成服务器广播。 */
(function () {
  'use strict';

  var GRID = 16;                 // 单机与联机统一的棋盘格数
  var SPEEDS = { slow: 190, normal: 135, fast: 85 };
  var STORAGE_KEY = 'minigames.snake.best';
  var playerColors = ['#e76856', '#e6a42d', '#408bd1', '#419465', '#9375cf', '#db67a3', '#379ca5', '#ad7954'];

  var canvas = document.getElementById('board');
  var ctx = canvas.getContext('2d');
  var ui = {
    title: document.getElementById('game-title'),
    subtitle: document.getElementById('game-subtitle'),
    score: document.getElementById('score'),
    best: document.getElementById('best'),
    scoreLabel: document.getElementById('score-label'),
    bestLabel: document.getElementById('best-label'),
    length: document.getElementById('length'),
    stateText: document.getElementById('state-text'),
    overlay: document.getElementById('board-overlay'),
    icon: document.getElementById('overlay-icon'),
    titleOverlay: document.getElementById('overlay-title'),
    text: document.getElementById('overlay-text'),
    button: document.getElementById('overlay-btn'),
    pause: document.getElementById('pause-btn'),
    speedPanel: document.getElementById('speed-panel'),
    playersPanel: document.getElementById('online-players-panel'),
    players: document.getElementById('online-players'),
    localHint: document.getElementById('local-hint'),
    resultOverlay: document.getElementById('result-overlay'),
    resultTitle: document.getElementById('result-title'),
    resultDetail: document.getElementById('result-detail')
  };

  var state = null;
  var best = 0;
  var speed = 'normal';
  var timer = null;
  var mode = 'local';            // local | online
  var online = null;             // 最近一次服务器广播的联机状态
  var onlinePlayers = [];
  var myId = '';
  var lastPlayersSig = '';       // 玩家列表内容签名：没变化就不重建 DOM

  try { best = parseInt(localStorage.getItem(STORAGE_KEY), 10) || 0; } catch (e) { best = 0; }
  ui.best.textContent = best;

  /* ---------- 绘制：单机和联机共用 ---------- */
  var ink = '#284c3c';
  function oval(x, y, rx, ry, color) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function apple(f) {
    ctx.save();
    ctx.translate((f.x + .5) * 40, (f.y + .5) * 40 + 2);
    oval(0, 13, 13, 3, '#38643e29');
    ctx.strokeStyle = '#683930';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.bezierCurveTo(-22, -19, -15, 18, 0, 12);
    ctx.bezierCurveTo(14, 19, 23, -19, 0, -9);
    ctx.fillStyle = '#ff6256';
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(-3, -16);
    ctx.moveTo(-1, -11);
    ctx.quadraticCurveTo(1, -19, 11, -18);
    ctx.quadraticCurveTo(10, -10, -1, -11);
    ctx.fillStyle = '#74c65b';
    ctx.fill();
    ctx.stroke();
    oval(-8, -4, 2.3, 3.1, '#fff6d9');
    ctx.restore();
  }

  function drawSnake(snake) {
    var body = snake.body;
    if (!body.length) return;
    var head = body[0], dir = snake.direction;
    ctx.save();
    ctx.translate(20, 20);
    ctx.beginPath();
    for (var i = 0; i < body.length; i++) ctx.lineTo(body[i].x * 40, body[i].y * 40);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 31;
    ctx.stroke();
    ctx.strokeStyle = snake.color;
    ctx.lineWidth = 25;
    ctx.stroke();
    for (i = 1; i < body.length; i++) {
      var x = body[i].x * 40, y = body[i].y * 40;
      oval(x, y, 6, 6, '#fffcc477');
      oval(x - 6, y - 6, 2, 2, '#fffbc8');
    }
    ctx.translate(head.x * 40, head.y * 40);
    ctx.rotate(Math.atan2(dir.y, dir.x));
    oval(0, 0, 18, 18.5, snake.color);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2.8;
    ctx.stroke();
    oval(10, 0, 6.5, 11, '#fff4b5');
    for (var sign = -1; sign <= 1; sign += 2) {
      oval(1, sign * 8, 5.3, 4.3, ink);
      oval(3, sign * 7, 1.8, 1.6, '#fff');
      oval(-5, sign * 12, 3, 1.8, '#ff9e82');
    }
    ctx.beginPath();
    ctx.moveTo(10, -4);
    ctx.quadraticCurveTo(15, 0, 10, 4);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  function drawBoard(foods, snakes) {
    ctx.save();
    ctx.scale(canvas.width / 640, canvas.height / 640);
    ctx.lineJoin = ctx.lineCap = 'round';
    for (var y = 0; y < GRID; y++) {
      for (var x = 0; x < GRID; x++) {
        ctx.fillStyle = (x + y) % 2 ? '#e3f5ce' : '#cfebbc';
        ctx.fillRect(x * 40, y * 40, 40, 40);
        // 草簇固定在格内，转向时不会闪动。
        if ((x * 7 + y * 11 + x * y) % 17 === 2) {
          ctx.strokeStyle = '#95c98b88';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(x * 40 + 15, y * 40 + 20);
          ctx.lineTo(x * 40 + 18, y * 40 + 24);
          ctx.moveTo(x * 40 + 22, y * 40 + 22);
          ctx.lineTo(x * 40 + 25, y * 40 + 16);
          ctx.stroke();
        }
      }
    }
    foods.forEach(apple);
    snakes.forEach(drawSnake);
    ctx.restore();
  }

  // 碎星跟随棋盘缩放，不需要给按步更新的棋盘增加逐帧重绘。
  function bite(head) {
    if (!head || window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var spark = document.createElement('span');
    spark.className = 'bite';
    spark.setAttribute('aria-hidden', 'true');
    spark.style.left = (head.x + .5) * 100 / GRID + '%';
    spark.style.top = (head.y + .5) * 100 / GRID + '%';
    canvas.parentNode.appendChild(spark);
    setTimeout(function () { spark.parentNode.removeChild(spark); }, 450);
  }

  function draw() {
    if (mode === 'online') {
      if (!online) {
        drawBoard([], []);
        return;
      }
      var snakes = [];
      (online.players || []).forEach(function (p, index) {
        if (p.alive === false) return;
        snakes.push({ body: p.body || [], direction: p.direction || { x: 1, y: 0 }, color: playerColors[index] });
      });
      drawBoard(online.food || [], snakes);
    } else {
      if (!state) return;
      var me = { body: state.snake, direction: state.direction, color: '#87d766' };
      drawBoard(state.fruit ? [state.fruit] : [], [me]);
    }
  }

  /* ---------- 单机逻辑 ---------- */
  function placeFruit() {
    var empty = [];
    for (var y = 0; y < GRID; y++) {
      for (var x = 0; x < GRID; x++) {
        var occupied = state.snake.some(function (seg) { return seg.x === x && seg.y === y; });
        if (!occupied) empty.push({ x: x, y: y });
      }
    }
    state.fruit = empty.length ? empty[Math.floor(Math.random() * empty.length)] : null;
  }

  function reset() {
    state = {
      snake: [{ x: 7, y: 8 }, { x: 6, y: 8 }, { x: 5, y: 8 }, { x: 4, y: 8 }],
      direction: { x: 1, y: 0 },
      pending: { x: 1, y: 0 },
      fruit: null,
      score: 0,
      phase: 'ready' // ready | running | paused | over
    };
    placeFruit();
    updateUI();
    showOverlay('', '准备好了吗？', '滑动棋盘或按方向键转弯，吃掉果实。别撞墙，也别咬到自己。', '开始游戏');
    draw();
  }

  function updateUI() {
    if (mode === 'online') return;
    ui.score.textContent = state.score;
    ui.best.textContent = best;
    ui.length.textContent = state.snake.length;
    var labels = { ready: '待开始', running: '进行中', paused: '已暂停', over: '已结束' };
    ui.stateText.textContent = labels[state.phase];
    ui.pause.textContent = state.phase === 'paused' ? '继续' : '暂停';
    ui.pause.disabled = state.phase === 'ready' || state.phase === 'over';
  }

  function start() {
    if (state.phase === 'running' || state.phase === 'over') return;
    state.phase = 'running';
    ui.overlay.classList.add('hidden');
    updateUI();
    scheduleTick();
  }

  function togglePause() {
    if (state.phase === 'running') {
      state.phase = 'paused';
      clearTimeout(timer);
      showOverlay('pause', '已暂停', '歇一会儿，随时继续', '继续游戏');
    } else if (state.phase === 'paused') {
      state.phase = 'running';
      ui.overlay.classList.add('hidden');
      scheduleTick();
    }
    updateUI();
  }

  function showOverlay(icon, title, text, button) {
    if (icon) ui.icon.innerHTML = window.GameIcons.doodle(icon);
    else ui.icon.innerHTML = window.GameIcons.svg({ icon: 'snake' });
    ui.titleOverlay.textContent = title;
    ui.text.textContent = text;
    ui.button.textContent = button;
    ui.overlay.classList.remove('hidden');
  }

  function scheduleTick() {
    clearTimeout(timer);
    timer = setTimeout(tick, SPEEDS[speed]);
  }

  function tick() {
    if (state.phase !== 'running') return;
    state.direction = state.pending;

    var head = state.snake[0];
    var next = { x: head.x + state.direction.x, y: head.y + state.direction.y };

    var hitWall = next.x < 0 || next.y < 0 || next.x >= GRID || next.y >= GRID;
    var hitSelf = state.snake.slice(0, -1).some(function (seg) { return seg.x === next.x && seg.y === next.y; });
    if (hitWall || hitSelf) {
      gameOver();
      return;
    }

    state.snake.unshift(next);
    var ate = state.fruit && next.x === state.fruit.x && next.y === state.fruit.y;
    if (ate) {
      bite(next);
      state.score += 10;
      if (state.score > best) {
        best = state.score;
        try { localStorage.setItem(STORAGE_KEY, String(best)); } catch (e) { /* 隐私模式下忽略 */ }
      }
      placeFruit();
    } else {
      state.snake.pop();
    }

    updateUI();
    draw();
    if (state.phase === 'running') scheduleTick();
  }

  function gameOver() {
    state.phase = 'over';
    clearTimeout(timer);
    updateUI();
    draw();
    showOverlay('trophy', '游戏结束', '本次得分 ' + state.score + ' 分 · 最高分 ' + best + ' 分', '再来一局');
  }

  function turn(dx, dy) {
    if (state.phase === 'over') return;
    if (state.pending.x === -dx && state.pending.y === -dy) return;
    if (state.direction.x === -dx && state.direction.y === -dy && state.snake.length > 1) return;
    state.pending = { x: dx, y: dy };
    if (state.phase === 'ready') start();
  }

  /* ---------- 联机：复用同一个棋盘和绘制 ---------- */
  function onlineTurn(x, y) {
    if (window.snakeRoom) window.snakeRoom.send({ action: 'turn', direction: { x: x, y: y } });
  }

  function renderOnline(msg) {
    if (online && msg.tick > online.tick) {
      msg.players.forEach(function (p, index) {
        var previous = online.players[index];
        if (previous && p.id === previous.id && p.score > previous.score) bite(p.body[0]);
      });
    }
    online = msg;
    onlinePlayers = msg.players || [];
    if (msg.me) myId = msg.me;
    if (msg.host) myId = myId || msg.host;

    var sig = myId + '|';
    onlinePlayers.forEach(function (p) {
      sig += p.id + ':' + p.name + ':' + p.score + ':' + (p.color || '') + ':' +
        (p.alive ? 1 : 0) + ';';
    });
    if (sig !== lastPlayersSig) {
      lastPlayersSig = sig;
      ui.players.innerHTML = '';
      onlinePlayers.forEach(function (p, index) {
        var row = document.createElement('div');
        row.className = 'online-player' + (p.alive ? '' : ' dead') + (p.id === myId ? ' is-me' : '');
        var chip = document.createElement('span');
        chip.className = 'chip';
        chip.style.background = playerColors[index];
        var name = document.createElement('span');
        name.className = 'pname';
        name.textContent = p.name + (p.id === myId ? '（我）' : '');
        var score = document.createElement('span');
        score.className = 'pscore';
        score.textContent = p.score + ' 分';
        row.appendChild(chip);
        row.appendChild(name);
        row.appendChild(score);
        ui.players.appendChild(row);
      });
    }

    var mePlayer = null;
    for (var i = 0; i < onlinePlayers.length; i++) {
      if (onlinePlayers[i].id === myId) { mePlayer = onlinePlayers[i]; break; }
    }
    ui.scoreLabel.textContent = '我的得分';
    ui.bestLabel.textContent = '存活';
    ui.score.textContent = mePlayer ? mePlayer.score : '—';
    ui.best.textContent = onlinePlayers.filter(function (p) { return p.alive !== false; }).length;
    ui.length.textContent = mePlayer ? mePlayer.body.length : '—';
    ui.stateText.textContent = msg.finished ? '已结束' : (msg.running ? '进行中' : '等待中');
    ui.pause.textContent = '暂停';
    ui.pause.disabled = true;
    draw();
  }

  function showLocalBoard() {
    document.getElementById('entry-view').hidden = true;
    document.getElementById('room-view').hidden = true;
    document.getElementById('online-view').hidden = true;
    document.getElementById('local-view').hidden = false;
    ui.title.textContent = '贪吃蛇 · 多人竞技';
    ui.subtitle.textContent = '同一局域网下最多 8 人共享棋盘，活到最后即获胜。';
    ui.speedPanel.hidden = true;
    ui.playersPanel.hidden = false;
    ui.localHint.innerHTML = '<span class="hint-key">提示</span> 联机棋盘与单机完全一致，方向键 / WASD / 触屏滑动控制。';
    ui.overlay.classList.add('hidden');
    ui.pause.classList.add('nav-placeholder');
    ui.pause.disabled = true;
    $('restart-btn').hidden = true;
  }

  function attachOnline() {
    if (window.snakeRoom) return;
    window.snakeRoom = new RoomClient('snake', {
      onState: function (msg) {
        // 首次收到对局状态时，从房间入口切到共用的棋盘；之后只更新画面
        if (!$('online-view').hidden) showLocalBoard();
        renderOnline(msg);
      },
      onLobby: function (msg) {
        if (!msg.started && mode === 'online') {
          $('local-view').hidden = true;
          $('online-view').hidden = false;
        }
        // 房间建立/更新时拿到自己的 id，联机棋盘要用它标出「我」
        if (msg.players && window.snakeRoom && window.snakeRoom.me) myId = window.snakeRoom.me;
      },
      onGameOver: function (msg) {
        ui.resultTitle.textContent = msg.winner ? (msg.winner + ' 获胜！') : '对局结束';
        ui.resultDetail.textContent = msg.reason || '';
        ui.resultOverlay.hidden = false;
      }
    });
    window.snakeRoom.joinFromQuery();
  }

  function $(id) { return document.getElementById(id); }

  /* ---------- 模式切换 ---------- */
  var modeButtons = document.querySelectorAll('#mode-switch button');
  for (var si = 0; si < modeButtons.length; si++) {
    (function (button) {
      button.addEventListener('click', function () {
        for (var i = 0; i < modeButtons.length; i++) modeButtons[i].classList.remove('active');
        button.classList.add('active');
        mode = button.dataset.mode === 'online' ? 'online' : 'local';
        if (mode === 'online') {
          attachOnline();
          var inGame = window.snakeRoom && window.snakeRoom.state &&
            window.snakeRoom.state.running && !window.snakeRoom.state.finished;
          if (inGame) {
            showLocalBoard();
          } else {
            $('local-view').hidden = true;
            $('online-view').hidden = false;
          }
        } else {
          // 回到单机：恢复单机棋盘、控制与提示
          $('online-view').hidden = true;
          ui.title.textContent = '贪吃蛇';
          ui.subtitle.textContent = '吃掉果实，别撞墙，也别咬到自己。';
          ui.scoreLabel.textContent = '得分';
          ui.bestLabel.textContent = '最高分';
          ui.speedPanel.hidden = false;
          ui.playersPanel.hidden = true;
          ui.resultOverlay.hidden = true;
          ui.pause.classList.remove('nav-placeholder');
          ui.pause.disabled = false;
          $('restart-btn').hidden = false;
          ui.localHint.innerHTML = '<span class="hint-key">提示</span> 游戏完全离线运行，最高分保存在这台设备上。';
          reset();
        }
      });
    })(modeButtons[si]);
  }

  /* ---------- 输入：单机和联机共用同一组按键 ---------- */
  var KEYS = {
    ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
    w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0]
  };

  document.addEventListener('keydown', function (ev) {
    var key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    var dir = KEYS[key];
    if (dir) {
      if (mode === 'online') {
        // 联机棋盘就是本地这块 board，仅在它可见且没有被遮罩挡住时响应
        if ($('local-view').hidden || !ui.overlay.classList.contains('hidden')) return;
        ev.preventDefault();
        onlineTurn(dir[0], dir[1]);
      } else {
        if (!$('local-view').hidden) { ev.preventDefault(); turn(dir[0], dir[1]); }
      }
      return;
    }
    if (mode === 'local' && (ev.key === ' ' || ev.key === 'Escape')) {
      if (!$('local-view').hidden) {
        ev.preventDefault();
        if (state.phase === 'ready') start();
        else togglePause();
      }
    }
  }, { passive: false });

  var touchStart = null;
  canvas.addEventListener('touchstart', function (ev) {
    var t = ev.changedTouches[0];
    touchStart = { x: t.clientX, y: t.clientY };
  }, { passive: true });
  canvas.addEventListener('touchend', function (ev) {
    if (!touchStart) return;
    var t = ev.changedTouches[0];
    var dx = t.clientX - touchStart.x, dy = t.clientY - touchStart.y;
    touchStart = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;
    ev.preventDefault();
    var x = 0, y = 0;
    if (Math.abs(dx) > Math.abs(dy)) x = dx > 0 ? 1 : -1;
    else y = dy > 0 ? 1 : -1;
    if (mode === 'online') onlineTurn(x, y);
    else if (!$('local-view').hidden) turn(x, y);
  }, { passive: false });

  ui.button.addEventListener('click', function () {
    if (state.phase === 'over') reset();
    else if (state.phase === 'paused') togglePause();
    else start();
  });
  ui.pause.addEventListener('click', function () {
    if (mode === 'local') togglePause();
  });
  $('restart-btn').addEventListener('click', function () {
    if (mode === 'local') reset();
  });
  document.getElementById('speed-group').addEventListener('click', function (ev) {
    var button = ev.target.closest('.speed-btn');
    if (!button) return;
    speed = button.dataset.speed;
    Array.prototype.forEach.call(this.querySelectorAll('.speed-btn'), function (b) {
      b.classList.toggle('active', b === button);
    });
    if (state.phase === 'running') scheduleTick();
  });

  reset();

  // 从联机广场跳转过来：自动切到联机模式并加入指定房间。
  if (/[?&](room=|mode=online(?:&|$))/.test(location.search)) {
    var onlineButton = document.querySelector('#mode-switch button[data-mode="online"]');
    if (onlineButton) onlineButton.click();
  }
}());
