(function () {
  'use strict';

  window.Games = window.Games || {};

  const SQRT3 = Math.sqrt(3);

  // ===== 사선 2.5D 육각 섬(Hexagon Heat) 확장 맵 · 물리 상수 =====
  const ISLAND_ORIGIN_X = 360;
  const ISLAND_ORIGIN_Y = 288; // 확장된 섬이 상단 깃발 배너와 겹치지 않도록 배치
  const SQUASH_Y = 0.54;
  const HEX_R = 88;            // v3(70) 대비 약 25% 확장
  const HEX_IN_R = HEX_R * SQRT3 / 2;
  const HEX_GAP = 10;
  const HEX_DIST = HEX_IN_R * 2 + HEX_GAP;
  const HEX_ROW_Y = HEX_DIST * SQRT3 / 2;
  const HEX_FOOT_PAD = 8;
  const PILLAR_H = 38;         // z = 0 ~ -38 사이가 기둥 측면, -38 이하가 용암 수면
  const SINK_DEPTH = 46;

  const MOVE_SPEED = 235;
  const JUMP_VEL = 420;
  const GRAVITY = 1380;
  const FALL_GRAVITY = 1120;
  const COYOTE_TIME = 0.09;
  const JUMP_BUFFER_TIME = 0.12;
  const WORLD_LIMIT_X = 330;
  const WORLD_LIMIT_Y = 260;

  // ===== 엉덩이 찍기(Hip Drop) · 충격파 · 스턴 상수 =====
  const SLAM_AIR_DELAY = 0.16;     // 점프 직후 광클 오발 방지
  const SLAM_WINDUP = 0.09;        // 공중 회전 예고(손맛 + 회피 타이밍)
  const SLAM_VEL = -780;           // 급하강 속도
  const SLAM_RECOVER = 0.18;       // 착지 후 잠깐의 경직
  const SLAM_COOLDOWN = 1.6;       // 엉덩이 찍기 재사용 대기
  const SLAM_RADIUS = 82;          // 확장 맵에 맞춘 충격파 반경(바닥 원형 기준)
  const STUN_DURATION = 1.5;       // 마리오 파티 감성 1.5초 스턴
  const STUN_IMMUNE_TIME = 1.0;    // 스턴 해제 직후 무한 스턴 방지 면역

  const BEST_WAVE_KEY = 'hex-heat-best-wave';

  // 타일 정의 (2-3-2 pointy-top 배치 + 색 구분용 도형)
  const HEX_TILE_DEFS = [
    { id: 'red',    label: '빨강', symbol: 'circle',   wx: -HEX_DIST * 0.5, wy: -HEX_ROW_Y, color: 0xf43f5e, darkSymbol: false },
    { id: 'yellow', label: '노랑', symbol: 'triangle', wx:  HEX_DIST * 0.5, wy: -HEX_ROW_Y, color: 0xfacc15, darkSymbol: true  },
    { id: 'green',  label: '초록', symbol: 'square',   wx: -HEX_DIST,       wy: 0,          color: 0x22c55e, darkSymbol: false },
    { id: 'white',  label: '흰색', symbol: 'star',     wx: 0,               wy: 0,          color: 0xf8fafc, darkSymbol: true  },
    { id: 'blue',   label: '파랑', symbol: 'diamond',  wx:  HEX_DIST,       wy: 0,          color: 0x3b82f6, darkSymbol: false },
    { id: 'pink',   label: '분홍', symbol: 'plus',     wx: -HEX_DIST * 0.5, wy:  HEX_ROW_Y, color: 0xf472b6, darkSymbol: false },
    { id: 'cyan',   label: '하늘', symbol: 'ring',     wx:  HEX_DIST * 0.5, wy:  HEX_ROW_Y, color: 0x22d3ee, darkSymbol: true  }
  ];

  // 슬롯 1~6 스폰 순서 (2명은 좌우 대칭 초록/파랑, 최대 6명은 바깥 6색 분산)
  const SLOT_SPAWN_TILE_IDS = ['green', 'blue', 'red', 'cyan', 'yellow', 'pink'];

  // ===== 게임 전용 내부 상태 =====
  let sceneRef = null;
  let context = null;
  let currentTheme = 'light';
  let tiles = [];
  let tileById = {};

  // 그래픽 / 이펙트
  let lavaGfx = null;
  let lavaPools = [];
  let embers = [];
  let hexGraphics = [];
  let splashRings = [];
  let shockwaves = [];
  let particles = [];
  let fxGfx = null;

  // 상단 신호 깃발 배너 & 음소거 버튼 & 오버레이
  let bannerGfx = null;
  let bannerWaveText = null;
  let bannerMainText = null;
  let bannerSubText = null;
  let soundBtnBg = null;
  let soundBtnText = null;

  let overlayGfx = null;
  let overlayTitleText = null;
  let overlaySubText = null;
  let overlayBestText = null;
  let restartBtnGfx = null;
  let restartBtnText = null;
  let restartBtnZone = null;

  // 라운드/진행 상태
  let wave = 1;
  let waveCleared = 0;
  let bestWave = 0;
  let subPhase = 'READY'; // READY | ANNOUNCE | SHAKE | DROP | HOLD | RISE | MATCH_OVER
  let subElapsedMs = 0;
  let subDurationMs = 1500;
  let safeTileId = null;
  let lastSafeTileId = null;
  let lastShakeTickIndex = -1;
  let dropSplashPlayed = false;

  // 생존 / 승패 상태
  let startedWithCount = 1;
  let eliminatedInWave = [];
  let myAlive = true;
  let mySpectating = false;
  let myEliminatedSent = false;
  let myFallReason = '용암에 빠졌습니다!';
  let matchResult = null;
  let pendingEvalTimer = 0;
  let matchOverDelayMs = 0;
  let finishSent = false;
  let initialSyncTimer = null;
  let lastHudText = null;

  // 내 아바타 물리 · 엉덩이 찍기 · 스턴 상태
  let myWx = 0;
  let myWy = 0;
  let myWz = 0;
  let myVz = 0;
  let myDir = 'down';
  let myOnGround = true;
  let myIsFalling = false;
  let myFallVx = 0;
  let myFallVy = 0;
  let mySplashed = false;
  let coyoteTimer = 0;
  let jumpBufferTimer = 0;

  let slamState = 'none'; // 'none' | 'windup' | 'diving'
  let slamDelayTimer = 0;
  let slamWindupTimer = 0;
  let slamCooldownTimer = 0;
  let mySlamRecoverTimer = 0;
  let mySlamSplash = false;
  let myStunTimer = 0;
  let myStunImmuneTimer = 0;

  // 원격 플레이어들 (id -> state)
  const remotes = new Map();

  // 전송 최적화 상태
  let lastSendTime = -Infinity;
  let lastSentDir = 'down';
  let lastSentMoving = false;
  let lastSentFalling = false;
  let lastSentAir = false;
  let lastSentSlamState = 'none';
  let lastSentRecover = false;
  let lastSentAlive = true;

  // ===== Web Audio 합성 효과음 (외부 파일 불필요) =====
  let audioCtx = null;
  let soundEnabled = true;

  function ensureAudio() {
    if (!soundEnabled) return null;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    } catch (e) {
      return null;
    }
  }

  function playTone(freqStart, freqEnd, durationSec, type, gainPeak, delaySec = 0) {
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delaySec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freqStart, now);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainPeak, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + durationSec + 0.02);
    } catch (e) {}
  }

  function playNoiseBurst(durationSec, gainPeak, startFreq = 900) {
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / length);
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(startFreq, ctx.currentTime);
      filter.frequency.exponentialRampToValueAtTime(180, ctx.currentTime + durationSec);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(gainPeak, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + durationSec);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start();
    } catch (e) {}
  }

  function playSfx(kind) {
    if (!soundEnabled) return;
    if (kind === 'jump') {
      playTone(260, 540, 0.09, 'triangle', 0.08);
    } else if (kind === 'slamStart') {
      playTone(400, 680, 0.075, 'triangle', 0.07);
    } else if (kind === 'slam') {
      playTone(150, 42, 0.2, 'sine', 0.16);
      playNoiseBurst(0.16, 0.11, 520);
    } else if (kind === 'stun') {
      playTone(620, 420, 0.12, 'triangle', 0.08, 0);
      playTone(480, 310, 0.14, 'triangle', 0.08, 0.11);
      playTone(390, 260, 0.16, 'sine', 0.07, 0.22);
    } else if (kind === 'stunHit') {
      playTone(740, 740, 0.06, 'triangle', 0.09, 0);
      playTone(988, 1080, 0.12, 'triangle', 0.09, 0.06);
    } else if (kind === 'announce') {
      playTone(523.25, 523.25, 0.11, 'triangle', 0.09, 0);
      playTone(659.25, 659.25, 0.18, 'triangle', 0.09, 0.09);
    } else if (kind === 'tick') {
      playTone(760, 520, 0.045, 'square', 0.035);
    } else if (kind === 'drop') {
      playTone(190, 75, 0.28, 'sawtooth', 0.055);
    } else if (kind === 'splash') {
      playNoiseBurst(0.28, 0.12);
      playTone(140, 60, 0.18, 'sine', 0.06);
    } else if (kind === 'rise') {
      playTone(220, 390, 0.18, 'sine', 0.055);
    } else if (kind === 'win') {
      playTone(523.25, 523.25, 0.12, 'triangle', 0.1, 0);
      playTone(659.25, 659.25, 0.12, 'triangle', 0.1, 0.1);
      playTone(783.99, 783.99, 0.12, 'triangle', 0.1, 0.2);
      playTone(1046.5, 1046.5, 0.34, 'triangle', 0.11, 0.3);
    } else if (kind === 'lose') {
      playTone(392, 370, 0.14, 'sawtooth', 0.06, 0);
      playTone(330, 300, 0.14, 'sawtooth', 0.06, 0.14);
      playTone(261.6, 190, 0.32, 'sawtooth', 0.07, 0.28);
    }
  }

  // ===== 유틸 =====
  function loadBestWave() {
    try {
      const val = parseInt(localStorage.getItem(BEST_WAVE_KEY) || '0', 10);
      return Number.isFinite(val) && val > 0 ? val : 0;
    } catch (e) {
      return 0;
    }
  }

  function saveBestWave(val) {
    try {
      localStorage.setItem(BEST_WAVE_KEY, String(val));
    } catch (e) {}
  }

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

  function getGroundTileAt(wx, wy, pad = HEX_FOOT_PAD) {
    let best = null;
    let bestWz = -Infinity;
    let bestDistSq = Infinity;
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      if (t.wz <= -22) continue;
      if (isPointInHex(wx, wy, t.wx, t.wy, HEX_R + pad)) {
        const dSq = (wx - t.wx) ** 2 + (wy - t.wy) ** 2;
        if (t.wz > bestWz + 0.5 || (Math.abs(t.wz - bestWz) <= 0.5 && dSq < bestDistSq)) {
          bestWz = t.wz;
          bestDistSq = dSq;
          best = t;
        }
      }
    }
    return best;
  }

  function getMyId() {
    if (!context) return 'solo';
    return context.myId || (context.isSoloMode ? 'solo' : (context.isHost ? 'host' : 'client'));
  }

  function getMyLabel() {
    if (!context || context.isSoloMode) return '나';
    return context.myLabel || (context.isHost ? '방장' : 'P?');
  }

  function getSpawnForSlot(slot) {
    if (!context || context.isSoloMode || !context.isPeerConnected() || remotes.size === 0) {
      return { wx: 0, wy: 0 };
    }
    const idx = Math.max(0, Math.min(SLOT_SPAWN_TILE_IDS.length - 1, (slot || 1) - 1));
    const tile = tileById[SLOT_SPAWN_TILE_IDS[idx]];
    return tile ? { wx: tile.wx, wy: tile.wy } : { wx: 0, wy: 0 };
  }

  function isAuthority() {
    return !context || context.isSoloMode || context.isHost;
  }

  function getAliveEntries() {
    const list = [];
    if (!mySpectating && myAlive) {
      list.push({ id: getMyId(), label: getMyLabel() });
    }
    remotes.forEach((r) => {
      if (!r.spectating && r.alive) {
        list.push({ id: r.id, label: r.label || 'P?' });
      }
    });
    return list;
  }

  function getSpectatorIds() {
    const ids = [];
    if (mySpectating) ids.push(getMyId());
    remotes.forEach((r) => {
      if (r.spectating) ids.push(r.id);
    });
    return ids;
  }

  function recordElimination(id, label) {
    if (!id) return;
    if (!eliminatedInWave.some((item) => item.id === id)) {
      eliminatedInWave.push({ id, label: label || 'P?' });
    }
  }

  function updateHud(text) {
    if (text === lastHudText) return;
    lastHudText = text;
    if (context && typeof context.setHudText === 'function') {
      context.setHudText(text);
    }
  }

  // ANNOUNCE 시간이 천천히 줄어듦 (W1: 3.3초 -> W25+: 1.3초)
  function getAnnounceMs(waveNum) {
    return Math.round(Math.max(1300, 3300 - (waveNum - 1) * 85));
  }

  function getShakeMs(waveNum) {
    return Math.round(Math.max(550, 850 - (waveNum - 1) * 30));
  }

  function getHoldMs(waveNum) {
    return Math.round(Math.max(980, 1550 - (waveNum - 1) * 55));
  }

  function pickSafeTileId() {
    const pool = tiles.filter((t) => t.id !== lastSafeTileId);
    const chosen = pool[Math.floor(Math.random() * pool.length)] || tiles[0];
    return chosen.id;
  }

  function resetTilesState() {
    tiles.forEach((t) => {
      t.wz = 0;
      t.startWz = 0;
      t.targetWz = 0;
      t.shakeX = 0;
      t.shakeY = 0;
      t.splashed = false;
    });
  }

  // ===== 배경(용암 바다 · 불씨) =====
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

    lavaGfx.fillStyle(isDark ? 0xef4444 : 0xfde047, isDark ? 0.09 : 0.14);
    for (let i = 0; i < 6; i++) {
      const y = 70 + i * 72;
      lavaGfx.fillEllipse(140 + (i % 2) * 440, y, 210 + i * 24, 15 + i * 4);
    }

    // 확장된 섬 아래 그림자
    lavaGfx.fillStyle(0x000000, isDark ? 0.36 : 0.22);
    lavaGfx.fillEllipse(ISLAND_ORIGIN_X, ISLAND_ORIGIN_Y + 46, 550, 285);
  }

  function createLavaPools(scene) {
    lavaPools = [];
    const specs = [
      { x: 56, y: 124, rx: 32, ry: 10, speed: 1.5, phase: 0.2 },
      { x: 664, y: 148, rx: 36, ry: 12, speed: 1.2, phase: 1.9 },
      { x: 52, y: 356, rx: 40, ry: 14, speed: 1.8, phase: 3.1 },
      { x: 662, y: 382, rx: 44, ry: 15, speed: 1.4, phase: 4.5 },
      { x: 210, y: 78, rx: 28, ry: 9, speed: 1.6, phase: 2.3 },
      { x: 530, y: 82, rx: 32, ry: 10, speed: 1.3, phase: 0.8 },
      { x: 358, y: 460, rx: 64, ry: 14, speed: 1.1, phase: 5.2 }
    ];
    specs.forEach((s) => {
      const el = scene.add.ellipse(s.x, s.y, s.rx * 2, s.ry * 2, 0xfef08a, 0.2).setDepth(-4900);
      lavaPools.push({ el, ...s });
    });
  }

  function createEmbers(scene) {
    embers = [];
    for (let i = 0; i < 14; i++) {
      const x = 35 + Math.random() * 650;
      const y = 30 + Math.random() * 430;
      const r = 1.6 + Math.random() * 2.2;
      const el = scene.add.circle(x, y, r, 0xfef08a, 0.55).setDepth(-4800);
      embers.push({
        el,
        baseX: x,
        y,
        speed: 18 + Math.random() * 28,
        drift: 8 + Math.random() * 14,
        phase: Math.random() * Math.PI * 2
      });
    }
  }

  function animateAmbient(time, dt) {
    const isDark = currentTheme === 'dark';
    const poolCol = isDark ? 0xf97316 : 0xfef08a;
    lavaPools.forEach((p) => {
      const pulse = 0.5 + 0.5 * Math.sin(time * 0.001 * p.speed + p.phase);
      p.el.setFillStyle(poolCol, (isDark ? 0.10 : 0.14) + pulse * 0.10);
      p.el.setScale(0.92 + pulse * 0.16, 0.9 + pulse * 0.15);
    });

    const emberCol = isDark ? 0xfb923c : 0xfef9c3;
    embers.forEach((e) => {
      e.y -= e.speed * dt;
      if (e.y < -12) {
        e.y = 492;
        e.baseX = 35 + Math.random() * 650;
      }
      const x = e.baseX + Math.sin(time * 0.0018 + e.phase) * e.drift;
      const alpha = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(time * 0.004 + e.phase));
      e.el.setPosition(x, e.y);
      e.el.setFillStyle(emberCol, alpha);
    });
  }

  // ===== 타일 도형 심볼 그리기 =====
  function drawTileSymbol(gfx, symbol, cx, cy, size, color, alpha) {
    gfx.fillStyle(color, alpha);
    gfx.lineStyle(3, color, alpha);

    if (symbol === 'circle') {
      gfx.fillEllipse(cx, cy, size * 1.9, size * 1.9 * SQUASH_Y);
    } else if (symbol === 'ring') {
      gfx.strokeEllipse(cx, cy, size * 1.9, size * 1.9 * SQUASH_Y);
    } else if (symbol === 'triangle') {
      gfx.beginPath();
      gfx.moveTo(cx, cy - size * 1.05 * SQUASH_Y);
      gfx.lineTo(cx + size * 1.08, cy + size * 0.8 * SQUASH_Y);
      gfx.lineTo(cx - size * 1.08, cy + size * 0.8 * SQUASH_Y);
      gfx.closePath();
      gfx.fillPath();
    } else if (symbol === 'square') {
      const s = size * 0.82;
      gfx.fillRect(cx - s, cy - s * SQUASH_Y, s * 2, s * 2 * SQUASH_Y);
    } else if (symbol === 'diamond') {
      gfx.beginPath();
      gfx.moveTo(cx, cy - size * 1.1 * SQUASH_Y);
      gfx.lineTo(cx + size * 1.1, cy);
      gfx.lineTo(cx, cy + size * 1.1 * SQUASH_Y);
      gfx.lineTo(cx - size * 1.1, cy);
      gfx.closePath();
      gfx.fillPath();
    } else if (symbol === 'plus') {
      const t = size * 0.36;
      const l = size * 0.96;
      gfx.fillRect(cx - t, cy - l * SQUASH_Y, t * 2, l * 2 * SQUASH_Y);
      gfx.fillRect(cx - l, cy - t * SQUASH_Y, l * 2, t * 2 * SQUASH_Y);
    } else if (symbol === 'star') {
      gfx.beginPath();
      for (let i = 0; i < 10; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI / 5);
        const rad = i % 2 === 0 ? size * 1.12 : size * 0.48;
        const px = cx + Math.cos(ang) * rad;
        const py = cy + Math.sin(ang) * rad * SQUASH_Y;
        if (i === 0) gfx.moveTo(px, py);
        else gfx.lineTo(px, py);
      }
      gfx.closePath();
      gfx.fillPath();
    }
  }

  // ===== 육각 기둥 렌더링 =====
  function drawSingleHexPillar(gfx, tile, time) {
    gfx.clear();

    if (tile.wz <= -PILLAR_H) {
      const base = worldToScreen(tile.wx, tile.wy, 0);
      gfx.fillStyle(0x000000, currentTheme === 'dark' ? 0.25 : 0.14);
      gfx.fillEllipse(base.x, base.y + PILLAR_H, HEX_R * 1.55, HEX_R * 1.55 * SQUASH_Y * 0.85);
      gfx.setDepth(-1000 + tile.wy);
      return;
    }

    const baseScr = worldToScreen(tile.wx, tile.wy, 0);
    const cx = baseScr.x + tile.shakeX;
    const cy = baseScr.y - tile.wz + tile.shakeY;
    const visWallH = Math.max(0, PILLAR_H + tile.wz);
    const outline = currentTheme === 'dark' ? 0x09090b : 0x1e293b;

    const isSafe = safeTileId && tile.id === safeTileId;
    const isDanger = safeTileId && tile.id !== safeTileId &&
      (subPhase === 'SHAKE' || subPhase === 'DROP');
    const isSafePulse = isSafe && (subPhase === 'SHAKE' || subPhase === 'DROP' || subPhase === 'HOLD');

    const pts = [];
    for (let k = 0; k < 6; k++) {
      const ang = (Math.PI / 6) + (k * Math.PI / 3);
      pts.push({
        x: cx + Math.cos(ang) * HEX_R,
        y: cy + Math.sin(ang) * HEX_R * SQUASH_Y
      });
    }

    const wallTint = isDanger ? 0.72 : 1;
    const leftWallCol = shadeColor(tile.color, 0.62 * wallTint);
    const rightWallCol = shadeColor(tile.color, 0.78 * wallTint);
    const leftBaseCol = shadeColor(tile.color, 0.45 * wallTint);
    const rightBaseCol = shadeColor(tile.color, 0.56 * wallTint);

    if (visWallH > 0.5) {
      const bandTop = Math.min(visWallH, PILLAR_H * 0.66);

      gfx.fillStyle(leftWallCol, 1);
      gfx.beginPath();
      gfx.moveTo(pts[2].x, pts[2].y);
      gfx.lineTo(pts[1].x, pts[1].y);
      gfx.lineTo(pts[1].x, pts[1].y + visWallH);
      gfx.lineTo(pts[2].x, pts[2].y + visWallH);
      gfx.closePath();
      gfx.fillPath();

      if (visWallH > bandTop) {
        gfx.fillStyle(leftBaseCol, 1);
        gfx.beginPath();
        gfx.moveTo(pts[2].x, pts[2].y + bandTop);
        gfx.lineTo(pts[1].x, pts[1].y + bandTop);
        gfx.lineTo(pts[1].x, pts[1].y + visWallH);
        gfx.lineTo(pts[2].x, pts[2].y + visWallH);
        gfx.closePath();
        gfx.fillPath();
      }

      gfx.fillStyle(rightWallCol, 1);
      gfx.beginPath();
      gfx.moveTo(pts[1].x, pts[1].y);
      gfx.lineTo(pts[0].x, pts[0].y);
      gfx.lineTo(pts[0].x, pts[0].y + visWallH);
      gfx.lineTo(pts[1].x, pts[1].y + visWallH);
      gfx.closePath();
      gfx.fillPath();

      if (visWallH > bandTop) {
        gfx.fillStyle(rightBaseCol, 1);
        gfx.beginPath();
        gfx.moveTo(pts[1].x, pts[1].y + bandTop);
        gfx.lineTo(pts[0].x, pts[0].y + bandTop);
        gfx.lineTo(pts[0].x, pts[0].y + visWallH);
        gfx.lineTo(pts[1].x, pts[1].y + visWallH);
        gfx.closePath();
        gfx.fillPath();
      }

      gfx.lineStyle(2, outline, 1);
      gfx.beginPath();
      gfx.moveTo(pts[2].x, pts[2].y);
      gfx.lineTo(pts[2].x, pts[2].y + visWallH);
      gfx.lineTo(pts[1].x, pts[1].y + visWallH);
      gfx.lineTo(pts[0].x, pts[0].y + visWallH);
      gfx.lineTo(pts[0].x, pts[0].y);
      gfx.strokePath();

      gfx.beginPath();
      gfx.moveTo(pts[1].x, pts[1].y);
      gfx.lineTo(pts[1].x, pts[1].y + visWallH);
      gfx.strokePath();
    }

    let topColor = tile.color;
    if (isDanger) {
      topColor = shadeColor(tile.color, 0.72);
    } else if (isSafePulse && tile.id !== 'white') {
      topColor = shadeColor(tile.color, 1.1);
    }
    gfx.fillStyle(topColor, 1);
    gfx.beginPath();
    gfx.moveTo(pts[0].x, pts[0].y);
    for (let k = 1; k < 6; k++) gfx.lineTo(pts[k].x, pts[k].y);
    gfx.closePath();
    gfx.fillPath();

    if (subPhase === 'SHAKE' && isDanger) {
      const flash = 0.5 + 0.5 * Math.sin(time * 0.03);
      gfx.fillStyle(0x000000, 0.14 + flash * 0.16);
      gfx.beginPath();
      gfx.moveTo(pts[0].x, pts[0].y);
      for (let k = 1; k < 6; k++) gfx.lineTo(pts[k].x, pts[k].y);
      gfx.closePath();
      gfx.fillPath();
    }

    drawTileSymbol(
      gfx,
      tile.symbol,
      cx,
      cy,
      20,
      tile.darkSymbol ? 0x1e293b : 0xffffff,
      isDanger ? 0.22 : (tile.darkSymbol ? 0.28 : 0.42)
    );

    const pulse = 0.5 + 0.5 * Math.sin(time * 0.012);
    if (isSafePulse) {
      gfx.lineStyle(4, 0xfef08a, 0.65 + pulse * 0.3);
    } else {
      gfx.lineStyle(2.5, 0xffffff, isDanger ? 0.16 : 0.32);
    }
    gfx.beginPath();
    for (let k = 0; k < 6; k++) {
      const ang = (Math.PI / 6) + (k * Math.PI / 3);
      const bx = cx + Math.cos(ang) * (HEX_R - 7);
      const by = cy + Math.sin(ang) * (HEX_R - 7) * SQUASH_Y;
      if (k === 0) gfx.moveTo(bx, by);
      else gfx.lineTo(bx, by);
    }
    gfx.closePath();
    gfx.strokePath();

    gfx.lineStyle(isSafePulse ? 3.2 : 2.2, isSafePulse ? 0xffffff : outline, 1);
    gfx.beginPath();
    gfx.moveTo(pts[0].x, pts[0].y);
    for (let k = 1; k < 6; k++) gfx.lineTo(pts[k].x, pts[k].y);
    gfx.closePath();
    gfx.strokePath();

    gfx.setDepth(-1000 + tile.wy);
  }

  function createHexIsland(scene) {
    hexGraphics = [];
    tiles.forEach((tile) => {
      const gfx = scene.add.graphics();
      drawSingleHexPillar(gfx, tile, 0);
      hexGraphics.push({ tile, gfx });
    });
  }

  function redrawHexIsland(time) {
    hexGraphics.forEach(({ tile, gfx }) => {
      drawSingleHexPillar(gfx, tile, time);
    });
  }

  // ===== 충격파 · 용암 물보라 · 파편 이펙트 =====
  function spawnShockwave(scene, wx, wy, wz = 0, radius = SLAM_RADIUS) {
    if (!scene) return;
    const p = worldToScreen(wx, wy, wz);
    const g = scene.add.graphics().setPosition(p.x, p.y).setDepth(-500);
    g.fillStyle(0xf97316, 0.24);
    g.fillEllipse(0, 0, radius * 2, radius * 2 * SQUASH_Y);
    g.lineStyle(8, 0x0f172a, 0.48);
    g.strokeEllipse(0, 0, radius * 2, radius * 2 * SQUASH_Y);
    g.lineStyle(4.5, 0xfef08a, 1);
    g.strokeEllipse(0, 0, radius * 2, radius * 2 * SQUASH_Y);
    g.lineStyle(2.5, 0xf97316, 0.9);
    g.strokeEllipse(0, 0, radius * 1.48, radius * 1.48 * SQUASH_Y);

    g.setScale(0.18);
    shockwaves.push(g);

    scene.tweens.add({
      targets: g,
      scaleX: 1.0,
      scaleY: 1.0,
      alpha: 0,
      duration: 320,
      ease: 'Cubic.easeOut',
      onComplete: () => {
        shockwaves = shockwaves.filter((item) => item !== g);
        if (g && g.scene) g.destroy();
      }
    });

    for (let i = 0; i < 8; i++) {
      const ang = (Math.PI * 2 * i) / 8 + (Math.random() - 0.5) * 0.25;
      const spd = 85 + Math.random() * 55;
      const dot = scene.add.circle(
        p.x,
        p.y - 2,
        2.6 + Math.random() * 1.8,
        i % 2 === 0 ? 0xfef9c3 : 0xfb923c,
        1
      ).setDepth(500);
      particles.push({
        el: dot,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd * SQUASH_Y - 58,
        life: 0.34 + Math.random() * 0.14,
        age: 0,
        gravity: 340
      });
    }
  }

  function spawnLavaSplash(scene, wx, wy, scaleMult = 1, withDroplets = true) {
    if (!scene) return;
    const p = worldToScreen(wx, wy, -PILLAR_H);
    const depth = -1000 + wy + 1;

    const ring = scene.add.ellipse(p.x, p.y, 26 * scaleMult, 12 * scaleMult, 0xfef08a, 0.85)
      .setStrokeStyle(3, 0xf97316, 1)
      .setDepth(depth);
    splashRings.push(ring);

    scene.tweens.add({
      targets: ring,
      scaleX: 3.1,
      scaleY: 2.5,
      alpha: 0,
      duration: 460,
      ease: 'Cubic.easeOut',
      onComplete: () => {
        splashRings = splashRings.filter((r) => r !== ring);
        if (ring && ring.scene) ring.destroy();
      }
    });

    if (withDroplets) {
      const count = scaleMult > 1.2 ? 8 : 5;
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
        const spd = (55 + Math.random() * 75) * scaleMult;
        const dot = scene.add.circle(
          p.x,
          p.y - 2,
          3.2 + Math.random() * 2.5,
          i % 2 === 0 ? 0xfef08a : 0xf97316,
          1
        ).setDepth(depth + 2);
        particles.push({
          el: dot,
          vx: Math.cos(ang) * spd,
          vy: -95 - Math.random() * 80,
          life: 0.55 + Math.random() * 0.25,
          age: 0,
          gravity: 420
        });
      }
    }
  }

  function spawnConfettiBurst(scene) {
    if (!scene) return;
    const colors = [0xf43f5e, 0xfacc15, 0x22c55e, 0x3b82f6, 0xf472b6, 0x22d3ee, 0xffffff];
    for (let i = 0; i < 36; i++) {
      const x = 360 + (Math.random() - 0.5) * 180;
      const y = 210 + (Math.random() - 0.5) * 40;
      const col = colors[i % colors.length];
      const rect = scene.add.rectangle(x, y, 7, 7, col, 1).setDepth(2100);
      particles.push({
        el: rect,
        vx: (Math.random() - 0.5) * 280,
        vy: -180 - Math.random() * 140,
        life: 1.4 + Math.random() * 0.7,
        age: 0,
        gravity: 340,
        spin: (Math.random() - 0.5) * 10
      });
    }
  }

  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        if (p.el && p.el.scene) p.el.destroy();
        particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      p.el.x += p.vx * dt;
      p.el.y += p.vy * dt;
      if (p.spin) p.el.rotation += p.spin * dt;
      p.el.setAlpha(Math.max(0, 1 - p.age / p.life));
    }
  }

  // ===== 스턴 어지러움 별 · 쿨다운 미니 바 =====
  function drawMiniStar(gfx, cx, cy, outerR, color) {
    const innerR = outerR * 0.42;
    gfx.fillStyle(color, 1);
    gfx.lineStyle(1, 0x78350f, 0.9);
    gfx.beginPath();
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      const r = i % 2 === 0 ? outerR : innerR;
      const px = cx + Math.cos(ang) * r;
      const py = cy + Math.sin(ang) * r;
      if (i === 0) gfx.moveTo(px, py);
      else gfx.lineTo(px, py);
    }
    gfx.closePath();
    gfx.fillPath();
    gfx.strokePath();
  }

  function drawAvatarStatusFx(time) {
    if (!fxGfx) return;
    fxGfx.clear();

    const drawFor = (wx, wy, wz, groundWz, stunTimer, cooldownTimer, showCooldown) => {
      const scr = worldToScreen(wx, wy, 0);
      const baseZ = Math.max(groundWz, wz);

      if (stunTimer > 0) {
        const headY = scr.y - baseZ - 67;
        for (let i = 0; i < 3; i++) {
          const ang = time * 0.008 + (i * Math.PI * 2) / 3;
          const sx = scr.x + Math.cos(ang) * 18;
          const sy = headY + Math.sin(ang) * 5;
          drawMiniStar(fxGfx, sx, sy, 5.2, i === 0 ? 0xfef08a : 0xfacc15);
        }

        const ratio = Math.max(0, Math.min(1, stunTimer / STUN_DURATION));
        const bw = 34;
        const bx = scr.x - bw / 2;
        const by = scr.y - groundWz + 9;
        fxGfx.fillStyle(0x0f172a, 0.78);
        fxGfx.fillRoundedRect(bx - 1, by - 1, bw + 2, 6, 3);
        fxGfx.fillStyle(ratio > 0.35 ? 0xfacc15 : 0xf87171, 1);
        fxGfx.fillRoundedRect(bx, by, bw * ratio, 4, 2);
      } else if (showCooldown && cooldownTimer > 0) {
        const ratio = Math.max(0, Math.min(1, 1 - cooldownTimer / SLAM_COOLDOWN));
        const bw = 30;
        const bx = scr.x - bw / 2;
        const by = scr.y - groundWz + 9;
        fxGfx.fillStyle(0x0f172a, 0.6);
        fxGfx.fillRoundedRect(bx - 1, by - 1, bw + 2, 5, 2.5);
        fxGfx.fillStyle(0xfb923c, 0.95);
        fxGfx.fillRoundedRect(bx, by, bw * ratio, 3, 1.5);
      }
    };

    if (!mySpectating && myAlive && !myIsFalling) {
      const g = getGroundTileAt(myWx, myWy);
      drawFor(myWx, myWy, myWz, g ? g.wz : 0, myStunTimer, slamCooldownTimer, true);
    }

    if (context && context.isPeerConnected()) {
      remotes.forEach((r) => {
        if (!r.spectating && r.alive && !r.isFalling && r.stunTimer > 0) {
          const og = getGroundTileAt(r.wx, r.wy);
          drawFor(r.wx, r.wy, r.wz, og ? og.wz : 0, r.stunTimer, 0, false);
        }
      });
    }
  }

  // 엉덩이 찍기 / 스턴 포즈 보정 (index.html 의 animateR6 직후 호출)
  function applyAvatarActionPose(avatar, dir, sState, windupElapsed, isRecovering, stunTimer, time) {
    if (!avatar || !avatar.bodyGroup) return;
    const g = avatar.bodyGroup;
    const isSide = dir === 'right' || dir === 'left';

    g.x = 0;

    if (sState === 'windup') {
      const progress = Math.min(1, windupElapsed / SLAM_WINDUP);
      g.scaleX *= 1.12;
      g.scaleY *= 0.88;
      g.rotation = progress * Math.PI * 2;
      avatar.leftLegPivot.rotation = 0.45;
      avatar.rightLegPivot.rotation = -0.45;
      avatar.leftArmPivot.rotation = isSide ? -2.3 : 2.2;
      avatar.rightArmPivot.rotation = isSide ? 2.3 : -2.2;
    } else if (sState === 'diving') {
      g.scaleX *= 0.88;
      g.scaleY *= 1.18;
      g.rotation = 0;
      g.y += 4;
      avatar.leftLegPivot.scaleY = 0.72;
      avatar.rightLegPivot.scaleY = 0.72;
      avatar.leftLegPivot.rotation = isSide ? 0.52 : 0.25;
      avatar.rightLegPivot.rotation = isSide ? -0.52 : -0.25;
      avatar.leftArmPivot.rotation = isSide ? -2.2 : 2.35;
      avatar.rightArmPivot.rotation = isSide ? 2.2 : -2.35;
    } else if (isRecovering) {
      const squashY = 0.72;
      g.scaleX *= 1.30;
      g.scaleY *= squashY;
      g.y += (1 - squashY) * 34;
    } else if (stunTimer > 0) {
      g.x = Math.sin(time * 0.045) * 2.4;
      g.rotation = Math.sin(time * 0.022) * 0.22;
      avatar.leftArmPivot.rotation = isSide ? -0.4 : 0.35;
      avatar.rightArmPivot.rotation = isSide ? 0.4 : -0.35;
    }
  }

  // ===== 상단 신호 깃발 배너 & 음소거 UI =====
  function createBannerAndControls(scene) {
    bannerGfx = scene.add.graphics().setDepth(1500);

    bannerWaveText = scene.add.text(242, 26, '', {
      fontSize: '12px',
      fontFamily: 'Malgun Gothic, sans-serif',
      fontStyle: 'bold',
      color: '#fde047'
    }).setOrigin(0, 0.5).setDepth(1510);

    bannerMainText = scene.add.text(308, 46, '', {
      fontSize: '20px',
      fontFamily: 'Malgun Gothic, sans-serif',
      fontStyle: 'bold',
      color: '#f8fafc'
    }).setOrigin(0, 0.5).setDepth(1510);

    bannerSubText = scene.add.text(308, 66, '', {
      fontSize: '11.5px',
      fontFamily: 'Malgun Gothic, sans-serif',
      color: '#cbd5e1'
    }).setOrigin(0, 0.5).setDepth(1510);

    soundBtnBg = scene.add.rectangle(686, 28, 36, 30, 0x0f172a, 0.72)
      .setStrokeStyle(1.5, 0xffffff, 0.35)
      .setDepth(1600)
      .setInteractive({ useHandCursor: true });

    soundBtnText = scene.add.text(686, 28, soundEnabled ? '🔊' : '🔇', {
      fontSize: '15px',
      fontFamily: 'Malgun Gothic, sans-serif'
    }).setOrigin(0.5).setDepth(1605);

    soundBtnBg.on('pointerdown', () => {
      soundEnabled = !soundEnabled;
      soundBtnText.setText(soundEnabled ? '🔊' : '🔇');
      if (soundEnabled) playSfx('jump');
    });
  }

  function renderBanner() {
    if (!bannerGfx) return;
    bannerGfx.clear();

    const bx = 224;
    const by = 12;
    const bw = 272;
    const bh = 74;

    const safeTile = safeTileId ? tileById[safeTileId] : null;
    const showSafeFlag = safeTile && (subPhase === 'ANNOUNCE' || subPhase === 'SHAKE' || subPhase === 'DROP' || subPhase === 'HOLD');

    const borderColor = showSafeFlag
      ? safeTile.color
      : (subPhase === 'MATCH_OVER' ? 0x22c55e : 0xfacc15);

    bannerGfx.fillStyle(0x0f172a, 0.86);
    bannerGfx.fillRoundedRect(bx, by, bw, bh, 12);
    bannerGfx.lineStyle(3, borderColor, 0.96);
    bannerGfx.strokeRoundedRect(bx, by, bw, bh, 12);

    const fx = bx + 16;
    const fy = by + 20;
    const fw = 52;
    const fh = 38;
    if (showSafeFlag) {
      bannerGfx.fillStyle(safeTile.color, 1);
      bannerGfx.fillRoundedRect(fx, fy, fw, fh, 8);
      bannerGfx.lineStyle(2, 0xffffff, 0.9);
      bannerGfx.strokeRoundedRect(fx, fy, fw, fh, 8);
      drawTileSymbol(
        bannerGfx,
        safeTile.symbol,
        fx + fw / 2,
        fy + fh / 2 + 1,
        11.5,
        safeTile.darkSymbol ? 0x1e293b : 0xffffff,
        0.92
      );
    } else {
      bannerGfx.fillStyle(0x334155, 1);
      bannerGfx.fillRoundedRect(fx, fy, fw, fh, 8);
      bannerGfx.lineStyle(1.5, 0x64748b, 0.85);
      bannerGfx.strokeRoundedRect(fx, fy, fw, fh, 8);
    }

    const barX = bx + 16;
    const barY = by + bh - 10;
    const barW = bw - 32;
    const ratio = subDurationMs > 0 ? Math.max(0, Math.min(1, 1 - subElapsedMs / subDurationMs)) : 0;

    bannerGfx.fillStyle(0x334155, 0.9);
    bannerGfx.fillRoundedRect(barX, barY, barW, 5, 3);
    if (ratio > 0 && subPhase !== 'MATCH_OVER') {
      const barCol = subPhase === 'SHAKE' ? 0xf97316 : (showSafeFlag ? safeTile.color : 0xfacc15);
      bannerGfx.fillStyle(barCol, 1);
      bannerGfx.fillRoundedRect(barX, barY, barW * ratio, 5, 3);
    }

    if (context && context.isSoloMode) {
      bannerWaveText.setText(`WAVE ${wave}  ·  최고 ${bestWave}`);
    } else {
      const aliveCount = getAliveEntries().length;
      bannerWaveText.setText(`WAVE ${wave}  ·  생존 ${aliveCount}/${startedWithCount}`);
    }

    if (subPhase === 'READY') {
      bannerMainText.setText(wave === 1 ? '준비하세요!' : `WAVE ${wave} 시작!`);
      bannerMainText.setColor('#f8fafc');
      bannerSubText.setText('잠시 후 안전한 색이 공개됩니다');
    } else if (subPhase === 'ANNOUNCE' && safeTile) {
      bannerMainText.setText(`안전: ${safeTile.label}!`);
      bannerMainText.setColor('#fef08a');
      const sec = Math.max(0, (subDurationMs - subElapsedMs) / 1000).toFixed(1);
      bannerSubText.setText(`이동하세요! (${sec}초 후 흔들림)`);
    } else if (subPhase === 'SHAKE' && safeTile) {
      bannerMainText.setText(`${safeTile.label} 빼고 추락!`);
      bannerMainText.setColor('#fb923c');
      bannerSubText.setText('지금 바로 안전한 발판으로 점프!');
    } else if (subPhase === 'DROP' && safeTile) {
      bannerMainText.setText('용암으로 추락!');
      bannerMainText.setColor('#f87171');
      bannerSubText.setText(`안전한 발판: ${safeTile.label}`);
    } else if (subPhase === 'HOLD' && safeTile) {
      if (mySpectating) {
        bannerMainText.setText('관전 중');
        bannerMainText.setColor('#cbd5e1');
      } else {
        bannerMainText.setText(myAlive ? '생존!' : '탈락...');
        bannerMainText.setColor(myAlive ? '#4ade80' : '#f87171');
      }
      bannerSubText.setText('잠시 후 모든 발판이 올라옵니다');
    } else if (subPhase === 'RISE') {
      bannerMainText.setText('발판 복구 중');
      bannerMainText.setColor('#e2e8f0');
      bannerSubText.setText(`다음 WAVE ${wave + 1} 준비!`);
    } else if (subPhase === 'MATCH_OVER' && matchResult) {
      const viewResult = buildPersonalResult(matchResult);
      bannerMainText.setText(viewResult.title);
      bannerMainText.setColor(viewResult.isDraw ? '#fde047' : (viewResult.isWin ? '#4ade80' : '#f87171'));
      bannerSubText.setText(viewResult.sub);
    }
  }

  // ===== 결과 / 혼자하기 게임오버 오버레이 =====
  function createOverlay(scene) {
    overlayGfx = scene.add.graphics().setDepth(2000).setVisible(false);

    overlayTitleText = scene.add.text(360, 206, '', {
      fontSize: '30px',
      fontFamily: 'Malgun Gothic, sans-serif',
      fontStyle: 'bold',
      color: '#ffffff'
    }).setOrigin(0.5).setDepth(2010).setVisible(false);

    overlaySubText = scene.add.text(360, 246, '', {
      fontSize: '15.5px',
      fontFamily: 'Malgun Gothic, sans-serif',
      color: '#e2e8f0'
    }).setOrigin(0.5).setDepth(2010).setVisible(false);

    overlayBestText = scene.add.text(360, 274, '', {
      fontSize: '14px',
      fontFamily: 'Malgun Gothic, sans-serif',
      fontStyle: 'bold',
      color: '#fde047'
    }).setOrigin(0.5).setDepth(2010).setVisible(false);

    restartBtnGfx = scene.add.graphics().setDepth(2005).setVisible(false);
    restartBtnText = scene.add.text(360, 316, '다시 하기 (R / Enter)', {
      fontSize: '16px',
      fontFamily: 'Malgun Gothic, sans-serif',
      fontStyle: 'bold',
      color: '#0f172a'
    }).setOrigin(0.5).setDepth(2015).setVisible(false);

    restartBtnZone = scene.add.zone(360, 316, 200, 44)
      .setDepth(2020)
      .setInteractive({ useHandCursor: true })
      .setVisible(false);

    restartBtnZone.on('pointerdown', () => {
      if (context && context.isSoloMode && subPhase === 'MATCH_OVER') {
        restartSoloGame();
      }
    });
  }

  function showMatchOverlay(result) {
    if (!overlayGfx) return;
    overlayGfx.clear();
    overlayGfx.fillStyle(0x0f172a, 0.72);
    overlayGfx.fillRect(0, 0, 720, 480);
    overlayGfx.fillStyle(0x1e293b, 0.94);
    overlayGfx.fillRoundedRect(160, 162, 400, 192, 16);
    overlayGfx.lineStyle(3, result.isDraw ? 0xfacc15 : (result.isWin ? 0x22c55e : 0xf43f5e), 1);
    overlayGfx.strokeRoundedRect(160, 162, 400, 192, 16);
    overlayGfx.setVisible(true);

    overlayTitleText.setText(result.title).setVisible(true);
    overlaySubText.setText(result.sub).setVisible(true);

    const isSolo = context && context.isSoloMode;
    if (isSolo) {
      overlayBestText.setText(`최고 기록: ${bestWave} 라운드 생존`).setVisible(true);
      restartBtnGfx.clear();
      restartBtnGfx.fillStyle(0x22c55e, 1);
      restartBtnGfx.fillRoundedRect(260, 294, 200, 44, 10);
      restartBtnGfx.setVisible(true);
      restartBtnText.setVisible(true);
      restartBtnZone.setVisible(true);
    } else {
      overlayBestText.setText('잠시 후 결과 화면으로 이동합니다...').setVisible(true);
      restartBtnGfx.setVisible(false);
      restartBtnText.setVisible(false);
      restartBtnZone.setVisible(false);
    }
  }

  function hideMatchOverlay() {
    if (overlayGfx) overlayGfx.setVisible(false);
    if (overlayTitleText) overlayTitleText.setVisible(false);
    if (overlaySubText) overlaySubText.setVisible(false);
    if (overlayBestText) overlayBestText.setVisible(false);
    if (restartBtnGfx) restartBtnGfx.setVisible(false);
    if (restartBtnText) restartBtnText.setVisible(false);
    if (restartBtnZone) restartBtnZone.setVisible(false);
  }

  // ===== 사선 2.5D 아바타 동기화 =====
  function syncAvatarTransform(avatar, wx, wy, wz, isFalling, groundTile) {
    if (!avatar) return;
    const scr = worldToScreen(wx, wy, 0);
    const groundWz = groundTile ? groundTile.wz : 0;

    if (isFalling) {
      avatar.container.setPosition(scr.x, scr.y - 33);
      avatar.container.setDepth(-1000 + wy + 2);
      avatar.shadow.setVisible(false);
    } else {
      avatar.container.setPosition(scr.x, scr.y - 33 - groundWz);
      avatar.container.setDepth(wy);

      if (!groundTile) {
        avatar.shadow.setVisible(false);
      } else {
        avatar.shadow.setVisible(true);
        const lift = Math.max(0, wz - groundWz);
        const liftRatio = Math.min(1, lift / 110);
        const baseScale = Math.max(0.38, 1 - liftRatio * 0.58);
        avatar.shadow.setScale(baseScale, baseScale);
        avatar.shadow.setAlpha((currentTheme === 'dark' ? 0.34 : 0.25) * (1 - liftRatio * 0.65));
      }
    }
  }

  // ===== 네트워크 전송 =====
  function sendMyPosition(movingFlag) {
    if (!context || context.isSoloMode || !context.isPeerConnected() || typeof context.sendMove !== 'function') return;
    if (mySpectating) return;
    lastSentDir = myDir;
    lastSentMoving = !!movingFlag;
    lastSentFalling = myIsFalling;
    lastSentAir = !myOnGround;
    lastSentSlamState = slamState;
    lastSentRecover = mySlamRecoverTimer > 0;
    lastSentAlive = myAlive;
    context.sendMove({
      wx: Math.round(myWx * 10) / 10,
      wy: Math.round(myWy * 10) / 10,
      wz: Math.round(myWz * 10) / 10,
      dir: myDir,
      moving: lastSentMoving,
      falling: myIsFalling,
      alive: myAlive,
      spectating: mySpectating,
      slamState,
      recover: lastSentRecover
    });
  }

  function sendWaveState() {
    if (!context || context.isSoloMode || !context.isHost || typeof context.sendGameEvent !== 'function') return;
    context.sendGameEvent({
      event: 'waveState',
      wave,
      waveCleared,
      subPhase,
      safeTileId,
      subDurationMs,
      elapsedMs: Math.round(subElapsedMs),
      startedWithCount,
      aliveIds: getAliveEntries().map((e) => e.id),
      spectatorIds: getSpectatorIds(),
      matchResult
    });
  }

  function resetAvatarVisual(avatar) {
    if (!avatar) return;
    avatar.container.setVisible(true);
    avatar.container.setAlpha(1);
    avatar.bodyGroup.setPosition(0, 0);
    avatar.bodyGroup.setScale(1, 1);
    avatar.bodyGroup.setRotation(0);
    avatar.tag.setVisible(true);
    avatar.tag.setY(-49);
    avatar.shadow.setVisible(true);
    avatar.dir = null;
    avatar.walkPhase = 0;
    avatar.walkBlend = 0;
    avatar.turnPop = 0;
    if (context && typeof context.setAvatarDirection === 'function') {
      context.setAvatarDirection(avatar, 'down', false);
    }
  }

  function resetLocalPlayer() {
    const spawn = getSpawnForSlot(context ? context.mySlot : 1);
    myWx = spawn.wx;
    myWy = spawn.wy;
    myWz = 0;
    myVz = 0;
    myDir = 'down';
    myOnGround = true;
    myIsFalling = false;
    myFallVx = 0;
    myFallVy = 0;
    mySplashed = false;
    myAlive = true;
    mySpectating = false;
    myEliminatedSent = false;
    coyoteTimer = COYOTE_TIME;
    jumpBufferTimer = 0;

    slamState = 'none';
    slamDelayTimer = 0;
    slamWindupTimer = 0;
    slamCooldownTimer = 0;
    mySlamRecoverTimer = 0;
    mySlamSplash = false;
    myStunTimer = 0;
    myStunImmuneTimer = 0;

    if (context && context.myAvatar) {
      resetAvatarVisual(context.myAvatar);
      syncAvatarTransform(context.myAvatar, myWx, myWy, 0, false, getGroundTileAt(myWx, myWy) || tileById.white || null);
    }
    sendMyPosition(false);
  }

  function registerRemotePlayer(player, markAsSpectator = false) {
    if (!player || !player.id || !context || player.id === getMyId()) return null;
    let r = remotes.get(player.id);
    if (!r) {
      const sp = getSpawnForSlot(player.slot);
      r = {
        id: player.id,
        slot: player.slot || 2,
        label: player.label || 'P?',
        wx: sp.wx,
        wy: sp.wy,
        wz: 0,
        targetWx: sp.wx,
        targetWy: sp.wy,
        targetWz: 0,
        dir: 'down',
        isMoving: false,
        isFalling: false,
        slamState: 'none',
        windupElapsed: 0,
        isRecovering: false,
        stunTimer: 0,
        alive: !markAsSpectator,
        spectating: markAsSpectator,
        splashed: false,
        lastPacketTime: 0
      };
      remotes.set(player.id, r);
    } else {
      r.slot = player.slot || r.slot;
      r.label = player.label || r.label;
      if (markAsSpectator) {
        r.alive = false;
        r.spectating = true;
      }
    }

    const av = context.getRemoteAvatar ? context.getRemoteAvatar(player.id) : null;
    if (av) {
      if (r.spectating || (!r.alive && !r.isFalling)) {
        av.container.setVisible(false);
      } else {
        resetAvatarVisual(av);
        syncAvatarTransform(av, r.wx, r.wy, 0, false, getGroundTileAt(r.wx, r.wy) || tileById.white || null);
      }
    }
    return r;
  }

  // ===== 라운드 상태 전환 =====
  function enterSubPhase(nextSub, durationMs, nextSafeId = safeTileId) {
    subPhase = nextSub;
    subElapsedMs = 0;
    subDurationMs = durationMs;
    safeTileId = nextSafeId;
    lastShakeTickIndex = -1;

    if (nextSub === 'READY') {
      resetTilesState();
      dropSplashPlayed = false;
      eliminatedInWave = [];
    } else if (nextSub === 'ANNOUNCE') {
      lastSafeTileId = nextSafeId;
      eliminatedInWave = [];
      playSfx('announce');
    } else if (nextSub === 'DROP') {
      tiles.forEach((t) => {
        t.startWz = t.wz;
        t.targetWz = t.id === safeTileId ? 0 : -SINK_DEPTH;
        t.shakeX = 0;
        t.shakeY = 0;
        t.splashed = false;
      });
      dropSplashPlayed = false;
      playSfx('drop');
    } else if (nextSub === 'HOLD') {
      tiles.forEach((t) => {
        t.wz = t.id === safeTileId ? 0 : -SINK_DEPTH;
        t.shakeX = 0;
        t.shakeY = 0;
      });
    } else if (nextSub === 'RISE') {
      tiles.forEach((t) => {
        t.startWz = t.wz;
        t.targetWz = 0;
        t.shakeX = 0;
        t.shakeY = 0;
      });
      playSfx('rise');
    }

    sendWaveState();
  }

  function finishWithMatchResult(result) {
    if (subPhase === 'MATCH_OVER') return;
    matchResult = result;
    subPhase = 'MATCH_OVER';
    subElapsedMs = 0;
    subDurationMs = 0;
    matchOverDelayMs = 3100;
    pendingEvalTimer = 0;
    myStunTimer = 0;
    remotes.forEach((r) => { r.stunTimer = 0; });

    const viewResult = buildPersonalResult(result);
    showMatchOverlay(viewResult);
    if (viewResult.isWin) {
      playSfx('win');
      spawnConfettiBurst(sceneRef);
    } else if (!viewResult.isDraw) {
      playSfx('lose');
    }

    sendWaveState();
  }

  function buildPersonalResult(raw) {
    if (!context || context.isSoloMode) return raw;
    if (raw.isDraw) {
      return { ...raw, isWin: false };
    }
    const isWin = raw.winnerId === getMyId();
    return {
      ...raw,
      isWin,
      title: isWin ? '🏆 승리!' : (raw.winnerLabel ? `🏁 우승: ${raw.winnerLabel}!` : '💀 탈락...'),
      sub: raw.summary
    };
  }

  function evaluateMultiplayerOutcome(fromDisconnect = false) {
    if (!context || context.isSoloMode || !context.isHost || subPhase === 'MATCH_OVER') return;

    const alive = getAliveEntries();

    if (startedWithCount <= 1) {
      if (alive.length === 0) {
        finishWithMatchResult({
          title: '💀 게임 오버!',
          sub: `${myFallReason} (WAVE ${wave})`,
          summary: `WAVE ${wave} 종료`,
          isDraw: false,
          winnerId: null,
          winnerLabel: null
        });
      }
      return;
    }

    if (alive.length === 1) {
      const winner = alive[0];
      finishWithMatchResult({
        title: `🏆 우승: ${winner.label}!`,
        sub: fromDisconnect
          ? `${winner.label}님이 부전승으로 살아남았습니다!`
          : `${winner.label}님이 끝까지 살아남았습니다!`,
        summary: fromDisconnect
          ? `우승: ${winner.label} (상대 퇴장)`
          : `우승: ${winner.label}!`,
        isDraw: false,
        winnerId: winner.id,
        winnerLabel: winner.label
      });
    } else if (alive.length === 0) {
      const names = eliminatedInWave.map((e) => e.label);
      const summary = names.length >= 2
        ? `무승부 (동시 탈락: ${names.join(', ')})`
        : '무승부 (전원 동시 탈락)';
      finishWithMatchResult({
        title: '🤝 무승부!',
        sub: '마지막 생존자들이 동시에 용암에 빠졌습니다!',
        summary,
        isDraw: true,
        winnerId: null,
        winnerLabel: null
      });
    }
  }

  function handleLocalElimination() {
    if (!myAlive || mySpectating) return;
    myAlive = false;
    myIsFalling = false;
    myStunTimer = 0;
    slamState = 'none';
    if (context && context.myAvatar) {
      context.myAvatar.container.setVisible(false);
    }

    if (context && context.isSoloMode) {
      if (waveCleared > bestWave) {
        bestWave = waveCleared;
        saveBestWave(bestWave);
      }
      finishWithMatchResult({
        title: '💀 게임 오버!',
        sub: `${myFallReason} (WAVE ${wave} · 생존 ${waveCleared}라운드)`,
        summary: `생존 ${waveCleared}라운드`,
        isDraw: false,
        isWin: false,
        winnerId: null,
        winnerLabel: null
      });
      return;
    }

    recordElimination(getMyId(), getMyLabel());
    sendMyPosition(false);

    if (!myEliminatedSent && context && typeof context.sendGameEvent === 'function') {
      myEliminatedSent = true;
      context.sendGameEvent({
        event: 'playerEliminated',
        id: getMyId(),
        label: getMyLabel(),
        wave
      });
    }
    playSfx('lose');

    if (context && context.isHost) {
      if (getAliveEntries().length <= 1) {
        pendingEvalTimer = 0.28;
      }
    }
  }

  function advanceWaveTimeline(dtMs) {
    subElapsedMs += dtMs;

    if (subPhase === 'READY') {
      if (isAuthority() && subElapsedMs >= subDurationMs) {
        enterSubPhase('ANNOUNCE', getAnnounceMs(wave), pickSafeTileId());
      }
    } else if (subPhase === 'ANNOUNCE') {
      if (isAuthority() && subElapsedMs >= subDurationMs) {
        enterSubPhase('SHAKE', getShakeMs(wave), safeTileId);
      }
    } else if (subPhase === 'SHAKE') {
      const progress = Math.min(1, subElapsedMs / Math.max(1, subDurationMs));
      const amp = 2 + progress * 4.5;
      const tickIdx = Math.floor(subElapsedMs / 160);
      if (tickIdx !== lastShakeTickIndex) {
        lastShakeTickIndex = tickIdx;
        playSfx('tick');
      }
      tiles.forEach((t) => {
        if (t.id !== safeTileId) {
          t.shakeX = (Math.random() * 2 - 1) * amp;
          t.shakeY = (Math.random() * 2 - 1) * (amp * 0.45);
        } else {
          t.shakeX = 0;
          t.shakeY = 0;
        }
      });

      if (isAuthority() && subElapsedMs >= subDurationMs) {
        enterSubPhase('DROP', 420, safeTileId);
      }
    } else if (subPhase === 'DROP') {
      const p = Math.min(1, subElapsedMs / Math.max(1, subDurationMs));
      const eased = p * p;
      tiles.forEach((t) => {
        if (t.id !== safeTileId) {
          t.wz = t.startWz + (t.targetWz - t.startWz) * eased;
          if (t.wz <= -34 && !t.splashed) {
            t.splashed = true;
            spawnLavaSplash(sceneRef, t.wx, t.wy, 1.35, true);
            if (!dropSplashPlayed) {
              dropSplashPlayed = true;
              playSfx('splash');
            }
          }
        }
      });
      if (isAuthority() && subElapsedMs >= subDurationMs) {
        enterSubPhase('HOLD', getHoldMs(wave), safeTileId);
      }
    } else if (subPhase === 'HOLD') {
      if (isAuthority() && subElapsedMs >= subDurationMs) {
        if (myAlive) {
          waveCleared += 1;
          if (context && context.isSoloMode && waveCleared > bestWave) {
            bestWave = waveCleared;
            saveBestWave(bestWave);
          }
        }
        enterSubPhase('RISE', 650, safeTileId);
      }
    } else if (subPhase === 'RISE') {
      const p = Math.min(1, subElapsedMs / Math.max(1, subDurationMs));
      const eased = 1 - Math.pow(1 - p, 3);
      tiles.forEach((t) => {
        if (t.id !== safeTileId) {
          t.wz = t.startWz + (0 - t.startWz) * eased;
        }
      });
      if (isAuthority() && subElapsedMs >= subDurationMs) {
        wave += 1;
        enterSubPhase('READY', 900, null);
      }
    }
  }

  function restartSoloGame() {
    hideMatchOverlay();
    wave = 1;
    waveCleared = 0;
    matchResult = null;
    safeTileId = null;
    lastSafeTileId = null;
    finishSent = false;
    pendingEvalTimer = 0;
    eliminatedInWave = [];
    resetTilesState();
    resetLocalPlayer();
    enterSubPhase('READY', 1400, null);
  }

  // ===== 외부 생명주기 API =====
  function init(scene, ctx) {
    sceneRef = scene;
    context = ctx;
    currentTheme = ctx.theme === 'dark' ? 'dark' : 'light';
    bestWave = loadBestWave();

    if (initialSyncTimer) {
      clearTimeout(initialSyncTimer);
      initialSyncTimer = null;
    }

    tiles = HEX_TILE_DEFS.map((d) => ({
      ...d,
      wz: 0,
      startWz: 0,
      targetWz: 0,
      shakeX: 0,
      shakeY: 0,
      splashed: false
    }));
    tileById = {};
    tiles.forEach((t) => { tileById[t.id] = t; });

    remotes.clear();
    splashRings = [];
    shockwaves = [];
    particles = [];
    eliminatedInWave = [];
    lastHudText = null;
    lastSendTime = -Infinity;
    lastSentDir = 'down';
    lastSentMoving = false;
    lastSentFalling = false;
    lastSentAir = false;
    lastSentSlamState = 'none';
    lastSentRecover = false;
    lastSentAlive = true;

    wave = 1;
    waveCleared = 0;
    safeTileId = null;
    lastSafeTileId = null;
    matchResult = null;
    pendingEvalTimer = 0;
    matchOverDelayMs = 0;
    finishSent = false;

    drawLavaBackdrop(scene);
    createLavaPools(scene);
    createEmbers(scene);
    createHexIsland(scene);
    fxGfx = scene.add.graphics().setDepth(1000);
    createBannerAndControls(scene);
    createOverlay(scene);

    // 먼저 원격 플레이어 등록 후 스폰 계산 (인원 수에 따라 센터 vs 외곽)
    if (!ctx.isSoloMode && ctx.getRemotePlayers) {
      ctx.getRemotePlayers().forEach((p) => registerRemotePlayer(p, false));
    }
    startedWithCount = ctx.isSoloMode ? 1 : 1 + remotes.size;

    resetLocalPlayer();

    if (isAuthority()) {
      enterSubPhase('READY', ctx.isSoloMode ? 1500 : 1800, null);
      if (!ctx.isSoloMode && ctx.isHost) {
        // 참가자 화면 전환 직후 초기 라운드 상태를 놓치지 않도록 한 번 더 동기화
        initialSyncTimer = setTimeout(() => {
          initialSyncTimer = null;
          if (context && context.isHost && !context.isSoloMode && subPhase !== 'MATCH_OVER') {
            sendWaveState();
          }
        }, 400);
      }
    } else {
      subPhase = 'READY';
      subElapsedMs = 0;
      subDurationMs = 1800;
    }

    renderBanner();
    updateHud('');
  }

  function update(scene, time, dt, input) {
    if (!context || !context.myAvatar) return;

    animateAmbient(time, dt);
    updateParticles(dt);

    if (context.isSoloMode && subPhase === 'MATCH_OVER' && input.restartPressed) {
      restartSoloGame();
      return;
    }

    if (subPhase === 'MATCH_OVER') {
      if (!context.isSoloMode && context.isHost && !finishSent) {
        matchOverDelayMs -= dt * 1000;
        if (matchOverDelayMs <= 0 && typeof context.finishMatch === 'function') {
          finishSent = true;
          context.finishMatch({
            summary: matchResult ? matchResult.summary : '게임 종료'
          });
        }
      }
      redrawHexIsland(time);
      renderBanner();
      drawAvatarStatusFx(time);
      return;
    }

    if (input.phase === 'RESULT') {
      redrawHexIsland(time);
      drawAvatarStatusFx(time);
      return;
    }

    if (pendingEvalTimer > 0) {
      pendingEvalTimer -= dt;
      if (pendingEvalTimer <= 0) {
        evaluateMultiplayerOutcome(false);
        if (subPhase === 'MATCH_OVER') return;
      }
    }

    advanceWaveTimeline(dt * 1000);

    // 엉덩이 찍기 · 스턴 타이머 감소
    if (slamDelayTimer > 0) slamDelayTimer = Math.max(0, slamDelayTimer - dt);
    if (slamCooldownTimer > 0) slamCooldownTimer = Math.max(0, slamCooldownTimer - dt);
    if (mySlamRecoverTimer > 0) mySlamRecoverTimer = Math.max(0, mySlamRecoverTimer - dt);
    if (myStunImmuneTimer > 0) myStunImmuneTimer = Math.max(0, myStunImmuneTimer - dt);

    if (myStunTimer > 0) {
      myStunTimer = Math.max(0, myStunTimer - dt);
      if (myStunTimer === 0) {
        myStunImmuneTimer = STUN_IMMUNE_TIME;
      }
    }
    remotes.forEach((r) => {
      if (r.stunTimer > 0) r.stunTimer = Math.max(0, r.stunTimer - dt);
    });

    const isSlamming = slamState === 'windup' || slamState === 'diving';
    const isStunned = myStunTimer > 0;
    const isRecovering = mySlamRecoverTimer > 0;
    const canControl = !!input.canControl && !mySpectating && myAlive && !myIsFalling && !isStunned && !isSlamming && !isRecovering;

    let isMoving = false;
    let vx = 0;
    let vy = 0;

    // 스페이스 입력 처리 (지상/코요테 -> 점프, 공중 -> 엉덩이 찍기)
    if (isStunned || mySpectating) {
      jumpBufferTimer = 0;
    } else if (input.canControl && myAlive && !myIsFalling && input.jumpPressed) {
      if (myOnGround || coyoteTimer > 0) {
        jumpBufferTimer = JUMP_BUFFER_TIME;
        ensureAudio();
      } else if (
        slamState === 'none' &&
        slamDelayTimer <= 0 &&
        slamCooldownTimer <= 0 &&
        !isRecovering
      ) {
        slamState = 'windup';
        slamWindupTimer = SLAM_WINDUP;
        myVz = 0;
        jumpBufferTimer = 0;
        ensureAudio();
        playSfx('slamStart');
        sendMyPosition(false);
      } else {
        jumpBufferTimer = JUMP_BUFFER_TIME;
      }
    } else if (jumpBufferTimer > 0) {
      jumpBufferTimer = Math.max(0, jumpBufferTimer - dt);
    }

    if (!mySpectating && myAlive) {
      if (myIsFalling) {
        myFallVx *= Math.max(0, 1 - dt * 3.2);
        myFallVy *= Math.max(0, 1 - dt * 3.2);
        myWx = Math.max(-WORLD_LIMIT_X, Math.min(WORLD_LIMIT_X, myWx + myFallVx * dt));
        myWy = Math.max(-WORLD_LIMIT_Y, Math.min(WORLD_LIMIT_Y, myWy + myFallVy * dt));
        myVz -= FALL_GRAVITY * dt;
        myWz += myVz * dt;

        if (myWz <= -PILLAR_H && !mySplashed) {
          mySplashed = true;
          spawnLavaSplash(scene, myWx, myWy, mySlamSplash ? 1.8 : 1.25, true);
          playSfx('splash');
          if (mySlamSplash && scene.cameras && scene.cameras.main) {
            scene.cameras.main.shake(120, 0.008);
          }
        }
        if (myWz <= -PILLAR_H - 20) {
          handleLocalElimination();
        }
      } else {
        if (canControl) {
          const ix = input.ix || 0;
          const iy = input.iy || 0;

          if (ix !== 0 || iy !== 0) {
            isMoving = true;
            ensureAudio();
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
        }

        if (myOnGround) {
          const gTile = getGroundTileAt(myWx, myWy);
          if (gTile) {
            if (gTile.wz >= myWz - 14 && gTile.wz - myWz <= 26) {
              myWz = gTile.wz;
              myVz = 0;
              coyoteTimer = COYOTE_TIME;
            } else if (myWz > gTile.wz + 14) {
              myOnGround = false;
              coyoteTimer = COYOTE_TIME;
              myVz = 0;
            } else {
              myOnGround = false;
              coyoteTimer = 0;
            }
          } else {
            myOnGround = false;
            coyoteTimer = COYOTE_TIME;
            myVz = 0;
          }
        }

        if (canControl && jumpBufferTimer > 0 && (myOnGround || coyoteTimer > 0)) {
          myOnGround = false;
          coyoteTimer = 0;
          jumpBufferTimer = 0;
          myVz = JUMP_VEL;
          myWz += 0.8;
          slamDelayTimer = SLAM_AIR_DELAY;
          playSfx('jump');
        }

        if (!myOnGround) {
          coyoteTimer = Math.max(0, coyoteTimer - dt);

          if (slamState === 'windup') {
            slamWindupTimer -= dt;
            myVz = 0;
            if (slamWindupTimer <= 0) {
              slamState = 'diving';
              myVz = SLAM_VEL;
              sendMyPosition(false);
            }
          } else {
            const prevWz = myWz;
            if (slamState === 'diving') {
              myVz = SLAM_VEL;
            } else {
              myVz -= GRAVITY * dt;
            }
            myWz += myVz * dt;

            const landTile = getGroundTileAt(myWx, myWy);
            if (myVz <= 0 && landTile && prevWz >= landTile.wz - 14 && myWz <= landTile.wz) {
              const wasSlamDiving = slamState === 'diving';
              myWz = landTile.wz;
              myVz = 0;
              myOnGround = true;
              coyoteTimer = COYOTE_TIME;

              if (wasSlamDiving) {
                slamState = 'none';
                slamCooldownTimer = SLAM_COOLDOWN;
                mySlamRecoverTimer = SLAM_RECOVER;
                spawnShockwave(scene, myWx, myWy, landTile.wz, SLAM_RADIUS);
                playSfx('slam');
                if (scene.cameras && scene.cameras.main) {
                  scene.cameras.main.shake(125, 0.0085);
                }
                if (context.isPeerConnected() && !context.isSoloMode && typeof context.sendGameEvent === 'function') {
                  context.sendGameEvent({
                    event: 'slamImpact',
                    id: getMyId(),
                    wx: Math.round(myWx * 10) / 10,
                    wy: Math.round(myWy * 10) / 10,
                    wz: Math.round(landTile.wz * 10) / 10,
                    radius: SLAM_RADIUS
                  });
                }
              }
            } else if (
              myWz <= -24 ||
              (coyoteTimer <= 0 && myWz <= -4 && (!landTile || myWz < landTile.wz - 18))
            ) {
              const wasSlamDiving = slamState === 'diving';
              slamState = 'none';
              myIsFalling = true;
              mySlamSplash = wasSlamDiving;
              myFallVx = wasSlamDiving ? 0 : vx * 0.52;
              myFallVy = wasSlamDiving ? 0 : vy * 0.52;
              myVz = wasSlamDiving ? Math.min(myVz, -320) : Math.min(myVz, -35);
              myFallReason = wasSlamDiving
                ? '엉덩이 찍기로 용암에 다이빙했습니다!'
                : ((subPhase === 'DROP' || subPhase === 'HOLD')
                  ? '용암에 빠졌습니다!'
                  : '절벽 밖으로 추락했습니다!');
            }
          }
        }
      }

      const groundTile = getGroundTileAt(myWx, myWy);
      syncAvatarTransform(context.myAvatar, myWx, myWy, myWz, myIsFalling, groundTile);
      const airHeight = myOnGround ? 0 : Math.max(0, myWz - (groundTile ? groundTile.wz : 0));
      context.animateAvatar(context.myAvatar, myDir, isMoving, airHeight, myIsFalling, time, dt);
      if (!myIsFalling) {
        const myWindupElapsed = slamState === 'windup' ? Math.max(0, SLAM_WINDUP - slamWindupTimer) : 0;
        applyAvatarActionPose(
          context.myAvatar,
          myDir,
          slamState,
          myWindupElapsed,
          mySlamRecoverTimer > 0,
          myStunTimer,
          time
        );
      }
      updateHud('');
    } else if (mySpectating) {
      updateHud('관전 중 (다음 라운드 참가)');
    } else {
      updateHud(context.isSoloMode ? '' : '탈락! 상대방 관전 중...');
    }

    // 모든 원격 아바타 보간 & 애니메이션
    if (context.isPeerConnected()) {
      remotes.forEach((r, id) => {
        const av = context.getRemoteAvatar ? context.getRemoteAvatar(id) : null;
        if (!av) return;

        if (r.spectating || (!r.alive && !r.isFalling)) {
          av.container.setVisible(false);
          return;
        }

        const dist = Math.hypot(r.targetWx - r.wx, r.targetWy - r.wy);
        if (dist > 180) {
          r.wx = r.targetWx;
          r.wy = r.targetWy;
          r.wz = r.targetWz;
        } else {
          const smooth = 1 - Math.exp(-16 * dt);
          r.wx += (r.targetWx - r.wx) * smooth;
          r.wy += (r.targetWy - r.wy) * smooth;
          r.wz += (r.targetWz - r.wz) * smooth;
        }

        if (r.slamState === 'windup') {
          r.windupElapsed += dt;
        } else {
          r.windupElapsed = 0;
        }

        if (r.isFalling && r.wz <= -PILLAR_H && !r.splashed) {
          r.splashed = true;
          spawnLavaSplash(scene, r.wx, r.wy, 1.25, true);
        }

        av.container.setVisible(true);
        const rGround = getGroundTileAt(r.wx, r.wy);
        const remoteMoving = r.isMoving && (performance.now() - r.lastPacketTime < 600);
        syncAvatarTransform(av, r.wx, r.wy, r.wz, r.isFalling, rGround);
        const rAir = Math.max(0, r.wz - (rGround ? rGround.wz : 0));
        context.animateAvatar(av, r.dir, remoteMoving, rAir, r.isFalling, time, dt);
        if (!r.isFalling) {
          applyAvatarActionPose(
            av,
            r.dir,
            r.slamState,
            r.windupElapsed,
            r.isRecovering,
            r.stunTimer,
            time
          );
        }
      });
    }

    // 네트워크 위치 전송
    const isAir = !myOnGround;
    const isRec = mySlamRecoverTimer > 0;
    const stateChanged =
      myDir !== lastSentDir ||
      isMoving !== lastSentMoving ||
      myIsFalling !== lastSentFalling ||
      isAir !== lastSentAir ||
      slamState !== lastSentSlamState ||
      isRec !== lastSentRecover ||
      myAlive !== lastSentAlive;
    if (
      !mySpectating &&
      context.isPeerConnected() &&
      (stateChanged || ((isMoving || isAir || myIsFalling) && time - lastSendTime > 50))
    ) {
      lastSendTime = time;
      sendMyPosition(isMoving);
    }

    redrawHexIsland(time);
    renderBanner();
    drawAvatarStatusFx(time);
  }

  function onThemeChange(scene, theme) {
    currentTheme = theme === 'dark' ? 'dark' : 'light';
    if (!scene) return;
    drawLavaBackdrop(scene);
    redrawHexIsland(performance.now());
  }

  function destroy() {
    if (initialSyncTimer) {
      clearTimeout(initialSyncTimer);
      initialSyncTimer = null;
    }

    if (lavaGfx && lavaGfx.scene) lavaGfx.destroy();
    lavaGfx = null;

    if (fxGfx && fxGfx.scene) fxGfx.destroy();
    fxGfx = null;

    lavaPools.forEach((p) => { if (p.el && p.el.scene) p.el.destroy(); });
    lavaPools = [];

    embers.forEach((e) => { if (e.el && e.el.scene) e.el.destroy(); });
    embers = [];

    hexGraphics.forEach(({ gfx }) => { if (gfx && gfx.scene) gfx.destroy(); });
    hexGraphics = [];

    splashRings.forEach((r) => { if (r && r.scene) r.destroy(); });
    splashRings = [];

    shockwaves.forEach((s) => { if (s && s.scene) s.destroy(); });
    shockwaves = [];

    particles.forEach((p) => { if (p.el && p.el.scene) p.el.destroy(); });
    particles = [];

    [bannerGfx, bannerWaveText, bannerMainText, bannerSubText,
      soundBtnBg, soundBtnText,
      overlayGfx, overlayTitleText, overlaySubText, overlayBestText,
      restartBtnGfx, restartBtnText, restartBtnZone
    ].forEach((obj) => {
      if (obj && obj.scene) obj.destroy();
    });

    bannerGfx = bannerWaveText = bannerMainText = bannerSubText = null;
    soundBtnBg = soundBtnText = null;
    overlayGfx = overlayTitleText = overlaySubText = overlayBestText = null;
    restartBtnGfx = restartBtnText = restartBtnZone = null;

    // index.html 소유 아바타는 파괴하지 않고 시각 상태만 복원
    if (context && context.myAvatar) {
      resetAvatarVisual(context.myAvatar);
    }
    if (context && context.getRemotePlayers) {
      context.getRemotePlayers().forEach((p) => {
        if (p.avatar) resetAvatarVisual(p.avatar);
      });
    }

    remotes.clear();
    tiles = [];
    tileById = {};
    eliminatedInWave = [];
    lastHudText = null;
    sceneRef = null;
    context = null;
  }

  function onRemoteJoin(player) {
    if (!context || context.isSoloMode || !player || !player.id || player.id === getMyId()) return;
    // 진행 중 뒤늦게 입장한 참가자는 이번 판만 관전
    registerRemotePlayer(player, true);

    if (context.isHost && typeof context.sendGameEvent === 'function') {
      context.sendGameEvent({
        event: 'waveSync',
        targetId: player.id,
        wave,
        waveCleared,
        subPhase,
        safeTileId,
        subDurationMs,
        elapsedMs: Math.round(subElapsedMs),
        startedWithCount,
        aliveIds: getAliveEntries().map((e) => e.id),
        spectatorIds: getSpectatorIds()
      });
    }
  }

  function onRemoteMove(data, fromId) {
    const id = fromId || data.fromId;
    if (!id || !context || id === getMyId()) return;

    let r = remotes.get(id);
    if (!r) {
      const info = context.getRemotePlayer ? context.getRemotePlayer(id) : null;
      r = registerRemotePlayer(info || { id, slot: 2, label: 'P?' }, false);
      if (!r) return;
    }

    if (typeof data.wx === 'number') r.targetWx = data.wx;
    if (typeof data.wy === 'number') r.targetWy = data.wy;
    if (typeof data.wz === 'number') r.targetWz = data.wz;
    r.dir = data.dir || 'down';
    r.isMoving = !!data.moving;
    r.isFalling = !!data.falling;

    const prevSlam = r.slamState;
    r.slamState = data.slamState || 'none';
    if (r.slamState === 'windup' && prevSlam !== 'windup') {
      r.windupElapsed = 0;
    }
    r.isRecovering = !!data.recover;
    if (typeof data.spectating === 'boolean') r.spectating = data.spectating;
    if (typeof data.alive === 'boolean') {
      r.alive = data.alive;
      if (!r.alive && !r.isFalling) {
        r.stunTimer = 0;
        const av = context.getRemoteAvatar ? context.getRemoteAvatar(id) : null;
        if (av) av.container.setVisible(false);
      }
    }
    r.lastPacketTime = performance.now();
  }

  function applyRemoteWaveTransition(nextSub, nextSafeId) {
    if (nextSub === 'READY') {
      resetTilesState();
      dropSplashPlayed = false;
    } else if (nextSub === 'ANNOUNCE') {
      playSfx('announce');
    } else if (nextSub === 'DROP') {
      tiles.forEach((t) => {
        t.startWz = t.wz;
        t.targetWz = t.id === nextSafeId ? 0 : -SINK_DEPTH;
        t.shakeX = 0;
        t.shakeY = 0;
        t.splashed = false;
      });
      dropSplashPlayed = false;
      playSfx('drop');
    } else if (nextSub === 'HOLD') {
      tiles.forEach((t) => {
        t.wz = t.id === nextSafeId ? 0 : -SINK_DEPTH;
        t.shakeX = 0;
        t.shakeY = 0;
      });
    } else if (nextSub === 'RISE') {
      tiles.forEach((t) => {
        t.startWz = t.wz;
        t.targetWz = 0;
        t.shakeX = 0;
        t.shakeY = 0;
      });
      playSfx('rise');
    }
  }

  function onGameEvent(data, fromId) {
    const senderId = fromId || data.fromId;
    if (!context || context.isSoloMode || senderId === getMyId()) return;

    if (data.event === 'waveState' && !context.isHost) {
      wave = data.wave || 1;
      waveCleared = data.waveCleared || 0;
      if (typeof data.startedWithCount === 'number') {
        startedWithCount = Math.max(1, data.startedWithCount);
      }

      const prevSub = subPhase;
      subPhase = data.subPhase || 'READY';
      safeTileId = data.safeTileId || null;
      subDurationMs = data.subDurationMs || 1500;
      subElapsedMs = Math.min(subDurationMs, data.elapsedMs || 0);

      if (Array.isArray(data.spectatorIds) && data.spectatorIds.includes(getMyId())) {
        mySpectating = true;
        myAlive = false;
        if (context.myAvatar) context.myAvatar.container.setVisible(false);
      }

      if (Array.isArray(data.aliveIds)) {
        const aliveSet = new Set(data.aliveIds);
        const specSet = new Set(data.spectatorIds || []);
        remotes.forEach((r) => {
          r.spectating = specSet.has(r.id);
          if (!aliveSet.has(r.id) && !r.isFalling) {
            r.alive = false;
            r.stunTimer = 0;
            const av = context.getRemoteAvatar ? context.getRemoteAvatar(r.id) : null;
            if (av) av.container.setVisible(false);
          }
        });
      }

      if (prevSub !== subPhase) {
        if (subPhase === 'MATCH_OVER' && data.matchResult) {
          matchResult = data.matchResult;
          myStunTimer = 0;
          remotes.forEach((r) => { r.stunTimer = 0; });
          const viewResult = buildPersonalResult(data.matchResult);
          showMatchOverlay(viewResult);
          if (viewResult.isWin) {
            playSfx('win');
            spawnConfettiBurst(sceneRef);
          } else if (!viewResult.isDraw) {
            playSfx('lose');
          }
        } else {
          applyRemoteWaveTransition(subPhase, safeTileId);
        }
      }
      return;
    }

    if (data.event === 'waveSync') {
      if (data.targetId && data.targetId !== getMyId()) return;
      mySpectating = true;
      myAlive = false;
      myIsFalling = false;
      if (context.myAvatar) context.myAvatar.container.setVisible(false);

      wave = data.wave || 1;
      waveCleared = data.waveCleared || 0;
      subPhase = data.subPhase || 'READY';
      safeTileId = data.safeTileId || null;
      subDurationMs = data.subDurationMs || 1500;
      subElapsedMs = Math.min(subDurationMs, data.elapsedMs || 0);
      if (typeof data.startedWithCount === 'number') {
        startedWithCount = Math.max(1, data.startedWithCount);
      }

      const aliveSet = new Set(data.aliveIds || []);
      const specSet = new Set(data.spectatorIds || []);
      remotes.forEach((r) => {
        r.alive = aliveSet.has(r.id);
        r.spectating = specSet.has(r.id) || !r.alive;
        if (!r.alive) {
          const av = context.getRemoteAvatar ? context.getRemoteAvatar(r.id) : null;
          if (av) av.container.setVisible(false);
        }
      });

      if (subPhase === 'HOLD' || subPhase === 'DROP') {
        tiles.forEach((t) => {
          t.wz = t.id === safeTileId ? 0 : -SINK_DEPTH;
          t.shakeX = 0;
          t.shakeY = 0;
        });
      }
      return;
    }

    if (data.event === 'slamImpact') {
      const attacker = remotes.get(senderId);
      const rx = typeof data.wx === 'number' ? data.wx : (attacker ? attacker.wx : 0);
      const ry = typeof data.wy === 'number' ? data.wy : (attacker ? attacker.wy : 0);
      const rz = typeof data.wz === 'number' ? data.wz : 0;
      const rad = typeof data.radius === 'number' ? data.radius : SLAM_RADIUS;

      spawnShockwave(sceneRef, rx, ry, rz, rad);
      playSfx('slam');
      if (sceneRef && sceneRef.cameras && sceneRef.cameras.main) {
        sceneRef.cameras.main.shake(90, 0.005);
      }

      // 맞는 쪽 화면 기준으로 거리 + 점프 회피(지상 여부) 체크
      if (
        subPhase !== 'MATCH_OVER' &&
        !mySpectating &&
        myAlive &&
        !myIsFalling &&
        myStunTimer <= 0 &&
        myStunImmuneTimer <= 0
      ) {
        const dist = Math.hypot(myWx - rx, myWy - ry);
        const myGround = getGroundTileAt(myWx, myWy);
        const myGroundWz = myGround ? myGround.wz : -PILLAR_H;
        const onGroundForWave = myWz <= myGroundWz + 14;

        if (dist <= rad + 8 && onGroundForWave) {
          myStunTimer = STUN_DURATION;
          slamState = 'none';
          mySlamRecoverTimer = 0;
          jumpBufferTimer = 0;
          playSfx('stun');
          if (sceneRef && sceneRef.cameras && sceneRef.cameras.main) {
            sceneRef.cameras.main.shake(110, 0.007);
          }
          if (typeof context.sendGameEvent === 'function') {
            context.sendGameEvent({
              event: 'playerStunned',
              id: getMyId(),
              durationMs: Math.round(STUN_DURATION * 1000)
            });
          }
        }
      }
      return;
    }

    if (data.event === 'playerStunned') {
      const targetId = data.id || senderId;
      const target = remotes.get(targetId);
      if (target) {
        target.stunTimer = (data.durationMs || Math.round(STUN_DURATION * 1000)) / 1000;
        playSfx('stunHit');
      }
      return;
    }

    if (data.event === 'playerEliminated') {
      const elimId = data.id || senderId;
      const r = remotes.get(elimId);
      if (r && !r.spectating) {
        r.alive = false;
        r.isFalling = false;
        r.stunTimer = 0;
        const av = context.getRemoteAvatar ? context.getRemoteAvatar(elimId) : null;
        if (av) av.container.setVisible(false);
        recordElimination(r.id, r.label || data.label || 'P?');
      }
      if (context.isHost && getAliveEntries().length <= 1) {
        pendingEvalTimer = 0.28;
      }
    }
  }

  function onRemoteDisconnect(fromId) {
    if (!fromId) {
      remotes.clear();
      return;
    }
    remotes.delete(fromId);
    if (context && context.isHost && !context.isSoloMode && subPhase !== 'MATCH_OVER') {
      if (getAliveEntries().length <= 1) {
        evaluateMultiplayerOutcome(true);
      }
    }
  }

  window.Games.hexagonHeat = {
    id: 'hexagon-heat',
    title: 'Hexagon Heat',
    supportsMultiPlayer: true,
    init,
    update,
    onThemeChange,
    destroy,
    resetPlayer: resetLocalPlayer,
    sendCurrentPosition: () => sendMyPosition(false),
    onRemoteJoin,
    onRemoteMove,
    onGameEvent,
    onRemoteDisconnect
  };
})();
