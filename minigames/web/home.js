/* 主页少量交互：从 API 读取游戏注册表 + 页脚时钟。
   即使 API 不可用，HTML 里的静态卡片也能正常导航。 */
(function () {
  'use strict';

  var tags = {
    uno: ['棋牌', '1 - 4 人'], snake: ['街机', '1 - 8 人'],
    drawguess: ['派对', '2 - 8 人 · 仅联机'], fish: ['休闲', '1 - 8 人']
  };

  function artFor(game) {
    return window.GameIcons.svg(game);
  }

  function cardFor(game) {
    var tagList = tags[game.id] || ['小游戏'];
    return '<a class="game-card" href="' + game.url + '" style="--game-accent:' + game.accent + '">' +
      '<div class="card-art art-' + game.id + '">' + artFor(game) + '</div>' +
      '<div class="card-body">' +
        '<div class="card-tags"><span>' + tagList[0] + '</span><span>' + tagList[1] + '</span></div>' +
        '<h3>' + game.title + '</h3>' +
        '<p class="card-sub">' + game.subtitle + '</p>' +
        '<p class="card-desc">' + game.description + '</p>' +
        '<span class="card-cta">开始游戏 <span aria-hidden="true">→</span></span>' +
      '</div></a>';
  }

  function loadGames() {
    var req = new XMLHttpRequest();
    req.open('GET', '/api/games', true);
    req.onreadystatechange = function () {
      if (req.readyState !== 4 || req.status !== 200) return;
      try {
        var games = JSON.parse(req.responseText);
        if (!games.length) return;
        document.getElementById('game-grid').innerHTML = games.map(cardFor).join('');
        document.getElementById('game-count').textContent = games.length;
      } catch (err) { /* 保留静态后备卡片 */ }
    };
    req.send(null);
  }

  function tickClock() {
    var now = new Date();
    function two(n) { return (n < 10 ? '0' : '') + n; }
    document.getElementById('clock').textContent =
      two(now.getHours()) + ':' + two(now.getMinutes());
  }

  function renderFallbackIcons() {
    var nodes = document.querySelectorAll('.card-art[data-icon]');
    var i;
    for (i = 0; i < nodes.length; i++) {
      nodes[i].innerHTML = window.GameIcons.svg({ icon: nodes[i].getAttribute('data-icon'), title: '游戏图标' });
    }
  }

  loadGames();
  renderFallbackIcons();
  tickClock();
  setInterval(tickClock, 30000);
}());
