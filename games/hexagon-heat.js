(function () {
  window.Games = window.Games || {};

  const SQRT3 = Math.sqrt(3);

  // ===== 사선 2.5D 육각 섬(Hexagon Heat) 좌표/물리 상수 =====
  const ISLAND_ORIGIN_X = 360;
  const ISLAND_ORIGIN_Y = 252;
  const SQUASH_Y = 0.56;       // 위쪽 옆에서 보는 세로 압축률
  const HEX_R = 76;            // 육각형 꼭짓점 반지름 (논리 평면)
  const HEX_IN_R = HEX_R * SQRT3 / 2;
  const HEX_GAP = 10;          // 타일 간 시각적 틈새
  const HEX_DIST = HEX_IN_R * 2 + HEX_GAP;
  const HEX_FOOT_PAD = 8;      // 가장자리 발 디딤 여유
  const PILLAR_H = 40;         // 육각 기둥 측면 두께 (px)

  const MOVE_SPEED = 230;      // 논리 평면 이동 속도 (px/s)
  const JUMP_VEL = 410;        // 점프 초속
  const GRAVITY = 1350;        // 점프 중력
  const FALL_GRAVITY = 1100;   // 절벽 추락 중력
  const FALL_DESPAWN_Z = -175; // 이 깊이 아래로 떨어지면 물보라 + 리스폰
  const WORLD_LIMIT_X = 315;
  const WORLD_LIMIT_Y = 255;

  // 마리오 파티 2 Hexagon Heat 7타일 배치 (뒤 2 - 가운데 3 - 앞 2, pointy-top)
  const HEX_ROW_Y = HEX_DIST * SQRT3 / 2;
  const HEX_TILES = [
    { id: 'red',    label: '빨강',       wx: -HEX_DIST * 0.5, wy: -HEX_ROW_Y, color: 0xf43f5e },
    { id: 'yellow', label: '노랑',       wx:  HEX_DIST * 0.5, wy: -HEX_ROW_Y, color: 0xfacc15 },
    { id: 'green',  label: '초록',       wx: -HEX_DIST,       wy: 0,          color: 0x22c55e },
    { id: 'white',  label: '흰색(중앙)', wx: 0,               wy: 0,          color: 0xf8fafc },
    { id: 'blue',   label: '파랑',       wx:  HEX_DIST,       wy: 0,          color: 0x3b82f6 },
    { id: 'pink',   label: '분홍',       wx: -HEX_DIST * 0.5, wy:  HEX_ROW_Y, color: 0xf472b6 },
    { id: 'cyan',   label: '하늘',       wx:  HEX_DIST * 0.5, wy:  HEX_ROW_Y, color: 0x22d3ee }
  ];

  // ===== 게임 전용 내부 상태 (다른 미니게임과 변수 충돌 방지) =====
  let sceneRef = null;
  let context = null;
  let currentTheme = 'light';

  let lavaGfx = null;
  let lavaPools = [];
  let hexGraphics = [];
  let splashRings = [];
  let activeHexId = null;
  let lastHudText = '';

  // 내 아바타 상태 (논리 평면 wx, wy + 높이 wz)
  let myWx = 0;
  let myWy = 0;
  let myWz = 0;
  let myVz = 0;
  let myDir = 'down';
  let myIsFalling = false;
  let myFallVx = 0;
  let myFallVy = 0;
  let myRespawnBlink = 0;
  let jumpBufferTimer = 0;
  let myLastTileId = 'white';

  // 상대 아바타 상태
  let otherWx = 52;
  let otherWy = 0;
  let otherWz = 0;
  let otherTargetWx = 52;
  let otherTargetWy = 0;
  let otherTargetWz = 0;
  let otherDir = 'down';
  let otherIsMoving = false;
  let otherIsFalling = false;
  let otherLastPacketTime = 0;

  // 전송 최적화 상태
  let lastSendTime = -Infinity;
  let lastSentDir = 'down';
  let lastSentMoving = false;
  let lastSentFalling = false;
  let lastSentAir = false;

  // ===== 좌표 · 색상 · 판정 유틸 =====
  function shadeColor(hex, factor) {
    const r = Math.min(255, Math.max(0, Math.round(((hex >> 16) & 255) * factor)));
    const g = Math.min(255, Math.max(0, Math.round(((hex >> 8) & 255) * factor)));
    const b = Math.min(255, Math.max(0, Math.round((hex & 255) * factor)));
    return (r << 16) | (g << 8) | b;
  }

  function worldToScreen(wx, wy, wz = 0) {
    return {
      x: ISLAND_ORIGIN_X + wx,
      y: ISLAND_ORIGIN_Y + wy * SQUASH_Y - wz
    };
  }

  function isPointInHex(px, py, cx, cy, radius) {
    const inR = radius * SQRT3 / 2;
    const dx = Math.abs(px - cx);
    const dy = Math.abs(py - cy);
    if (dx > inR) return false;
    return dx + SQRT3 * dy <= 2 * inR;
  }

  function getHexAt(wx, wy, pad = HEX_FOOT_PAD) {
    let best = null;
    let bestDistSq = Infinity;
    for (let i = 0; i < HEX_TILES.length; i++) {
      const h = HEX_TILES[i];
      if (isPointInHex(wx, wy, h.wx, h.wy, HEX_R + pad)) {
        const dSq = (wx - h.wx) ** 2 + (wy - h.wy) ** 2;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          best = h;
        }
      }
    }
    return best;
  }

  function getMySpawn() {
    if (!context || context.isSoloMode) return { wx: 0, wy: 0 };
    return context.isHost ? { wx: -52, wy: 0 } : { wx: 52, wy: 0 };
  }

  function getOtherSpawn() {
    if (!context) return { wx: 52, wy: 0 };
    return context.isHost ? { wx: 52, wy: 0 } : { wx: -52, wy: 0 };
  }

  function updateHud(text) {
    if (text === lastHudText) return;
    lastHudText = text;
    if (context && typeof context.setHudText === 'function') {
      context.setHudText(text);
    }
  }

  // ===== 배경(용암 바다) & 육각 기둥 렌더링 =====
  function drawLavaBackdrop(scene) {
    if (!scene) return;
    if (!lavaGfx) {
      lavaGfx = scene.add.graphics().setDepth(-5000);
    }
    lavaGfx.clear();
    const isDark = currentTheme === 'dark';
    scene.cameras.main.setBackgroundColor(isDark ? '#240b0e' : '#7c2d12');

    const bands = isDark
      ? [0x240b0e, 0x2d0f13, 0x3b1318, 0x4a171c, 0x5c1d1f]
      : [0x7c2d12, 0x9a3412, 0xb45309, 0xc2410c, 0xd97706];
    const bandH = 480 / bands.length;
    bands.forEach((col, i) => {
      lavaGfx.fillStyle(col, 1);
      lavaGfx.fillRect(0, i * bandH, 720, bandH + 1);
    });

    lavaGfx.fillStyle(isDark ? 0xef4444 : 0xfde047, isDark ? 0.08 : 0.14);
    for (let i = 0; i < 6; i++) {
      const y = 60 + i * 74;
      lavaGfx.fillEllipse(140 + (i % 2) * 440, y, 210 + i * 25, 16 + i * 4);
    }

    lavaGfx.fillStyle(0x000000, isDark ? 0.35 : 0.22);
    lavaGfx.fillEllipse(ISLAND_ORIGIN_X, ISLAND_ORIGIN_Y + 46, 465, 255);
  }

  function createLavaPools(scene) {
    lavaPools = [];
    const specs = [
      { x: 78, y: 120, rx: 34, ry: 12, speed: 1.5, phase: 0.2 },
      { x: 642, y: 146, rx: 40, ry: 14, speed: 1.2, phase: 1.9 },
      { x: 64, y: 348, rx: 46, ry: 16, speed: 1.8, phase: 3.1 },
      { x: 650, y: 374, rx: 52, ry: 18, speed: 1.4, phase: 4.5 },
      { x: 240, y: 54, rx: 32, ry: 10, speed: 1.6, phase: 2.3 },
      { x: 510, y: 66, rx: 38, ry: 12, speed: 1.3, phase: 0.8 },
      { x: 356, y: 444, rx: 64, ry: 18, speed: 1.1, phase: 5.2 }
    ];
    specs.forEach((s) => {
      const el = scene.add.ellipse(s.x, s.y, s.rx * 2, s.ry * 2, 0xfef08a, 0.2).setDepth(-4900);
      lavaPools.push({ el, ...s });
    });
  }

  function animateLavaPools(time) {
    const isDark = currentTheme === 'dark';
    const col = isDark ? 0xf97316 : 0xfef08a;
    lavaPools.forEach((p) => {
      const pulse = 0.5 + 0.5 * Math.sin(time * 0.001 * p.speed + p.phase);
      p.el.setFillStyle(col, (isDark ? 0.10 : 0.14) + pulse * 0.10);
      p.el.setScale(0.92 + pulse * 0.16, 0.9 + pulse * 0.15);
    });
  }

  function drawSingleHexPillar(gfx, tile, isHighlighted) {
    gfx.clear();
    const center = worldToScreen(tile.wx, tile.wy, 0);
    const cx = center.x;
    const cy = center.y;
    const outline = currentTheme === 'dark' ? 0x09090b : 0x1e293b;

    const pts = [];
    for (let k = 0; k < 6; k++) {
      const ang = (Math.PI / 6) + (k * Math.PI / 3);
      pts.push({
        x: cx + Math.cos(ang) * HEX_R,
        y: cy + Math.sin(ang) * HEX_R * SQUASH_Y
      });
    }

    const leftWallCol = shadeColor(tile.color, 0.62);
    const rightWallCol = shadeColor(tile.color, 0.78);
    const leftBaseCol = shadeColor(tile.color, 0.46);
    const rightBaseCol = shadeColor(tile.color, 0.58);
    const bandTop = PILLAR_H * 0.66;

    // 왼쪽 앞벽
    gfx.fillStyle(leftWallCol, 1);
    gfx.beginPath();
    gfx.moveTo(pts[2].x, pts[2].y);
    gfx.lineTo(pts[1].x, pts[1].y);
    gfx.lineTo(pts[1].x, pts[1].y + PILLAR_H);
    gfx.lineTo(pts[2].x, pts[2].y + PILLAR_H);
    gfx.closePath();
    gfx.fillPath();

    gfx.fillStyle(leftBaseCol, 1);
    gfx.beginPath();
    gfx.moveTo(pts[2].x, pts[2].y + bandTop);
    gfx.lineTo(pts[1].x, pts[1].y + bandTop);
    gfx.lineTo(pts[1].x, pts[1].y + PILLAR_H);
    gfx.lineTo(pts[2].x, pts[2].y + PILLAR_H);
    gfx.closePath();
    gfx.fillPath();

    // 오른쪽 앞벽
    gfx.fillStyle(rightWallCol, 1);
    gfx.beginPath();
    gfx.moveTo(pts[1].x, pts[1].y);
    gfx.lineTo(pts[0].x, pts[0].y);
    gfx.lineTo(pts[0].x, pts[0].y + PILLAR_H);
    gfx.lineTo(pts[1].x, pts[1].y + PILLAR_H);
    gfx.closePath();
    gfx.fillPath();

    gfx.fillStyle(rightBaseCol, 1);
    gfx.beginPath();
    gfx.moveTo(pts[1].x, pts[1].y + bandTop);
    gfx.lineTo(pts[0].x, pts[0].y + bandTop);
    gfx.lineTo(pts[0].x, pts[0].y + PILLAR_H);
    gfx.lineTo(pts[1].x, pts[1].y + PILLAR_H);
    gfx.closePath();
    gfx.fillPath();

    // 앞벽 외곽선 및 모서리
    gfx.lineStyle(2, outline, 1);
    gfx.beginPath();
    gfx.moveTo(pts[2].x, pts[2].y);
    gfx.lineTo(pts[2].x, pts[2].y + PILLAR_H);
    gfx.lineTo(pts[1].x, pts[1].y + PILLAR_H);
    gfx.lineTo(pts[0].x, pts[0].y + PILLAR_H);
    gfx.lineTo(pts[0].x, pts[0].y);
    gfx.strokePath();

    gfx.beginPath();
    gfx.moveTo(pts[1].x, pts[1].y);
    gfx.lineTo(pts[1].x, pts[1].y + PILLAR_H);
    gfx.strokePath();

    // 윗면
    const topFill = isHighlighted && tile.id !== 'white'
      ? shadeColor(tile.color, 1.12)
      : tile.color;
    gfx.fillStyle(topFill, 1);
    gfx.beginPath();
    gfx.moveTo(pts[0].x, pts[0].y);
    for (let k = 1; k < 6; k++) gfx.lineTo(pts[k].x, pts[k].y);
    gfx.closePath();
    gfx.fillPath();

    // 안쪽 베벨
    gfx.lineStyle(isHighlighted ? 4 : 2.5, 0xffffff, isHighlighted ? 0.85 : 0.34);
    gfx.beginPath();
    for (let k = 0; k < 6; k++) {
      const ang = (Math.PI / 6) + (k * Math.PI / 3);
      const bx = cx + Math.cos(ang) * (HEX_R - 6);
      const by = cy + Math.sin(ang) * (HEX_R - 6) * SQUASH_Y;
      if (k === 0) gfx.moveTo(bx, by);
      else gfx.lineTo(bx, by);
    }
    gfx.closePath();
    gfx.strokePath();

    // 윗면 외곽선
    gfx.lineStyle(isHighlighted ? 3 : 2.2, isHighlighted ? 0x0f172a : outline, 1);
    gfx.beginPath();
    gfx.moveTo(pts[0].x, pts[0].y);
    for (let k = 1; k < 6; k++) gfx.lineTo(pts[k].x, pts[k].y);
    gfx.closePath();
    gfx.strokePath();

    gfx.setDepth(-1000 + tile.wy);
  }

  function createHexIsland(scene) {
    hexGraphics = [];
    HEX_TILES.forEach((tile) => {
      const gfx = scene.add.graphics();
      drawSingleHexPillar(gfx, tile, tile.id === activeHexId);
      hexGraphics.push({ tile, gfx });
    });
  }

  function redrawAllHexes(force = false) {
    const newActive = myIsFalling ? null : (getHexAt(myWx, myWy)?.id || null);
    if (!force && newActive === activeHexId) return;
    const prevActive = activeHexId;
    activeHexId = newActive;

    hexGraphics.forEach(({ tile, gfx }) => {
      if (force || tile.id === prevActive || tile.id === newActive) {
        drawSingleHexPillar(gfx, tile, tile.id === newActive);
      }
    });
  }

  function spawnLavaSplash(scene, wx, wy) {
    const p = worldToScreen(wx, wy, 0);
    const depth = -1000 + wy - 1;
    const ring = scene.add.ellipse(p.x, p.y + 8, 22, 10, 0xfef08a, 0.85)
      .setStrokeStyle(3, 0xf97316, 1)
      .setDepth(depth);
    splashRings.push(ring);

    scene.tweens.add({
      targets: ring,
      scaleX: 3.2,
      scaleY: 2.6,
      alpha: 0,
      duration: 420,
      ease: 'Cubic.easeOut',
      onComplete: () => {
        splashRings = splashRings.filter((r) => r !== ring);
        if (ring && ring.scene) ring.destroy();
      }
    });
  }

  // ===== 사선 2.5D 아바타 위치 · 깊이 · 그림자 동기화 =====
  function syncAvatarTransform(avatar, wx, wy, wz, isFalling, hasGroundBelow) {
    if (!avatar) return;
    const scr = worldToScreen(wx, wy, 0);
    avatar.container.setPosition(scr.x, scr.y - 33);

    if (isFalling) {
      avatar.container.setDepth(-1000 + wy);
    } else {
      avatar.container.setDepth(wy);
    }

    if (isFalling || !hasGroundBelow) {
      avatar.shadow.setVisible(false);
    } else {
      avatar.shadow.setVisible(true);
      const liftRatio = Math.min(1, Math.max(0, wz / 110));
      const baseScale = Math.max(0.38, 1 - liftRatio * 0.58);
      avatar.shadow.setScale(baseScale, baseScale);
      avatar.shadow.setAlpha((currentTheme === 'dark' ? 0.34 : 0.25) * (1 - liftRatio * 0.65));
    }
  }

  // ===== 네트워크 위치 전송 & 리스폰 =====
  function sendMyPosition(movingFlag) {
    if (!context || !context.isPeerConnected() || typeof context.sendMove !== 'function') return;
    lastSentDir = myDir;
    lastSentMoving = !!movingFlag;
    lastSentFalling = myIsFalling;
    lastSentAir = myWz > 0;
    context.sendMove({
      wx: Math.round(myWx * 10) / 10,
      wy: Math.round(myWy * 10) / 10,
      wz: Math.round(myWz * 10) / 10,
      dir: myDir,
      moving: lastSentMoving,
      falling: myIsFalling
    });
  }

  function resetLocalPosition(withBlink = false) {
    if (!context) return;
    const spawn = getMySpawn();
    myWx = spawn.wx;
    myWy = spawn.wy;
    myWz = 0;
    myVz = 0;
    myIsFalling = false;
    myFallVx = 0;
    myFallVy = 0;
    myDir = 'down';
    jumpBufferTimer = 0;
    myRespawnBlink = withBlink ? 0.55 : 0;

    if (context.myAvatar) {
      context.myAvatar.container.setAlpha(1);
      context.myAvatar.bodyGroup.setScale(1, 1);
      if (typeof context.setAvatarDirection === 'function') {
        context.setAvatarDirection(context.myAvatar, 'down', false);
      }
      syncAvatarTransform(context.myAvatar, myWx, myWy, 0, false, true);
    }
    sendMyPosition(false);
  }

  // ===== 외부(index.html)에서 호출하는 4대 생명주기 함수 + 멀티 보조 훅 =====
  function init(scene, ctx) {
    sceneRef = scene;
    context = ctx;
    currentTheme = ctx.theme === 'dark' ? 'dark' : 'light';
    activeHexId = null;
    lastHudText = '';
    lastSendTime = -Infinity;
    lastSentDir = 'down';
    lastSentMoving = false;
    lastSentFalling = false;
    lastSentAir = false;
    splashRings = [];

    drawLavaBackdrop(scene);
    createLavaPools(scene);
    createHexIsland(scene);

    const otherSpawn = getOtherSpawn();
    otherWx = otherTargetWx = otherSpawn.wx;
    otherWy = otherTargetWy = otherSpawn.wy;
    otherWz = otherTargetWz = 0;
    otherDir = 'down';
    otherIsMoving = false;
    otherIsFalling = false;
    otherLastPacketTime = 0;

    resetLocalPosition(false);

    if (ctx.otherAvatar) {
      ctx.otherAvatar.container.setAlpha(1);
      ctx.otherAvatar.bodyGroup.setScale(1, 1);
      if (typeof ctx.setAvatarDirection === 'function') {
        ctx.setAvatarDirection(ctx.otherAvatar, 'down', false);
      }
      syncAvatarTransform(ctx.otherAvatar, otherWx, otherWy, 0, false, true);
    }

    const startTile = getHexAt(myWx, myWy);
    updateHud(startTile ? `발밑: ${startTile.label}` : '발밑: 허공');
    redrawAllHexes(true);
  }

  function update(scene, time, dt, input) {
    if (!context || !context.myAvatar) return;

    animateLavaPools(time);

    const canControl = !!input.canControl;
    const jumpPressed = !!input.jumpPressed;
    let isMoving = false;
    let vx = 0;
    let vy = 0;

    if (canControl && jumpPressed) {
      jumpBufferTimer = 0.12;
    } else if (jumpBufferTimer > 0) {
      jumpBufferTimer = Math.max(0, jumpBufferTimer - dt);
    }

    if (myIsFalling) {
      myFallVx *= Math.max(0, 1 - dt * 3.5);
      myFallVy *= Math.max(0, 1 - dt * 3.5);
      myWx = Math.max(-WORLD_LIMIT_X, Math.min(WORLD_LIMIT_X, myWx + myFallVx * dt));
      myWy = Math.max(-WORLD_LIMIT_Y, Math.min(WORLD_LIMIT_Y, myWy + myFallVy * dt));
      myVz -= FALL_GRAVITY * dt;
      myWz += myVz * dt;

      if (myWz <= FALL_DESPAWN_Z) {
        spawnLavaSplash(scene, myWx, myWy);
        resetLocalPosition(true);
      }
    } else {
      if (canControl) {
        const ix = input.ix || 0;
        const iy = input.iy || 0;

        if (ix !== 0 || iy !== 0) {
          isMoving = true;
          const len = Math.hypot(ix, iy);
          vx = (ix / len) * MOVE_SPEED;
          vy = (iy / len) * MOVE_SPEED;

          if (ix < 0) myDir = 'left';
          else if (ix > 0) myDir = 'right';
          else if (iy < 0) myDir = 'up';
          else if (iy > 0) myDir = 'down';

          myWx = Math.max(-WORLD_LIMIT_X, Math.min(WORLD_LIMIT_X, myWx + vx * dt));
          myWy = Math.max(-WORLD_LIMIT_Y, Math.min(WORLD_LIMIT_Y, myWy + vy * dt));
        }

        if (myWz <= 0 && jumpBufferTimer > 0) {
          myVz = JUMP_VEL;
          myWz = 0.6;
          jumpBufferTimer = 0;
        }
      }

      if (myWz > 0 || myVz > 0) {
        myVz -= GRAVITY * dt;
        myWz += myVz * dt;
        if (myWz <= 0) {
          myWz = 0;
          myVz = 0;
        }
      }

      const tileBelow = getHexAt(myWx, myWy);
      if (myWz <= 0 && !tileBelow) {
        myIsFalling = true;
        myFallVx = vx * 0.55;
        myFallVy = vy * 0.55;
        myVz = -40;
      } else if (tileBelow) {
        myLastTileId = tileBelow.id;
      }
    }

    if (myRespawnBlink > 0) {
      myRespawnBlink = Math.max(0, myRespawnBlink - dt);
      context.myAvatar.container.setAlpha(Math.floor(myRespawnBlink * 18) % 2 === 0 ? 0.55 : 1);
    } else {
      context.myAvatar.container.setAlpha(1);
    }

    const groundTile = getHexAt(myWx, myWy);
    syncAvatarTransform(context.myAvatar, myWx, myWy, myWz, myIsFalling, !!groundTile);
    context.animateAvatar(context.myAvatar, myDir, isMoving, myWz, myIsFalling, time, dt);
    redrawAllHexes(false);

    if (myIsFalling) {
      updateHud('상태: 🌋 추락 중!');
    } else if (myWz > 0.5) {
      updateHud(groundTile ? `공중 (아래: ${groundTile.label})` : '공중 (발밑 허공!)');
    } else if (groundTile) {
      updateHud(`발밑: ${groundTile.label}`);
    }

    // 상대 아바타 부드럽게 보간
    if (context.otherAvatar && context.isPeerConnected()) {
      const dist = Math.hypot(otherTargetWx - otherWx, otherTargetWy - otherWy);
      if (dist > 180) {
        otherWx = otherTargetWx;
        otherWy = otherTargetWy;
        otherWz = otherTargetWz;
      } else {
        const smooth = 1 - Math.exp(-16 * dt);
        otherWx += (otherTargetWx - otherWx) * smooth;
        otherWy += (otherTargetWy - otherWy) * smooth;
        otherWz += (otherTargetWz - otherWz) * smooth;
      }
      const otherGround = getHexAt(otherWx, otherWy);
      const remoteMoving = otherIsMoving && (performance.now() - otherLastPacketTime < 600);
      syncAvatarTransform(context.otherAvatar, otherWx, otherWy, otherWz, otherIsFalling, !!otherGround);
      context.animateAvatar(context.otherAvatar, otherDir, remoteMoving, otherWz, otherIsFalling, time, dt);
    }

    const isAir = myWz > 0;
    const stateChanged =
      myDir !== lastSentDir ||
      isMoving !== lastSentMoving ||
      myIsFalling !== lastSentFalling ||
      isAir !== lastSentAir;
    if (context.isPeerConnected() && (stateChanged || ((isMoving || isAir || myIsFalling) && time - lastSendTime > 50))) {
      lastSendTime = time;
      sendMyPosition(isMoving);
    }
  }

  function onThemeChange(scene, theme) {
    currentTheme = theme === 'dark' ? 'dark' : 'light';
    if (!scene) return;
    drawLavaBackdrop(scene);
    redrawAllHexes(true);

    if (context && context.myAvatar) {
      const myGround = getHexAt(myWx, myWy);
      syncAvatarTransform(context.myAvatar, myWx, myWy, myWz, myIsFalling, !!myGround);
    }
    if (context && context.otherAvatar && context.isPeerConnected()) {
      const otherGround = getHexAt(otherWx, otherWy);
      syncAvatarTransform(context.otherAvatar, otherWx, otherWy, otherWz, otherIsFalling, !!otherGround);
    }
  }

  function destroy() {
    if (lavaGfx && lavaGfx.scene) lavaGfx.destroy();
    lavaGfx = null;

    lavaPools.forEach((p) => {
      if (p.el && p.el.scene) p.el.destroy();
    });
    lavaPools = [];

    hexGraphics.forEach(({ gfx }) => {
      if (gfx && gfx.scene) gfx.destroy();
    });
    hexGraphics = [];

    splashRings.forEach((ring) => {
      if (ring && ring.scene) ring.destroy();
    });
    splashRings = [];

    activeHexId = null;
    lastHudText = '';
    sceneRef = null;
    context = null;
  }

  function onRemoteMove(data) {
    otherTargetWx = typeof data.wx === 'number' ? data.wx : 0;
    otherTargetWy = typeof data.wy === 'number' ? data.wy : 0;
    otherTargetWz = typeof data.wz === 'number' ? data.wz : 0;
    otherDir = data.dir || 'down';
    otherIsMoving = !!data.moving;
    otherIsFalling = !!data.falling;
    otherLastPacketTime = performance.now();
  }

  function onRemoteDisconnect() {
    otherIsMoving = false;
    otherIsFalling = false;
  }

  // ===== 게임 레지스트리 등록 =====
  window.Games.hexagonHeat = {
    id: 'hexagon-heat',
    title: '항목 1 (Hexagon Heat)',
    init,
    update,
    onThemeChange,
    destroy,
    resetPlayer: resetLocalPosition,
    sendCurrentPosition: () => sendMyPosition(false),
    onRemoteMove,
    onRemoteDisconnect
  };
})();
