/* 你画我猜 · 纯联机版
   画布自绘：笔迹坐标统一为 0..1000 的归一化整数，画师按下并拖动，
   抬手时才把整笔发给服务器；其余玩家只读画板 + 猜词输入框。 */
(function () {
  'use strict';

  function byId(id) { return document.getElementById(id); }

  var room = null;
  var latest = null;              // 最近一条 state，供按钮/文案判断使用
  var strokes = [];               // 服务器确认过的笔迹
  var pending = [];               // 本地已画、等待服务器回显的笔迹
  var current = null;             // 正在画的那一笔
  var color = '#333a44';
  var width = 7;
  var countdown = null;
  var remaining = 0;

  var canvas = byId('board');
  var ctx = canvas ? canvas.getContext('2d') : null;

  /* ---------- 小工具 ---------- */
  // 所有用户来源内容一律用 textContent 写入，等价于转义 HTML，杜绝注入。
  function setText(el, value) { if (el) el.textContent = value == null ? '' : String(value); }
  function samePoint(a, b) { return a && b && a[0] === b[0] && a[1] === b[1]; }
  function sameStroke(a, b) {
    if (!a || !b || a.color !== b.color || a.width !== b.width) return false;
    if (!a.points || !b.points || a.points.length !== b.points.length) return false;
    return samePoint(a.points[0], b.points[0]) &&
      samePoint(a.points[a.points.length - 1], b.points[b.points.length - 1]);
  }
  function hasStroke(list, s) {
    for (var i = 0; i < list.length; i++) if (sameStroke(list[i], s)) return true;
    return false;
  }
  function sortedScores(list) {
    var copy = (list || []).slice();
    copy.sort(function (a, b) { return (b.score || 0) - (a.score || 0); });
    return copy;
  }
  function isDrawer() {
    return !!(room && room.me && latest && latest.drawer === room.me);
  }
  function canDraw() {
    return !!(isDrawer() && latest && latest.phase === 'draw' && !latest.finished);
  }

  /* ---------- 画布 ---------- */
  function applyStrokeStyle(s) {
    ctx.strokeStyle = s.color || '#333a44';
    ctx.fillStyle = s.color || '#333a44';
    ctx.lineWidth = (s.width || 4) * (canvas.width / 800);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  /* 只画最新一段：拖动时无需清空重绘整块画板。 */
  function drawStrokeTail(s) {
    if (!ctx || !s || !s.points || s.points.length < 2) return;
    var pts = s.points;
    var last = pts.length - 1;
    applyStrokeStyle(s);
    ctx.beginPath();
    ctx.moveTo(pts[last - 1][0] / 1000 * canvas.width, pts[last - 1][1] / 1000 * canvas.height);
    ctx.lineTo(pts[last][0] / 1000 * canvas.width, pts[last][1] / 1000 * canvas.height);
    ctx.stroke();
  }

  function drawStroke(s) {
    if (!s || !s.points || !s.points.length) return;
    var pts = s.points;
    applyStrokeStyle(s);
    if (pts.length === 1) {
      // 单击也是一个点：画一个圆点
      ctx.beginPath();
      ctx.arc(pts[0][0] / 1000 * canvas.width, pts[0][1] / 1000 * canvas.height, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(pts[0][0] / 1000 * canvas.width, pts[0][1] / 1000 * canvas.height);
    for (var i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0] / 1000 * canvas.width, pts[i][1] / 1000 * canvas.height);
    }
    ctx.stroke();
  }

  function redraw() {
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    var i;
    for (i = 0; i < strokes.length; i++) drawStroke(strokes[i]);
    for (i = 0; i < pending.length; i++) drawStroke(pending[i]);
    if (current) drawStroke(current);
  }

  /* 屏幕坐标 → 归一化 0..1000（横纵都归一化，画板按 4:3 显示） */
  function getPoint(ev) {
    var src = ev;
    if (ev.touches && ev.touches.length) src = ev.touches[0];
    else if (ev.changedTouches && ev.changedTouches.length) src = ev.changedTouches[0];
    if (src.clientX === undefined) return null;
    var rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    var nx = (src.clientX - rect.left) / rect.width * 1000;
    var ny = (src.clientY - rect.top) / rect.height * 1000;
    nx = Math.max(0, Math.min(1000, Math.round(nx)));
    ny = Math.max(0, Math.min(1000, Math.round(ny)));
    return [nx, ny];
  }

  function strokeStart(ev) {
    if (!canDraw()) return;
    var p = getPoint(ev);
    if (!p) return;
    if (ev.preventDefault) ev.preventDefault();
    current = {
      by: room && room.me ? room.me : null,
      color: color,
      width: width,
      points: [p]
    };
    redraw();
  }

  function strokeMove(ev) {
    if (!current) return;
    var p = getPoint(ev);
    if (!p) return;
    var pts = current.points;
    var last = pts[pts.length - 1];
    // 轻微节流：移动不足 4 个归一化单位不记录，笔迹更平滑
    if (Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]) < 4) return;
    pts.push(p);
    if (ev.preventDefault) ev.preventDefault();
    // 增量绘制，避免每个 pointermove 都重绘最多 400 条历史笔迹。
    drawStrokeTail(current);
  }

  function strokeEnd(ev) {
    if (!current) return;
    var p = getPoint(ev);
    if (p) {
      var pts = current.points;
      var last = pts[pts.length - 1];
      if (!samePoint(p, last)) pts.push(p);
    }
    var done = current;
    current = null;
    if (room) {
      // 只在抬手时发送整条笔迹，绝不在 move 时逐点发消息
      room.send({ action: 'stroke', stroke: { color: done.color, width: done.width, points: done.points } });
      pending.push({ by: done.by, color: done.color, width: done.width, points: done.points });
    }
    redraw();
  }

  function bindCanvasEvents() {
    if (!canvas) return;
    if (window.PointerEvent) {
      canvas.addEventListener('pointerdown', strokeStart, false);
      window.addEventListener('pointermove', strokeMove, false);
      window.addEventListener('pointerup', strokeEnd, false);
      window.addEventListener('pointercancel', strokeEnd, false);
    } else {
      // 老浏览器退化成鼠标 + 触摸两套事件
      canvas.addEventListener('mousedown', strokeStart, false);
      window.addEventListener('mousemove', strokeMove, false);
      window.addEventListener('mouseup', strokeEnd, false);
      canvas.addEventListener('touchstart', strokeStart, false);
      canvas.addEventListener('touchmove', strokeMove, false);
      canvas.addEventListener('touchend', strokeEnd, false);
      canvas.addEventListener('touchcancel', strokeEnd, false);
    }
  }

  /* ---------- 界面渲染 ---------- */
  function renderTimer() {
    var el = byId('timer');
    if (!el) return;
    setText(el, '剩余 ' + Math.max(0, remaining) + ' 秒');
    if (el.classList) {
      if (remaining <= 10) el.classList.add('urgent');
      else el.classList.remove('urgent');
    }
  }

  function startCountdown(seconds) {
    if (countdown) clearInterval(countdown);
    remaining = typeof seconds === 'number' ? seconds : 0;
    renderTimer();
    countdown = setInterval(function () {
      if (remaining > 0) remaining -= 1;
      renderTimer();
    }, 1000);
  }

  function renderScores(msg) {
    var box = byId('scores');
    if (!box) return;
    box.innerHTML = '';
    var rows = sortedScores(msg.scores);
    for (var i = 0; i < rows.length; i++) {
      var p = rows[i];
      var row = document.createElement('div');
      row.className = 'score-row' +
        (room && room.me && p.id === room.me ? ' me' : '') +
        (p.id === msg.drawer ? ' drawer' : '');
      var name = document.createElement('span');
      name.className = 'name';
      setText(name, p.name + (p.id === msg.drawer ? ' ✎' : ''));
      var pts = document.createElement('span');
      pts.className = 'pts';
      setText(pts, (p.score || 0) + ' 分');
      row.appendChild(name);
      row.appendChild(pts);
      box.appendChild(row);
    }
  }

  function renderChat(msg) {
    var log = byId('chat-log');
    if (!log) return;
    var line = document.createElement('div');
    line.className = 'chat-line' + (msg.correct ? ' correct' : '') + (msg.system ? ' system' : '');
    if (msg.system) {
      // 系统消息同样是外部文本，走 textContent 转义
      setText(line, msg.text);
    } else {
      var who = document.createElement('span');
      who.className = 'who';
      setText(who, msg.name + '：');
      line.appendChild(who);
      line.appendChild(document.createTextNode(msg.text || ''));
    }
    log.appendChild(line);
    while (log.childNodes.length > 120) log.removeChild(log.firstChild);
    log.scrollTop = log.scrollHeight;
  }

  function renderControls(msg) {
    var drawer = isDrawer();
    var drawing = drawer && msg.phase === 'draw' && !msg.finished;
    var guessable = !drawer && msg.phase === 'draw' && !msg.finished;

    byId('play-view').classList.toggle('guessing', !drawer);
    byId('undo-btn').disabled = !drawing;
    byId('clear-btn').disabled = !drawing;
    byId('hint-btn').disabled = !drawing;
    byId('guess-input').disabled = !guessable;
    byId('guess-btn').disabled = !guessable;
    if (canvas && canvas.classList) {
      if (drawing) canvas.classList.remove('readonly');
      else canvas.classList.add('readonly');
    }

    var role = byId('role-label');
    setText(role, drawer ? '你是画师' : '你是猜者');
    if (role.classList) {
      if (drawer) { role.classList.add('drawer'); role.classList.remove('guesser'); }
      else { role.classList.add('guesser'); role.classList.remove('drawer'); }
    }
    var wordPanel = byId('word-panel');
    if (wordPanel && wordPanel.classList) {
      if (drawer) wordPanel.classList.add('is-drawer');
      else wordPanel.classList.remove('is-drawer');
    }
    // 画师拿到明文 word，猜者只拿到带下划线的 mask
    setText(byId('word-caption'), drawer ? '请画出这个词' : '题目提示');
    setText(byId('word-text'), drawer ? (msg.word || '—') : (msg.mask || '—'));
    setText(byId('hint-count'), '已用提示 ' + (msg.hintCount || 0) + ' 次（每次消耗 2 分）');

    var phase = byId('phase-label');
    var phaseText = { draw: '作画中', reveal: '答案揭晓', idle: '准备中' };
    setText(phase, phaseText[msg.phase] || '进行中');
    if (phase.classList) {
      phase.classList.toggle('drawing', msg.phase === 'draw');
      phase.classList.toggle('reveal', msg.phase === 'reveal');
    }
    setText(byId('round-label'), '第 ' + (msg.round || 1) + ' / ' + (msg.totalRounds || 4) + ' 轮');

    var banner = byId('answer-banner');
    if (banner) banner.hidden = msg.phase !== 'reveal';
    // reveal 阶段优先用服务器明示答案；否则画师用 word，猜者用完整展开的 mask
    var answer = msg.answer || msg.word || msg.mask || '';
    setText(byId('answer-text'), answer);

    var note = '';
    if (msg.finished) note = '对局结束，可在结算弹层中再来一局。';
    else if (msg.phase === 'reveal') note = '答案揭晓中，下一轮马上开始。';
    else if (drawing) note = '轮到你画：在画板上按住并拖动即可作画。';
    else if (guessable) note = '猜猜画师在画什么，输入后按回车发送。';
    setText(byId('board-note'), note);
  }

  function applyState(msg) {
    latest = msg;
    byId('entry-view').hidden = true;
    byId('room-view').hidden = true;
    byId('play-view').hidden = false;

    // state 携带权威笔迹；本地尚未回显的笔迹若不在其中则保留，避免闪一下
    var incoming = (msg.strokes || []).slice();
    var keep = [];
    for (var i = 0; i < pending.length; i++) {
      if (!hasStroke(incoming, pending[i])) keep.push(pending[i]);
    }
    strokes = incoming;
    pending = keep;
    // 不要在这里清 current：服务端在别人猜对/提示时会广播 state，
    // 画师可能正握着笔，清掉会让正在画的那一笔凭空消失。
    redraw();
    renderScores(msg);
    renderControls(msg);
    startCountdown(msg.remaining);
  }

  /* ---------- RoomClient 钩子 ---------- */
  var hooks = {
    // onMessage 先于内置处理调用；返回 true 表示这条消息已自行消化
    onMessage: function (msg) {
      if (!msg) return false;
      if (msg.type === 'chat') {
        renderChat(msg);
        return true;
      }
      if (msg.type === 'stroke') {
        // 自己刚画的那一笔会被服务器回显：命中 pending 就不再重复追加，
        // 但必须放进 strokes，否则本地回显消失、只剩自己的笔画被漏掉。
        if (pending.length && sameStroke(pending[0], msg.stroke)) {
          strokes.push(pending.shift());
        } else if (!hasStroke(strokes, msg.stroke)) {
          strokes.push(msg.stroke);
        }
        redraw();
        return true;
      }
      if (msg.type === 'clear') {
        strokes = [];
        pending = [];
        current = null;
        redraw();
        return true;
      }
      if (msg.type === 'undo') {
        // postMessage 顺序保证本地那一笔在队尾，优先撤掉它
        if (pending.length) pending.pop();
        else strokes.pop();
        redraw();
        return true;
      }
      if (msg.type === 'gameover') {
        // 标准弹层会显示 msg.reason；在这里补一段积分摘要（不重复建弹层 ID）
        if (!msg.reason) {
          var rows = sortedScores(msg.scores);
          var parts = [];
          for (var i = 0; i < rows.length && i < 3; i++) {
            parts.push((i + 1) + '. ' + rows[i].name + ' ' + (rows[i].score || 0) + '分');
          }
          msg.reason = '最终积分：' + (parts.join(' ｜ ') || '无');
        }
        if (countdown) clearInterval(countdown);
        if (byId('answer-banner')) byId('answer-banner').hidden = true;
        return false; // 交给 RoomClient 显示标准结算弹层
      }
      return false;
    },

    onLobby: function (msg) {
      if (!msg.started) {
        byId('play-view').hidden = true;
        byId('room-view').hidden = false;
        strokes = [];
        pending = [];
        current = null;
        if (countdown) clearInterval(countdown);
        redraw();
      }
    },

    onState: function (msg) {
      applyState(msg);
    },

    onGameOver: function () {
      if (countdown) clearInterval(countdown);
      byId('guess-input').disabled = true;
      byId('guess-btn').disabled = true;
    }
  };

  /* ---------- 工具与输入事件 ---------- */
  function bindToolEvents() {
    var swatches = byId('swatches');
    if (swatches) {
      swatches.addEventListener('click', function (ev) {
        var btn = ev.target.closest ? ev.target.closest('.swatch') : null;
        if (!btn) return;
        color = btn.getAttribute('data-color') || color;
        var all = swatches.querySelectorAll('.swatch');
        for (var i = 0; i < all.length; i++) all[i].classList.remove('active');
        btn.classList.add('active');
      }, false);
    }
    var widths = byId('widths');
    if (widths) {
      widths.addEventListener('click', function (ev) {
        var btn = ev.target.closest ? ev.target.closest('.width-btn') : null;
        if (!btn) return;
        width = parseInt(btn.getAttribute('data-width'), 10) || 7;
        var all = widths.querySelectorAll('.width-btn');
        for (var i = 0; i < all.length; i++) all[i].classList.remove('active');
        btn.classList.add('active');
      }, false);
    }
    byId('undo-btn').onclick = function () { if (room) room.send({ action: 'undo' }); };
    byId('clear-btn').onclick = function () { if (room) room.send({ action: 'clear' }); };
    byId('hint-btn').onclick = function () { if (room) room.send({ action: 'hint' }); };

    var form = byId('guess-form');
    if (form) {
      form.addEventListener('submit', function (ev) {
        if (ev.preventDefault) ev.preventDefault();
        var input = byId('guess-input');
        var text = input.value.replace(/^\s+|\s+$/g, '');
        if (!text || !room) return;
        // 猜测由服务器校验，首猜中者结束本轮；结果通过 chat 广播回来
        room.send({ action: 'guess', text: text });
        input.value = '';
        input.focus();
      }, false);
    }
  }

  /* ---------- 启动（本游戏仅联机，没有单机模式） ---------- */
  bindCanvasEvents();
  bindToolEvents();
  redraw();

  room = new RoomClient('drawguess', hooks);
  window.drawguessRoom = room;

  // 统一开局封面：只挡首屏大厅，不干涉房间内的房主“开始游戏”。
  // 从联机广场 deep link 进来（?room=）直接进房，不要弹规则封面。
  var startGate = document.getElementById('start-gate');
  var deepLink = /[?&](room=|mode=online(?:&|$))/.test(location.search);
  if (startGate && !deepLink) {
    var startButton = document.getElementById('start-game-btn');
    if (startButton) {
      startButton.addEventListener('click', function () {
        startGate.hidden = true;
      });
    }
  } else if (startGate) {
    startGate.hidden = true;
  }
  if (deepLink) room.joinFromQuery();
}());
