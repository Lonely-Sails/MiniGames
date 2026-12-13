/* 方形图标与横版封面共用同一组矢量角色。 */
(function () {
  'use strict';

  function card(x, y, angle, color, symbol) {
    return '<g transform="translate(' + x + ' ' + y + ') rotate(' + angle + ')" stroke="#543938">' +
      '<rect x="-26" y="-38" width="52" height="79" rx="7" fill="#cb8a6c"/>' +
      '<rect x="-26" y="-40" width="52" height="78" rx="7" fill="#fffaf0"/>' +
      '<rect x="-21" y="-35" width="42" height="68" rx="4" fill="' + color + '" stroke="none"/>' +
      '<path d="M-21 18 21-21v51q0 3-4 3h-34q-4 0-4-4Z" fill="#622c38" opacity=".12" stroke="none"/>' +
      '<path d="M-15-23v-6h6M15 21v6H9" stroke="#fff" stroke-width="3"/>' +
      '<circle r="17" fill="#fff9e7" stroke-width="1.6"/>' + symbol + '</g>';
  }

  var icons = {
    cards: card(40, 62, -26, '#509cd1', '<path d="m-5-9 12 9-12 9Z" fill="#509cd1"/>') +
      card(81, 61, 24, '#ffbd43', '<circle r="8" fill="#ffbd43"/>') +
      card(61, 56, -5, '#f66454', '<path d="M-9-11H9v5L0 11h-7L2-5H-9Z" fill="#f66454" stroke-width="1.8"/>'),

    snake:
      '<g stroke="#284c3c">' +
        '<path d="M75 61Q92 64 91 83C89 107 62 108 39 105 23 103 14 94 12 81q0-4 4-1c8 8 23 6 32 5-23-17-14-41 4-47Z" fill="#76c85d"/>' +
        '<path d="M49 55Q28 74 57 87 38 96 19 88q10 16 42 13Q82 101 86 85Z" fill="#49a45f" stroke="none"/>' +
        '<path d="M57 83Q36 66 55 54L77 60Q105 91 64 98Z" stroke="none" fill="#87d667"/>' +
        '<path d="M57 83q13-1 17 6M35 88l2 6m-9-6 1 3" stroke="#40945a" stroke-width="3.5"/>' +
        '<path d="M58 62q-14 10 9 21 13 6-2 16 30-9 10-37" fill="#f8ed98" stroke="none"/>' +
        '<path d="M32 48Q25 12 53 13q17-1 21 17 21 3 18 21-3 19-31 17Q33 67 32 48Z" fill="#88d767"/>' +
        '<path d="M39 33q1-13 14-13" stroke="#c6f3a1" stroke-width="4"/>' +
        '<path d="M42 57Q60 46 89 55 75 75 42 57" fill="#fbf3ae" stroke="none"/>' +
        '<ellipse cx="55" cy="39" rx="7" ry="9" fill="#243c36"/><circle cx="57" cy="36" r="2.7" stroke="none" fill="white"/>' +
        '<path d="M66 49q2 7 10 4m5-12v1" stroke-width="3"/>' +
        '<ellipse cx="45" cy="50" rx="6" ry="3.5" fill="#ff9d84" stroke="none"/>' +
      '</g>' +
      '<g transform="translate(98 85) rotate(12)" stroke="#633935">' +
        '<path d="M0-9q15-7 15 8 0 9-8 15-3 2-7 0-7 4-13-7-9-24 13-16Z" fill="#ff6256"/>' +
        '<path d="M0-9q0-6-4-9M0-12q2-12 14-10-1 11-14 10Z" fill="#67b660" stroke-width="2.3"/>' +
        '<path d="M-10 1q0-4 3-5" stroke="#fff3d6" stroke-width="3.5"/>' +
      '</g>',

    brush:
      '<g transform="rotate(-10 52 60)" stroke="#553c34">' +
        '<rect x="16" y="21" width="72" height="82" rx="6" fill="#eb9366"/>' +
        '<rect x="16" y="17" width="72" height="81" rx="6" fill="#fffdf5"/>' +
        '<path d="M29 12v12m15-12v12m15-12v12m15-12v12" stroke-width="6"/>' +
        '<path d="M29 13v8m15-8v8m15-8v8m15-8v8" stroke="#b2a199" stroke-width="2"/>' +
        '<path d="M31 61q-1-6 3-11l1-11 11 7q6-2 12 0l11-7v12q5 6 3 13-3 10-21 10T31 61Z" fill="#ffcb64" stroke-width="2.5"/>' +
        '<path d="M43 56v3m17-3v3m-13 4q2 3 5 0 2 3 5 0M26 61l9 2m-8 5 8-2m32-3 9-2m-9 5 9 2" stroke-width="2"/>' +
        '<path d="M30 85q8-6 14-2t13 0 11 1" stroke="#f27c66" stroke-width="4"/>' +
      '</g>' +
      '<g transform="translate(90 67) rotate(31)" stroke="#593c34">' +
        '<rect x="-9" y="-43" width="18" height="28" rx="6" fill="#ff8776"/>' +
        '<path d="M-9-30H9v55L0 43l-9-18Z" fill="#ffb637"/>' +
        '<path d="M-3-19v41" stroke="#ffe89d" stroke-width="5"/>' +
        '<path d="M-9 25H9L0 43Z" fill="#ffe3b5"/><path d="M-4 36H4L0 43Z" fill="#593c34"/>' +
        '<path d="M-10-32h20v10h-20Z" fill="#94c2be"/>' +
      '</g>',

    fish:
      '<g stroke="#274661" transform="rotate(8 60 59)">' +
        '<path d="M34 40Q48 9 78 20L67 38m-34 41q13 31 37 20L60 84" fill="#3b88bf"/>' +
        '<path d="M36 58Q2 21 7 46q1 9 7 15Q-6 98 34 73Z" fill="#ffa949"/>' +
        '<path d="M25 63Q35 23 73 30q35 5 35 37 0 27-38 26Q39 92 25 63Z" fill="#56b8ec"/>' +
        '<path d="M31 68q21 5 34-6 15-10 41 2 4 28-37 27-26-1-38-23" stroke="none" fill="#fff4d3"/>' +
        '<path d="M49 43q12-8 25-5" stroke="#a9e9ff" stroke-width="4"/>' +
        '<path d="M55 62Q35 53 39 65q6 16 18 5" fill="#ffb64f" stroke-width="2.5"/>' +
        '<ellipse cx="82" cy="54" rx="8.5" ry="10" fill="#203c53"/><circle cx="84" cy="51" r="3" fill="#fff" stroke="none"/>' +
        '<ellipse cx="73" cy="68" rx="7" ry="4" fill="#ffac94" stroke="none"/>' +
        '<path d="M89 68q4 7 11 1" stroke-width="3"/>' +
      '</g>' +
      '<g stroke="#4884ad" fill="#ecffff" stroke-width="2"><circle cx="104" cy="30" r="6"/><circle cx="91" cy="16" r="3.5"/></g>'
  };

  function svg(game) {
    return '<svg class="game-icon" viewBox="0 0 120 120" aria-hidden="true" fill="none" stroke-width="3" ' +
      'stroke-linecap="round" stroke-linejoin="round">' + (icons[game.icon] || icons.snake) + '</svg>';
  }

  // 小图标共用圆头墨线，适配侧栏标题和结算卡。
  var marks = {
    trophy: '<path fill="#ffcc57" d="M10 10H3q0 11 10 11m17-11h7q0 11-10 11M18 24h4v8h-4zM9 6h22q0 20-11 20T9 6ZM12 36q0-5 4-5h8q4 0 4 5Z"/><path fill="#fff9d8" stroke="none" d="m20 9 2 4 4 1-3 3 .6 4-3.6-2-4 2 1-4-3-3 4-1Z"/>',
    pad: '<path fill="#85d6b0" d="M20 10C9 5 5 9 3 26q0 11 10 1l2-2h10q12 14 12 1C35 9 31 5 20 10Z"/><path d="M8 17h9m-4-4v9"/><circle cx="29" cy="16" r="3" fill="#ff947b"/><circle cx="24" cy="21" r="2" fill="#ffdc83"/>',
    bolt: '<path fill="#ffd066" d="m21 4 9 1-6 12h8L14 37l3-15H8Z"/>',
    book: '<path fill="#ffb093" d="M9 6h24v29H9q-4 0-4-5V11q0-5 4-5Z"/><path fill="#fffbe9" d="M32 27H10q-8 4 0 8h22Z"/><path d="M13 13h12m-12 6h7"/>',
    chat: '<path fill="#acddfa" d="M11 5h18q7 0 7 8v9q0 8-8 8h-9L8 36l1-7q-6-1-6-8v-8q0-8 8-8Z"/><path d="M12 15v2m15-2v2m-11 4q3 4 7 0"/>',
    paint: '<path fill="#ffe8b1" d="M34 24c-3 3-12-2-12 4q4 9-6 7C-4 31 1 4 21 4c15 0 19 14 13 20Z"/><circle cx="11" cy="21" r="3.5" fill="#8fd4b0"/><circle cx="18" cy="12" r="3.5" fill="#ff9373"/><circle cx="28" cy="15" r="3.5" fill="#7acaff"/>',
    bunny: '<path fill="#fff9e9" d="M13 17C0 3 14-4 19 15h3C26-4 40 2 28 17 45 40-4 44 13 17Z"/><path d="M14 24v1m12-1v1m-8 2q2 4 4 0"/><path d="M11 28h2m14 0h2" stroke="#ff9580"/>',
    pause: '<circle cx="20" cy="20" r="17" fill="#ffdc80"/><path d="M15 14v12m10-12v12" stroke-width="5"/>'
  };
  function doodle(name) {
    return '<svg class="doodle" viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="#314b42" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">' + marks[name] + '</svg>';
  }
  var labels = document.querySelectorAll('[data-mark]');
  for (var k = 0; k < labels.length; k++) {
    labels[k].insertAdjacentHTML('afterbegin', doodle(labels[k].getAttribute('data-mark')));
  }
  window.GameIcons = { doodle: doodle, svg: svg, icons: icons };
  var nodes = document.querySelectorAll('[data-icon]');
  for (var i = 0; i < nodes.length; i++) {
    nodes[i].innerHTML = svg({ icon: nodes[i].getAttribute('data-icon') });
  }
}());
