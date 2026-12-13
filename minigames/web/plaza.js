/* 联机广场：通过 WebSocket 实时接收房间列表，一键跳转到游戏并自动加入。 */
(function () {
  'use strict';

  var GAMES = [
    { id: 'uno', title: 'UNO 纸牌', icon: 'cards', accent: '#e08477' },
    { id: 'snake', title: '贪吃蛇', icon: 'snake', accent: '#7fb69a' },
    { id: 'drawguess', title: '你画我猜', icon: 'brush', accent: '#d09a72' },
    { id: 'fish', title: '大鱼吃小鱼', icon: 'fish', accent: '#6f9ac1' }
  ];

  function byId(id) { return document.getElementById(id); }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function nameValue() {
    var v = byId('join-name').value.trim();
    return v || '玩家';
  }

  var socket = new GameSocket(function (msg) {
    if (msg.type === 'rooms') render(msg.rooms || []);
  }, function (status) {
    byId('plaza-status').textContent = status === 'open' ? '已连接' : '连接中…';
  });

  function joinRoom(kind, code) {
    var value = (code || byId('join-code').value).trim().toUpperCase();
    if (!value) { alert('请输入房间号'); return; }
    var name = encodeURIComponent(nameValue());
    location.href = '/play/' + kind + '?room=' + encodeURIComponent(value) + '&name=' + name;
  }

  function render(rooms) {
    byId('room-total').textContent = rooms.length;
    var groups = byId('plaza-groups');
    groups.innerHTML = '';

    GAMES.forEach(function (game) {
      var list = rooms.filter(function (r) { return r.kind === game.id; });
      var section = document.createElement('section');
      section.className = 'game-group art-' + game.id;
      section.style.setProperty('--game-accent', game.accent);
      var head = '<div class="game-group-head">' +
        '<span class="chip">' + window.GameIcons.svg(game) + '</span>' +
        '<h2>' + game.title + '</h2>' +
        '<span class="count">' + list.length + ' 个房间</span>' +
        '<a class="btn small" href="/play/' + game.id + '?mode=online" aria-label="去' +
        game.title + '创建房间">＋ 去建房</a></div>';
      var body = '';
      if (!list.length) {
        body = '<div class="empty">暂无房间</div>';
      } else {
        body = '<div class="room-grid">' + list.map(function (r) {
          var full = r.count >= r.capacity;
          var state = r.started ? '<span class="room-state playing">对局中</span>'
                                : '<span class="room-state waiting">等待中</span>';
          var canJoin = !r.started && !full;
          var players = (r.players || []).map(function (n) {
            return '<span>' + escapeHtml(n) + '</span>';
          }).join('');
          var button = canJoin
            ? '<button class="btn primary small" type="button" data-join="' + escapeHtml(r.kind) +
              '" data-code="' + escapeHtml(r.code) + '">加入房间</button>'
            : '<button class="btn small" type="button" disabled>' +
              (r.started ? '对局中' : '已满') + '</button>';
          return '<div class="room-card">' +
            '<div class="room-card-top"><span class="room-code">' + escapeHtml(r.code) +
            '</span>' + state + '</div>' +
            '<p class="room-meta">房主 <b>' + escapeHtml(r.host || '-') + '</b> · ' +
            r.count + '/' + r.capacity + ' 人</p>' +
            '<div class="room-players">' + (players || '<span>暂无玩家</span>') + '</div>' +
            button + '</div>';
        }).join('') + '</div>';
      }
      section.innerHTML = head + body;
      groups.appendChild(section);
    });

    var buttons = groups.querySelectorAll('[data-join]');
    for (var i = 0; i < buttons.length; i++) {
      (function (button) {
        button.onclick = function () { joinRoom(button.getAttribute('data-join'), button.getAttribute('data-code')); };
      })(buttons[i]);
    }
  }

  byId('join-btn').onclick = function () { joinRoom(byId('join-game').value, ''); };
  byId('join-code').addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') joinRoom(byId('join-game').value, '');
  });
  socket.send({ action: 'list' });
}());
