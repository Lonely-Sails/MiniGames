/* 大鱼吃小鱼 · 单机模拟 + 服务器权威联机
   ES5 / var + IIFE；图形全部用 Canvas 绘制，无外部依赖与请求。
   两种模式共用 renderWorld() 与 drawFish()，保证画面一致。 */
(function () {
  'use strict';

  /* ---------- 常量与工具 ---------- */
  var WORLD_W = 1600;
  var WORLD_H = 1000;
  var MATCH_SECONDS = 150;
  var START_MASS = 20;
  var RESPAWN_SECONDS = 3;
  var BOOST_SECONDS = 8;       // 护盾 / 生长持续时间（服务端约定）
  var EAT_RATIO = 0.85;        // 只能吃体重小于自身 85% 的鱼
  var DASH_COST = 30;
  var DASH_BONUS = 2.3;        // 冲刺期间速度倍率
  var DASH_SECONDS = 0.5;
  var ENERGY_REGEN = 12;       // 每秒恢复体力
  var ACCENT = '#46b5ed';      // 安静海蓝强调色
  var ACCENT_SOFT = 'rgba(111,154,193,.22)';

  // boids 群集 / 躲避 / 转弯 参数（仅单机模拟使用，联机仍由服务器权威计算）
  var BOID_VIEW = 110;         // 邻居感知半径
  var BOID_SEPARATE = 46;      // 分离半径（避免挤在一起，留出身位间隙）
  var BOID_WEIGHTS = { separation: 2.2, alignment: 0.45, cohesion: 0.35 };
  var FLEE_VIEW = 175;         // 玩家/电脑鱼威胁感知半径
  var FLEE_VIEW_BIG = 300;     // 已长大的玩家威胁感知半径
  var MAX_TURN = 3.2;          // 玩家/电脑鱼最大角速度（弧度/秒）
  var MAX_TURN_BOID = 2.4;     // 中立鱼最大角速度
  var EAT_FADE = 0.5;          // 被吃时的缩小淡出动画时长（秒）
  var EAT_PUFF = '#ffffef';    // 吞噬特效颜色
  var WALL_BAND = 16;          // 海域边界警示带宽度（世界像素）
  var CURRENT_ARROW_STEP = 210; // 洋流箭头网格间距（世界像素）
  var CURRENT_PUSH = 40;       // boids 期望速度里顺流的权重
  var FISH_GAP = 0.92;         // 鱼身碰撞半径系数（防止视觉重叠）
  // 稀有道具「缓流」：拾取后全世界除自己外都慢下来，方便追上灵活的小鱼
  var SLOW_TYPE = 'slow';
  var SLOW_CHANCE = 0.07;      // 生成概率：约 7%，比较稀有
  var SLOW_SECONDS = 5;        // 持续时间（秒）
  var SLOW_FACTOR = 0.32;      // 其它鱼/玩家的速度倍率（自己不受影响）
  var SLOW_COLOR = '#5c86ad';

  var BOT_COLORS = ['#ffb550', '#99d56d', '#d6a4e5', '#5ad1bd', '#ff8c73', '#8ca8ed'];
  var NAME_COLORS = [ACCENT, '#c0836a', '#8fa95e', '#b07fa5', '#5f9d92', '#c2a45a'];

  function byId(id) { return document.getElementById(id); }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function dist2(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }
  function baseSpeed(mass) {
    // 体重越大游得越慢（与服务端口径接近：约 210 / sqrt(mass/20)）
    return 210 / Math.sqrt(Math.max(6, mass) / START_MASS);
  }
  function fishRadius(mass) { return 6 + Math.sqrt(Math.max(1, mass)) * 2.4; }
  /* 鱼身碰撞半径：比可视半径略大一点，保证彼此不重叠。 */
  function fishBodyRadius(mass) { return fishRadius(mass) * FISH_GAP; }
  /* 把 current 角度按最大角速度平滑转向 target，返回新角度（弧度）。 */
  function turnToward(current, target, maxStep) {
    var diff = (target - current) % (Math.PI * 2);
    if (diff > Math.PI) diff -= Math.PI * 2;
    if (diff < -Math.PI) diff += Math.PI * 2;
    if (diff > maxStep) diff = maxStep;
    if (diff < -maxStep) diff = -maxStep;
    return current + diff;
  }
  function formatTime(sec) {
    sec = Math.max(0, sec | 0);
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  /* ---------- 共用绘制层 ---------- */
  /* state 形状与服务端 state 一致：{world,current,players,fish,powerups,me}
     cam 为 {x,y}（镜头左上角的世界坐标）。 */
  // 联机时服务端会立刻移除被吃的鱼；这里记住消失的鱼，补一段缩小淡出动画。
  var ghostFish = [];
  var knownFish = {}; // 上一帧出现的鱼 id -> {x,y,dir,mass,color}，用于捕捉消失瞬间
  var knownPowerups = {}; // 上一帧出现的道具 id -> {x,y,type}，用于拾取特效
  var lastGhostTick = 0;
  function trackGhosts(state, tick) {
    var dt = lastGhostTick ? Math.min(.1, Math.max(0, tick - lastGhostTick)) : 0;
    lastGhostTick = tick;
    var seen = {};
    var fishes = state.fish || [];
    for (var i = 0; i < fishes.length; i++) {
      var f = fishes[i];
      seen[f.id] = true;
      knownFish[f.id] = { x: f.x, y: f.y, dir: f.dir || 0,
                          mass: f.mass, color: f.color || '#b8a27d' };
    }
    for (var id in knownFish) {
      if (!Object.prototype.hasOwnProperty.call(knownFish, id) || seen[id]) continue;
      // 这条鱼上一帧还在、这一帧没了：大概率是被吃了（也可能是重连，动画很短可接受）
      var old = knownFish[id];
      ghostFish.push({ x: old.x, y: old.y, dir: old.dir, mass: old.mass,
                       color: old.color, remaining: EAT_FADE });
      puff(old.x, old.y, EAT_PUFF, 'eat');
      delete knownFish[id];
    }
    for (var g = ghostFish.length - 1; g >= 0; g--) {
      ghostFish[g].remaining -= dt;
      if (ghostFish[g].remaining <= 0) ghostFish.splice(g, 1);
    }
  }

  /* ---------- 粒子特效（世界坐标，按 tick 推算，单机/联机共用） ---------- */
  var particles = [];
  var POWERUP_COLORS = { shield: ACCENT, growth: '#8fa95e', slow: SLOW_COLOR };
  function puff(x, y, color, kind) {
    if (reducedMotion && reducedMotion.matches) return;
    var i, a, sp, n;
    if (kind === 'eat' || kind === 'power') {
      n = kind === 'eat' ? 7 : 9;
      // 扩散火花：向外飞散并缩小
      for (i = 0; i < n; i++) {
        a = (Math.PI * 2 * i) / n + Math.random() * 0.4;
        sp = (kind === 'eat' ? 40 : 60) + Math.random() * 45;
        particles.push({ x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
          born: effectTick, life: 0.45 + Math.random() * 0.25, size: 2 + Math.random() * 2,
          color: color, kind: 'spark' });
      }
      // 扩散圆环
      particles.push({ x: x, y: y, vx: 0, vy: 0, born: effectTick, life: 0.45,
        size: 8, color: color, kind: 'ring' });
    }
    // 上浮气泡：吞噬和拾取都来一点，轻盈感
    for (i = 0; i < 4; i++) {
      particles.push({ x: x + (Math.random() - 0.5) * 20, y: y + (Math.random() - 0.5) * 12,
        vx: (Math.random() - 0.5) * 22, vy: -20 - Math.random() * 30,
        born: effectTick, life: 0.6 + Math.random() * 0.5, size: 1.5 + Math.random() * 2.5,
        color: EAT_PUFF, kind: 'bubble' });
    }
  }
  function trackPowerupPuffs(state) {
    var seen = {};
    var powers = state.powerups || [];
    for (var i = 0; i < powers.length; i++) {
      var p = powers[i];
      seen[p.id] = true;
      knownPowerups[p.id] = { x: p.x, y: p.y, type: p.type || 'growth' };
    }
    for (var id in knownPowerups) {
      if (!Object.prototype.hasOwnProperty.call(knownPowerups, id) || seen[id]) continue;
      var old = knownPowerups[id];
      puff(old.x, old.y, POWERUP_COLORS[old.type] || ACCENT, 'power');
      delete knownPowerups[id];
    }
  }

  var effectTick = 0; // 由 renderWorld 每帧同步为当前 tick
  function drawParticles(ctx, cam, W, H) {
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      var age = effectTick - p.born;
      if (age < 0 || age > p.life) { particles.splice(i, 1); continue; }
      var t = age / p.life;
      var px = p.x + p.vx * age - cam.x;
      var py = p.y + p.vy * age - cam.y;
      if (px < -30 || py < -30 || px > W + 30 || py > H + 30) continue;
      ctx.save();
      ctx.globalAlpha = (1 - t) * (p.kind === 'ring' ? 0.9 : 0.85);
      if (p.kind === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(0.5, 2.5 * (1 - t));
        ctx.beginPath();
        ctx.arc(px, py, p.size + t * 34, 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.kind === 'bubble') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(px, py, p.size * (1 - t * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  function spot(ctx, x, y, rx, ry, color) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  // 远处的浅滩、水草和透光带只做轻微视差。
  function drawReef(ctx, cam, W, H, tick) {
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,242,.18)';
    for (var i = -1; i < 6; i++) {
      var x = i * 215 - cam.x * .1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 60, 0);
      ctx.lineTo(x - 150, H);
      ctx.lineTo(x - 265, H);
      ctx.fill();
    }
    ctx.translate(-cam.x * .24, H + (500 - cam.y) * .05);
    for (i = 0; i < 8; i++) {
      x = i * 168;
      spot(ctx, x, 32, 168, 74 + Math.cos(i * 3) * 23, '#79cace');
      for (var j = -2; j <= 2; j++) {
        var tip = j * 19 + Math.sin(tick + i) * 6;
        var h = 68 + Math.sin(i * 12 + j * 2) * 27;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.bezierCurveTo(x - 17, -h * .6, x + tip - 18, -h, x + tip, -h);
        ctx.quadraticCurveTo(x + tip + 13, -h, x, 0);
        ctx.fillStyle = j % 2 ? '#5ab8b7' : '#61c6b4';
        ctx.fill();
      }
    }
    for (i = 0; i < 8; i++) {
      x = i * 158;
      spot(ctx, x, 36, 132, 63 + Math.cos(i * 2) * 10, '#f2e4b9');
      spot(ctx, x, -16, 7, 3, '#dfcc9d');
      spot(ctx, x + 13, -19, 3, 2, '#dfcc9d');
    }
    ctx.restore();
  }

  function renderWorld(ctx, canvas, state, cam, tick) {
    // 逻辑像素尺寸（受 HiDPI setTransform 缩放后，canvas.width 是物理像素）
    var dpr = (ctx.getTransform && ctx.getTransform().a) || 1;
    var W = canvas.width / dpr;
    var H = canvas.height / dpr;
    effectTick = tick;
    if (reducedMotion && reducedMotion.matches) tick = 0;
    var world = state.world || { w: WORLD_W, h: WORLD_H };
    var cur = state.current || { x: 0, y: 0 };
    var i;
    // 单机用 f.eaten 自带动画；联机靠帧差补一段幽灵动画
    if (!state.local) trackGhosts(state, effectTick);
    else { ghostFish.length = 0; knownFish = {}; }
    trackPowerupPuffs(state);

    // 海水底色
    var water = ctx.createLinearGradient(0, 0, 0, H);
    water.addColorStop(0, '#ccf6ff');
    water.addColorStop(1, '#84d5ed');
    ctx.fillStyle = water;
    ctx.fillRect(0, 0, W, H);

    // 缓流生效时叠加淡蓝色调 + 边缘暗角，提示“时间变慢”
    var slowOn = false;
    var slowPlayers = state.players || [];
    for (var si = 0; si < slowPlayers.length; si++) {
      if (slowPlayers[si].slow) { slowOn = true; break; }
    }
    if (slowOn) {
      ctx.fillStyle = 'rgba(92,134,173,.10)';
      ctx.fillRect(0, 0, W, H);
      var vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3,
        W / 2, H / 2, Math.max(W, H) * 0.72);
      vg.addColorStop(0, 'rgba(92,134,173,0)');
      vg.addColorStop(1, 'rgba(64,96,130,.22)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, W, H);
    }

    drawReef(ctx, cam, W, H, tick);

    // 稳定分布的泡泡：用确定性伪随机（同一格永远同一位置），避免逐帧闪烁
    ctx.fillStyle = 'rgba(255,255,255,.56)';
    for (var bx = 0; bx < W / 90 + 2; bx++) {
      for (var by = 0; by < H / 90 + 2; by++) {
        var seedX = (bx * 37 + by * 13) % 97;
        var seedY = (bx * 19 + by * 53) % 89;
        var px = bx * 90 + seedX - ((cam.x * 0.15 + tick * 8) % 90);
        var py = by * 90 + seedY - ((cam.y * 0.15 + tick * 14) % 90);
        if (px < -8) px += W + 90;
        if (py < -8) py += H + 90;
        var r = 1.5 + ((seedX + seedY) % 4) * 0.6;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    function sx(x) { return x - cam.x; }
    function sy(y) { return y - cam.y; }

    // 海域边界：画在世界坐标系的边缘（镜头移动时能清楚看到边界随视野推移）
    function drawWorldBoundary() {
      var bx0 = sx(0), by0 = sy(0), bx1 = sx(world.w), by1 = sy(world.h);
      if (bx1 < -20 || by1 < -20 || bx0 > W + 20 || by0 > H + 20) return;
      ctx.save();
      // 外侧暗色遮罩：世界之外标记为不可越界
      ctx.fillStyle = 'rgba(52,74,96,.20)';
      ctx.fillRect(0, 0, W, Math.max(0, by0));
      ctx.fillRect(0, Math.min(H, by1), W, Math.max(0, H - by1));
      ctx.fillRect(0, 0, Math.max(0, bx0), H);
      ctx.fillRect(Math.min(W, bx1), 0, Math.max(0, W - bx1), H);
      // 内侧发光警示带
      var g;
      if (by0 < H && by0 > -WALL_BAND) {
        g = ctx.createLinearGradient(0, by0, 0, by0 + WALL_BAND);
        g.addColorStop(0, 'rgba(92,135,175,.55)'); g.addColorStop(1, 'rgba(92,135,175,0)');
        ctx.fillStyle = g; ctx.fillRect(bx0, by0, bx1 - bx0, WALL_BAND);
      }
      if (by1 > 0 && by1 < H + WALL_BAND) {
        g = ctx.createLinearGradient(0, by1, 0, by1 - WALL_BAND);
        g.addColorStop(0, 'rgba(92,135,175,.55)'); g.addColorStop(1, 'rgba(92,135,175,0)');
        ctx.fillStyle = g; ctx.fillRect(bx0, by1 - WALL_BAND, bx1 - bx0, WALL_BAND);
      }
      if (bx0 < W && bx0 > -WALL_BAND) {
        g = ctx.createLinearGradient(bx0, 0, bx0 + WALL_BAND, 0);
        g.addColorStop(0, 'rgba(92,135,175,.55)'); g.addColorStop(1, 'rgba(92,135,175,0)');
        ctx.fillStyle = g; ctx.fillRect(bx0, by0, WALL_BAND, by1 - by0);
      }
      if (bx1 > 0 && bx1 < W + WALL_BAND) {
        g = ctx.createLinearGradient(bx1, 0, bx1 - WALL_BAND, 0);
        g.addColorStop(0, 'rgba(92,135,175,.55)'); g.addColorStop(1, 'rgba(92,135,175,0)');
        ctx.fillStyle = g; ctx.fillRect(bx1 - WALL_BAND, by0, WALL_BAND, by1 - by0);
      }
      // 主边框 + 流动虚线（虚线随时间滚动，边界更显眼）
      ctx.strokeStyle = 'rgba(67,102,137,.85)';
      ctx.lineWidth = 3;
      ctx.strokeRect(bx0 + 1.5, by0 + 1.5, bx1 - bx0 - 3, by1 - by0 - 3);
      ctx.strokeStyle = 'rgba(255,255,255,.75)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([12, 9]);
      ctx.lineDashOffset = -tick * 12;
      ctx.strokeRect(bx0 + 1.5, by0 + 1.5, bx1 - bx0 - 3, by1 - by0 - 3);
      ctx.restore();
    }

    // 洋流方向箭头：按 cur 方向排列并随洋流缓缓漂移，让流向一目了然
    function drawCurrentArrows() {
      var len = Math.sqrt(cur.x * cur.x + cur.y * cur.y);
      if (len < 0.1) return;
      var ang = Math.atan2(cur.y, cur.x);
      var driftX = (cur.x * tick * 1.4) % CURRENT_ARROW_STEP;
      var driftY = (cur.y * tick * 1.4) % CURRENT_ARROW_STEP;
      ctx.save();
      for (var gx = -CURRENT_ARROW_STEP; gx < world.w + CURRENT_ARROW_STEP; gx += CURRENT_ARROW_STEP) {
        for (var gy = -CURRENT_ARROW_STEP; gy < world.h + CURRENT_ARROW_STEP; gy += CURRENT_ARROW_STEP) {
          var px = sx(gx + driftX), py = sy(gy + driftY);
          if (px < -40 || py < -40 || px > W + 40 || py > H + 40) continue;
          var edge = Math.min(px + 40, W + 40 - px, py + 40, H + 40 - py) / 40;
          var pulse = 0.85 + 0.15 * Math.sin(tick * 2 - gx * 0.01 - gy * 0.01);
          ctx.globalAlpha = (0.18 + 0.12 * Math.min(1, Math.max(0, edge))) * pulse;
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(ang);
          ctx.strokeStyle = '#3f6d95';
          ctx.lineWidth = 2.5;
          ctx.lineCap = 'round';
          ctx.shadowColor = 'rgba(63,109,149,.5)';
          ctx.shadowBlur = 4 * pulse;
          ctx.beginPath();
          ctx.moveTo(-16, 0); ctx.lineTo(12, 0);
          ctx.moveTo(4, -7); ctx.lineTo(12, 0); ctx.lineTo(4, 7);
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.restore();
      ctx.globalAlpha = 1;
      // 角落固定角标：文字 + 大箭头，始终指明洋流方向
      var badgeY = 26;
      ctx.save();
      ctx.globalAlpha = 0.88;
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.lineWidth = 30;
      ctx.lineCap = 'round';
      ctx.strokeStyle = ctx.fillStyle;
      ctx.beginPath();
      ctx.moveTo(25, badgeY);
      ctx.lineTo(slowOn ? 126 : 82, badgeY);
      ctx.stroke();
      ctx.fillStyle = '#3f6d95';
      ctx.font = 'bold 12px "PingFang SC", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('洋流', 20, badgeY);
      if (slowOn) {
        ctx.fillStyle = SLOW_COLOR;
        ctx.font = 'bold 12px "PingFang SC", sans-serif';
        ctx.fillText('缓流中', 54, badgeY);
      }
      ctx.translate(slowOn ? 121 : 76, badgeY);
      ctx.rotate(ang);
      ctx.strokeStyle = '#3f6d95';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-11, 0); ctx.lineTo(10, 0);
      ctx.moveTo(4, -5); ctx.lineTo(10, 0); ctx.lineTo(4, 5);
      ctx.stroke();
      ctx.restore();
    }
    drawCurrentArrows();
    drawWorldBoundary();
    function visible(x, y, pad) {
      pad = pad || 40;
      return x > cam.x - pad && x < cam.x + W + pad && y > cam.y - pad && y < cam.y + H + pad;
    }

    // 道具
    var powers = state.powerups || [];
    for (i = 0; i < powers.length; i++) {
      var p = powers[i];
      if (!visible(p.x, p.y)) continue;
      drawPowerup(ctx, sx(p.x), sy(p.y), p.type || 'growth', tick);
    }

    // 中立鱼（含正在被吃、渐隐中的鱼）
    var fishes = state.fish || [];
    for (i = 0; i < fishes.length; i++) {
      var f = fishes[i];
      if (f.eaten && !f.eaten.puffed) {
        f.eaten.puffed = true;
        puff(f.x, f.y, EAT_PUFF, 'eat');
      }
      if (!visible(f.x, f.y)) continue;
      var fAlpha = f.eaten ? clamp(f.eaten.remaining / EAT_FADE, 0, 1) : 1;
      var fScale = f.eaten ? (0.35 + 0.65 * fAlpha) : 1;
      drawFish(ctx, sx(f.x), sy(f.y), fishRadius(f.mass) * fScale, f.color || '#b8a27d',
        f.dir || 0, null, false, false, tick, f.id, fAlpha);
    }
    // 联机被吃动画：消失的鱼在原地缩小淡出
    for (i = 0; i < ghostFish.length; i++) {
      var gh = ghostFish[i];
      if (!visible(gh.x, gh.y)) continue;
      var ga = clamp(gh.remaining / EAT_FADE, 0, 1);
      var gs = 0.35 + 0.65 * ga;
      drawFish(ctx, sx(gh.x), sy(gh.y), fishRadius(gh.mass) * gs, gh.color,
        gh.dir, null, false, false, tick, 0, ga);
    }

    // 玩家（先画普通玩家，再画自己，保证自己在最上层）
    var players = state.players || [];
    for (i = 0; i < players.length; i++) {
      var pl = players[i];
      if (!pl.alive || pl.id === state.me || !visible(pl.x, pl.y)) continue;
      drawPlayer(ctx, sx(pl.x), sy(pl.y), pl, tick);
    }
    for (i = 0; i < players.length; i++) {
      var me = players[i];
      if (!me.alive || me.id !== state.me || !visible(me.x, me.y)) continue;
      drawPlayer(ctx, sx(me.x), sy(me.y), me, tick, true);
    }

    // 粒子特效（吞噬、拾取）画在实体之上，确保可见
    drawParticles(ctx, cam, W, H);

    // 小地图画在最上层，避免被鱼群/玩家盖住
    drawMinimap(ctx, W, H, world, state);
  }

  function drawPlayer(ctx, x, y, p, tick, mine) {
    var r = fishRadius(p.mass);
    var dir = p.dir || 0;
    // 朝向优先用平滑后的 dir（单机模拟提供）；联机只有 vx/vy 时再推断
    if (!p.dir && (p.vx || p.vy)) dir = Math.atan2(p.vy, p.vx);
    var color = mine ? ACCENT : ({ red: '#ff8572', blue: '#8fa1ee', yellow: '#ffbc4b', green: '#84ce70' }[p.color] || p.color);
    if (p.dash) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(dir);
      for (var t = 0; t < 6; t++) {
        var age = (tick * 3 + t / 6) % 1;
        ctx.globalAlpha = .92 - age * .84;
        var size = r * (.08 + age * .16);
        spot(ctx, -r * (1.5 + age * 2), Math.sin(t * 9) * r * .6, size, size, '#ffffffb0');
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      ctx.restore();
    }
    drawFish(ctx, x, y, r, color, dir, p.name, true, mine, tick, p.id);
    if (p.shield) {
      // 护盾：双层旋转虚线环 + 淡蓝填充，明显但不刺眼
      ctx.save();
      ctx.fillStyle = 'rgba(111,154,193,.10)';
      ctx.beginPath(); ctx.arc(x, y, r + 8, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(111,154,193,.85)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.lineDashOffset = -tick * 22;
      ctx.beginPath(); ctx.arc(x, y, r + 8 + Math.sin(tick * 3) * 1.5, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(111,154,193,.35)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(x, y, r + 13, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    if (p.growth) {
      // 生长：绿色上升小箭头 + 微光环
      ctx.save();
      ctx.strokeStyle = 'rgba(143,169,94,.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y, r + 5, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(143,169,94,.95)';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('生长', x, y + r + 18);
      for (var g = 0; g < 3; g++) {
        var gy = y - r - 2 - ((tick * 22 + g * 9) % 26);
        ctx.globalAlpha = 1 - (y - r - 2 - gy) / 26;
        ctx.fillRect(x - 1 + (g - 1) * 5, gy, 2, 2);
      }
      ctx.restore();
    }
    if (p.slow) {
      // 缓流持有者：蓝紫色波纹光环，强调“只有我正常速度”
      ctx.save();
      ctx.strokeStyle = 'rgba(92,134,173,.8)';
      ctx.lineWidth = 2;
      for (var w2 = 0; w2 < 2; w2++) {
        var wr = r + 6 + ((tick * 14 + w2 * 11) % 22);
        ctx.globalAlpha = 0.7 * (1 - ((tick * 14 + w2 * 11) % 22) / 22);
        ctx.beginPath(); ctx.arc(x, y, wr, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }
  }

  // 以鱼身半径为单位描线，左右转向时鱼腹始终朝下。
  function drawFish(ctx, x, y, r, color, dir, name, isPlayer, mine, tick, id, alpha) {
    var ink = '#274661';
    var fin = isPlayer ? '#ffb74b' : color;
    ctx.save();
    ctx.globalAlpha = alpha === undefined ? 1 : alpha;
    ctx.translate(x, y);
    ctx.rotate(dir || 0);
    ctx.scale(r, Math.cos(dir || 0) < 0 ? -r : r);
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.strokeStyle = ink;
    ctx.lineWidth = .09;
    ctx.save();
    ctx.translate(-.78, 0);
    var key = String(id);
    ctx.rotate(Math.sin(tick * 9 + key.charCodeAt(key.length - 1)) * .2);
    ctx.beginPath();
    ctx.moveTo(.1, 0);
    ctx.quadraticCurveTo(-1.1, -1.25, -.75, 0);
    ctx.quadraticCurveTo(-1.1, 1.18, .1, 0);
    ctx.fillStyle = fin;
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.beginPath();
    ctx.moveTo(-.74, -.4);
    ctx.quadraticCurveTo(-.42, -1.25, .29, -.87);
    ctx.lineTo(.05, -.52);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-1, 0);
    ctx.bezierCurveTo(-.66, -1.12, .94, -1.03, 1, .08);
    ctx.bezierCurveTo(1, .99, -.69, .96, -1, 0);
    ctx.fill();
    ctx.stroke();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#fff5d6';
    ctx.beginPath();
    ctx.moveTo(-1, .15);
    ctx.bezierCurveTo(-.25, .48, .12, -.12, 1, .16);
    ctx.lineTo(1, 1);
    ctx.lineTo(-1, 1);
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(-.26, .03);
    ctx.quadraticCurveTo(-.86, -.23, -.59, .23);
    ctx.quadraticCurveTo(-.39, .39, -.24, .2);
    ctx.fillStyle = fin;
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-.48, -.4);
    ctx.quadraticCurveTo(-.28, -.57, -.03, -.54);
    ctx.strokeStyle = '#ffffff93';
    ctx.stroke();
    spot(ctx, .4, -.18, .185, .225, ink);
    spot(ctx, .45, -.25, .067, .067, 'white');
    spot(ctx, .23, .16, .14, .08, '#ffab8d');
    ctx.strokeStyle = ink;
    ctx.beginPath();
    ctx.moveTo(.56, .16);
    ctx.quadraticCurveTo(.67, .36, .8, .18);
    ctx.stroke();
    ctx.restore();

    if (name) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = 'bold 13px "PingFang SC", sans-serif';
      var w = Math.min(100, ctx.measureText(name).width);
      ctx.lineCap = 'round';
      ctx.lineWidth = 19;
      ctx.strokeStyle = mine ? ink : '#ffffffdc';
      ctx.beginPath();
      ctx.moveTo(x - w / 2, y - r - 16);
      ctx.lineTo(x + w / 2, y - r - 16);
      ctx.stroke();
      ctx.fillStyle = mine ? '#fff6d7' : ink;
      ctx.fillText(name, x, y - r - 11, 100);
      ctx.restore();
    }
  }

  function drawPowerup(ctx, x, y, type, tick) {
    var shield = type === 'shield', slow = type === SLOW_TYPE;
    ctx.save();
    ctx.translate(x, y + Math.sin(tick * 2) * 1.8);
    ctx.lineWidth = 1.8;
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.strokeStyle = slow ? '#625694' : (shield ? '#356996' : '#37714d');
    spot(ctx, 0, 0, 13, 13, '#fffdf2');
    ctx.stroke();
    if (slow) {
      ctx.beginPath();
      for (var i = -3; i < 6; i += 6) {
        ctx.moveTo(-7, i);
        ctx.bezierCurveTo(-2, i - 6, 1, i + 6, 7, i);
      }
      ctx.stroke();
    } else if (shield) {
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(7, -5);
      ctx.quadraticCurveTo(7, 5, 0, 8);
      ctx.quadraticCurveTo(-7, 5, -7, -5);
      ctx.closePath();
      ctx.fillStyle = '#75c7ff';
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(0, 7);
      ctx.quadraticCurveTo(2, -4, -8, -4);
      ctx.quadraticCurveTo(-8, 2, 0, 2);
      ctx.quadraticCurveTo(0, -7, 8, -7);
      ctx.quadraticCurveTo(8, 0, 0, 1);
      ctx.fillStyle = '#82d770';
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawMinimap(ctx, W, H, world, state) {
    var mw = 112, mh = 70, mx = W - mw - 16, my = H - mh - 16;
    ctx.fillStyle = 'rgba(255,255,255,.82)';
    ctx.fillRect(mx, my, mw, mh);
    ctx.strokeStyle = 'rgba(111,154,193,.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(mx + .5, my + .5, mw - 1, mh - 1);
    var i;
    var fs = state.fish || [];
    ctx.fillStyle = 'rgba(111,154,193,.35)';
    for (i = 0; i < fs.length; i++) {
      ctx.fillRect(mx + fs[i].x / world.w * mw, my + fs[i].y / world.h * mh, 2, 2);
    }
    var ps = state.players || [];
    for (i = 0; i < ps.length; i++) {
      if (!ps[i].alive) continue;
      ctx.fillStyle = ps[i].id === state.me ? ACCENT : (ps[i].color || '#999');
      var r = ps[i].id === state.me ? 3 : 2;
      ctx.beginPath();
      ctx.arc(mx + ps[i].x / world.w * mw, my + ps[i].y / world.h * mh, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /* ---------- 镜头 ---------- */
  function cameraFor(state, canvas) {
    var me = null;
    var players = state.players || [];
    for (var i = 0; i < players.length; i++) {
      if (players[i].id === state.me && players[i].alive) { me = players[i]; break; }
    }
    var world = state.world || { w: WORLD_W, h: WORLD_H };
    var cx = me ? me.x : world.w / 2;
    var cy = me ? me.y : world.h / 2;
    var vw = canvas._logicalW || canvas.width;
    var vh = canvas._logicalH || canvas.height;
    var x = clamp(cx - vw / 2, 0, Math.max(0, world.w - vw));
    var y = clamp(cy - vh / 2, 0, Math.max(0, world.h - vh));
    return { x: x, y: y };
  }

  /* =========================================================
     单机模式：本地模拟（不发送任何网络请求）
     ========================================================= */
  function createLocalSim() {
    var api = {};
    var world = { w: WORLD_W, h: WORLD_H };
    var me = {
      id: 'me', name: '你', color: ACCENT,
      x: WORLD_W / 2, y: WORLD_H / 2, vx: 0, vy: 0, dir: 0,
      mass: START_MASS, score: 0, shield: false, growth: false,
      energy: 100, alive: true, respawnIn: 0,
      target: null, dashUntil: 0, shieldUntil: 0, growUntil: 0, slowUntil: 0, keyDir: { x: 0, y: 0 }
    };
    var sim = {
      type: 'state', kind: 'fish', world: world,
      current: { x: 12, y: -6 }, currentTarget: { x: 12, y: -6 },
      players: [me], fish: [], powerups: [], me: 'me', local: true,
      started: false, finished: false, remaining: MATCH_SECONDS,
      time: 0, nextId: 1, bots: [], slowOwner: null, slowUntil: 0
    };

    function rand(a, b) { return a + Math.random() * (b - a); }
    function spawnFish() {
      var mass = rand(8, 46);
      // 出生方向大体顺着洋流（带一点随机散布），让鱼群默认随波逐流
      var baseDir = Math.atan2(sim.current.y, sim.current.x || 0.0001);
      if (!sim.current.x && !sim.current.y) baseDir = rand(0, Math.PI * 2);
      var dir = baseDir + rand(-0.6, 0.6);
      var speed = rand(28, 52);
      return {
        id: 'f' + (sim.nextId++), x: rand(30, world.w - 30), y: rand(30, world.h - 30),
        mass: mass, color: BOT_COLORS[Math.floor(Math.random() * BOT_COLORS.length)],
        vx: Math.cos(dir) * speed, vy: Math.sin(dir) * speed, dir: dir,
        turnAt: 0, wanderAt: 0, wanderX: 0, wanderY: 0
      };
    }
    function spawnPower() {
      return {
        id: 'p' + (sim.nextId++),
        type: Math.random() < SLOW_CHANCE ? SLOW_TYPE : (Math.random() < .5 ? 'shield' : 'growth'),
        x: rand(60, world.w - 60), y: rand(60, world.h - 60)
      };
    }

    // 初始化中立鱼、道具与几条电脑鱼
    var i;
    for (i = 0; i < 46; i++) sim.fish.push(spawnFish());
    for (i = 0; i < 5; i++) sim.powerups.push(spawnPower());
    var botNames = ['泡泡', '小鳍', '海藻', '珊瑚', '浪花'];
    for (i = 0; i < botNames.length; i++) {
      sim.bots.push({
        id: 'b' + i, name: botNames[i], color: NAME_COLORS[(i + 1) % NAME_COLORS.length],
        x: rand(100, world.w - 100), y: rand(100, world.h - 100),
        vx: 0, vy: 0, dir: 0, mass: START_MASS + rand(-4, 12), score: 0,
        shield: false, growth: false, slow: false, energy: 100, alive: true, respawnIn: 0,
        target: null, thinkAt: 0, dashUntil: 0, shieldUntil: 0, growUntil: 0, slowUntil: 0
      });
    }
    sim.players = sim.players.concat(sim.bots);

    api.reset = function () {
      me.x = world.w / 2; me.y = world.h / 2; me.vx = 0; me.vy = 0;
      me.mass = START_MASS; me.score = 0; me.energy = 100; me.alive = true;
      me.shield = false; me.growth = false; me.respawnIn = 0;
      me.target = null; me.dashUntil = 0; me.shieldUntil = 0; me.growUntil = 0; me.slowUntil = 0;
      me.keyDir = { x: 0, y: 0 };
      sim.time = 0; sim.remaining = MATCH_SECONDS; sim.started = false; sim.finished = false;
      sim.current = { x: 12, y: -6 };
      sim.currentTarget = { x: 12, y: -6 };
      sim.slowOwner = null; sim.slowUntil = 0;
      sim.fish = [];
      for (var j = 0; j < 46; j++) sim.fish.push(spawnFish());
      sim.powerups = [];
      for (var k = 0; k < 5; k++) sim.powerups.push(spawnPower());
      particles.length = 0;
      knownPowerups = {};
      for (var b = 0; b < sim.bots.length; b++) {
        var bot = sim.bots[b];
        bot.x = rand(100, world.w - 100); bot.y = rand(100, world.h - 100);
        bot.mass = START_MASS + rand(-4, 12); bot.score = 0; bot.alive = true;
        bot.respawnIn = 0; bot.shield = false; bot.growth = false; bot.slow = false; bot.energy = 100;
        bot.target = null; bot.dashUntil = 0; bot.shieldUntil = 0; bot.growUntil = 0; bot.slowUntil = 0;
      }
    };

    /* 推进 dt 秒。target 为世界坐标，keyDir 为键盘方向。 */
    api.step = function (dt) {
      if (!sim.started || sim.finished) return;
      sim.time += dt;
      sim.remaining = Math.max(0, MATCH_SECONDS - sim.time);

      // 洋流每 12 秒小幅偏转一次方向，沿最短弧慢慢转过去（原地转向，不画大圈）
      if (Math.floor(sim.time / 12) !== Math.floor((sim.time - dt) / 12)) {
        var curAng = Math.atan2(sim.current.y, sim.current.x || 0.0001);
        // 只偏转 -50°~+50°，避免直接反向造成的大旋转
        var delta = rand(-0.85, 0.85);
        var targetAng = curAng + delta;
        var nmag = Math.sqrt(sim.current.x * sim.current.x + sim.current.y * sim.current.y) || 13;
        sim.currentTarget = { x: Math.cos(targetAng) * nmag, y: Math.sin(targetAng) * nmag };
      }
      // 沿最短弧按角速度转向，幅度保持恒定 → 原地转，不经过零点
      var curAng2 = Math.atan2(sim.current.y, sim.current.x || 0.0001);
      var tgtAng2 = Math.atan2(sim.currentTarget.y, sim.currentTarget.x || 0.0001);
      var mag2 = Math.sqrt(sim.current.x * sim.current.x + sim.current.y * sim.current.y) || 13;
      var newAng2 = turnToward(curAng2, tgtAng2, 0.45 * dt); // 约 2~4 秒完成偏转
      sim.current.x = Math.cos(newAng2) * mag2;
      sim.current.y = Math.sin(newAng2) * mag2;

      var actors = [me].concat(sim.bots);
      var i, a;
      // 缓流：除了持有者，所有 actor 都变慢（持有者速度不变）
      var slowActive = sim.time < sim.slowUntil;
      function slowFactorFor(actor) {
        return slowActive && actor !== sim.slowOwner ? SLOW_FACTOR : 1;
      }

      // 1) 移动（含洋流、冲刺、速度随体重下降）
      for (i = 0; i < actors.length; i++) {
        a = actors[i];
        if (!a.alive) {
          a.respawnIn -= dt;
          if (a.respawnIn <= 0) respawn(a);
          continue;
        }
        a.energy = clamp(a.energy + ENERGY_REGEN * dt, 0, 100);
        var speed = baseSpeed(a.mass) * slowFactorFor(a);
        var dashing = sim.time < (a.dashUntil || 0);
        a.dash = dashing;
        if (dashing) speed *= DASH_BONUS;
        var dx = 0, dy = 0;
        if (a.keyDir && (a.keyDir.x || a.keyDir.y)) {
          dx = a.keyDir.x; dy = a.keyDir.y;
        } else if (a.target) {
          dx = a.target.x - a.x; dy = a.target.y - a.y;
          var len = Math.sqrt(dx * dx + dy * dy);
          if (len < 8) { a.target = null; dx = 0; dy = 0; }
          else { dx /= len; dy /= len; }
        }
        if (dx || dy) {
          var nl = Math.sqrt(dx * dx + dy * dy) || 1;
          var wantDir = Math.atan2(dy / nl, dx / nl);
          // 朝向按最大角速度平滑转动，避免 90/180 度瞬移式拐弯
          var heading = (a.vx || a.vy) ? Math.atan2(a.vy, a.vx) : wantDir;
          a.dir = turnToward(heading, wantDir, MAX_TURN * dt);
          a.vx = Math.cos(a.dir) * speed;
          a.vy = Math.sin(a.dir) * speed;
        } else {
          a.vx *= 0.82; a.vy *= 0.82;
          if (a.vx || a.vy) a.dir = turnToward(a.dir, Math.atan2(a.vy, a.vx), MAX_TURN * dt);
        }
        var af = slowFactorFor(a);
        a.x = clamp(a.x + (a.vx + sim.current.x) * dt * af, 12, world.w - 12);
        a.y = clamp(a.y + (a.vy + sim.current.y) * dt * af, 12, world.h - 12);
        a.shield = sim.time < (a.shieldUntil || 0);
        a.growth = sim.time < (a.growUntil || 0);
        a.slow = sim.time < (a.slowUntil || 0);
      }

      // 2) 中立鱼：boids 群集（分离 / 对齐 / 聚合）+ 感知玩家主动躲避 + 边界回避
      var school = sim.fish;
      for (i = 0; i < school.length; i++) {
        var f = school[i];
        if (f.eaten) continue; // 被吃动画中的鱼不再参与群集决策
        var sepX = 0, sepY = 0, aliX = 0, aliY = 0, cohX = 0, cohY = 0;
        var neighbors = 0;
        for (var n = 0; n < school.length; n++) {
          if (n === i) continue;
          var other = school[n];
          if (other.eaten) continue;
          var ddx = other.x - f.x, ddy = other.y - f.y;
          var d2 = ddx * ddx + ddy * ddy;
          if (d2 > BOID_VIEW * BOID_VIEW || d2 < 0.0001) continue;
          neighbors++;
          aliX += other.vx; aliY += other.vy;
          cohX += other.x; cohY += other.y;
          if (d2 < BOID_SEPARATE * BOID_SEPARATE) {
            var inv = 1 / d2; // 越近排斥越强
            sepX -= ddx * inv; sepY -= ddy * inv;
          }
        }
        // 期望速度 = 群集规则合成；各规则按权重叠加
        var wantX = 0, wantY = 0;
        if (neighbors > 0) {
          var alen = Math.sqrt(sepX * sepX + sepY * sepY);
          if (alen > 0) {
            var dspeed = Math.sqrt(f.vx * f.vx + f.vy * f.vy) || 40;
            wantX += sepX / alen * dspeed * BOID_WEIGHTS.separation;
            wantY += sepY / alen * dspeed * BOID_WEIGHTS.separation;
          }
          alen = Math.sqrt(aliX * aliX + aliY * aliY);
          if (alen > 0) {
            wantX += aliX / alen * 40 * BOID_WEIGHTS.alignment;
            wantY += aliY / alen * 40 * BOID_WEIGHTS.alignment;
          }
          cohX = cohX / neighbors - f.x;
          cohY = cohY / neighbors - f.y;
          alen = Math.sqrt(cohX * cohX + cohY * cohY);
          if (alen > 0) {
            wantX += cohX / alen * 40 * BOID_WEIGHTS.cohesion;
            wantY += cohY / alen * 40 * BOID_WEIGHTS.cohesion;
          }
        }
        // 顺洋流漂动：默认期望方向大体与洋流一致（游动本身也叠加了洋流推力）
        var clen = Math.sqrt(sim.current.x * sim.current.x + sim.current.y * sim.current.y);
        if (clen > 0.1) {
          wantX += sim.current.x / clen * CURRENT_PUSH;
          wantY += sim.current.y / clen * CURRENT_PUSH;
        }
        // 偶尔换个方向随意游动，避免鱼群过于死板（幅度小于顺流权重）
        if (sim.time >= f.wanderAt) {
          f.wanderAt = sim.time + rand(2, 5);
          f.wanderX = rand(-1, 1); f.wanderY = rand(-1, 1);
        }
        wantX += f.wanderX * 8;
        wantY += f.wanderY * 8;

        // 玩家（或电脑鱼）能吃掉它时，主动远离；体型越大警戒范围越大
        var fleeX = 0, fleeY = 0, fleeCount = 0;
        for (var t = 0; t < actors.length; t++) {
          var threat = actors[t];
          if (!threat.alive || !canEat(threat, f.mass)) continue;
          var tx = f.x - threat.x, ty = f.y - threat.y;
          var td2 = tx * tx + ty * ty;
          var view = threat.mass > START_MASS * 2.4 ? FLEE_VIEW_BIG : FLEE_VIEW;
          if (td2 > view * view || td2 < 0.0001) continue;
          var td = Math.sqrt(td2);
          var urgency = (1 - td / view) * (threat.shield ? 2.2 : 1.6);
          fleeX += tx / td * urgency;
          fleeY += ty / td * urgency;
          // 贴脸时额外强烈冲刺，避免直接被吃
          if (td < 70) { fleeX += tx / td * 2.5; fleeY += ty / td * 2.5; }
          fleeCount++;
        }
        if (fleeCount > 0) {
          var flen = Math.sqrt(fleeX * fleeX + fleeY * fleeY);
          var fleeSpeed = 78 + Math.min(60, f.mass * 0.4);
          wantX = fleeX / flen * fleeSpeed;
          wantY = fleeY / flen * fleeSpeed;
        }

        // 靠近边界时把期望方向转向场内
        var margin = 90;
        if (f.x < margin) wantX += (margin - f.x) * 1.5;
        if (f.x > world.w - margin) wantX -= (f.x - (world.w - margin)) * 1.5;
        if (f.y < margin) wantY += (margin - f.y) * 1.5;
        if (f.y > world.h - margin) wantY -= (f.y - (world.h - margin)) * 1.5;

        // 把期望方向按最大角速度柔和地转到当前方向上，再限定巡航速度
        var maxSpeed = fleeCount > 0 ? 140 : 62;
        var wlen = Math.sqrt(wantX * wantX + wantY * wantY);
        var targetDir = wlen > 0.01 ? Math.atan2(wantY, wantX) : f.dir;
        f.dir = turnToward(f.dir, targetDir, MAX_TURN_BOID * dt);
        var cruise = fleeCount > 0 ? maxSpeed : (28 + (46 - Math.min(46, f.mass)) * 0.25);
        if (slowActive) cruise *= SLOW_FACTOR;
        f.vx = Math.cos(f.dir) * cruise;
        f.vy = Math.sin(f.dir) * cruise;
        var nf = slowActive ? SLOW_FACTOR : 1;
        f.x += (f.vx + sim.current.x * .5) * dt * nf;
        f.y += (f.vy + sim.current.y * .5) * dt * nf;
        var pad = fishBodyRadius(f.mass) + 2;
        if (f.x < pad) { f.x = pad; f.dir = turnToward(f.dir, 0, Math.PI); }
        if (f.x > world.w - pad) { f.x = world.w - pad; f.dir = turnToward(f.dir, Math.PI, Math.PI); }
        if (f.y < pad) { f.y = pad; f.dir = turnToward(f.dir, Math.PI / 2, Math.PI); }
        if (f.y > world.h - pad) { f.y = world.h - pad; f.dir = turnToward(f.dir, -Math.PI / 2, Math.PI); }
      }

      // 硬性防重叠：两两检查，距离不足就把鱼沿连线推开，谁也不许叠在一起
      // （boids 的分离力是软约束，这里做最后一道保证）
      for (var p1 = 0; p1 < school.length; p1++) {
        var a1 = school[p1];
        if (a1.eaten) continue;
        var r1 = fishBodyRadius(a1.mass);
        for (var p2 = p1 + 1; p2 < school.length; p2++) {
          var a2 = school[p2];
          if (a2.eaten) continue;
          var r2 = fishBodyRadius(a2.mass);
          var minD = r1 + r2;
          var ddx = a2.x - a1.x, ddy = a2.y - a1.y;
          var d2 = ddx * ddx + ddy * ddy;
          if (d2 >= minD * minD) continue;
          var d = Math.sqrt(d2);
          if (d < 0.001) { ddx = rand(-1, 1); ddy = rand(-1, 1); d = Math.sqrt(ddx * ddx + ddy * ddy); }
          var push = (minD - d) / d * 0.5;
          var ox = ddx * push, oy = ddy * push;
          a1.x -= ox; a1.y -= oy;
          a2.x += ox; a2.y += oy;
          // 推开后可能被挤出边界，夹回来
          a1.x = clamp(a1.x, fishBodyRadius(a1.mass) + 2, world.w - fishBodyRadius(a1.mass) - 2);
          a1.y = clamp(a1.y, fishBodyRadius(a1.mass) + 2, world.h - fishBodyRadius(a1.mass) - 2);
          a2.x = clamp(a2.x, fishBodyRadius(a2.mass) + 2, world.w - fishBodyRadius(a2.mass) - 2);
          a2.y = clamp(a2.y, fishBodyRadius(a2.mass) + 2, world.h - fishBodyRadius(a2.mass) - 2);
        }
      }
      // 被吃动画推进：剩下的时间归零就真正移除并补一条新鱼
      for (i = sim.fish.length - 1; i >= 0; i--) {
        var dying = sim.fish[i];
        if (!dying.eaten) continue;
        dying.eaten.remaining -= dt;
        if (dying.eaten.remaining <= 0) {
          sim.fish.splice(i, 1);
          sim.fish.push(spawnFish());
        }
      }

      // 3) 电脑鱼决策
      for (i = 0; i < sim.bots.length; i++) decideBot(sim.bots[i], sim, actors);

      // 4) 吃鱼 / 吃人 / 吃道具
      for (i = 0; i < actors.length; i++) {
        a = actors[i];
        if (!a.alive) continue;
        var ar = fishRadius(a.mass);
        for (var j = sim.fish.length - 1; j >= 0; j--) {
          var fish = sim.fish[j];
          var rr = ar + fishRadius(fish.mass);
          if (dist2(a.x, a.y, fish.x, fish.y) > rr * rr) continue;
          if (canEat(a, fish.mass)) {
            if (fish.eaten) continue; // 已在吞噬动画中的鱼不重复计分
            gain(a, fish.mass);
            fish.vx = 0; fish.vy = 0;
            fish.eaten = { by: a.id, remaining: EAT_FADE, total: EAT_FADE };
          }
        }
        for (var q = sim.powerups.length - 1; q >= 0; q--) {
          var pw = sim.powerups[q];
          if (dist2(a.x, a.y, pw.x, pw.y) > (ar + 14) * (ar + 14)) continue;
          if (pw.type === 'shield') {
            a.shieldUntil = sim.time + BOOST_SECONDS;
          } else if (pw.type === SLOW_TYPE) {
            a.slowUntil = sim.time + SLOW_SECONDS;
            a.slow = true;
            sim.slowOwner = a;
            sim.slowUntil = sim.time + SLOW_SECONDS;
          } else {
            a.growUntil = sim.time + BOOST_SECONDS;
          }
          sim.powerups.splice(q, 1);
          sim.powerups.push(spawnPower());
        }
        for (var k = 0; k < actors.length; k++) {
          var other = actors[k];
          if (other === a || !other.alive) continue;
          var orr = ar + fishRadius(other.mass);
          if (dist2(a.x, a.y, other.x, other.y) > orr * orr) continue;
          if (canEat(a, other.mass)) eatPlayer(a, other, sim);
        }
      }

      if (sim.remaining <= 0) sim.finished = true;
    };

    function canEat(a, targetMass) {
      if (a.shield) return true; // 护盾可吃更大的鱼
      return targetMass < a.mass * EAT_RATIO;
    }
    function gain(a, mass) {
      var mult = a.growth ? 2 : 1;
      a.mass += mass * 0.32 * mult;
      if (a.score !== undefined) a.score += Math.max(1, Math.round(mass / 4) * mult);
    }
    function eatPlayer(eater, victim, s) {
      if (victim.shield) return; // 护盾免疫被吃
      gain(eater, victim.mass);
      victim.alive = false;
      victim.respawnIn = RESPAWN_SECONDS;
      victim.target = null; victim.vx = 0; victim.vy = 0;
      victim.shield = false; victim.growth = false; victim.slow = false;
      victim.shieldUntil = 0; victim.growUntil = 0; victim.slowUntil = 0;
      if (sim.slowOwner === victim) { sim.slowOwner = null; sim.slowUntil = 0; }
      eater.energy = clamp(eater.energy + 20, 0, 100);
    }
    function respawn(a) {
      a.x = rand(80, world.w - 80); a.y = rand(80, world.h - 80);
      a.mass = START_MASS; a.alive = true; a.respawnIn = 0;
      a.target = null; a.vx = 0; a.vy = 0; a.energy = 100;
      a.shield = false; a.growth = false; a.slow = false;
      a.shieldUntil = 0; a.growUntil = 0; a.slowUntil = 0;
      if (sim.slowOwner === a) { sim.slowOwner = null; sim.slowUntil = 0; }
    }
    function decideBot(bot, s, actors) {
      if (!bot.alive || s.time < bot.thinkAt) return;
      bot.thinkAt = s.time + rand(.5, 1.2);
      var best = null, bestD = Infinity, i;
      for (i = 0; i < s.fish.length; i++) {
        var f = s.fish[i];
        if (f.eaten) continue; // 不追逐正在被吃、即将消失的鱼
        if (!canEat(bot, f.mass)) continue;
        var d = dist2(bot.x, bot.y, f.x, f.y);
        if (d < bestD) { bestD = d; best = f; }
      }
      // 简单避险：附近有更大的玩家就远离
      for (i = 0; i < actors.length; i++) {
        var o = actors[i];
        if (o === bot || !o.alive || !canEat(o, bot.mass)) continue;
        var dd = dist2(bot.x, bot.y, o.x, o.y);
        if (dd < FLEE_VIEW_BIG * FLEE_VIEW_BIG) {
          bot.target = { x: bot.x + (bot.x - o.x), y: bot.y + (bot.y - o.y) };
          return;
        }
      }
      if (best) bot.target = { x: best.x, y: best.y };
      else bot.target = { x: rand(40, world.w - 40), y: rand(40, world.h - 40) };
    }

    api.state = sim;
    api.me = me;
    api.dash = function () {
      if (!me.alive || me.energy < DASH_COST) return false;
      me.energy -= DASH_COST;
      me.dashUntil = sim.time + DASH_SECONDS;
      return true;
    };
    api.setTarget = function (x, y) {
      me.target = { x: clamp(x, 0, world.w), y: clamp(y, 0, world.h) };
    };
    api.start = function () { sim.started = true; };
    api.isFinished = function () { return sim.finished; };

    return api;
  }

  /* =========================================================
     页面绑定：单机 / 联机切换、输入、主循环
     ========================================================= */
  function $(id) { return byId(id); }

  /* 高分屏适配：canvas 后备缓冲按设备像素比放大，绘制坐标仍用逻辑像素。
     renderWorld / cameraFor / 指针换算全部基于逻辑 800×520，无需改动。 */
  function setupHiDPI(canvas, ctx) {
    if (!canvas || !ctx) return;
    var dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    var logicalW = 800, logicalH = 520; // 与 index.html 的 width/height 一致
    canvas.width = Math.round(logicalW * dpr);
    canvas.height = Math.round(logicalH * dpr);
    canvas._logicalW = logicalW;
    canvas._logicalH = logicalH;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  var localCanvas = $('board');
  var lctx = localCanvas ? localCanvas.getContext('2d') : null;
  var onlineCanvas = $('online-board');
  var octx = onlineCanvas ? onlineCanvas.getContext('2d') : null;
  setupHiDPI(localCanvas, lctx);
  setupHiDPI(onlineCanvas, octx);
  window.addEventListener('resize', function () {
    setupHiDPI(localCanvas, lctx);
    setupHiDPI(onlineCanvas, octx);
  });

  var sim = createLocalSim();
  var room = null;
  var onlineState = null;         // 最近一帧服务端 state
  var mode = 'local';
  var localPhase = 'ready';       // ready | running | paused | over
  var rafId = null;
  var lastFrame = 0;
  var tickTime = 0;
  var lastMoveSent = 0;
  var keys = {};
  var pointerTarget = null;       // 鼠标/触摸目标（画布内坐标 -> 世界坐标）
  var smoothPlayers = {};         // 联机渲染插值：id -> {x,y,dir,mass,...}

  /* 联机：把服务器离散帧插值成连续位置与平滑朝向（不改变权威状态）。 */
  function smoothOnline(dt) {
    if (!onlineState) return null;
    var out = {
      type: 'state', kind: 'fish', world: onlineState.world,
      current: onlineState.current, powerups: onlineState.powerups,
      fish: onlineState.fish, me: onlineState.me,
      remaining: onlineState.remaining, local: false,
      slow: onlineState.slow, slowOwner: onlineState.slowOwner,
      players: []
    };
    var ps = onlineState.players || [];
    for (var i = 0; i < ps.length; i++) {
      var p = ps[i];
      var s = smoothPlayers[p.id];
      if (!s) {
        s = smoothPlayers[p.id] = { x: p.x, y: p.y, dir: 0, mass: p.mass };
      }
      var dx = p.x - s.x, dy = p.y - s.y;
      var d = Math.sqrt(dx * dx + dy * dy);
      // 追逐服务器位置：正常误差快速收敛；瞬移（复活/吃人）直接对齐
      if (d > 220) { s.x = p.x; s.y = p.y; }
      else {
        var follow = 1 - Math.exp(-12 * dt);
        s.x += dx * follow;
        s.y += dy * follow;
      }
      if (d > 1.5) s.dir = turnToward(s.dir, Math.atan2(dy, dx), MAX_TURN * dt);
      var outp = {};
      for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k)) outp[k] = p[k];
      outp.x = s.x; outp.y = s.y; outp.dir = s.dir;
      // 不清空 vx/vy：drawPlayer 现在优先用 dir
      out.players.push(outp);
    }
    // 清理已经离开的玩家插值记录
    var ids = {};
    for (i = 0; i < ps.length; i++) ids[ps[i].id] = true;
    for (var id in smoothPlayers) {
      if (!Object.prototype.hasOwnProperty.call(smoothPlayers, id) || !ids[id]) delete smoothPlayers[id];
    }
    return out;
  }

  /* ---------- HUD ---------- */
  function updateLocalHud() {
    var me = sim.me;
    var st = sim.state;
    $('score').textContent = me.score;
    $('mass').textContent = Math.round(me.mass);
    $('remaining').textContent = formatTime(st.remaining);
    $('energy-fill').style.width = clamp(me.energy, 0, 100) + '%';
    $('energy-value').textContent = Math.round(me.energy);
    $('shield-chip').hidden = !me.shield;
    $('growth-chip').hidden = !me.growth;
    if ($('slow-chip')) {
      $('slow-chip').hidden = !me.slow;
      $('slow-chip').textContent = '缓流 ' + Math.max(0, Math.ceil(me.slowUntil - st.time)) + 's';
    }
    renderLeaders($('local-leaders'), st.players, 'me');
  }

  function updateOnlineHud(msg) {
    var players = msg.players || [];
    var me = null;
    for (var i = 0; i < players.length; i++) {
      if (players[i].id === msg.me) { me = players[i]; break; }
    }
    if (me) {
      $('online-score').textContent = me.score || 0;
      $('online-mass').textContent = Math.round(me.mass || 0);
      $('online-remaining').textContent = formatTime(msg.remaining || 0);
      $('online-energy-fill').style.width = clamp(me.energy, 0, 100) + '%';
      $('online-energy-value').textContent = Math.round(me.energy);
      $('online-shield-chip').hidden = !me.shield;
      $('online-growth-chip').hidden = !me.growth;
      if ($('online-slow-chip')) {
        $('online-slow-chip').hidden = !me.slow;
        $('online-slow-chip').textContent = '缓流 ' + Math.max(0, me.slowRemaining || 0) + 's';
      }
    }
    renderLeaders($('online-players'), players, msg.me);
  }

  function renderLeaders(container, players, meId) {
    if (!container) return;
    var sorted = (players || []).slice(0);
    sorted.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return b.mass - a.mass;
    });
    // state 每秒到达约 10 次；内容没变时跳过 DOM 重建，避免布局抖动。
    var sig = meId + '|';
    for (var s = 0; s < sorted.length; s++) {
      var sp = sorted[s];
      sig += sp.id + ':' + sp.name + ':' + sp.score + ':' +
        Math.round(sp.mass || 0) + ':' + (sp.alive ? 1 : 0) + ';';
    }
    if (container._leaderSig === sig) return;
    container._leaderSig = sig;
    container.innerHTML = '';
    for (var i = 0; i < sorted.length; i++) {
      var p = sorted[i];
      var row = document.createElement('div');
      row.className = 'online-player' + (p.alive ? '' : ' dead') + (p.id === meId ? ' is-me' : '');
      var name = document.createElement('span');
      name.className = 'p-name';
      name.textContent = (i + 1) + '. ' + (p.name || '玩家') + (p.id === meId ? '（我）' : '');
      var score = document.createElement('span');
      score.className = 'p-score';
      score.textContent = (p.score || 0) + ' 分 · ' + Math.round(p.mass || 0);
      row.appendChild(name); row.appendChild(score);
      container.appendChild(row);
    }
  }

  /* ---------- 主循环（两个模式共用，按当前模式绘制） ---------- */
  function frame(ts) {
    rafId = requestAnimationFrame(frame);
    var dt = lastFrame ? Math.min(.1, (ts - lastFrame) / 1000) : 0;
    lastFrame = ts;
    tickTime += dt;

    if (mode === 'local') {
      if (localPhase === 'running') {
        // 键盘方向优先；有按键时按服务端口径约 120ms 更新一次“目标”
        var kx = 0, ky = 0;
        if (keys.up) ky -= 1;
        if (keys.down) ky += 1;
        if (keys.left) kx -= 1;
        if (keys.right) kx += 1;
        sim.me.keyDir = { x: kx, y: ky };
        if (kx || ky) sim.me.target = null;
        else if (pointerTarget) sim.setTarget(pointerTarget.x, pointerTarget.y);
        sim.step(dt);
        updateLocalHud();
        if (sim.isFinished()) finishLocal();
      }
      if (lctx) renderWorld(lctx, localCanvas, sim.state, cameraFor(sim.state, localCanvas), tickTime);
    } else {
      if (octx && onlineState) {
        var renderState = smoothOnline(dt);
        renderWorld(octx, onlineCanvas, renderState, cameraFor(renderState, onlineCanvas), tickTime);
      }
      // 联机：按住方向键时每约 120ms 发送一个“当前位置 + 方向*200”的目标
      if (onlineState && room && Date.now() - lastMoveSent >= 120) {
        var ox = 0, oy = 0;
        if (keys.up) oy -= 1;
        if (keys.down) oy += 1;
        if (keys.left) ox -= 1;
        if (keys.right) ox += 1;
        if (ox || oy) {
          var mePos = null;
          var ps = onlineState.players || [];
          for (var i = 0; i < ps.length; i++) {
            if (ps[i].id === onlineState.me) { mePos = ps[i]; break; }
          }
          if (mePos) {
            var nx = clamp(mePos.x + ox * 200, 0, WORLD_W);
            var ny = clamp(mePos.y + oy * 200, 0, WORLD_H);
            sendMove(nx, ny);
          }
        }
      }
    }
  }

  /* ---------- 联机消息发送 ---------- */
  function sendMove(x, y) {
    if (!room) return;
    var now = Date.now();
    if (now - lastMoveSent < 100) return; // 目标变化最多每 100ms 一次
    lastMoveSent = now;
    room.send({ action: 'move', x: Math.round(x), y: Math.round(y) });
  }
  function sendDash() {
    if (room) room.send({ action: 'dash' });
  }

  /* ---------- 单机输入 ---------- */
  var KEYMAP = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    w: 'up', s: 'down', a: 'left', d: 'right'
  };
  document.addEventListener('keydown', function (ev) {
    var key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    var dir = KEYMAP[key];
    if (dir) {
      if (mode === 'local' ? $('local-view').hidden : $('online-view').hidden) return;
      ev.preventDefault();
      keys[dir] = true;
      if (mode === 'local' && localPhase === 'ready') startLocal();
      return;
    }
    if (key === ' ' || key === 'Spacebar') {
      if (mode === 'local' ? $('local-view').hidden : $('online-view').hidden) return;
      ev.preventDefault();
      if (mode === 'local') {
        if (localPhase === 'ready') startLocal();
        if (localPhase === 'running') sim.dash();
      } else {
        sendDash();
      }
      return;
    }
    if ((key === 'p' || key === 'Escape') && mode === 'local' && !$('local-view').hidden) {
      ev.preventDefault();
      togglePause();
    }
  }, { passive: false });

  document.addEventListener('keyup', function (ev) {
    var key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    if (KEYMAP[key]) keys[KEYMAP[key]] = false;
  });

  function canvasPoint(canvas, clientX, clientY) {
    var rect = canvas.getBoundingClientRect();
    var cam = cameraFor(mode === 'local' ? sim.state : (onlineState || sim.state), canvas);
    return {
      x: clamp((clientX - rect.left) / rect.width * (canvas._logicalW || canvas.width) + cam.x, 0, WORLD_W),
      y: clamp((clientY - rect.top) / rect.height * (canvas._logicalH || canvas.height) + cam.y, 0, WORLD_H)
    };
  }

  function bindPointer(canvas) {
    if (!canvas) return;
    function aim(clientX, clientY) {
      var pt = canvasPoint(canvas, clientX, clientY);
      pointerTarget = pt;
      if (mode === 'online' && room) sendMove(pt.x, pt.y);
      else if (mode === 'local' && localPhase === 'ready') startLocal();
    }
    canvas.addEventListener('mousedown', function (ev) { aim(ev.clientX, ev.clientY); });
    canvas.addEventListener('mousemove', function (ev) {
      if (ev.buttons === 1) aim(ev.clientX, ev.clientY);
    });
    canvas.addEventListener('touchstart', function (ev) {
      var t = ev.changedTouches[0];
      aim(t.clientX, t.clientY);
    }, { passive: true });
    canvas.addEventListener('touchmove', function (ev) {
      var t = ev.changedTouches[0];
      aim(t.clientX, t.clientY);
      ev.preventDefault();
    }, { passive: false });
  }
  bindPointer(localCanvas);
  bindPointer(onlineCanvas);

  /* ---------- 单机流程控制 ---------- */
  function showOverlay(icon, title, text, button) {
    if (icon) $('overlay-icon').innerHTML = window.GameIcons.doodle(icon);
    else $('overlay-icon').innerHTML = window.GameIcons.svg({ icon: 'fish' });
    $('overlay-title').textContent = title;
    $('overlay-text').textContent = text;
    $('overlay-btn').textContent = button;
    $('board-overlay').classList.remove('hidden');
  }
  function hideOverlay() { $('board-overlay').classList.add('hidden'); }

  function startLocal() {
    if (localPhase === 'running' || localPhase === 'over') return;
    localPhase = 'running';
    sim.start();
    hideOverlay();
    updateLocalHud();
  }
  function togglePause() {
    if (localPhase === 'running') {
      localPhase = 'paused';
      showOverlay('pause', '已暂停', '歇一会儿，随时继续', '继续游戏');
    } else if (localPhase === 'paused') {
      localPhase = 'running';
      hideOverlay();
    }
  }
  function restartLocal() {
    sim.reset();
    localPhase = 'ready';
    pointerTarget = null;
    keys = {};
    showOverlay('', '准备好了吗？', '指向目标或用方向键游动，吃掉比你轻的小鱼。空格或点「冲刺」加速。', '开始游戏');
    updateLocalHud();
  }
  function finishLocal() {
    localPhase = 'over';
    var sorted = sim.state.players.slice(0).sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return b.mass - a.mass;
    });
    var winner = sorted[0];
    var mine = sim.me;
    var rank = sorted.indexOf(mine) + 1;
    showOverlay('trophy', winner === mine ? '你赢了！' : '对局结束',
      '最终得分 ' + mine.score + ' · 体重 ' + Math.round(mine.mass) +
      ' · 排名第 ' + rank + '，获胜者：' + (winner ? winner.name : '—'), '再来一局');
    updateLocalHud();
  }

  $('overlay-btn').addEventListener('click', function () {
    if (localPhase === 'over') restartLocal();
    else if (localPhase === 'paused') togglePause();
    else startLocal();
  });
  $('pause-btn').addEventListener('click', togglePause);
  $('restart-btn').addEventListener('click', restartLocal);
  $('local-dash-btn').addEventListener('click', function () {
    if (mode === 'local' && localPhase === 'running') sim.dash();
  });

  /* ---------- 联机模式：RoomClient 钩子 ---------- */
  function attachOnline() {
    if (room) return;
    room = new RoomClient('fish', {
      onState: function (msg) {
        if (msg.kind && msg.kind !== 'fish') return;
        onlineState = msg;
        $('entry-view').hidden = true;
        $('room-view').hidden = true;
        $('online-hud').hidden = false;
        $('online-play').hidden = false;
        $('result-overlay').hidden = true;
        updateOnlineHud(msg);
      },
      onLobby: function (msg) {
        if (!msg.started) {
          $('online-play').hidden = true;
          $('online-hud').hidden = true;
          $('room-view').hidden = false;
        }
      },
      onGameOver: function (msg) {
        // 结果弹层标题/详情由 RoomClient.showResult 统一渲染
        if (msg && msg.players) renderLeaders($('online-players'), msg.players, msg.me);
      }
    });
    room.joinFromQuery();
  }

  /* ---------- 模式切换 ---------- */
  var modeButtons = document.querySelectorAll('#mode-switch button');
  function setMode(next) {
    mode = next;
    var online = next === 'online';
    $('local-view').hidden = online;
    $('online-view').hidden = !online;
    if (online) $('online-hud').hidden = true;
    $('pause-btn').classList.toggle('nav-placeholder', online);
    $('restart-btn').hidden = online;
    $('local-dash-btn').hidden = online;
    if (online) attachOnline();
    keys = {};
    pointerTarget = null;
    smoothPlayers = {};
    ghostFish.length = 0; knownFish = {};
  }
  for (var mi = 0; mi < modeButtons.length; mi++) {
    (function (button) {
      button.addEventListener('click', function () {
        for (var i = 0; i < modeButtons.length; i++) modeButtons[i].classList.remove('active');
        button.classList.add('active');
        setMode(button.getAttribute('data-mode'));
      });
    })(modeButtons[mi]);
  }

  // 深链：URL 带 ?room= 时点击“联机”并自动加入（RoomClient.joinFromQuery）
  if (/[?&](room=|mode=online(?:&|$))/.test(location.search)) {
    var onlineButton = document.querySelector('#mode-switch button[data-mode="online"]');
    if (onlineButton) onlineButton.click();
  }

  /* ---------- 启动 ---------- */
  restartLocal();
  rafId = requestAnimationFrame(frame);
}());
