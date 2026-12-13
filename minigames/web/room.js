/* 通用联机房间界面：创建 / 加入 / 大厅成员 / 结果弹层。
   依赖 net.js 的 GameSocket，两种游戏共用。 */
(function (global) {
  'use strict';

  function byId(id) { return document.getElementById(id); }
  function text(el, value) { if (el) el.textContent = value; }
  // URL 里的百分号编码可能被手工改坏，解码失败时保留原文而不是抛异常。
  function decodeQuery(value) {
    try { return decodeURIComponent(value); } catch (err) { return value; }
  }

  function RoomClient(kind, hooks) {
    this.kind = kind;
    this.hooks = hooks || {};
    this.state = null;
    this.status = 'connecting';
    this.sock = new GameSocket(this.onMessage.bind(this), this.onStatus.bind(this));
    this.bindUI();
  }

  RoomClient.prototype.onStatus = function (status) {
    this.status = status;
    text(byId('net-status'), status === 'open' ? '已连接' : '连接中…');
  };

  RoomClient.prototype.onMessage = function (msg) {
    // 游戏可先看一条消息（如自定义聊天/笔迹），返回 true 表示已自行处理。
    if (this.hooks.onMessage && this.hooks.onMessage(msg)) return;
    if (msg.type === 'joined') {
      this.code = msg.code;
      this.me = msg.id;
      text(byId('room-code'), msg.code);
      this.hide('entry-view');
      this.show('room-view');
    } else if (msg.type === 'lobby') {
      this.state = msg;
      if (!msg.started) {
        this.hide('result-overlay');
        this.show('room-view');
      }
      this.renderLobby(msg);
      if (this.hooks.onLobby) this.hooks.onLobby(msg);
    } else if (msg.type === 'state') {
      this.state = msg;
      if (this.hooks.onState) this.hooks.onState(msg);
    } else if (msg.type === 'gameover') {
      if (this.hooks.onGameOver) this.hooks.onGameOver(msg);
      this.showResult(msg);
    } else if (msg.type === 'error') {
      alert(msg.message || '出错了');
    }
  };

  RoomClient.prototype.bindUI = function () {
    var self = this;

    byId('create-room-btn').onclick = function () {
      var name = byId('player-name').value.trim() || '玩家';
      self.sock.send({ action: 'create', kind: self.kind, name: name });
    };

    byId('join-room-btn').onclick = function () {
      var name = byId('join-name').value.trim() || '玩家';
      var code = byId('room-input').value.trim();
      if (!code) { alert('请输入房间号'); return; }
      self.sock.send({ action: 'join', code: code, name: name });
    };

    byId('copy-code-btn').onclick = function () {
      var value = self.code || '';
      if (!value) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(value);
      } else {
        var input = byId('room-code');
        var range = document.createRange();
        range.selectNodeContents(input);
        var selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
      text(byId('copy-hint'), '已复制');
      setTimeout(function () { text(byId('copy-hint'), ''); }, 1500);
    };

    byId('start-btn').onclick = function () {
      self.sock.send({ action: 'start' });
    };

    byId('leave-btn').onclick = function () {
      if (confirm('确定要离开房间吗？')) location.reload();
    };

    byId('again-btn').onclick = function () {
      self.sock.send({ action: 'again' });
      self.hide('result-overlay');
    };

    byId('result-leave-btn').onclick = function () { location.reload(); };
  };

  RoomClient.prototype.send = function (message) {
    this.sock.send(message);
  };

  RoomClient.prototype.show = function (id) {
    var el = byId(id);
    if (el) el.hidden = false;
  };

  RoomClient.prototype.hide = function (id) {
    var el = byId(id);
    if (el) el.hidden = true;
  };

  RoomClient.prototype.renderLobby = function (state) {
    var self = this;
    var list = byId('lobby-players');
    if (list) {
      list.innerHTML = '';
      state.players.forEach(function (p) {
        var row = document.createElement('div');
        row.className = 'lobby-player' + (p.id === state.host ? ' is-host' : '');
        row.textContent = p.name + (p.id === state.host ? ' · 房主' : '');
        row.insertAdjacentHTML('afterbegin', window.GameIcons.doodle(p.id === state.host ? 'trophy' : 'bunny'));
        list.appendChild(row);
      });
    }
    var startBtn = byId('start-btn');
    if (startBtn) {
      var me = null;
      for (var i = 0; i < state.players.length; i++) {
        if (self.me && state.players[i].id === self.me) { me = state.players[i]; break; }
      }
      var canStart = state.players.length >= 2 && (me ? me.id === state.host : true);
      startBtn.disabled = !canStart;
      text(byId('lobby-hint'), state.started ? '对局进行中' :
        (state.players.length < 2 ? '还需要至少一位玩家' : '人数到齐，房主可以开始'));
    }
  };

  /* 联机广场跳转过来时，URL 带 room / name，自动进入联机模式并加入房间。 */
  RoomClient.prototype.joinFromQuery = function () {
    var params = location.search.substring(1).split('&');
    var query = {};
    for (var i = 0; i < params.length; i++) {
      var pair = params[i].split('=');
      if (pair.length === 2) query[decodeQuery(pair[0])] = decodeQuery(pair[1]);
    }
    if (!query.room) return false;
    var name = query.name || '玩家';
    var nameInput = byId('player-name');
    if (nameInput) nameInput.value = name;
    var joinName = byId('join-name');
    if (joinName) joinName.value = name;
    var roomInput = byId('room-input');
    if (roomInput) roomInput.value = query.room.toUpperCase();
    this.sock.send({ action: 'join', code: query.room.toUpperCase(), name: name });
    return true;
  };

  RoomClient.prototype.setMe = function (id) {
    this.me = id;
  };

  RoomClient.prototype.showResult = function (msg) {
    text(byId('result-title'), msg.winner ? (msg.winner + ' 获胜！') : '对局结束');
    text(byId('result-detail'), msg.reason || '');
    var again = byId('again-btn');
    if (again) again.hidden = !(this.state && this.me && this.me === this.state.host);
    this.show('result-overlay');
  };

  global.RoomClient = RoomClient;
})(window);
