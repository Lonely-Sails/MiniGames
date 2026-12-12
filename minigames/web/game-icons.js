/* 游戏图标：所有图标统一使用 120×120 正方形画布、居中构图，
   viewBox 与 preserveAspectRatio 保证在任何容器里都居中不偏移。 */
(function () {
  'use strict';

  var ICONS = {
    cards:
      '<rect x="14" y="22" width="60" height="80" rx="8" fill="#fff" stroke="#e0d8cd" stroke-width="2" transform="rotate(-13 44 62)"/>' +
      '<text x="44" y="79" text-anchor="middle" font-size="34" font-weight="700" fill="#d9746a" transform="rotate(-13 44 62)">◆</text>' +
      '<rect x="43" y="19" width="60" height="80" rx="8" fill="#fff" stroke="#e0d8cd" stroke-width="2" transform="rotate(4 73 59)"/>' +
      '<text x="73" y="76" text-anchor="middle" font-size="34" font-weight="700" fill="#5e9fb0" transform="rotate(4 73 59)">●</text>' +
      '<rect x="52" y="28" width="60" height="80" rx="8" fill="#fffdf6" stroke="#e5dcc8" stroke-width="2" transform="rotate(16 82 68)"/>' +
      '<text x="82" y="85" text-anchor="middle" font-size="36" font-weight="700" fill="#c9a24a" transform="rotate(16 82 68)">✦</text>',
    snake:
      '<path d="M22 84h24c8 0 13-5 13-13V48c0-8 5-13 13-13h16" fill="none" stroke="#5e9e83" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="88" cy="35" r="7" fill="#fff"/><circle cx="90" cy="35" r="3" fill="#3d5b50"/>' +
      '<circle cx="88" cy="83" r="10" fill="#e08477"/><circle cx="84" cy="79" r="3" fill="#fff" opacity=".8"/>',
    brush:
      '<rect x="20" y="22" width="66" height="76" rx="8" fill="#fff" stroke="#e5dcd1" stroke-width="2"/>' +
      '<path d="M31 80c6-20 14-9 21-26 5-12 13 11 21-6 5-11 13 10 19-3" fill="none" stroke="#d09a72" stroke-width="6" stroke-linecap="round"/>' +
      '<path d="M83 85l25-25 8 8-25 25-12 4z" fill="#d09a72"/>' +
      '<path d="M92 96l8 8" stroke="#a9774f" stroke-width="6" stroke-linecap="round"/>',
    fish:
      '<circle cx="60" cy="60" r="44" fill="#eaf1f7"/>' +
      '<path d="M30 60c18-24 49-27 72-3-23 25-54 22-72 3z" fill="#6f9ac1"/>' +
      '<path d="M102 56l24-18v37z" fill="#5c88b0"/>' +
      '<circle cx="52" cy="55" r="3.5" fill="#fff"/><circle cx="53" cy="55" r="1.8" fill="#334"/>' +
      '<circle cx="111" cy="32" r="5" fill="#9fc7db"/><circle cx="122" cy="44" r="2.5" fill="#9fc7db"/>'
  };

  var FALLBACK = ICONS.snake;

  function svg(game) {
    var body = ICONS[game.icon] || FALLBACK;
    return '<svg class="game-icon" viewBox="0 0 120 120" preserveAspectRatio="xMidYMid meet" ' +
      'role="img" aria-label="' + game.title + ' 图标">' + body + '</svg>';
  }

  window.GameIcons = { svg: svg, icons: ICONS };
}());
