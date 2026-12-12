/* 通用 WebSocket 客户端：自动选 ws/wss、断线重连、JSON 消息分发。 */
(function (global) {
  'use strict';

  function GameSocket(onMessage, onStatus) {
    this.onMessage = onMessage || function () {};
    this.onStatus = onStatus || function () {};
    this.ws = null;
    this.closed = false;
    this.retry = 0;
    this.timer = null;
    this.queue = [];
    this.connect();
  }

  GameSocket.prototype.connect = function () {
    var self = this;
    var scheme = location.protocol === 'https:' ? 'wss://' : 'ws://';
    var url = scheme + location.host + '/ws';
    var ws;
    try {
      ws = new WebSocket(url);
    } catch (err) {
      this._schedule();
      return;
    }
    this.ws = ws;
    ws.onopen = function () {
      self.retry = 0;
      self.onStatus('open');
      var pending = self.queue;
      self.queue = [];
      for (var i = 0; i < pending.length; i++) {
        try { ws.send(JSON.stringify(pending[i])); } catch (err) {}
      }
    };
    ws.onmessage = function (event) {
      var msg;
      try { msg = JSON.parse(event.data); } catch (err) { return; }
      self.onMessage(msg);
    };
    ws.onclose = function () {
      self.onStatus('closed');
      if (!self.closed) self._schedule();
    };
    ws.onerror = function () { try { ws.close(); } catch (err) {} };
  };

  GameSocket.prototype._schedule = function () {
    var self = this;
    if (this.closed || this.timer) return;
    this.retry += 1;
    var delay = Math.min(500 * this.retry, 3000);
    this.timer = setTimeout(function () {
      self.timer = null;
      self.connect();
    }, delay);
  };

  GameSocket.prototype.send = function (message) {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(message));
      return true;
    }
    if (this.queue.length < 20) this.queue.push(message);
    return false;
  };

  GameSocket.prototype.close = function () {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.ws) { try { this.ws.close(); } catch (err) {} }
  };

  global.GameSocket = GameSocket;
})(window);
