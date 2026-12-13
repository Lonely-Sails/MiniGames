/* 从注册表加载游戏。筛选与随机选择也适用于后备卡片。 */
(function () {
  'use strict';

  var grid = document.getElementById('game-grid');
  var filters = document.querySelector('.filters');
  var random = document.getElementById('random-game');
  var selected = 'all';
  var players = { uno: '1–4', snake: '1–8', drawguess: '2–8', fish: '1–8' };

  function cardFor(game) {
    var online = game.id === 'drawguess';
    var count = players[game.id] ? players[game.id] + ' 人 · ' : '';
    return '<a class="game-card art-' + game.id + '" href="' + game.url +
      '" data-mode="' + (online ? 'online' : 'solo') + '">' +
      '<div class="card-art">' + window.GameIcons.svg(game) + '</div>' +
      '<div class="card-body"><h3>' + game.title + '</h3>' +
      '<p>' + game.subtitle + '</p>' +
      '<span class="card-meta">' + count + (online ? '仅联机' : '单机/联机') + '</span></div></a>';
  }

  function filterGames(mode) {
    selected = mode;
    var count = 0;
    var i;
    for (i = 0; i < filters.children.length; i++) {
      var button = filters.children[i];
      button.setAttribute('aria-pressed', button.getAttribute('data-filter') === mode ? 'true' : 'false');
    }
    for (i = 0; i < grid.children.length; i++) {
      var card = grid.children[i];
      card.hidden = mode !== 'all' && card.getAttribute('data-mode') !== mode;
      if (!card.hidden) count++;
    }
    document.getElementById('game-count').textContent = count;
    random.disabled = !count;
  }

  filters.onclick = function (event) {
    var mode = event.target.getAttribute('data-filter');
    if (mode) filterGames(mode);
  };
  random.onclick = function () {
    var choices = grid.querySelectorAll('a:not([hidden])');
    if (choices.length) choices[Math.floor(Math.random() * choices.length)].click();
  };
  filters.hidden = random.hidden = false;

  var req = new XMLHttpRequest();
  req.open('GET', '/api/games', true);
  req.onreadystatechange = function () {
    if (req.readyState !== 4 || req.status !== 200) return;
    try {
      var games = JSON.parse(req.responseText);
      if (!games.length) return;
      grid.innerHTML = games.map(cardFor).join('');
      filterGames(selected);
    } catch (err) { /* 保留后备卡片 */ }
  };
  req.send(null);
}());
