window.Games = window.Games || {};

window.Games.hexagonHeat = (function () {
  // ===== 맵 & 물리 설정 =====
  const CANVAS_W = 720;
  const CANVAS_H = 480;
  const CENTER_X = 360;
  const CENTER_Y = 250;

  const HEX_R = 92;
  const HEX_SY = 0.56;
  const HEX_GAP = 8;
  const HEX_LAND_MARGIN = 7;
  const TILE_THICKNESS = 26;
  const MAX_SINK_OFFSET = 44;

  const MOVE_SPEED = 225;
  const JUMP_VEL = 395;
  const GRAVITY = 1300;
  const SLAM_MIN_WZ = 14;
  const SLAM_HANG_SEC = 0.07;
  const SLAM_VEL = -940;

  const SHOCKWAVE_RADIUS = 108;
  const SHOCKWAVE_DURATION = 0.38;
  const STUN_DURATION_MS = 1500;
  const STUN_IMMUNITY_MS = 650;
  const KNOCKBACK_SPEED = 145;
  const FALL_DURATION_SEC = 0.72;

  const ARENA_LEFT = 42;
  const ARENA_RIGHT = 678;
  const ARENA_TOP = 102;
  const ARENA_BOTTOM = 422;

  const TILE_DEFS = [
    { id: 0, angleDeg: null, name: '흰색', color: 0xf1f5f9, hex: '#f1f5f9', symbol: '★', textColor: '#334155' },
    { id: 1, angleDeg: 270,  name: '빨강', color: 0xef4444, hex: '#ef4444', symbol: '▲', textColor: '#ffffff' },
    { id: 2, angleDeg: 330,  name: '주황', color: 0xf97316, hex: '#f97316', symbol: '●', textColor: '#ffffff' },
    { id: 3, angleDeg: 30,   name: '노랑', color: 0xfacc15, hex: '#facc15', symbol: '■', textColor: '#422006' },
    { id: 4, angleDeg: 90,   name: '초록', color: 0x22c55e, hex: '#22c55e', symbol: '◆', textColor: '#ffffff' },
    { id: 5, angleDeg: 150,  name: '파랑', color: 0x3b82f6, hex: '#3b82f6', symbol: '✚', textColor: '#ffffff' },
    { id: 6, angleDeg: 210,  name: '보라', color: 0xa855f7, hex: '#a855f7', symbol: '▼', textColor: '#ffffff' }
  ];

  // ===== 모듈 내부 상태 =====
  let context = null;
  let currentScene = null;
  let currentTheme = 'light';
  let isSolo = false;
  let isHost = false;

  let tiles = [];
  let tileSymbols = [];
  let lavaGfx = null;
  let tileGfx = null;
  let groundFxGfx = null;
  let airFxGfx = null;

  let flagContainer = null;
  let flagBg = null;
  let flagSwatch = null;
  let flagSymbolText = null;
  let flagTitleText = null;
  let flagSubText = null;
  let flagBarBg = null;
  let flagBarFill = null;

  let soloOverlay = null;
  let soloTitleText = null;
  let soloSubText = null;
  let soloBestWave = 0;

  // 내 캐릭터 상태
  let myX = CENTER_X;
  let myY = CENTER_Y;
  let myWz = 0;
  let myVz = 0;
  let myDir = 'down';
  let myAlive = true;
  let myFalling = false;
  let mySpectating = false;
  let myFallTimer = 0;

  let mySlamming = false;
  let mySlamHangTimer = 0;
  let myStunUntil = 0;
  let myStunImmuneUntil = 0;
  let myKnockVx = 0;
  let myKnockVy = 0;

  // 원격 참가자 맵: id -> state
  const remotes = new Map();

  // 네트워크 송신 스로틀
  let lastSendMs = 0;
  let lastSentSig = '';
  let lastHudText = '';

  // 라운드/웨이브 상태
  let wave = 1;
  let wavePhase = 'PREP'; // 'PREP' | 'WARN' | 'DROP' | 'HOLD' | 'RISE'
  let safeIdx = 0;
  let prevSafeIdx = -1;
  let sameSafeStreak = 0;
  let phaseTimer = 0;
  let phaseDuration = 2.2;
  let waveAnimTime = 0;
  let soloSurvivalTime = 0;

  // 승부 판정용
  let startedWithCount = 1;
  let eliminatedInWave = [];
  let matchFinishScheduled = false;
  let matchFinishTimer = null;
  let initialWaveSyncTimer = null;

  // 이펙트 풀
  let shockwaves = [];
  let airParticles = [];

  // ===== 유틸 =====
  function shadeColor(hex, factor) {
    const r = Math.min(255, Math.max(0, Math.round(((hex >> 16) & 255) * factor)));
    const g = Math.min(255, Math.max(0, Math.round(((hex >> 8) & 255) * factor)));
    const b = Math.min(255, Math.max(0, Math.round((hex & 255) * factor)));
    return (r << 16) | (g << 8) | b;
  }

  function lerpColor(c1, c2, t) {
    const k = Math.max(0, Math.min(1, t));
    const r1 = (c1 >> 16) & 255, g1 = (c1 >> 8) & 255, b1 = c1 & 255;
    const r2 = (c2 >> 16) & 255, g2 = (c2 >> 8) & 255, b2 = c2 & 255;
    return (Math.round(r1 + (r2 - r1) * k) << 16) |
           (Math.round(g1 + (g2 - g1) * k) << 8) |
           Math.round(b1 + (b2 - b1) * k);
  }

  function loadBestWave() {
    try {
      const v = parseInt(localStorage.getItem('hex-heat-best-wave') || '0', 10);
      return Number.isFinite(v) && v > 0 ? v : 0;
    } catch (e) {
      return 0;
    }
  }

  function saveBestWave(val) {
    try {
      localStorage.setItem('hex-heat-best-wave', String(val));
    } catch (e) {}
  }

  function setHud(text) {
    if (!context || typeof context.setHudText !== 'function') return;
    if (lastHudText !== text) {
      lastHudText = text;
      context.setHudText(text);
    }
  }

  function buildTiles() {
    const spacing = HEX_R * Math.sqrt(3) + HEX_GAP;
    tiles = TILE_DEFS.map((def) => {
      let x = CENTER_X;
      let y = CENTER_Y;
      if (def.angleDeg !== null) {
        const rad = (def.angleDeg * Math.PI) / 180;
        x = CENTER_X + Math.cos(rad) * spacing;
        y = CENTER_Y + Math.sin(rad) * spacing * HEX_SY;
      }
      return {
        ...def,
        x,
        y,
        sinkOffset: 0,
        shakeX: 0,
        shakeY: 0,
        solid: true,
        state: 'IDLE' // 'IDLE' | 'SHAKE' | 'SINK' | 'RISE'
      };
    });
  }

  function getSpawnForSlot(slot) {
    if (isSolo || !tiles.length) {
      return { x: CENTER_X, y: CENTER_Y };
    }
    const clamped = Math.max(1, Math.min(6, slot || 1));
    const t = tiles[clamped] || tiles[0];
    return { x: t.x, y: t.y };
  }

  function isPointInTile(px, py, tile, margin = HEX_LAND_MARGIN) {
    const r = HEX_R + margin;
    const dx = Math.abs(px - tile.x);
    const dy = Math.abs(py - tile.y) / HEX_SY;
    const sqrt3 = Math.sqrt(3);
    if (dx > r) return false;
    if (dy > (r * sqrt3) / 2) return false;
    return dx + dy / sqrt3 <= r;
  }

  function findSolidTileAt(px, py) {
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      if (!t.solid) continue;
      if (isPointInTile(px, py, t, HEX_LAND_MARGIN)) return t;
    }
    return null;
  }

  function pickNextSafeIndex() {
    let idx = Math.floor(Math.random() * tiles.length);
    if (idx === prevSafeIdx && sameSafeStreak >= 1) {
      idx = (idx + 1 + Math.floor(Math.random() * (tiles.length - 1))) % tiles.length;
    } else if (idx === prevSafeIdx && Math.random() < 0.8) {
      idx = (idx + 1 + Math.floor(Math.random() * (tiles.length - 1))) % tiles.length;
    }
    if (idx === prevSafeIdx) sameSafeStreak += 1;
    else sameSafeStreak = 1;
    prevSafeIdx = idx;
    return idx;
  }

  function getWarnDuration(w) {
    return Math.max(1.75, 3.4 - (w - 1) * 0.22);
  }

  function getHoldDuration(w) {
    return Math.max(1.25, 1.85 - (w - 1) * 0.05);
  }

  function isLocalStunned() {
    return performance.now() < myStunUntil;
  }

  function resetAvatarBase(avatar) {
    if (!avatar) return;
    avatar.container.setVisible(true);
    avatar.container.setAlpha(1);
    avatar.bodyGroup.setPosition(0, 0);
    avatar.bodyGroup.setScale(1, 1);
    avatar.bodyGroup.setRotation(0);
    avatar.tag.setVisible(true);
    avatar.tag.setY(-49);
    avatar.shadow.setVisible(true);
    avatar.shadow.setScale(1, 1);
    avatar.shadow.setAlpha(currentTheme === 'dark' ? 0.34 : 0.24);
    avatar.dir = null;
    avatar.walkPhase = 0;
    avatar.walkBlend = 0;
    avatar.turnPop = 0;
    if (context && typeof context.setAvatarDirection === 'function') {
      context.setAvatarDirection(avatar, 'down', false);
    }
  }

  // ===== 렌더링 헬퍼 =====
  function createHexVerts(cx, cy, r, sy) {
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i;
      pts.push({
        x: cx + Math.cos(a) * r,
        y: cy + Math.sin(a) * r * sy
      });
    }
    return pts;
  }

  function drawLavaBackground(timeSec) {
    if (!lavaGfx || !currentScene) return;
    const isDark = currentTheme === 'dark';
    currentScene.cameras.main.setBackgroundColor(isDark ? '#2a0b05' : '#9a2a0a');

    lavaGfx.clear();

    // 기본 용암 바닥
    lavaGfx.fillStyle(isDark ? 0x5c1306 : 0xb92b0c, 1);
    lavaGfx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // 은은하게 흐르는 용암 밴드
    const bandColor = isDark ? 0x7f1d0d : 0xd9480f;
    lavaGfx.fillStyle(bandColor, 0.55);
    for (let i = 0; i < 7; i++) {
      const yBase = 45 + i * 68;
      const offset = Math.sin(timeSec * 0.9 + i * 1.1) * 18;
      lavaGfx.fillEllipse(CENTER_X + offset, yBase, 760, 34);
    }

    // 빛나는 마그마 기포/무늬
    for (let i = 0; i < 18; i++) {
      const seed = i * 97.3;
      const x = ((seed * 13.7 + timeSec * (10 + (i % 4) * 5)) % (CANVAS_W + 80)) - 40;
      const y = 70 + ((i * 53) % (CANVAS_H - 95));
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 2.2 + i * 1.7);
      lavaGfx.fillStyle(i % 2 === 0 ? 0xf97316 : 0xfacc15, 0.14 + pulse * 0.16);
      lavaGfx.fillEllipse(x, y, 22 + pulse * 26, 8 + pulse * 6);
    }

    // 가장자리 비네팅 프레임
    lavaGfx.lineStyle(10, isDark ? 0x1a0502 : 0x6b1808, 0.65);
    lavaGfx.strokeRect(0, 0, CANVAS_W, CANVAS_H);
  }

  function drawAllTiles() {
    if (!tileGfx) return;
    tileGfx.clear();

    const ordered = tiles.slice().sort((a, b) => a.y - b.y);
    const lavaTint = 0xef4444;

    ordered.forEach((t, idx) => {
      const cx = t.x + t.shakeX;
      const cy = t.y + t.shakeY + t.sinkOffset;
      const sinkRatio = Math.max(0, Math.min(1, t.sinkOffset / MAX_SINK_OFFSET));
      const sym = tileSymbols[t.id];

      // 완전히 가라앉은 발판은 용암 위 희미한 점선 윤곽만 표시
      if (sinkRatio >= 0.92) {
        const ghostPts = createHexVerts(t.x, t.y + 4, HEX_R * 0.94, HEX_SY);
        tileGfx.lineStyle(2, 0xfde047, 0.24);
        tileGfx.strokePoints(ghostPts, true);
        if (sym) sym.setVisible(false);
        return;
      }

      const alpha = Math.max(0.18, 1 - sinkRatio * 0.8);
      const topColor = sinkRatio > 0.15 ? lerpColor(t.color, lavaTint, sinkRatio * 0.55) : t.color;
      const pts = createHexVerts(cx, cy, HEX_R, HEX_SY);

      // 그림자(용암에 비친 발판 하단)
      if (sinkRatio < 0.7) {
        const shPts = createHexVerts(cx, cy + TILE_THICKNESS + 5, HEX_R * 0.98, HEX_SY);
        tileGfx.fillStyle(0x2b0703, (1 - sinkRatio) * 0.36);
        tileGfx.fillPoints(shPts, true);
      }

      // 3D 앞면 기둥 (하단 3개 모서리: 0->1, 1->2, 2->3)
      const sideShades = [0.54, 0.65, 0.76];
      const visThick = Math.max(4, TILE_THICKNESS * (1 - sinkRatio * 0.55));
      for (let e = 0; e < 3; e++) {
        const p1 = pts[e];
        const p2 = pts[e + 1];
        const quad = [
          { x: p1.x, y: p1.y },
          { x: p2.x, y: p2.y },
          { x: p2.x, y: p2.y + visThick },
          { x: p1.x, y: p1.y + visThick }
        ];
        tileGfx.fillStyle(shadeColor(topColor, sideShades[e]), alpha);
        tileGfx.fillPoints(quad, true);
        tileGfx.lineStyle(1.5, 0x1e1b18, alpha * 0.55);
        tileGfx.strokePoints(quad, true);
      }

      // 윗면
      tileGfx.fillStyle(topColor, alpha);
      tileGfx.fillPoints(pts, true);

      // 안쪽 하이라이트 테두리
      const innerPts = createHexVerts(cx, cy, HEX_R - 7, HEX_SY);
      const isHighlightSafe = (wavePhase === 'HOLD' && t.id === safeIdx);
      tileGfx.lineStyle(isHighlightSafe ? 3.5 : 2, isHighlightSafe ? 0xffffff : shadeColor(topColor, 1.18), alpha * (isHighlightSafe ? 0.95 : 0.45));
      tileGfx.strokePoints(innerPts, true);

      // 바깥 테두리
      tileGfx.lineStyle(2.5, 0x1e1b18, alpha * 0.65);
      tileGfx.strokePoints(pts, true);

      if (sym) {
        sym.setVisible(true);
        sym.setPosition(cx, cy - 1);
        sym.setAlpha(alpha * 0.82);
        sym.setDepth(-190 + idx * 0.05);
      }
    });
  }

  function buildFlagUI(scene) {
    flagContainer = scene.add.container(CENTER_X, 36).setDepth(1000);

    flagBg = scene.add.graphics();
    flagSwatch = scene.add.graphics();
    flagBarBg = scene.add.graphics();
    flagBarFill = scene.add.graphics();

    flagSymbolText = scene.add.text(-78, -2, '★', {
      fontSize: '20px',
      fontFamily: 'Malgun Gothic, sans-serif',
      fontStyle: 'bold',
      color: '#334155'
    }).setOrigin(0.5);

    flagTitleText = scene.add.text(14, -8, '준비 중...', {
      fontSize: '15px',
      fontFamily: 'Malgun Gothic, sans-serif',
      fontStyle: 'bold',
      color: '#0f172a'
    }).setOrigin(0.5);

    flagSubText = scene.add.text(14, 10, 'WAVE 1', {
      fontSize: '11px',
      fontFamily: 'Malgun Gothic, sans-serif',
      fontStyle: 'bold',
      color: '#475569'
    }).setOrigin(0.5);

    flagContainer.add([flagBg, flagSwatch, flagBarBg, flagBarFill, flagSymbolText, flagTitleText, flagSubText]);
    updateFlagUI();
  }

  function updateFlagUI() {
    if (!flagContainer || !flagBg) return;
    const isDark = currentTheme === 'dark';
    const tile = tiles[safeIdx] || tiles[0];
    const progress = phaseDuration > 0 ? Math.max(0, Math.min(1, 1 - phaseTimer / phaseDuration)) : 1;
    const urgent = wavePhase === 'WARN' && phaseTimer <= Math.min(1.0, phaseDuration * 0.5) && Math.floor(waveAnimTime * 10) % 2 === 0;

    flagBg.clear();
    flagBg.fillStyle(isDark ? 0x1e293b : 0xffffff, 0.96);
    flagBg.fillRoundedRect(-114, -26, 228, 52, 14);
    flagBg.lineStyle(urgent ? 3.5 : 2, urgent ? 0xef4444 : (isDark ? 0x64748b : 0xcbd5e1), 1);
    flagBg.strokeRoundedRect(-114, -26, 228, 52, 14);

    flagSwatch.clear();
    const showSafeColor = wavePhase === 'WARN' || wavePhase === 'DROP' || wavePhase === 'HOLD';
    const swatchColor = showSafeColor ? tile.color : (isDark ? 0x334155 : 0xe2e8f0);
    flagSwatch.fillStyle(swatchColor, 1);
    flagSwatch.fillRoundedRect(-98, -20, 40, 36, 9);
    flagSwatch.lineStyle(2, 0x0f172a, 0.45);
    flagSwatch.strokeRoundedRect(-98, -20, 40, 36, 9);

    if (showSafeColor) {
      flagSymbolText.setText(tile.symbol).setColor(tile.textColor);
    } else {
      flagSymbolText.setText('?').setColor(isDark ? '#cbd5e1' : '#64748b');
    }

    flagTitleText.setColor(isDark ? '#f8fafc' : '#0f172a');
    flagSubText.setColor(isDark ? '#cbd5e1' : '#475569');

    let barColor = 0x22c55e;
    if (wavePhase === 'PREP') {
      flagTitleText.setText('발판 안전 · 준비');
      flagSubText.setText(`WAVE ${wave} 곧 시작`);
      barColor = 0x38bdf8;
    } else if (wavePhase === 'WARN') {
      flagTitleText.setText(`안전: ${tile.name} ${tile.symbol}`);
      flagSubText.setText(`WAVE ${wave} · ${Math.max(0.1, phaseTimer).toFixed(1)}초`);
      barColor = urgent ? 0xef4444 : tile.color;
    } else if (wavePhase === 'DROP' || wavePhase === 'HOLD') {
      flagTitleText.setText(`생존 발판: ${tile.name} ${tile.symbol}`);
      flagSubText.setText(wavePhase === 'DROP' ? '발판 하강!' : '버티세요!');
      barColor = 0xf97316;
    } else {
      flagTitleText.setText('발판 복귀 중...');
      flagSubText.setText(`WAVE ${wave} 클리어`);
      barColor = 0x22c55e;
    }

    flagBarBg.clear();
    flagBarBg.fillStyle(isDark ? 0x0f172a : 0xe2e8f0, 1);
    flagBarBg.fillRoundedRect(-50, 18, 152, 5, 3);

    flagBarFill.clear();
    flagBarFill.fillStyle(barColor, 1);
    flagBarFill.fillRoundedRect(-50, 18, Math.max(4, 152 * (1 - progress)), 5, 3);
  }

  function buildSoloOverlay(scene) {
    soloOverlay = scene.add.container(CENTER_X, CENTER_Y).setDepth(1200).setVisible(false);
    const panel = scene.add.graphics();
    panel.fillStyle(0x0f172a, 0.86);
    panel.fillRoundedRect(-175, -72, 350, 144, 16);
    panel.lineStyle(2.5, 0xf97316, 1);
    panel.strokeRoundedRect(-175, -72, 350, 144, 16);

    soloTitleText = scene.add.text(0, -28, '🌋 용암에 빠졌습니다!', {
      fontSize: '23px',
      fontFamily: 'Malgun Gothic, sans-serif',
      fontStyle: 'bold',
      color: '#ffffff'
    }).setOrigin(0.5);

    soloSubText = scene.add.text(0, 12, '', {
      fontSize: '15px',
      fontFamily: 'Malgun Gothic, sans-serif',
      fontStyle: 'bold',
      color: '#fde047'
    }).setOrigin(0.5);

    const hint = scene.add.text(0, 44, 'R 또는 Enter 키로 다시 도전', {
      fontSize: '13px',
      fontFamily: 'Malgun Gothic, sans-serif',
      color: '#cbd5e1'
    }).setOrigin(0.5);

    soloOverlay.add([panel, soloTitleText, soloSubText, hint]);
  }

  function showSoloGameOver() {
    if (!isSolo || !soloOverlay) return;
    if (wave > soloBestWave) {
      soloBestWave = wave;
      saveBestWave(soloBestWave);
    }
    soloSubText.setText(`생존 Wave ${wave} (${soloSurvivalTime.toFixed(1)}초) · 최고 Wave ${soloBestWave}`);
    soloOverlay.setVisible(true);
  }

  // ===== 이펙트 =====
  function spawnShockwave(x, y, radius, color) {
    shockwaves.push({
      x,
      y,
      radius: radius || SHOCKWAVE_RADIUS,
      color: color || 0xfacc15,
      age: 0,
      maxAge: SHOCKWAVE_DURATION
    });
  }

  function spawnLavaSplash(x, y, count = 14) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 115;
      airParticles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: -100 - Math.random() * 145,
        age: 0,
        maxAge: 0.42 + Math.random() * 0.28,
        size: 3 + Math.random() * 4,
        color: i % 3 === 0 ? 0xfef08a : (i % 2 === 0 ? 0xf97316 : 0xef4444)
      });
    }
  }

  function drawStunStars(gfx, px, py, wz, timeSec) {
    const sy = py - 74 - wz;
    gfx.lineStyle(2, 0xfef08a, 0.7);
    gfx.strokeEllipse(px, sy, 34, 12);

    for (let i = 0; i < 3; i++) {
      const ang = timeSec * 6.5 + (i * Math.PI * 2) / 3;
      const sx = px + Math.cos(ang) * 17;
      const oy = sy + Math.sin(ang) * 6;
      const pts = [
        { x: sx, y: oy - 5 },
        { x: sx + 4, y: oy },
        { x: sx, y: oy + 5 },
        { x: sx - 4, y: oy }
      ];
      gfx.fillStyle(i === 0 ? 0xffffff : 0xfacc15, 1);
      gfx.fillPoints(pts, true);
    }
  }

  function drawEffects(dt, timeSec) {
    if (groundFxGfx) {
      groundFxGfx.clear();
      for (let i = shockwaves.length - 1; i >= 0; i--) {
        const sw = shockwaves[i];
        sw.age += dt;
        if (sw.age >= sw.maxAge) {
          shockwaves.splice(i, 1);
          continue;
        }
        const u = sw.age / sw.maxAge;
        const ease = 1 - Math.pow(1 - u, 2.2);
        const rx = 14 + (sw.radius - 14) * ease;
        const ry = rx * HEX_SY;
        const alpha = (1 - u) * 0.92;

        groundFxGfx.lineStyle(Math.max(2, 8 * (1 - u)), sw.color, alpha);
        groundFxGfx.strokeEllipse(sw.x, sw.y, rx * 2, ry * 2);

        groundFxGfx.lineStyle(2, 0xffffff, alpha * 0.75);
        groundFxGfx.strokeEllipse(sw.x, sw.y, rx * 1.82, ry * 1.82);
      }
    }

    if (airFxGfx) {
      airFxGfx.clear();

      // 용암 튀는 입자
      for (let i = airParticles.length - 1; i >= 0; i--) {
        const p = airParticles[i];
        p.age += dt;
        if (p.age >= p.maxAge) {
          airParticles.splice(i, 1);
          continue;
        }
        p.vy += 520 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const alpha = 1 - p.age / p.maxAge;
        airFxGfx.fillStyle(p.color, alpha);
        airFxGfx.fillCircle(p.x, p.y, p.size * (0.45 + 0.55 * alpha));
      }

      // 내 스턴 별
      if (myAlive && !myFalling && isLocalStunned()) {
        drawStunStars(airFxGfx, myX, myY, myWz, timeSec);
      }

      // 원격 스턴 별
      remotes.forEach((r) => {
        if (!r.spectating && r.alive && !r.falling && (r.stunned || performance.now() < r.stunUntil)) {
          drawStunStars(airFxGfx, r.x, r.y, r.wz, timeSec);
        }
      });
    }
  }

  // ===== 네트워크 & 매치 판정 =====
  function getAliveEntries() {
    const list = [];
    if (!mySpectating && myAlive) {
      list.push({ id: context.myId, label: context.myLabel || (isHost ? '방장' : 'P?') });
    }
    remotes.forEach((r) => {
      if (!r.spectating && r.alive) {
        list.push({ id: r.id, label: r.label || 'P?' });
      }
    });
    return list;
  }

  function recordElimination(id, label) {
    if (!id) return;
    if (!eliminatedInWave.some((item) => item.id === id)) {
      eliminatedInWave.push({ id, label: label || 'P?' });
    }
  }

  function computeResultSummary(fromDisconnect) {
    const aliveList = getAliveEntries();
    if (startedWithCount <= 1) {
      return `용암에 빠졌습니다! (생존 Wave ${wave})`;
    }
    if (aliveList.length === 1) {
      return `🏆 우승: ${aliveList[0].label}${fromDisconnect ? ' (상대 퇴장)' : '!'}`;
    }
    if (aliveList.length === 0) {
      const names = eliminatedInWave.map((e) => e.label);
      if (names.length >= 2) {
        return `💥 동시 탈락 무승부! (${names.join(', ')})`;
      }
      return '💥 전원 탈락! 무승부';
    }
    return '';
  }

  function checkMatchEnd(fromDisconnect = false) {
    if (isSolo || !isHost || !context || matchFinishScheduled) return;
    const aliveCount = getAliveEntries().length;
    const shouldEnd = startedWithCount <= 1 ? aliveCount === 0 : aliveCount <= 1;
    if (!shouldEnd) return;

    matchFinishScheduled = true;
    const delayMs = fromDisconnect ? 350 : 850;
    matchFinishTimer = setTimeout(() => {
      matchFinishTimer = null;
      if (!context || !context.isHost || isSolo) return;
      const summary = computeResultSummary(fromDisconnect) || '라운드 종료!';
      if (typeof context.finishMatch === 'function') {
        context.finishMatch({ summary });
      }
    }, delayMs);
  }

  function sendMyMove(force = false, moving = false) {
    if (!context || !context.isPeerConnected() || typeof context.sendMove !== 'function') return;
    const stunned = isLocalStunned();
    const isAir = myWz > 1;
    const sig = `${myDir}|${moving ? 1 : 0}|${mySlamming ? 1 : 0}|${myFalling ? 1 : 0}|${myAlive ? 1 : 0}|${stunned ? 1 : 0}|${isAir ? 1 : 0}`;
    const now = performance.now();
    if (!force && sig === lastSentSig && now - lastSendMs < 48) return;
    if (!force && !moving && !isAir && !myFalling && sig === lastSentSig) return;

    lastSendMs = now;
    lastSentSig = sig;
    context.sendMove({
      x: Math.round(myX * 10) / 10,
      y: Math.round(myY * 10) / 10,
      wz: Math.round(myWz * 10) / 10,
      dir: myDir,
      moving: !!moving,
      slamming: mySlamming,
      falling: myFalling,
      alive: myAlive,
      spectating: mySpectating,
      stunned
    });
  }

  function applyWaveState(nextWave, nextPhase, nextSafeIdx, durationSec) {
    wave = nextWave;
    wavePhase = nextPhase;
    safeIdx = Math.max(0, Math.min(tiles.length - 1, nextSafeIdx));
    phaseDuration = Math.max(0.1, durationSec);
    phaseTimer = phaseDuration;

    if (wavePhase === 'WARN') {
      eliminatedInWave = [];
      tiles.forEach((t) => {
        t.state = 'IDLE';
        t.solid = true;
        t.sinkOffset = 0;
        t.shakeX = 0;
        t.shakeY = 0;
      });
    } else if (wavePhase === 'PREP') {
      tiles.forEach((t) => {
        t.state = 'IDLE';
        t.solid = true;
        t.sinkOffset = 0;
        t.shakeX = 0;
        t.shakeY = 0;
      });
    } else if (wavePhase === 'DROP') {
      tiles.forEach((t) => {
        if (t.id !== safeIdx) {
          t.state = 'SINK';
          t.shakeX = 0;
          t.shakeY = 0;
        } else {
          t.state = 'IDLE';
          t.solid = true;
          t.sinkOffset = 0;
        }
      });
    } else if (wavePhase === 'HOLD') {
      tiles.forEach((t) => {
        if (t.id !== safeIdx) {
          t.state = 'SINK';
          t.solid = false;
          t.sinkOffset = MAX_SINK_OFFSET;
          t.shakeX = 0;
          t.shakeY = 0;
        } else {
          t.state = 'IDLE';
          t.solid = true;
          t.sinkOffset = 0;
        }
      });
    } else if (wavePhase === 'RISE') {
      tiles.forEach((t) => {
        if (t.id !== safeIdx) {
          t.state = 'RISE';
          t.shakeX = 0;
          t.shakeY = 0;
        }
      });
    }

    updateFlagUI();
  }

  function broadcastWaveState() {
    if (isSolo || !isHost || !context || !context.isPeerConnected()) return;
    context.sendGameEvent({
      ev: 'wave',
      wave,
      wavePhase,
      safeIdx,
      durationMs: Math.round(phaseTimer * 1000)
    });
  }

  function updateWaveMachine(dt) {
    phaseTimer -= dt;
    const warnDur = getWarnDuration(wave);
    const shakeWindow = Math.min(1.0, warnDur * 0.5);

    // 타일 연출 갱신
    tiles.forEach((t) => {
      if (wavePhase === 'WARN' && t.id !== safeIdx && phaseTimer <= shakeWindow) {
        t.state = 'SHAKE';
        const intensity = 1.6 + 2.4 * (1 - Math.max(0, phaseTimer) / Math.max(0.01, shakeWindow));
        t.shakeX = (Math.random() - 0.5) * 2 * intensity;
        t.shakeY = (Math.random() - 0.5) * 1.4 * intensity;
      } else {
        t.shakeX = 0;
        t.shakeY = 0;
      }

      if (wavePhase === 'DROP' && t.id !== safeIdx) {
        const u = Math.max(0, Math.min(1, 1 - phaseTimer / Math.max(0.01, phaseDuration)));
        t.sinkOffset = MAX_SINK_OFFSET * (u * u);
        t.solid = t.sinkOffset < 16;
      } else if (wavePhase === 'RISE' && t.id !== safeIdx) {
        const u = Math.max(0, Math.min(1, 1 - phaseTimer / Math.max(0.01, phaseDuration)));
        const eased = 1 - Math.pow(1 - u, 2);
        t.sinkOffset = MAX_SINK_OFFSET * (1 - eased);
        t.solid = t.sinkOffset <= 18;
      }
    });

    // 단계 전환 (혼자 플레이 또는 방장만 결정)
    if (phaseTimer <= 0 && (isSolo || isHost)) {
      if (wavePhase === 'PREP') {
        const nextSafe = pickNextSafeIndex();
        applyWaveState(wave, 'WARN', nextSafe, getWarnDuration(wave));
        broadcastWaveState();
      } else if (wavePhase === 'WARN') {
        applyWaveState(wave, 'DROP', safeIdx, 0.42);
        broadcastWaveState();
      } else if (wavePhase === 'DROP') {
        applyWaveState(wave, 'HOLD', safeIdx, getHoldDuration(wave));
        broadcastWaveState();
      } else if (wavePhase === 'HOLD') {
        applyWaveState(wave, 'RISE', safeIdx, 0.85);
        broadcastWaveState();
      } else if (wavePhase === 'RISE') {
        applyWaveState(wave + 1, 'PREP', safeIdx, 0.85);
        broadcastWaveState();
      }
    }
  }

  function triggerLocalFall() {
    if (!myAlive || myFalling || mySpectating) return;
    myFalling = true;
    myAlive = false;
    mySlamming = false;
    mySlamHangTimer = 0;
    myVz = -140;
    myFallTimer = FALL_DURATION_SEC;
    myKnockVx = 0;
    myKnockVy = 0;

    spawnLavaSplash(myX, myY, 18);
    if (currentScene) currentScene.cameras.main.shake(150, 0.008);

    recordElimination(context.myId, context.myLabel || (isHost ? '방장' : 'P?'));
    sendMyMove(true, false);

    if (!isSolo && context.isPeerConnected()) {
      context.sendGameEvent({ ev: 'elim', wave });
    }
    if (isHost && !isSolo) {
      checkMatchEnd(false);
    }
  }

  function triggerGroundPoundLanding() {
    mySlamming = false;
    myVz = 0;
    myWz = 0;

    const landedTile = findSolidTileAt(myX, myY);
    if (!landedTile) {
      // 이미 빠진 용암 위를 찍으면 충격파 없이 그대로 추락
      triggerLocalFall();
      return;
    }

    spawnShockwave(myX, myY, SHOCKWAVE_RADIUS, 0xfacc15);
    if (currentScene) currentScene.cameras.main.shake(120, 0.006);

    if (!isSolo && context.isPeerConnected()) {
      context.sendGameEvent({
        ev: 'slam',
        x: Math.round(myX * 10) / 10,
        y: Math.round(myY * 10) / 10,
        radius: SHOCKWAVE_RADIUS
      });
    }
  }

  function registerRemote(player) {
    if (!player || !player.id || !context || player.id === context.myId) return null;
    let r = remotes.get(player.id);
    if (!r) {
      const sp = getSpawnForSlot(player.slot);
      r = {
        id: player.id,
        slot: player.slot || 2,
        label: player.label || 'P?',
        x: sp.x,
        y: sp.y,
        targetX: sp.x,
        targetY: sp.y,
        wz: 0,
        targetWz: 0,
        dir: 'down',
        isMoving: false,
        slamming: false,
        falling: false,
        alive: true,
        spectating: false,
        stunned: false,
        stunUntil: 0,
        lastPacketTime: 0
      };
      remotes.set(player.id, r);
    } else {
      r.slot = player.slot || r.slot;
      r.label = player.label || r.label;
    }
    const av = context.getRemoteAvatar ? context.getRemoteAvatar(player.id) : null;
    if (av) {
      resetAvatarBase(av);
      av.container.setPosition(r.x, r.y - 33);
      av.container.setDepth(r.y);
    }
    return r;
  }

  function updateHudText() {
    if (isSolo) {
      if (myAlive) {
        setHud(`🔥 Wave ${wave} · ${soloSurvivalTime.toFixed(1)}초 · 최고 Wave ${soloBestWave}`);
      } else {
        setHud(`💀 Wave ${wave} 탈락 · R/Enter 재시작`);
      }
      return;
    }
    const aliveList = getAliveEntries();
    if (mySpectating) {
      setHud(`👀 관전 중 (다음 판 참가) · 생존 ${aliveList.length}명`);
    } else if (!myAlive) {
      setHud(`💀 탈락 · 관전 중 (생존 ${aliveList.length}명)`);
    } else {
      setHud(`🔥 Wave ${wave} · 생존 ${aliveList.length}/${startedWithCount}명`);
    }
  }

  function resetSoloGame() {
    wave = 1;
    soloSurvivalTime = 0;
    prevSafeIdx = -1;
    sameSafeStreak = 0;
    myX = CENTER_X;
    myY = CENTER_Y;
    myWz = 0;
    myVz = 0;
    myDir = 'down';
    myAlive = true;
    myFalling = false;
    mySpectating = false;
    myFallTimer = 0;
    mySlamming = false;
    mySlamHangTimer = 0;
    myStunUntil = 0;
    myStunImmuneUntil = 0;
    myKnockVx = 0;
    myKnockVy = 0;
    shockwaves = [];
    airParticles = [];

    if (soloOverlay) soloOverlay.setVisible(false);
    if (context && context.myAvatar) {
      resetAvatarBase(context.myAvatar);
      context.myAvatar.container.setPosition(myX, myY - 33);
      context.myAvatar.container.setDepth(myY);
    }
    applyWaveState(1, 'PREP', 0, 1.4);
    updateHudText();
  }

  // ===== 생명주기 =====
  function init(scene, ctx) {
    currentScene = scene;
    context = ctx;
    currentTheme = ctx.theme === 'dark' ? 'dark' : 'light';
    isSolo = !!ctx.isSoloMode;
    isHost = !!ctx.isHost;

    if (matchFinishTimer) {
      clearTimeout(matchFinishTimer);
      matchFinishTimer = null;
    }
    if (initialWaveSyncTimer) {
      clearTimeout(initialWaveSyncTimer);
      initialWaveSyncTimer = null;
    }

    matchFinishScheduled = false;
    eliminatedInWave = [];
    shockwaves = [];
    airParticles = [];
    remotes.clear();
    lastHudText = '';
    lastSendMs = 0;
    lastSentSig = '';
    waveAnimTime = 0;
    soloSurvivalTime = 0;
    prevSafeIdx = -1;
    sameSafeStreak = 0;
    soloBestWave = loadBestWave();

    buildTiles();

    lavaGfx = scene.add.graphics().setDepth(-1000);
    tileGfx = scene.add.graphics().setDepth(-200);
    groundFxGfx = scene.add.graphics().setDepth(-50);
    airFxGfx = scene.add.graphics().setDepth(500);

    tileSymbols = tiles.map((t) =>
      scene.add.text(t.x, t.y - 1, t.symbol, {
        fontSize: '26px',
        fontFamily: 'Malgun Gothic, sans-serif',
        fontStyle: 'bold',
        color: t.textColor
      }).setOrigin(0.5).setDepth(-190)
    );

    buildFlagUI(scene);
    if (isSolo) buildSoloOverlay(scene);

    // 내 위치 초기화
    const sp = getSpawnForSlot(ctx.mySlot);
    myX = sp.x;
    myY = sp.y;
    myWz = 0;
    myVz = 0;
    myDir = 'down';
    myAlive = true;
    myFalling = false;
    mySpectating = false;
    myFallTimer = 0;
    mySlamming = false;
    mySlamHangTimer = 0;
    myStunUntil = 0;
    myStunImmuneUntil = 0;
    myKnockVx = 0;
    myKnockVy = 0;

    if (ctx.myAvatar) {
      resetAvatarBase(ctx.myAvatar);
      ctx.myAvatar.container.setPosition(myX, myY - 33);
      ctx.myAvatar.container.setDepth(myY);
    }

    // 참가 중인 원격 플레이어 등록
    const list = ctx.getRemotePlayers ? ctx.getRemotePlayers() : [];
    list.forEach((p) => registerRemote(p));
    startedWithCount = isSolo ? 1 : 1 + remotes.size;

    // 웨이브 초기화
    applyWaveState(1, 'PREP', 0, isSolo ? 1.5 : 2.2);
    if (!isSolo && isHost) {
      // 클라이언트가 PLAYING 화면으로 넘어온 뒤 초기 상태를 놓치지 않도록 한 번 더 동기화
      initialWaveSyncTimer = setTimeout(() => {
        initialWaveSyncTimer = null;
        if (context && context.isHost && !isSolo) broadcastWaveState();
      }, 450);
    }

    drawLavaBackground(0);
    drawAllTiles();
    updateHudText();
    sendMyMove(true, false);
  }

  function update(scene, time, dt, input) {
    if (!context) return;
    waveAnimTime += dt;

    if (isSolo && !myAlive && input.restartPressed) {
      resetSoloGame();
      return;
    }

    const canAct = !!input.canControl && myAlive && !myFalling && !mySpectating;
    if (isSolo && myAlive && !myFalling) {
      soloSurvivalTime += dt;
    }

    // 1) 웨이브 진행
    updateWaveMachine(dt);

    // 2) 내 캐릭터 물리 & 입력
    let isMoving = false;
    const stunned = isLocalStunned();

    if (myFalling) {
      myFallTimer -= dt;
      myWz += myVz * dt;
      myVz -= 960 * dt;
      if (myFallTimer <= 0) {
        myFalling = false;
        if (context.myAvatar) context.myAvatar.container.setVisible(false);
        sendMyMove(true, false);
        if (isSolo) showSoloGameOver();
      }
    } else if (myAlive && !mySpectating) {
      if (canAct && !stunned) {
        const ix = input.ix || 0;
        const iy = input.iy || 0;
        if (ix !== 0 || iy !== 0) {
          isMoving = true;
          const len = Math.hypot(ix, iy);
          myX += (ix / len) * MOVE_SPEED * dt;
          myY += (iy / len) * MOVE_SPEED * dt;
          if (ix < 0) myDir = 'left';
          else if (ix > 0) myDir = 'right';
          else if (iy < 0) myDir = 'up';
          else if (iy > 0) myDir = 'down';
        }

        if (input.jumpPressed) {
          if (myWz <= 0.1) {
            myVz = JUMP_VEL;
            myWz = 0.2;
          } else if (myWz >= SLAM_MIN_WZ && !mySlamming) {
            mySlamming = true;
            mySlamHangTimer = SLAM_HANG_SEC;
            myVz = 0;
          }
        }
      }

      // 스턴 넉백 적용
      if (Math.abs(myKnockVx) > 1 || Math.abs(myKnockVy) > 1) {
        myX += myKnockVx * dt;
        myY += myKnockVy * dt;
        const damp = Math.exp(-8.5 * dt);
        myKnockVx *= damp;
        myKnockVy *= damp;
      }

      myX = Math.max(ARENA_LEFT, Math.min(ARENA_RIGHT, myX));
      myY = Math.max(ARENA_TOP, Math.min(ARENA_BOTTOM, myY));

      // 수직(점프/엉덩이 찍기) 물리
      if (mySlamming && mySlamHangTimer > 0) {
        mySlamHangTimer -= dt;
        if (mySlamHangTimer <= 0) myVz = SLAM_VEL;
      } else if (myWz > 0 || myVz !== 0) {
        myWz += myVz * dt;
        myVz -= (mySlamming ? 0 : GRAVITY) * dt;
        if (myWz <= 0) {
          myWz = 0;
          if (mySlamming) {
            triggerGroundPoundLanding();
          } else {
            myVz = 0;
          }
        }
      }

      // 발판 위 여부 판정 (바닥에 닿아 있을 때만 용암 추락)
      if (!myFalling && myWz <= 0.05 && !findSolidTileAt(myX, myY)) {
        triggerLocalFall();
      }
    }

    // 3) 내 아바타 반영
    if (context.myAvatar) {
      if (mySpectating || (!myAlive && !myFalling)) {
        context.myAvatar.container.setVisible(false);
      } else {
        context.myAvatar.container.setVisible(true);
        context.myAvatar.container.setPosition(myX, myY - 33);
        context.myAvatar.container.setDepth(myFalling ? myY - 25 : myY);
        if (myFalling) {
          context.myAvatar.shadow.setVisible(false);
        } else {
          context.myAvatar.shadow.setVisible(true);
          const sc = Math.max(0.45, 1 - myWz / 130);
          context.myAvatar.shadow.setScale(sc, sc);
          context.myAvatar.shadow.setAlpha((currentTheme === 'dark' ? 0.34 : 0.24) * sc);
        }
        context.animateAvatar(context.myAvatar, myDir, isMoving && !stunned, myWz, myFalling, time, dt);
      }
    }

    // 4) 원격 플레이어 보간 및 반영
    remotes.forEach((r, id) => {
      const av = context.getRemoteAvatar ? context.getRemoteAvatar(id) : null;
      if (!av) return;

      if (r.spectating || (!r.alive && !r.falling)) {
        av.container.setVisible(false);
        return;
      }

      const dist = Math.hypot(r.targetX - r.x, r.targetY - r.y);
      if (dist > 180) {
        r.x = r.targetX;
        r.y = r.targetY;
      } else {
        const smooth = 1 - Math.exp(-16 * dt);
        r.x += (r.targetX - r.x) * smooth;
        r.y += (r.targetY - r.y) * smooth;
      }
      r.wz += (r.targetWz - r.wz) * (1 - Math.exp(-18 * dt));

      av.container.setVisible(true);
      av.container.setPosition(r.x, r.y - 33);
      av.container.setDepth(r.falling ? r.y - 25 : r.y);

      if (r.falling) {
        av.shadow.setVisible(false);
      } else {
        av.shadow.setVisible(true);
        const sc = Math.max(0.45, 1 - Math.max(0, r.wz) / 130);
        av.shadow.setScale(sc, sc);
        av.shadow.setAlpha((currentTheme === 'dark' ? 0.34 : 0.24) * sc);
      }

      const remoteMoving = r.isMoving && !r.stunned && (performance.now() - r.lastPacketTime < 600);
      context.animateAvatar(av, r.dir, remoteMoving, r.wz, r.falling, time, dt);
    });

    // 5) 그리기 & HUD
    drawLavaBackground(waveAnimTime);
    drawAllTiles();
    drawEffects(dt, waveAnimTime);
    updateFlagUI();
    updateHudText();

    // 6) 위치 동기화
    if (!isSolo && context.isPeerConnected() && !mySpectating && (myAlive || myFalling)) {
      sendMyMove(false, isMoving);
    }
  }

  function onThemeChange(scene, theme) {
    currentTheme = theme === 'dark' ? 'dark' : 'light';
    drawLavaBackground(waveAnimTime);
    updateFlagUI();
    const alpha = currentTheme === 'dark' ? 0.34 : 0.24;
    if (context && context.myAvatar && !myFalling) {
      context.myAvatar.shadow.setAlpha(alpha);
    }
  }

  function destroy() {
    if (matchFinishTimer) {
      clearTimeout(matchFinishTimer);
      matchFinishTimer = null;
    }
    if (initialWaveSyncTimer) {
      clearTimeout(initialWaveSyncTimer);
      initialWaveSyncTimer = null;
    }

    if (lavaGfx && lavaGfx.scene) lavaGfx.destroy();
    lavaGfx = null;
    if (tileGfx && tileGfx.scene) tileGfx.destroy();
    tileGfx = null;
    if (groundFxGfx && groundFxGfx.scene) groundFxGfx.destroy();
    groundFxGfx = null;
    if (airFxGfx && airFxGfx.scene) airFxGfx.destroy();
    airFxGfx = null;

    tileSymbols.forEach((s) => {
      if (s && s.scene) s.destroy();
    });
    tileSymbols = [];

    if (flagContainer && flagContainer.scene) flagContainer.destroy(true);
    flagContainer = null;
    flagBg = null;
    flagSwatch = null;
    flagBarBg = null;
    flagBarFill = null;
    flagSymbolText = null;
    flagTitleText = null;
    flagSubText = null;

    if (soloOverlay && soloOverlay.scene) soloOverlay.destroy(true);
    soloOverlay = null;
    soloTitleText = null;
    soloSubText = null;

    // index.html 소유 아바타는 파괴하지 않고 가시성·그림자만 원복
    if (context && context.myAvatar) {
      context.myAvatar.container.setVisible(true);
      context.myAvatar.shadow.setVisible(true);
      context.myAvatar.shadow.setScale(1, 1);
      context.myAvatar.tag.setVisible(true);
    }
    if (context && context.getRemotePlayers) {
      context.getRemotePlayers().forEach((p) => {
        if (p.avatar) {
          p.avatar.container.setVisible(true);
          p.avatar.shadow.setVisible(true);
          p.avatar.shadow.setScale(1, 1);
          p.avatar.tag.setVisible(true);
        }
      });
    }

    remotes.clear();
    shockwaves = [];
    airParticles = [];
    context = null;
    currentScene = null;
  }

  function onRemoteJoin(player) {
    if (!player || !player.id || !context || player.id === context.myId) return;
    const r = registerRemote(player);
    // 진행 중 중간 입장자는 이번 판 관전 처리
    if (r) {
      r.alive = false;
      r.spectating = true;
      const av = context.getRemoteAvatar ? context.getRemoteAvatar(player.id) : null;
      if (av) av.container.setVisible(false);
    }
    if (!isSolo && isHost && context.isPeerConnected()) {
      const aliveIds = getAliveEntries().map((e) => e.id);
      context.sendGameEvent({
        ev: 'waveSync',
        targetId: player.id,
        wave,
        wavePhase,
        safeIdx,
        durationMs: Math.round(phaseTimer * 1000),
        startedWithCount,
        aliveIds
      });
    }
  }

  function onRemoteMove(data, fromId) {
    const id = fromId || data.fromId;
    if (!id || !context || id === context.myId) return;
    let r = remotes.get(id);
    if (!r) {
      const info = context.getRemotePlayer ? context.getRemotePlayer(id) : null;
      r = registerRemote(info || { id, slot: 2, label: 'P?' });
      if (!r) return;
    }

    if (typeof data.x === 'number') r.targetX = data.x;
    if (typeof data.y === 'number') r.targetY = data.y;
    if (typeof data.wz === 'number') r.targetWz = data.wz;
    r.dir = data.dir || 'down';
    r.isMoving = !!data.moving;
    r.slamming = !!data.slamming;
    r.falling = !!data.falling;
    r.stunned = !!data.stunned;
    if (typeof data.spectating === 'boolean') r.spectating = data.spectating;
    if (typeof data.alive === 'boolean') r.alive = data.alive;
    r.lastPacketTime = performance.now();
  }

  function onGameEvent(data, fromId) {
    const senderId = fromId || data.fromId;
    if (!data || !context || senderId === context.myId) return;

    if (data.ev === 'wave') {
      if (isHost) return;
      applyWaveState(
        data.wave || 1,
        data.wavePhase || 'PREP',
        typeof data.safeIdx === 'number' ? data.safeIdx : 0,
        Math.max(0.1, (data.durationMs || 1000) / 1000)
      );
      return;
    }

    if (data.ev === 'waveSync') {
      if (data.targetId && data.targetId !== context.myId) return;
      mySpectating = true;
      myAlive = false;
      myFalling = false;
      if (context.myAvatar) context.myAvatar.container.setVisible(false);
      if (typeof data.startedWithCount === 'number') {
        startedWithCount = Math.max(1, data.startedWithCount);
      }
      const aliveSet = new Set(data.aliveIds || []);
      remotes.forEach((r) => {
        const aliveNow = aliveSet.has(r.id);
        r.alive = aliveNow;
        r.spectating = !aliveNow;
      });
      applyWaveState(
        data.wave || 1,
        data.wavePhase || 'PREP',
        typeof data.safeIdx === 'number' ? data.safeIdx : 0,
        Math.max(0.1, (data.durationMs || 1000) / 1000)
      );
      updateHudText();
      return;
    }

    if (data.ev === 'slam') {
      const sx = typeof data.x === 'number' ? data.x : CENTER_X;
      const sy = typeof data.y === 'number' ? data.y : CENTER_Y;
      const rad = typeof data.radius === 'number' ? data.radius : SHOCKWAVE_RADIUS;
      spawnShockwave(sx, sy, rad, 0xfb923c);
      if (currentScene) currentScene.cameras.main.shake(100, 0.005);

      const now = performance.now();
      if (myAlive && !myFalling && !mySpectating && myWz < 12 && !isLocalStunned() && now >= myStunImmuneUntil) {
        const dx = myX - sx;
        const dy = (myY - sy) / HEX_SY;
        const dist = Math.hypot(dx, dy);
        if (dist <= rad) {
          myStunUntil = now + STUN_DURATION_MS;
          myStunImmuneUntil = myStunUntil + STUN_IMMUNITY_MS;
          mySlamming = false;

          // 충격파 바깥 방향으로 살짝 밀쳐내기
          const ang = dist < 0.01 ? Math.random() * Math.PI * 2 : Math.atan2(dy, dx);
          myKnockVx = Math.cos(ang) * KNOCKBACK_SPEED;
          myKnockVy = Math.sin(ang) * KNOCKBACK_SPEED * HEX_SY;

          sendMyMove(true, false);
          context.sendGameEvent({ ev: 'stun', durationMs: STUN_DURATION_MS, x: myX, y: myY });
        }
      }
      return;
    }

    if (data.ev === 'stun') {
      const r = remotes.get(senderId);
      if (r) {
        r.stunned = true;
        r.stunUntil = performance.now() + (data.durationMs || STUN_DURATION_MS);
      }
      return;
    }

    if (data.ev === 'elim') {
      const r = remotes.get(senderId);
      if (r && !r.spectating) {
        r.alive = false;
        r.falling = true;
        spawnLavaSplash(r.x, r.y, 16);
        recordElimination(r.id, r.label);
        if (isHost && !isSolo) checkMatchEnd(false);
      }
    }
  }

  function onRemoteDisconnect(fromId) {
    if (!fromId) {
      remotes.clear();
      return;
    }
    remotes.delete(fromId);
    if (isHost && !isSolo) checkMatchEnd(true);
  }

  return {
    id: 'hexagon-heat',
    title: 'Hexagon Heat',
    supportsMultiPlayer: true,
    init,
    update,
    onThemeChange,
    destroy,
    sendCurrentPosition: () => sendMyMove(true, false),
    onRemoteJoin,
    onRemoteMove,
    onGameEvent,
    onRemoteDisconnect
  };
})();
