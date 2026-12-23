  function getDifficultyParams(elapsedMs) {
    if (elapsedMs < 8000) {
      const k = elapsedMs / 8000;
      return {
        spawnIntervalMs: Math.round(640 - k * 140), // 640 -> 500ms
        telegraphMs: Math.round(1450 - k * 100),    // 1.45 -> 1.35초
        minR: 42,
        maxR: 56,
        targetChance: 0.22,
        doubleChance: 0.25 + k * 0.15,              // 25% -> 40%
        tripleChance: 0
      };
    }
    if (elapsedMs < 17000) {
      const k = (elapsedMs - 8000) / 9000;
      return {
        spawnIntervalMs: Math.round(480 - k * 90),  // 480 -> 390ms
        telegraphMs: Math.round(1350 - k * 100),    // 1.35 -> 1.25초
        minR: 48,
        maxR: 64,
        targetChance: 0.26,
        doubleChance: 0.40,
        tripleChance: 0                             // 중반까지 3연타 없음
      };
    }
    const k = Math.min(1, (elapsedMs - 17000) / 8000);
    return {
      spawnIntervalMs: Math.round(380 - k * 70),    // 380 -> 310ms
      telegraphMs: Math.round(1250 - k * 100),      // 1.25 -> 1.15초
      minR: 50,
      maxR: 68,
      targetChance: 0.26 + k * 0.04,                // 26% -> 30%
      doubleChance: 0.42 + k * 0.03,                // 42% -> 45%
      tripleChance: k * 0.08                        // 막판에만 최대 8%
    };
  }


  function pickMeteorPosition(radius) {
    const alive = getAliveEntries();
    const diff = getDifficultyParams(surviveElapsedMs);
    const useTarget = alive.length > 0 && Math.random() < diff.targetChance;

    const maxDist = WALK_R - radius * 0.25;
    let best = { wx: 0, wy: 0 };

    for (let attempt = 0; attempt < 8; attempt++) {
      let wx = 0;
      let wy = 0;
      if (useTarget && attempt < 5) {
        const target = alive[Math.floor(Math.random() * alive.length)];
        const jitterR = 28 + Math.random() * 68;
        const ang = Math.random() * Math.PI * 2;
        wx = target.wx + Math.cos(ang) * jitterR;
        wy = target.wy + Math.sin(ang) * jitterR;
      } else {
        const rr = Math.sqrt(Math.random()) * maxDist;
        const ang = Math.random() * Math.PI * 2;
        wx = Math.cos(ang) * rr;
        wy = Math.sin(ang) * rr;
      }

      const clamped = clampToDodecagon(wx, wy, maxDist);
      best = clamped;

      const tooClose = recentSpawns.some((s) => {
        const minGap = Math.max(62, ((s.r || radius) + radius) * 0.55);
        return Math.hypot(s.wx - clamped.wx, s.wy - clamped.wy) < minGap;
      });
      if (!tooClose) break;
    }

    return best;
  }
(function () {
  'use strict';

  window.Games = window.Games || {};

  const SQRT3 = Math.sqrt(3);

  // ===== 720x480 캔버스 기준 사선 2.5D 12각형 아레나 상수 =====
  const ORIGIN_X = 360;
  const ORIGIN_Y = 262; // 상단 25초 타이머 배너와 겹치지 않도록 하향 보정
  const SQUASH_Y = 0.53;

  const OUTER_R = 300;         // 노란/검은 빗금 최외곽
  const HAZARD_IN_R = 278;     // 빗금 안쪽 / 회색 외곽 프레임 바깥쪽
  const FRAME_IN_R = 254;      // 회색 외곽 프레임 안쪽 / 벌집 철망 시작
  const MID_RING_OUT_R = 178;  // 중간 12각형 철제 링 바깥쪽
  const MID_RING_IN_R = 160;   // 중간 12각형 철제 링 안쪽
  const PIPE_R = 98;           // 중앙 기둥을 둘러싼 붉은 원형 파이프
  const HUB_R = 54;            // 중앙 원형 허브 캡
  const BEAM_HALF_W = 10.5;    // 십자(+) 철제 빔 반폭
  const WALL_H = 28;           // 2.5D 외곽 철판 측면 높이

  // 플레이어 이동 영역 & 물리 (이동 + 점프)
  const WALK_R = 280;
  const MOVE_SPEED = 240;
  const JUMP_VEL = 420;
  const GRAVITY = 1380;
  const JUMP_BUFFER_TIME = 0.1;

  // 게임 진행 상수
  const READY_DURATION_MS = 1500;
  const SURVIVE_DURATION_MS = 25000;
  const MATCH_OVER_DELAY_MS = 3000;
  const METEOR_FALL_MS = 420;     // 운석 본체가 하늘에서 내리꽂히는 구간
  const METEOR_HIT_RATIO = 0.80;  // 그림자 가장자리 15%는 봐주는 공정한 히트박스
  const MAX_SCORCH_MARKS = 28;

  const BEST_TIME_KEY = 'meteor-dodge-best-time';
  const CLEAR_COUNT_KEY = 'meteor-dodge-clears';

  // 12각형 6개 슬롯 스폰 (2명은 상하 대칭, 6명은 원형 분산)
  const SPAWN_RING_R = 128;
  const SPAWN_ANGLES_DEG = [90, 270, 210, 330, 150, 30];

  const ARENA_TEX_KEY = 'meteor-dodge-arena-tex';

  // ===== 모듈 내부 상태 =====
  let sceneRef = null;
  let context = null;
  let currentTheme = 'light';

  // 그래픽 레이어
  let lavaGfx = null;
  let underPillarGfx = null;
  let arenaImage = null;
  let scorchGfx = null;
  let shadowGfx = null;
  let meteorGfx = null;
  let embers = [];
  let lavaBlobs = [];
  let particles = [];
  let shockwaves = [];

  // 상단 배너 & 음소거 & 오버레이
  let bannerGfx = null;
  let bannerTopText = null;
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

  // 라운드/시간 상태
  let subPhase = 'READY'; // 'READY' | 'PLAYING' | 'MATCH_OVER'
  let subElapsedMs = 0;
  let surviveElapsedMs = 0;
  let spawnCooldownMs = 0;
  let meteorSeq = 1;
  let lastTargetAtMs = -Infinity;
  let lastCountdownSec = 6;
  let matchOverDelayMs = 0;
  let pendingAllDeadTimer = 0;
  let finishSent = false;
  let matchResult = null;
  let initialSyncTimer = null;

  let bestTimeSec = 0;
  let clearCount = 0;

  // 운석 · 그을음
  let meteors = [];
  let scorchMarks = [];
  let recentSpawns = []; // { wx, wy, atMs }

  // 내 플레이어 상태
  let myWx = 0;
  let myWy = SPAWN_RING_R;
  let myWz = 0;
  let myVz = 0;
  let myDir = 'down';
  let myOnGround = true;
  let jumpBufferTimer = 0;
  let myAlive = true;
  let mySpectating = false;
  let myElimSent = false;
  let mySurvivedSec = 0;

  // 원격 플레이어 (id -> state)
  const remotes = new Map();
  let startedWithCount = 1;
  let eliminatedList = [];

  // 송신 스로틀
  let lastSendTime = -Infinity;
  let lastSentDir = 'down';
  let lastSentMoving = false;
  let lastSentAir = false;
  let lastSentAlive = true;
  let lastHudText = null;

  // ===== Web Audio 합성 효과음 =====
  let audioCtx = null;
  let soundEnabled = true;
  let lastImpactSfxMs = -Infinity;
  let lastWhistleSfxMs = -Infinity;
  let lastShakeMs = -Infinity;


  function ensureAudio() {
    if (!soundEnabled) return null;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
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
        osc.frequency.exponentialRampToValueAtTime(Math.max(35, freqEnd), now + durationSec);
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

  function playNoiseBurst(durationSec, gainPeak, startFreq = 850, endFreq = 160) {
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.3);
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(startFreq, ctx.currentTime);
      filter.frequency.exponentialRampToValueAtTime(Math.max(80, endFreq), ctx.currentTime + durationSec);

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
    const now = performance.now();
    if (kind === 'start') {
      playTone(392, 523.25, 0.12, 'triangle', 0.09, 0);
      playTone(659.25, 783.99, 0.22, 'triangle', 0.1, 0.1);
    } else if (kind === 'jump') {
      playTone(270, 520, 0.085, 'triangle', 0.065);
    } else if (kind === 'whistle') {
      if (now - lastWhistleSfxMs < 180) return;
      lastWhistleSfxMs = now;
      playTone(540, 175, 0.26, 'sine', 0.032);
    } else if (kind === 'impact') {
      if (now - lastImpactSfxMs < 90) return;
      lastImpactSfxMs = now;
      playTone(135, 38, 0.22, 'sine', 0.14);
      playNoiseBurst(0.22, 0.11, 700, 130);
    } else if (kind === 'die') {
      playTone(260, 62, 0.36, 'sawtooth', 0.095, 0);
      playNoiseBurst(0.38, 0.14, 1100, 140);
    } else if (kind === 'tick') {
      playTone(880, 660, 0.055, 'triangle', 0.065);
    } else if (kind === 'win') {
      playTone(523.25, 523.25, 0.12, 'triangle', 0.1, 0);
      playTone(659.25, 659.25, 0.12, 'triangle', 0.1, 0.1);
      playTone(783.99, 783.99, 0.12, 'triangle', 0.1, 0.2);
      playTone(1046.5, 1046.5, 0.36, 'triangle', 0.11, 0.3);
    } else if (kind === 'lose') {
      playTone(392, 360, 0.14, 'sawtooth', 0.055, 0);
      playTone(330, 290, 0.15, 'sawtooth', 0.055, 0.14);
      playTone(261.6, 180, 0.32, 'sawtooth', 0.065, 0.28);
    }
  }

  // ===== 기록 저장 =====
  function loadRecords() {
    try {
      const bt = parseFloat(localStorage.getItem(BEST_TIME_KEY) || '0');
      const cc = parseInt(localStorage.getItem(CLEAR_COUNT_KEY) || '0', 10);
      bestTimeSec = Number.isFinite(bt) && bt > 0 ? bt : 0;
      clearCount = Number.isFinite(cc) && cc > 0 ? cc : 0;
    } catch (e) {
      bestTimeSec = 0;
      clearCount = 0;
    }
  }

  function saveRecords() {
    try {
      localStorage.setItem(BEST_TIME_KEY, bestTimeSec.toFixed(1));
      localStorage.setItem(CLEAR_COUNT_KEY, String(clearCount));
    } catch (e) {}
  }

  // ===== 좌표 / 12각형 유틸 =====
  function worldToScreen(wx, wy, wz = 0) {
    return {
      x: ORIGIN_X + wx,
      y: ORIGIN_Y + wy * SQUASH_Y - wz
    };
  }

  function getDodecagonVerts(radius) {
    const verts = [];
    for (let i = 0; i < 12; i++) {
      const ang = ((15 + i * 30) * Math.PI) / 180;
      verts.push({
        x: Math.cos(ang) * radius,
        y: Math.sin(ang) * radius
      });
    }
    return verts;
  }

  function traceDodecagon(ctx, cx, cy, radius, reverse = false) {
    const verts = getDodecagonVerts(radius);
    if (reverse) verts.reverse();
    ctx.moveTo(cx + verts[0].x, cy + verts[0].y);
    for (let i = 1; i < verts.length; i++) {
      ctx.lineTo(cx + verts[i].x, cy + verts[i].y);
    }
    ctx.closePath();
  }

  function clampToDodecagon(wx, wy, maxR) {
    const inR = maxR * Math.cos(Math.PI / 12);
    let x = wx;
    let y = wy;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < 6; i++) {
        const ang = (i * Math.PI) / 6;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        const d = x * cosA + y * sinA;
        if (d > inR) {
          x -= (d - inR) * cosA;
          y -= (d - inR) * sinA;
        } else if (d < -inR) {
          x -= (d + inR) * cosA;
          y -= (d + inR) * sinA;
        }
      }
    }
    return { wx: x, wy: y };
  }

  function getSpawnForSlot(slot) {
    const idx = Math.max(0, Math.min(SPAWN_ANGLES_DEG.length - 1, (slot || 1) - 1));
    const ang = (SPAWN_ANGLES_DEG[idx] * Math.PI) / 180;
    return {
      wx: Math.cos(ang) * SPAWN_RING_R,
      wy: Math.sin(ang) * SPAWN_RING_R
    };
  }

  function getMyId() {
    if (!context) return 'solo';
    return context.myId || (context.isSoloMode ? 'solo' : (context.isHost ? 'host' : 'client'));
  }

  function getMyLabel() {
    if (!context || context.isSoloMode) return '나';
    return context.myLabel || (context.isHost ? '방장' : 'P?');
  }

  function isAuthority() {
    return !context || context.isSoloMode || context.isHost;
  }

  function getAliveEntries() {
    const list = [];
    if (!mySpectating && myAlive) {
      list.push({ id: getMyId(), label: getMyLabel(), wx: myWx, wy: myWy });
    }
    remotes.forEach((r) => {
      if (!r.spectating && r.alive) {
        list.push({ id: r.id, label: r.label || 'P?', wx: r.wx, wy: r.wy });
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
    if (!eliminatedList.some((e) => e.id === id)) {
      eliminatedList.push({ id, label: label || 'P?' });
    }
  }

  function updateHud(text) {
    if (text === lastHudText) return;
    lastHudText = text;
    if (context && typeof context.setHudText === 'function') {
      context.setHudText(text);
    }
  }

  // ===== 1) 배경 용암 바다 & 중앙 지지 기둥 =====
  function initLavaData() {
    lavaBlobs = [];
    for (let i = 0; i < 16; i++) {
      lavaBlobs.push({
        x: Math.random() * 720,
        y: Math.random() * 480,
        rx: 42 + Math.random() * 58,
        ry: 16 + Math.random() * 22,
        speedX: (i % 2 === 0 ? 1 : -1) * (8 + Math.random() * 14),
        phase: Math.random() * Math.PI * 2,
        bright: i % 3 === 0
      });
    }
  }

  function drawLavaFrame(time) {
    if (!lavaGfx || !sceneRef) return;
    const isDark = currentTheme === 'dark';
    const t = time * 0.001;

    lavaGfx.clear();

    const baseTop = isDark ? 0x9a2a0a : 0xd9480f;
    const baseMid = isDark ? 0xc2410c : 0xf97316;
    const baseBot = isDark ? 0x7c1d0a : 0xea580c;

    lavaGfx.fillStyle(baseTop, 1);
    lavaGfx.fillRect(0, 0, 720, 175);
    lavaGfx.fillStyle(baseMid, 1);
    lavaGfx.fillRect(0, 175, 720, 180);
    lavaGfx.fillStyle(baseBot, 1);
    lavaGfx.fillRect(0, 355, 720, 125);

    const heatPulse = 0.5 + 0.5 * Math.sin(t * 1.4);
    lavaGfx.fillStyle(isDark ? 0xf97316 : 0xfb923c, 0.45 + heatPulse * 0.14);
    lavaGfx.fillEllipse(ORIGIN_X, ORIGIN_Y + 6, 560, 300);
    lavaGfx.fillStyle(0xfacc15, (isDark ? 0.18 : 0.28) + heatPulse * 0.08);
    lavaGfx.fillEllipse(ORIGIN_X, ORIGIN_Y + 4, 340, 185);

    for (let i = 0; i < lavaBlobs.length; i++) {
      const b = lavaBlobs[i];
      const bx = ((b.x + t * b.speedX) % 860 + 860) % 860 - 70;
      const by = b.y + Math.sin(t * 0.9 + b.phase) * 7;
      const pulse = 0.85 + 0.2 * Math.sin(t * 1.8 + b.phase);
      const col = b.bright
        ? (isDark ? 0xfacc15 : 0xfef08a)
        : (isDark ? 0xea580c : 0xfb923c);
      const alpha = b.bright
        ? (isDark ? 0.24 : 0.34)
        : (isDark ? 0.32 : 0.38);
      lavaGfx.fillStyle(col, alpha);
      lavaGfx.fillEllipse(bx, by, b.rx * 2 * pulse, b.ry * 2 * pulse);
    }

    lavaGfx.lineStyle(18, isDark ? 0x2b0a04 : 0x7c2d12, 0.32);
    lavaGfx.strokeRect(0, 0, 720, 480);
  }

  function drawUnderPillar() {
    if (!underPillarGfx) return;
    underPillarGfx.clear();

    const colTopY = ORIGIN_Y;
    const colBotY = ORIGIN_Y + 108;
    const halfW = 36;

    underPillarGfx.fillStyle(0x27130d, 0.38);
    underPillarGfx.fillEllipse(ORIGIN_X, colBotY, halfW * 2.9, 24);

    underPillarGfx.fillStyle(0x3f3c42, 0.88);
    underPillarGfx.fillRect(ORIGIN_X - halfW, colTopY, halfW * 2, colBotY - colTopY);

    underPillarGfx.fillStyle(0x6b666e, 0.72);
    underPillarGfx.fillRect(ORIGIN_X - halfW + 10, colTopY, 22, colBotY - colTopY);

    underPillarGfx.fillStyle(0x8a858e, 0.45);
    underPillarGfx.fillRect(ORIGIN_X - halfW + 16, colTopY, 8, colBotY - colTopY);

    underPillarGfx.fillStyle(0x262228, 0.55);
    underPillarGfx.fillRect(ORIGIN_X + halfW - 14, colTopY, 14, colBotY - colTopY);

    underPillarGfx.fillStyle(0x2d282e, 0.55);
    underPillarGfx.fillRect(ORIGIN_X - halfW, colTopY + 54, halfW * 2, 7);

    underPillarGfx.fillStyle(0xf97316, 0.32);
    underPillarGfx.fillRect(ORIGIN_X - halfW, colBotY - 14, halfW * 2, 14);
  }

  // ===== 2) 12각형 아레나 텍스처 베이킹 =====
  function bakeArenaTexture(scene) {
    if (scene.textures.exists(ARENA_TEX_KEY)) {
      scene.textures.remove(ARENA_TEX_KEY);
    }

    const tex = scene.textures.createCanvas(ARENA_TEX_KEY, 720, 480);
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, 720, 480);

    const outerVerts = getDodecagonVerts(OUTER_R);
    const screenTop = outerVerts.map((v) => ({
      x: ORIGIN_X + v.x,
      y: ORIGIN_Y + v.y * SQUASH_Y
    }));

    // 용암 그림자
    ctx.save();
    ctx.translate(ORIGIN_X, ORIGIN_Y + WALL_H + 6);
    ctx.scale(1, SQUASH_Y);
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, OUTER_R + 7);
    ctx.fillStyle = 'rgba(28, 8, 4, 0.36)';
    ctx.fill();
    ctx.restore();

    // 2.5D 외곽 측면 철판 벽
    for (let i = 0; i < 12; i++) {
      const p1 = screenTop[i];
      const p2 = screenTop[(i + 1) % 12];
      if (p2.x >= p1.x) continue;

      const midX = (p1.x + p2.x) * 0.5;
      const nx = (midX - ORIGIN_X) / OUTER_R;
      const lum = Math.max(0.55, Math.min(1.05, 0.85 - nx * 0.25));
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineTo(p2.x, p2.y + WALL_H);
      ctx.lineTo(p1.x, p1.y + WALL_H);
      ctx.closePath();
      ctx.fillStyle = `rgb(${Math.round(78 * lum)},${Math.round(52 * lum)},${Math.round(48 * lum)})`;
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y + WALL_H - 6);
      ctx.lineTo(p2.x, p2.y + WALL_H - 6);
      ctx.lineTo(p2.x, p2.y + WALL_H);
      ctx.lineTo(p1.x, p1.y + WALL_H);
      ctx.closePath();
      ctx.fillStyle = 'rgba(249, 115, 22, 0.32)';
      ctx.fill();

      if (Math.min(p1.y, p2.y) > ORIGIN_Y + 115) {
        ctx.beginPath();
        ctx.moveTo(p1.x + 2, p1.y + WALL_H - 3);
        ctx.lineTo(p2.x - 2, p2.y + WALL_H - 3);
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.88)';
        ctx.lineWidth = 3.2;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x, p1.y + WALL_H);
      ctx.lineTo(p2.x, p2.y + WALL_H);
      ctx.lineTo(p2.x, p2.y);
      ctx.strokeStyle = '#1d1514';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // 상단 평면 좌표계
    ctx.save();
    ctx.translate(ORIGIN_X, ORIGIN_Y);
    ctx.scale(1, SQUASH_Y);

    // 벌집 철망
    ctx.save();
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, FRAME_IN_R + 2);
    ctx.clip();

    ctx.fillStyle = 'rgba(42, 22, 16, 0.94)';
    ctx.fillRect(-FRAME_IN_R - 4, -FRAME_IN_R - 4, (FRAME_IN_R + 4) * 2, (FRAME_IN_R + 4) * 2);

    ctx.globalCompositeOperation = 'destination-out';
    const stepX = 14.5;
    const stepY = stepX * (SQRT3 / 2);
    const holeR = 7.0;
    ctx.beginPath();
    let rowIdx = 0;
    for (let y = -FRAME_IN_R - 14; y <= FRAME_IN_R + 14; y += stepY) {
      const offsetX = (rowIdx % 2) * (stepX * 0.5);
      for (let x = -FRAME_IN_R - 14; x <= FRAME_IN_R + 14; x += stepX) {
        const cx = x + offsetX;
        if (cx * cx + y * y > (FRAME_IN_R + 12) * (FRAME_IN_R + 12)) continue;
        for (let k = 0; k < 6; k++) {
          const ang = Math.PI / 6 + (k * Math.PI) / 3;
          const px = cx + Math.cos(ang) * holeR;
          const py = y + Math.sin(ang) * holeR;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      }
      rowIdx++;
    }
    ctx.fillStyle = '#000000';
    ctx.fill();

    ctx.globalCompositeOperation = 'source-over';
    const rimShade = ctx.createRadialGradient(0, 0, FRAME_IN_R * 0.55, 0, 0, FRAME_IN_R);
    rimShade.addColorStop(0, 'rgba(0, 0, 0, 0)');
    rimShade.addColorStop(1, 'rgba(26, 10, 6, 0.34)');
    ctx.fillStyle = rimShade;
    ctx.fillRect(-FRAME_IN_R - 4, -FRAME_IN_R - 4, (FRAME_IN_R + 4) * 2, (FRAME_IN_R + 4) * 2);
    ctx.restore();

    // 외곽 회색 프레임 링
    ctx.save();
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, HAZARD_IN_R);
    traceDodecagon(ctx, 0, 0, FRAME_IN_R, true);
    const frameGrad = ctx.createLinearGradient(0, -HAZARD_IN_R, 0, HAZARD_IN_R);
    frameGrad.addColorStop(0, '#5a5050');
    frameGrad.addColorStop(0.5, '#7a6c6a');
    frameGrad.addColorStop(1, '#665857');
    ctx.fillStyle = frameGrad;
    ctx.fill('evenodd');

    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, FRAME_IN_R + 10);
    ctx.strokeStyle = 'rgba(255, 232, 210, 0.24)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(24, 18, 18, 0.65)';
    ctx.lineWidth = 2.2;
    for (let i = 0; i < 12; i++) {
      const ang = ((15 + i * 30) * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * FRAME_IN_R, Math.sin(ang) * FRAME_IN_R);
      ctx.lineTo(Math.cos(ang) * HAZARD_IN_R, Math.sin(ang) * HAZARD_IN_R);
      ctx.stroke();
    }

    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, FRAME_IN_R);
    ctx.strokeStyle = '#1d1615';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();

    // 노란/검은 사선 경고 빗금
    ctx.save();
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, OUTER_R);
    traceDodecagon(ctx, 0, 0, HAZARD_IN_R, true);
    ctx.clip('evenodd');

    ctx.fillStyle = '#eab308';
    ctx.fillRect(-OUTER_R - 10, -OUTER_R - 10, (OUTER_R + 10) * 2, (OUTER_R + 10) * 2);

    ctx.save();
    ctx.rotate(-Math.PI / 4);
    ctx.fillStyle = '#1f1b1a';
    for (let sx = -OUTER_R * 1.6; sx <= OUTER_R * 1.6; sx += 28) {
      ctx.fillRect(sx, -OUTER_R * 1.6, 14, OUTER_R * 3.2);
    }
    ctx.restore();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, OUTER_R - 2);
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = '#161110';
    ctx.lineWidth = 3;
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, OUTER_R);
    ctx.stroke();
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, HAZARD_IN_R);
    ctx.stroke();

    // 중간 12각 링
    ctx.save();
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, MID_RING_OUT_R);
    traceDodecagon(ctx, 0, 0, MID_RING_IN_R, true);
    ctx.fillStyle = 'rgba(20, 10, 6, 0.35)';
    ctx.save();
    ctx.translate(0, 6);
    ctx.fill('evenodd');
    ctx.restore();

    ctx.fillStyle = '#756b6a';
    ctx.fill('evenodd');

    ctx.strokeStyle = 'rgba(255, 240, 225, 0.25)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, (MID_RING_OUT_R + MID_RING_IN_R) * 0.5);
    ctx.stroke();

    ctx.strokeStyle = '#1f1817';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, MID_RING_OUT_R);
    ctx.stroke();
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, MID_RING_IN_R);
    ctx.stroke();
    ctx.restore();

    // 십자 철제 빔
    const beamLen = FRAME_IN_R * Math.cos(Math.PI / 12) + 4;
    [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2].forEach((ang) => {
      ctx.save();
      ctx.rotate(ang);

      ctx.fillStyle = 'rgba(18, 8, 4, 0.36)';
      ctx.fillRect(HUB_R - 6, -BEAM_HALF_W + 6, beamLen - (HUB_R - 6), BEAM_HALF_W * 2);

      const bg = ctx.createLinearGradient(0, -BEAM_HALF_W, 0, BEAM_HALF_W);
      bg.addColorStop(0, '#968b89');
      bg.addColorStop(0.5, '#786e6c');
      bg.addColorStop(1, '#58504f');
      ctx.fillStyle = bg;
      ctx.fillRect(HUB_R - 6, -BEAM_HALF_W, beamLen - (HUB_R - 6), BEAM_HALF_W * 2);

      ctx.strokeStyle = '#1e1716';
      ctx.lineWidth = 2.2;
      ctx.strokeRect(HUB_R - 6, -BEAM_HALF_W, beamLen - (HUB_R - 6), BEAM_HALF_W * 2);

      ctx.strokeStyle = 'rgba(255, 244, 232, 0.25)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(HUB_R - 2, -2);
      ctx.lineTo(beamLen - 4, -2);
      ctx.stroke();

      ctx.fillStyle = '#332d2d';
      [MID_RING_IN_R - 2, beamLen - 12].forEach((rx) => {
        ctx.beginPath();
        ctx.arc(rx, -4.5, 2.2, 0, Math.PI * 2);
        ctx.arc(rx, 4.5, 2.2, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    });

    // 붉은 원형 파이프 링
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 7, PIPE_R, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(24, 8, 4, 0.42)';
    ctx.lineWidth = 9;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, PIPE_R, 0, Math.PI * 2);
    ctx.strokeStyle = '#3b100e';
    ctx.lineWidth = 11;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, PIPE_R, 0, Math.PI * 2);
    ctx.strokeStyle = '#b43429';
    ctx.lineWidth = 7.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, -1.2, PIPE_R, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 165, 130, 0.45)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();

    // 중앙 원형 허브 캡
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 10, HUB_R, 0, Math.PI * 2);
    ctx.fillStyle = '#363033';
    ctx.fill();
    ctx.strokeStyle = '#181416';
    ctx.lineWidth = 2.6;
    ctx.stroke();

    const hubGrad = ctx.createLinearGradient(0, -HUB_R, 0, HUB_R);
    hubGrad.addColorStop(0, '#857d80');
    hubGrad.addColorStop(1, '#5e5659');
    ctx.beginPath();
    ctx.arc(0, 0, HUB_R, 0, Math.PI * 2);
    ctx.fillStyle = hubGrad;
    ctx.fill();
    ctx.strokeStyle = '#1a1516';
    ctx.lineWidth = 2.8;
    ctx.stroke();

    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4 + Math.PI / 8;
      ctx.beginPath();
      ctx.arc(Math.cos(ang) * (HUB_R * 0.83), Math.sin(ang) * (HUB_R * 0.83), 3.8, 0, Math.PI * 2);
      ctx.fillStyle = '#dc2626';
      ctx.fill();
      ctx.strokeStyle = '#450a0a';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(0, 0, HUB_R * 0.67, 0, Math.PI * 2);
    ctx.fillStyle = '#f97316';
    ctx.fill();
    ctx.strokeStyle = '#7c2d12';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, HUB_R * 0.56, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(254, 240, 138, 0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, HUB_R * 0.43, 0, Math.PI * 2);
    ctx.fillStyle = '#4c1d13';
    ctx.fill();
    ctx.strokeStyle = '#240b06';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
    tex.refresh();
    return tex;
  }

  // ===== 3) 외곽 불씨 & 파티클 =====
  function createEmbers(scene) {
    embers = [];
    for (let i = 0; i < 12; i++) {
      const onLeft = i % 2 === 0;
      const x = onLeft ? 8 + Math.random() * 58 : 654 + Math.random() * 58;
      const y = 30 + Math.random() * 430;
      const r = 1.6 + Math.random() * 2.1;
      const el = scene.add.circle(x, y, r, 0xfef08a, 0.55).setDepth(-1400);
      embers.push({
        el,
        baseX: x,
        y,
        speed: 18 + Math.random() * 26,
        drift: 6 + Math.random() * 10,
        phase: Math.random() * Math.PI * 2
      });
    }
  }

  function animateEmbers(time, dt) {
    const col = currentTheme === 'dark' ? 0xfb923c : 0xfef9c3;
    embers.forEach((e) => {
      e.y -= e.speed * dt;
      if (e.y < -12) e.y = 492;
      e.el.setPosition(e.baseX + Math.sin(time * 0.002 + e.phase) * e.drift, e.y);
      e.el.setFillStyle(col, 0.28 + 0.36 * (0.5 + 0.5 * Math.sin(time * 0.0045 + e.phase)));
    });
  }

  function spawnExplosionFx(scene, wx, wy, radius, isPlayerKill = false) {
    if (!scene) return;
    const p = worldToScreen(wx, wy, 0);

    // 그을음 자국 기록
    scorchMarks.push({ wx, wy, r: radius * 0.92, age: 0, maxAge: 1.65 });
    if (scorchMarks.length > MAX_SCORCH_MARKS) scorchMarks.shift();

    // 착탄 파동 링
    const ring = scene.add.graphics().setPosition(p.x, p.y).setDepth(1180);
    ring.fillStyle(isPlayerKill ? 0xef4444 : 0xfef08a, isPlayerKill ? 0.55 : 0.48);
    ring.fillEllipse(0, 0, radius * 2.0, radius * 2.0 * SQUASH_Y);
    ring.lineStyle(4, 0xf97316, 0.95);
    ring.strokeEllipse(0, 0, radius * 2.05, radius * 2.05 * SQUASH_Y);
    ring.setScale(0.28);
    shockwaves.push(ring);

    scene.tweens.add({
      targets: ring,
      scaleX: isPlayerKill ? 1.35 : 1.15,
      scaleY: isPlayerKill ? 1.35 : 1.15,
      alpha: 0,
      duration: isPlayerKill ? 420 : 300,
      ease: 'Cubic.easeOut',
      onComplete: () => {
        shockwaves = shockwaves.filter((item) => item !== ring);
        if (ring && ring.scene) ring.destroy();
      }
    });

    // 용암 불꽃 파편
    const count = isPlayerKill ? 18 : 8;
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = (isPlayerKill ? 90 : 65) + Math.random() * 125;
      const size = (isPlayerKill ? 3.5 : 2.8) + Math.random() * 3.0;
      const col = i % 3 === 0 ? 0xfef08a : (i % 2 === 0 ? 0xf97316 : 0xdc2626);
      const dot = scene.add.circle(p.x, p.y - 4, size, col, 1).setDepth(1220);
      particles.push({
        el: dot,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd * SQUASH_Y - (85 + Math.random() * 110),
        life: 0.36 + Math.random() * 0.3,
        age: 0,
        gravity: 420
      });
    }

    // 검은 연기 구름
    const smokeCount = isPlayerKill ? 5 : 2;
    for (let i = 0; i < smokeCount; i++) {
      const puff = scene.add.circle(
        p.x + (Math.random() - 0.5) * radius * 0.65,
        p.y - 4 + (Math.random() - 0.5) * radius * 0.25,
        9 + Math.random() * 8,
        0x292524,
        0.55
      ).setDepth(1210);
      particles.push({
        el: puff,
        vx: (Math.random() - 0.5) * 28,
        vy: -36 - Math.random() * 34,
        life: 0.45 + Math.random() * 0.25,
        age: 0,
        gravity: -18
      });
    }

    if (scene.cameras && scene.cameras.main) {
      const now = performance.now();
      if (isPlayerKill) {
        lastShakeMs = now;
        scene.cameras.main.shake(200, 0.011);
      } else if (now - lastShakeMs >= 160) {
        lastShakeMs = now;
        scene.cameras.main.shake(80, Math.min(0.0045, 0.0018 + radius * 0.00003));
      }
    }
  }

  function spawnConfettiBurst(scene) {
    if (!scene) return;
    const colors = [0xfacc15, 0x22c55e, 0x3b82f6, 0xf97316, 0xf43f5e, 0x22d3ee, 0xffffff];
    for (let i = 0; i < 38; i++) {
      const x = 360 + (Math.random() - 0.5) * 200;
      const y = 210 + (Math.random() - 0.5) * 40;
      const rect = scene.add.rectangle(x, y, 7, 7, colors[i % colors.length], 1).setDepth(2100);
      particles.push({
        el: rect,
        vx: (Math.random() - 0.5) * 290,
        vy: -180 - Math.random() * 140,
        life: 1.45 + Math.random() * 0.7,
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

  // ===== 4) 운석 생성 · 렌더링 (사진 스타일 그림자 + 낙하 바위 + 그을음) =====
  function getDifficultyParams(elapsedMs) {
    if (elapsedMs < 8000) {
      const k = elapsedMs / 8000;
      return {
        spawnIntervalMs: Math.round(620 - k * 160),
        telegraphMs: Math.round(1300 - k * 120),
        minR: 44,
        maxR: 58,
        targetChance: 0.32,
        doubleChance: 0.35 + k * 0.25,
        tripleChance: 0
      };
    }
    if (elapsedMs < 17000) {
      const k = (elapsedMs - 8000) / 9000;
      return {
        spawnIntervalMs: Math.round(420 - k * 120),
        telegraphMs: Math.round(1180 - k * 120),
        minR: 48,
        maxR: 68,
        targetChance: 0.42,
        doubleChance: 0.50,
        tripleChance: 0.15 + k * 0.15
      };
    }
    const k = Math.min(1, (elapsedMs - 17000) / 8000);
    return {
      spawnIntervalMs: Math.round(285 - k * 75),
      telegraphMs: Math.round(1120 - k * 130),
      minR: 52,
      maxR: 74,
      targetChance: 0.50,
      doubleChance: 0.45,
      tripleChance: 0.28 + k * 0.22
    };
  }

  const LOCAL_DENSITY_R = 145;     // 플레이어 주변 과밀 판정 반경
  const MAX_NEAR_PLAYER = 2;       // 반경 145px 안에 동시 허용되는 최대 그림자 수
  const TARGET_COOLDOWN_MS = 1000; // 저격 최소 쿨타임 (1.0초)

  function countActiveNear(wx, wy, rangePx) {
    let count = 0;
    for (let i = 0; i < meteors.length; i++) {
      const m = meteors[i];
      if (!m) continue;
      if (Math.hypot(m.wx - wx, m.wy - wy) <= rangePx) count++;
    }
    return count;
  }

  function violatesPlayerDensity(wx, wy, alive) {
    for (let i = 0; i < alive.length; i++) {
      const p = alive[i];
      if (
        Math.hypot(wx - p.wx, wy - p.wy) <= LOCAL_DENSITY_R &&
        countActiveNear(p.wx, p.wy, LOCAL_DENSITY_R) >= MAX_NEAR_PLAYER
      ) {
        return true;
      }
    }
    return false;
  }

  function overlapsActiveMeteor(wx, wy, radius) {
    for (let i = 0; i < meteors.length; i++) {
      const m = meteors[i];
      if (!m) continue;
      const minGap = (m.r + radius) * 0.55;
      if (Math.hypot(m.wx - wx, m.wy - wy) < minGap) return true;
    }
    return false;
  }

  function pickMeteorPosition(radius, allowTarget = true) {
    const alive = getAliveEntries();
    const diff = getDifficultyParams(surviveElapsedMs);
    const maxDist = WALK_R - radius * 0.25;

    // 1) 저격 가능 여부 확인 (쿨타임 경과 + 주변 2개 미만 + 솔로 과잉 저격 보정)
    const canTargetByTime = surviveElapsedMs - lastTargetAtMs >= TARGET_COOLDOWN_MS;
    const effectiveTargetChance = alive.length === 1
      ? Math.min(diff.targetChance, 0.16)
      : diff.targetChance;

    if (allowTarget && canTargetByTime && alive.length > 0 && Math.random() < effectiveTargetChance) {
      const candidates = alive.filter(
        (p) => countActiveNear(p.wx, p.wy, LOCAL_DENSITY_R) < MAX_NEAR_PLAYER
      );
      if (candidates.length > 0) {
        const target = candidates[Math.floor(Math.random() * candidates.length)];
        for (let attempt = 0; attempt < 6; attempt++) {
          const jitterR = 32 + Math.random() * 64;
          const ang = Math.random() * Math.PI * 2;
          const clamped = clampToDodecagon(
            target.wx + Math.cos(ang) * jitterR,
            target.wy + Math.sin(ang) * jitterR,
            maxDist
          );
          if (
            !violatesPlayerDensity(clamped.wx, clamped.wy, alive) &&
            !overlapsActiveMeteor(clamped.wx, clamped.wy, radius)
          ) {
            return { wx: clamped.wx, wy: clamped.wy, targeted: true };
          }
        }
      }
    }

    // 2) 일반 랜덤 낙하 (이미 2개 이상 깔린 플레이어 주변 회피)
    let fallback = null;
    for (let attempt = 0; attempt < 14; attempt++) {
      const rr = Math.sqrt(Math.random()) * maxDist;
      const ang = Math.random() * Math.PI * 2;
      const clamped = clampToDodecagon(
        Math.cos(ang) * rr,
        Math.sin(ang) * rr,
        maxDist
      );
      if (violatesPlayerDensity(clamped.wx, clamped.wy, alive)) continue;
      if (!overlapsActiveMeteor(clamped.wx, clamped.wy, radius)) {
        return { wx: clamped.wx, wy: clamped.wy, targeted: false };
      }
      if (!fallback) fallback = { wx: clamped.wx, wy: clamped.wy, targeted: false };
    }

    return fallback;
  }
  function spawnMeteorEntity(data) {
    const seed = typeof data.seed === 'number' ? data.seed : Math.random() * 1000;
    const verts = [];
    const vertCount = 9;
    for (let i = 0; i < vertCount; i++) {
      const a = (i * Math.PI * 2) / vertCount;
      const noise = 0.8 + 0.32 * Math.abs(Math.sin(seed + i * 2.31));
      verts.push({ ang: a, k: noise });
    }
    meteors.push({
      id: data.id || meteorSeq++,
      wx: data.wx,
      wy: data.wy,
      r: data.r,
      elapsedMs: 0,
      durationMs: data.durationMs || 1200,
      fallMs: Math.min(data.fallMs || METEOR_FALL_MS, (data.durationMs || 1200) * 0.65),
      rot: seed % (Math.PI * 2),
      rotSpeed: (seed % 2 > 1 ? 1 : -1) * (4.5 + (seed % 3.5)),
      verts,
      whistled: false
    });
  }

  function authoritySpawnOne(allowTarget = true) {
    const remainMs = SURVIVE_DURATION_MS - surviveElapsedMs;
    const diff = getDifficultyParams(surviveElapsedMs);

    // 예고 시간을 억지로 깎지 않고, 시간이 모자라면 깔끔하게 소환 중단
    const dur = Math.round(
      Math.max(1050, diff.telegraphMs + (Math.random() - 0.5) * 160)
    );
    if (remainMs < dur + 140) return;

    const r = Math.round(diff.minR + Math.random() * (diff.maxR - diff.minR));
    const picked = pickMeteorPosition(r, allowTarget);
    if (!picked) return;

    if (picked.targeted) {
      lastTargetAtMs = surviveElapsedMs;
    }

    const payload = {
      id: meteorSeq++,
      wx: Math.round(picked.wx * 10) / 10,
      wy: Math.round(picked.wy * 10) / 10,
      r,
      durationMs: dur,
      fallMs: METEOR_FALL_MS,
      seed: Math.round(Math.random() * 10000) / 10
    };

    recentSpawns.push({ wx: payload.wx, wy: payload.wy, r: payload.r, atMs: surviveElapsedMs });
    spawnMeteorEntity(payload);

    if (context && !context.isSoloMode && context.isHost && typeof context.sendGameEvent === 'function') {
      context.sendGameEvent({ event: 'spawnMeteor', ...payload });
    }
  }

  function updateMeteors(dt, dtMs) {
    // 오래된 스폰 기록 정리
    for (let i = recentSpawns.length - 1; i >= 0; i--) {
      if (surviveElapsedMs - recentSpawns[i].atMs > 450) {
        recentSpawns.splice(i, 1);
      }
    }

    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      if (!m) {
        meteors.splice(i, 1);
        continue;
      }

      m.elapsedMs += dtMs;
      m.rot += m.rotSpeed * dt;

      const remainMs = m.durationMs - m.elapsedMs;
      if (remainMs <= m.fallMs && !m.whistled) {
        m.whistled = true;
        playSfx('whistle');
      }

      if (m.elapsedMs >= m.durationMs) {
        meteors.splice(i, 1);
        onMeteorImpact(m);
      }
    }
  }

  function onMeteorImpact(m) {
    let hitMe = false;
    if (subPhase === 'PLAYING' && !mySpectating && myAlive) {
      const dist = Math.hypot(myWx - m.wx, myWy - m.wy);
      if (dist <= m.r * METEOR_HIT_RATIO) {
        hitMe = true;
      }
    }

    spawnExplosionFx(sceneRef, m.wx, m.wy, m.r, hitMe);
    playSfx('impact');

    if (hitMe) {
      handleLocalElimination();
    }
  }

  function drawScorchMarks(dt) {
    if (!scorchGfx) return;
    scorchGfx.clear();

    for (let i = scorchMarks.length - 1; i >= 0; i--) {
      const s = scorchMarks[i];
      s.age += dt;
      if (s.age >= s.maxAge) {
        scorchMarks.splice(i, 1);
        continue;
      }
      const p = worldToScreen(s.wx, s.wy, 0);
      const u = s.age / s.maxAge;
      const fade = 1 - u;

      scorchGfx.fillStyle(0x140b08, 0.42 * fade);
      scorchGfx.fillEllipse(p.x, p.y, s.r * 2, s.r * 2 * SQUASH_Y);

      if (u < 0.45) {
        const hot = 1 - u / 0.45;
        scorchGfx.fillStyle(0xf97316, 0.35 * hot);
        scorchGfx.fillEllipse(p.x, p.y, s.r * 1.1, s.r * 1.1 * SQUASH_Y);
      }
    }
  }

  function drawMeteorShadowsAndBodies() {
    if (!shadowGfx || !meteorGfx) return;
    shadowGfx.clear();
    meteorGfx.clear();

    meteors.forEach((m) => {
      const u = Math.min(1, Math.max(0, m.elapsedMs / m.durationMs));
      const p = worldToScreen(m.wx, m.wy, 0);

      // 사진 스타일 평면 반투명 검은 그림자 (초반 55% 동안 최종 크기 도달, 이후 진해지며 임박 예고)
      const sizeEase = u < 0.55 ? (0.48 + (u / 0.55) * 0.52) : 1.0;
      const r = m.r * sizeEase;
      const fillAlpha = 0.16 + 0.40 * Math.pow(u, 1.1);
      const strokeAlpha = Math.min(0.84, fillAlpha + 0.22);

      shadowGfx.fillStyle(0x0f090d, fillAlpha);
      shadowGfx.fillEllipse(p.x, p.y, r * 2, r * 2 * SQUASH_Y);

      // 낙하 임박 시 그림자 안쪽이 더 짙어지는 자연스러운 본영(umbra)
      if (u > 0.55) {
        const k = (u - 0.55) / 0.45;
        shadowGfx.fillStyle(0x050204, 0.26 * k);
        shadowGfx.fillEllipse(p.x, p.y, r * 1.32, r * 1.32 * SQUASH_Y);
      }

      shadowGfx.lineStyle(2, 0x070406, strokeAlpha);
      shadowGfx.strokeEllipse(p.x, p.y, r * 2, r * 2 * SQUASH_Y);

      // 낙하 구간: 불타는 운석 본체와 꼬리
      const remainMs = m.durationMs - m.elapsedMs;
      if (remainMs <= m.fallMs) {
        const fallU = Math.min(1, Math.max(0, 1 - remainMs / m.fallMs));
        const accel = Math.pow(fallU, 1.35);
        const mx = p.x + 175 * (1 - accel);
        const my = p.y - 340 * (1 - accel);
        const rockR = Math.max(14, m.r * 0.56);

        // 화염 꼬리 (사선 상단 방향)
        const dirLen = Math.hypot(175, -340);
        const tx = (175 / dirLen);
        const ty = (-340 / dirLen);
        const nx = -ty;
        const ny = tx;
        const tailLen = rockR * (3.2 + fallU * 1.4);

        const outerTail = [
          { x: mx + nx * rockR * 0.9, y: my + ny * rockR * 0.9 },
          { x: mx + tx * tailLen, y: my + ty * tailLen },
          { x: mx - nx * rockR * 0.9, y: my - ny * rockR * 0.9 }
        ];
        meteorGfx.fillStyle(0xef4444, 0.72);
        meteorGfx.fillPoints(outerTail, true);

        const midTail = [
          { x: mx + nx * rockR * 0.58, y: my + ny * rockR * 0.58 },
          { x: mx + tx * tailLen * 0.72, y: my + ty * tailLen * 0.72 },
          { x: mx - nx * rockR * 0.58, y: my - ny * rockR * 0.58 }
        ];
        meteorGfx.fillStyle(0xf97316, 0.86);
        meteorGfx.fillPoints(midTail, true);

        const coreTail = [
          { x: mx + nx * rockR * 0.28, y: my + ny * rockR * 0.28 },
          { x: mx + tx * tailLen * 0.44, y: my + ty * tailLen * 0.44 },
          { x: mx - nx * rockR * 0.28, y: my - ny * rockR * 0.28 }
        ];
        meteorGfx.fillStyle(0xfef08a, 0.95);
        meteorGfx.fillPoints(coreTail, true);

        // 화염 아우라
        meteorGfx.fillStyle(0xf97316, 0.42);
        meteorGfx.fillCircle(mx, my, rockR * 1.38);

        // 울퉁불퉁한 화산암 운석 다각형
        const pts = m.verts.map((v) => ({
          x: mx + Math.cos(v.ang + m.rot) * rockR * v.k,
          y: my + Math.sin(v.ang + m.rot) * rockR * v.k
        }));
        meteorGfx.fillStyle(0x3f1d14, 1);
        meteorGfx.fillPoints(pts, true);

        // 마그마 균열 포인트 & 테두리
        meteorGfx.fillStyle(0xf97316, 0.95);
        meteorGfx.fillCircle(mx - rockR * 0.2, my + rockR * 0.16, rockR * 0.34);
        meteorGfx.fillStyle(0xfef08a, 0.95);
        meteorGfx.fillCircle(mx - rockR * 0.26, my + rockR * 0.22, rockR * 0.16);

        meteorGfx.lineStyle(2.4, 0xfb923c, 1);
        meteorGfx.strokePoints(pts, true);
      }
    });
  }

  // ===== 5) 상단 생존 타이머 배너 & 음소거 버튼 & 결과 오버레이 =====
  function createBannerAndControls(scene) {
    bannerGfx = scene.add.graphics().setDepth(1500);

    bannerTopText = scene.add.text(360, 23, '', {
      fontSize: '12px',
      fontFamily: 'Malgun Gothic, sans-serif',
      fontStyle: 'bold',
      color: '#fde047'
    }).setOrigin(0.5).setDepth(1510);

    bannerMainText = scene.add.text(360, 44, '', {
      fontSize: '21px',
      fontFamily: 'Malgun Gothic, sans-serif',
      fontStyle: 'bold',
      color: '#f8fafc'
    }).setOrigin(0.5).setDepth(1510);

    bannerSubText = scene.add.text(360, 65, '', {
      fontSize: '11.5px',
      fontFamily: 'Malgun Gothic, sans-serif',
      color: '#cbd5e1'
    }).setOrigin(0.5).setDepth(1510);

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

    const bx = 222;
    const by = 10;
    const bw = 276;
    const bh = 74;

    const remainMs = Math.max(0, SURVIVE_DURATION_MS - surviveElapsedMs);
    const remainSec = remainMs / 1000;
    const isUrgent = subPhase === 'PLAYING' && remainSec <= 5.0;
    const borderCol = subPhase === 'MATCH_OVER'
      ? (matchResult && matchResult.isWin ? 0x22c55e : 0xf97316)
      : (isUrgent ? 0xef4444 : 0xf97316);

    bannerGfx.fillStyle(0x0f172a, 0.86);
    bannerGfx.fillRoundedRect(bx, by, bw, bh, 12);
    bannerGfx.lineStyle(3, borderCol, 0.96);
    bannerGfx.strokeRoundedRect(bx, by, bw, bh, 12);

    // 진행 바
    const barX = bx + 16;
    const barY = by + bh - 10;
    const barW = bw - 32;
    const ratio = subPhase === 'READY'
      ? Math.max(0, Math.min(1, 1 - subElapsedMs / READY_DURATION_MS))
      : (subPhase === 'PLAYING' ? Math.max(0, Math.min(1, remainMs / SURVIVE_DURATION_MS)) : 0);

    bannerGfx.fillStyle(0x334155, 0.9);
    bannerGfx.fillRoundedRect(barX, barY, barW, 5, 3);
    if (ratio > 0) {
      bannerGfx.fillStyle(subPhase === 'READY' ? 0xfacc15 : (isUrgent ? 0xef4444 : 0xf97316), 1);
      bannerGfx.fillRoundedRect(barX, barY, barW * ratio, 5, 3);
    }

    if (context && context.isSoloMode) {
      bannerTopText.setText(`혼자 플레이  ·  최고 ${bestTimeSec.toFixed(1)}초`);
    } else {
      const aliveCount = getAliveEntries().length;
      bannerTopText.setText(`METEOR DODGE  ·  생존 ${aliveCount}/${startedWithCount}`);
    }

    if (subPhase === 'READY') {
      bannerMainText.setText('준비하세요!').setColor('#fef08a');
      bannerSubText.setText('검은 그림자를 피해 끝까지 버티세요!');
    } else if (subPhase === 'PLAYING') {
      bannerMainText
        .setText(`${remainSec.toFixed(1)}초`)
        .setColor(isUrgent ? '#fb7185' : '#f8fafc');
      if (mySpectating) {
        bannerSubText.setText('관전 중 (다음 라운드 참가)');
      } else if (!myAlive) {
        bannerSubText.setText('탈락! 남은 친구들 관전 중...');
      } else {
        bannerSubText.setText('그림자 밖으로 이동! (맞으면 즉시 탈락)');
      }
    } else if (subPhase === 'MATCH_OVER' && matchResult) {
      const view = buildPersonalResult(matchResult);
      bannerMainText
        .setText(view.title)
        .setColor(view.isWin ? '#4ade80' : (view.isDraw ? '#fde047' : '#f87171'));
      bannerSubText.setText(view.sub);
    }
  }

  function createOverlay(scene) {
    overlayGfx = scene.add.graphics().setDepth(2000).setVisible(false);

    overlayTitleText = scene.add.text(360, 206, '', {
      fontSize: '29px',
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

  function showMatchOverlay(view) {
    if (!overlayGfx) return;
    overlayGfx.clear();
    overlayGfx.fillStyle(0x0f172a, 0.72);
    overlayGfx.fillRect(0, 0, 720, 480);
    overlayGfx.fillStyle(0x1e293b, 0.94);
    overlayGfx.fillRoundedRect(160, 162, 400, 192, 16);
    overlayGfx.lineStyle(3, view.isWin ? 0x22c55e : (view.isDraw ? 0xfacc15 : 0xef4444), 1);
    overlayGfx.strokeRoundedRect(160, 162, 400, 192, 16);
    overlayGfx.setVisible(true);

    overlayTitleText.setText(view.title).setVisible(true);
    overlaySubText.setText(view.sub).setVisible(true);

    if (context && context.isSoloMode) {
      const clearMsg = clearCount > 0 ? ` · 생존 성공 ${clearCount}회` : '';
      overlayBestText.setText(`최고 기록: ${bestTimeSec.toFixed(1)}초${clearMsg}`).setVisible(true);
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

  // ===== 6) 아바타 & 네트워크 동기화 =====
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
    avatar.shadow.setScale(1, 1);
    avatar.shadow.setAlpha(currentTheme === 'dark' ? 0.34 : 0.26);
    avatar.dir = null;
    avatar.walkPhase = 0;
    avatar.walkBlend = 0;
    avatar.turnPop = 0;
    if (context && typeof context.setAvatarDirection === 'function') {
      context.setAvatarDirection(avatar, 'down', false);
    }
  }

  function syncAvatarTransform(avatar, wx, wy, wz) {
    if (!avatar) return;
    const scr = worldToScreen(wx, wy, 0);
    avatar.container.setPosition(scr.x, scr.y - 33);
    avatar.container.setDepth(wy);

    const liftRatio = Math.min(1, Math.max(0, wz) / 110);
    const sc = Math.max(0.4, 1 - liftRatio * 0.55);
    avatar.shadow.setVisible(true);
    avatar.shadow.setScale(sc, sc);
    avatar.shadow.setAlpha((currentTheme === 'dark' ? 0.34 : 0.26) * (1 - liftRatio * 0.6));
  }

  function sendMyPosition(movingFlag) {
    if (!context || context.isSoloMode || !context.isPeerConnected() || typeof context.sendMove !== 'function') return;
    if (mySpectating) return;
    lastSentDir = myDir;
    lastSentMoving = !!movingFlag;
    lastSentAir = !myOnGround;
    lastSentAlive = myAlive;
    context.sendMove({
      wx: Math.round(myWx * 10) / 10,
      wy: Math.round(myWy * 10) / 10,
      wz: Math.round(myWz * 10) / 10,
      dir: myDir,
      moving: lastSentMoving,
      alive: myAlive,
      spectating: mySpectating
    });
  }

  function sendMatchState(targetId = null) {
    if (!context || context.isSoloMode || !context.isHost || typeof context.sendGameEvent !== 'function') return;
    context.sendGameEvent({
      event: 'stateSync',
      targetId,
      subPhase,
      subElapsedMs: Math.round(subElapsedMs),
      surviveElapsedMs: Math.round(surviveElapsedMs),
      startedWithCount,
      aliveIds: getAliveEntries().map((e) => e.id),
      spectatorIds: getSpectatorIds(),
      matchResult
    });
  }

  function resetLocalPlayer() {
    const sp = getSpawnForSlot(context ? context.mySlot : 1);
    myWx = sp.wx;
    myWy = sp.wy;
    myWz = 0;
    myVz = 0;
    myDir = 'down';
    myOnGround = true;
    jumpBufferTimer = 0;
    myAlive = true;
    mySpectating = false;
    myElimSent = false;
    mySurvivedSec = 0;
    if (context && context.myAvatar) {
      resetAvatarVisual(context.myAvatar);
      syncAvatarTransform(context.myAvatar, myWx, myWy, 0);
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
        alive: !markAsSpectator,
        spectating: markAsSpectator,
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
      if (r.spectating || !r.alive) {
        av.container.setVisible(false);
      } else {
        resetAvatarVisual(av);
        syncAvatarTransform(av, r.wx, r.wy, 0);
      }
    }
    return r;
  }

  // ===== 7) 승패 / 탈락 판정 =====
  function buildPersonalResult(raw) {
    if (!context || context.isSoloMode) return raw;
    if (raw.isDraw) return { ...raw, isWin: false };
    const winnerIds = Array.isArray(raw.winnerIds) ? raw.winnerIds : [];
    const isWin = winnerIds.includes(getMyId());
    return {
      ...raw,
      isWin,
      title: isWin ? '🏆 생존 성공!' : '💀 탈락...',
      sub: raw.summary
    };
  }

  function finishMatchWith(result) {
    if (subPhase === 'MATCH_OVER') return;
    matchResult = result;
    subPhase = 'MATCH_OVER';
    subElapsedMs = 0;
    matchOverDelayMs = MATCH_OVER_DELAY_MS;
    pendingAllDeadTimer = 0;
    meteors = []; // 시간 종료 후 남은 낙하 운석 정리

    const view = buildPersonalResult(result);
    showMatchOverlay(view);
    if (view.isWin) {
      playSfx('win');
      spawnConfettiBurst(sceneRef);
    } else if (!view.isDraw) {
      playSfx('lose');
    }

    sendMatchState();
  }

  function evaluateTimeUp() {
    const alive = getAliveEntries();
    if (context && context.isSoloMode) {
      if (myAlive) {
        const survived = SURVIVE_DURATION_MS / 1000;
        if (survived > bestTimeSec) bestTimeSec = survived;
        clearCount += 1;
        saveRecords();
        finishMatchWith({
          title: '🏆 25초 생존 성공!',
          sub: '운석 비 속에서 끝까지 살아남았습니다!',
          summary: '25초 생존 성공!',
          isWin: true,
          isDraw: false,
          winnerIds: [getMyId()]
        });
      }
      return;
    }

    if (alive.length === 0) {
      finishMatchWith({
        title: '💀 전원 탈락!',
        sub: '마지막까지 살아남은 플레이어가 없습니다.',
        summary: '전원 탈락!',
        isDraw: true,
        winnerIds: []
      });
    } else {
      const names = alive.map((a) => a.label);
      const summary = names.length === 1
        ? `생존 우승: ${names[0]}!`
        : `공동 생존: ${names.join(', ')}`;
      finishMatchWith({
        title: names.length === 1 ? `🏆 생존 우승: ${names[0]}!` : `🏆 공동 생존 (${names.length}명)!`,
        sub: summary,
        summary,
        isDraw: false,
        winnerIds: alive.map((a) => a.id)
      });
    }
  }

  function handleLocalElimination() {
    if (!myAlive || mySpectating || subPhase !== 'PLAYING') return;
    myAlive = false;
    mySurvivedSec = Math.min(SURVIVE_DURATION_MS / 1000, surviveElapsedMs / 1000);
    if (context && context.myAvatar) {
      context.myAvatar.container.setVisible(false);
    }
    playSfx('die');

    if (context && context.isSoloMode) {
      if (mySurvivedSec > bestTimeSec) {
        bestTimeSec = mySurvivedSec;
        saveRecords();
      }
      finishMatchWith({
        title: '💀 운석에 맞았습니다!',
        sub: `생존 시간: ${mySurvivedSec.toFixed(1)}초 / 25.0초`,
        summary: `${mySurvivedSec.toFixed(1)}초 생존`,
        isWin: false,
        isDraw: false,
        winnerIds: []
      });
      return;
    }

    recordElimination(getMyId(), getMyLabel());
    sendMyPosition(false);

    if (!myElimSent && context && typeof context.sendGameEvent === 'function') {
      myElimSent = true;
      context.sendGameEvent({
        event: 'playerEliminated',
        id: getMyId(),
        label: getMyLabel(),
        survivedSec: Math.round(mySurvivedSec * 10) / 10
      });
    }

    if (context && context.isHost && getAliveEntries().length === 0) {
      pendingAllDeadTimer = 0.35;
    }
  }

  function restartSoloGame() {
    hideMatchOverlay();
    subPhase = 'READY';
    subElapsedMs = 0;
    surviveElapsedMs = 0;
    spawnCooldownMs = 0;
    lastCountdownSec = 6;
    lastTargetAtMs = -Infinity;
    pendingAllDeadTimer = 0;
    finishSent = false;
    matchResult = null;
    meteors = [];
    scorchMarks = [];
    recentSpawns = [];
    eliminatedList = [];
    resetLocalPlayer();
    renderBanner();
  }

  // ===== 8) 외부 생명주기 API =====
  function init(scene, ctx) {
    sceneRef = scene;
    context = ctx;
    currentTheme = ctx.theme === 'dark' ? 'dark' : 'light';
    loadRecords();

    if (initialSyncTimer) {
      clearTimeout(initialSyncTimer);
      initialSyncTimer = null;
    }

    subPhase = 'READY';
    subElapsedMs = 0;
    surviveElapsedMs = 0;
    spawnCooldownMs = 0;
    meteorSeq = 1;
    lastCountdownSec = 6;
    matchOverDelayMs = 0;
    pendingAllDeadTimer = 0;
    finishSent = false;
    matchResult = null;

    meteors = [];
    scorchMarks = [];
    recentSpawns = [];
    particles = [];
    shockwaves = [];
    eliminatedList = [];
    remotes.clear();

    lastSendTime = -Infinity;
    lastSentDir = 'down';
    lastSentMoving = false;
    lastSentAir = false;
    lastSentAlive = true;
    lastHudText = null;
    lastImpactSfxMs = -Infinity;
    lastWhistleSfxMs = -Infinity;

    initLavaData();
    lavaGfx = scene.add.graphics().setDepth(-5000);
    underPillarGfx = scene.add.graphics().setDepth(-4000);
    bakeArenaTexture(scene);
    arenaImage = scene.add.image(360, 240, ARENA_TEX_KEY).setDepth(-2000);
    scorchGfx = scene.add.graphics().setDepth(-1650);
    shadowGfx = scene.add.graphics().setDepth(-1500);
    meteorGfx = scene.add.graphics().setDepth(1100);
    createEmbers(scene);
    createBannerAndControls(scene);
    createOverlay(scene);

    drawLavaFrame(0);
    drawUnderPillar();

    if (!ctx.isSoloMode && ctx.getRemotePlayers) {
      ctx.getRemotePlayers().forEach((p) => registerRemotePlayer(p, false));
    }
    startedWithCount = ctx.isSoloMode ? 1 : 1 + remotes.size;

    resetLocalPlayer();
    renderBanner();
    updateHud('');

    if (!ctx.isSoloMode && ctx.isHost) {
      initialSyncTimer = setTimeout(() => {
        initialSyncTimer = null;
        if (context && context.isHost && !context.isSoloMode && subPhase !== 'MATCH_OVER') {
          sendMatchState();
        }
      }, 380);
    }
  }

  function update(scene, time, dt, input) {
    if (!context || !context.myAvatar) return;
    const dtMs = dt * 1000;

    drawLavaFrame(time);
    animateEmbers(time, dt);
    drawScorchMarks(dt);
    updateParticles(dt);

    if (context.isSoloMode && subPhase === 'MATCH_OVER' && input.restartPressed) {
      restartSoloGame();
      return;
    }

    if (subPhase === 'MATCH_OVER') {
      if (!context.isSoloMode && context.isHost && !finishSent) {
        matchOverDelayMs -= dtMs;
        if (matchOverDelayMs <= 0 && typeof context.finishMatch === 'function') {
          finishSent = true;
          context.finishMatch({
            summary: matchResult ? matchResult.summary : '게임 종료'
          });
        }
      }
      drawMeteorShadowsAndBodies();
      renderBanner();
      return;
    }

    if (input.phase === 'RESULT') {
      drawMeteorShadowsAndBodies();
      renderBanner();
      return;
    }

    // 1) 진행 단계 & 운석 스폰 (방장 / 솔로)
    if (subPhase === 'READY') {
      subElapsedMs += dtMs;
      if (isAuthority() && subElapsedMs >= READY_DURATION_MS) {
        subPhase = 'PLAYING';
        subElapsedMs = 0;
        surviveElapsedMs = 0;
        spawnCooldownMs = 150;
        playSfx('start');
        sendMatchState();
      }
    } else if (subPhase === 'PLAYING') {
      surviveElapsedMs = Math.min(SURVIVE_DURATION_MS, surviveElapsedMs + dtMs);
      const remainMs = SURVIVE_DURATION_MS - surviveElapsedMs;

      // 막판 5초 카운트다운 효과음
      if (remainMs > 0 && remainMs <= 5000) {
        const sec = Math.ceil(remainMs / 1000);
        if (sec < lastCountdownSec) {
          lastCountdownSec = sec;
          playSfx('tick');
        }
      }

      // 전원 탈락 지연 판정
      if (pendingAllDeadTimer > 0) {
        pendingAllDeadTimer -= dt;
        if (pendingAllDeadTimer <= 0 && isAuthority() && getAliveEntries().length === 0) {
          const names = eliminatedList.map((e) => e.label);
          finishMatchWith({
            title: '💀 전원 탈락!',
            sub: '모두 운석에 맞아 탈락했습니다.',
            summary: names.length >= 2 ? `전원 탈락! (${names.join(', ')})` : '전원 탈락!',
            isDraw: true,
            winnerIds: []
          });
          return;
        }
      }

      if (isAuthority()) {
        if (remainMs <= 0) {
          evaluateTimeUp();
          return;
        }

        spawnCooldownMs -= dtMs;

        if (spawnCooldownMs <= 0) {
          const diff = getDifficultyParams(surviveElapsedMs);
          const roll = Math.random();
          let burstCount = 1;
          if (roll < diff.tripleChance) burstCount = 3;
          else if (roll < diff.tripleChance + diff.doubleChance) burstCount = 2;

          for (let k = 0; k < burstCount; k++) {
            authoritySpawnOne(k === 0);
          }
          spawnCooldownMs = diff.spawnIntervalMs;
        }
      }
    }



    // 2) 내 캐릭터 이동 + 점프
    let isMoving = false;
    if (!mySpectating && myAlive && input.canControl) {
      const ix = input.ix || 0;
      const iy = input.iy || 0;
      if (ix !== 0 || iy !== 0) {
        isMoving = true;
        ensureAudio();
        const len = Math.hypot(ix, iy);
        myWx += (ix / len) * MOVE_SPEED * dt;
        myWy += (iy / len) * MOVE_SPEED * dt;
        const clamped = clampToDodecagon(myWx, myWy, WALK_R);
        myWx = clamped.wx;
        myWy = clamped.wy;

        if (ix < 0) myDir = 'left';
        else if (ix > 0) myDir = 'right';
        else if (iy < 0) myDir = 'up';
        else if (iy > 0) myDir = 'down';
      }

      if (input.jumpPressed) {
        jumpBufferTimer = JUMP_BUFFER_TIME;
        ensureAudio();
      } else if (jumpBufferTimer > 0) {
        jumpBufferTimer = Math.max(0, jumpBufferTimer - dt);
      }

      if (myOnGround && jumpBufferTimer > 0) {
        myOnGround = false;
        jumpBufferTimer = 0;
        myVz = JUMP_VEL;
        myWz += 0.8;
        playSfx('jump');
      }
    }

    if (!myOnGround) {
      myVz -= GRAVITY * dt;
      myWz += myVz * dt;
      if (myWz <= 0) {
        myWz = 0;
        myVz = 0;
        myOnGround = true;
      }
    }

    if (!mySpectating && myAlive) {
      context.myAvatar.container.setVisible(true);
      syncAvatarTransform(context.myAvatar, myWx, myWy, myWz);
      context.animateAvatar(context.myAvatar, myDir, isMoving, myWz, false, time, dt);
      updateHud('');
    } else if (mySpectating) {
      context.myAvatar.container.setVisible(false);
      updateHud('관전 중 (다음 라운드 참가)');
    } else {
      context.myAvatar.container.setVisible(false);
      updateHud(context.isSoloMode ? '' : '탈락! 상대방 관전 중...');
    }

    // 3) 원격 아바타 보간
    if (context.isPeerConnected()) {
      remotes.forEach((r, id) => {
        const av = context.getRemoteAvatar ? context.getRemoteAvatar(id) : null;
        if (!av) return;
        if (r.spectating || !r.alive) {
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
        av.container.setVisible(true);
        const remoteMoving = r.isMoving && (performance.now() - r.lastPacketTime < 600);
        syncAvatarTransform(av, r.wx, r.wy, r.wz);
        context.animateAvatar(av, r.dir, remoteMoving, r.wz, false, time, dt);
      });
    }

    // 4) 운석 갱신 & 피격 판정 & 렌더링
    updateMeteors(dt, dtMs);
    drawMeteorShadowsAndBodies();
    renderBanner();

    // 5) 네트워크 위치 전송
    const isAir = !myOnGround;
    const stateChanged =
      myDir !== lastSentDir ||
      isMoving !== lastSentMoving ||
      isAir !== lastSentAir ||
      myAlive !== lastSentAlive;
    if (
      !mySpectating &&
      !context.isSoloMode &&
      context.isPeerConnected() &&
      (stateChanged || ((isMoving || isAir) && time - lastSendTime > 50))
    ) {
      lastSendTime = time;
      sendMyPosition(isMoving);
    }
  }

  function onThemeChange(scene, theme) {
    currentTheme = theme === 'dark' ? 'dark' : 'light';
    drawLavaFrame(performance.now());
  }

  function destroy(scene) {
    if (initialSyncTimer) {
      clearTimeout(initialSyncTimer);
      initialSyncTimer = null;
    }

    [lavaGfx, underPillarGfx, arenaImage, scorchGfx, shadowGfx, meteorGfx,
      bannerGfx, bannerTopText, bannerMainText, bannerSubText,
      soundBtnBg, soundBtnText,
      overlayGfx, overlayTitleText, overlaySubText, overlayBestText,
      restartBtnGfx, restartBtnText, restartBtnZone
    ].forEach((obj) => {
      if (obj && obj.scene) obj.destroy();
    });

    lavaGfx = underPillarGfx = arenaImage = scorchGfx = shadowGfx = meteorGfx = null;
    bannerGfx = bannerTopText = bannerMainText = bannerSubText = null;
    soundBtnBg = soundBtnText = null;
    overlayGfx = overlayTitleText = overlaySubText = overlayBestText = null;
    restartBtnGfx = restartBtnText = restartBtnZone = null;

    embers.forEach((e) => { if (e.el && e.el.scene) e.el.destroy(); });
    embers = [];
    particles.forEach((p) => { if (p.el && p.el.scene) p.el.destroy(); });
    particles = [];
    shockwaves.forEach((s) => { if (s && s.scene) s.destroy(); });
    shockwaves = [];

    const texScene = scene || sceneRef;
    if (texScene && texScene.textures && texScene.textures.exists(ARENA_TEX_KEY)) {
      texScene.textures.remove(ARENA_TEX_KEY);
    }

    if (context && context.myAvatar) {
      resetAvatarVisual(context.myAvatar);
    }
    if (context && context.getRemotePlayers) {
      context.getRemotePlayers().forEach((p) => {
        if (p.avatar) resetAvatarVisual(p.avatar);
      });
    }

    remotes.clear();
    meteors = [];
    scorchMarks = [];
    recentSpawns = [];
    lavaBlobs = [];
    eliminatedList = [];
    lastHudText = null;
    sceneRef = null;
    context = null;
  }

  function onRemoteJoin(player) {
    if (!context || context.isSoloMode || !player || !player.id || player.id === getMyId()) return;
    registerRemotePlayer(player, true); // 진행 중 입장자는 이번 판 관전
    if (context.isHost) {
      sendMatchState(player.id);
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
    if (typeof data.spectating === 'boolean') r.spectating = data.spectating;
    if (typeof data.alive === 'boolean') {
      r.alive = data.alive;
      if (!r.alive) {
        const av = context.getRemoteAvatar ? context.getRemoteAvatar(id) : null;
        if (av) av.container.setVisible(false);
      }
    }
    r.lastPacketTime = performance.now();
  }

  function onGameEvent(data, fromId) {
    const senderId = fromId || data.fromId;
    if (!context || context.isSoloMode || senderId === getMyId()) return;

    if (data.event === 'spawnMeteor' && !context.isHost) {
      if (subPhase === 'READY') {
        subPhase = 'PLAYING';
        playSfx('start');
      }
      spawnMeteorEntity(data);
      return;
    }

    if (data.event === 'stateSync' && !context.isHost) {
      if (data.targetId && data.targetId !== getMyId()) return;
      const prevPhase = subPhase;
      subPhase = data.subPhase || 'READY';
      subElapsedMs = data.subElapsedMs || 0;
      if (typeof data.surviveElapsedMs === 'number') {
        surviveElapsedMs = data.surviveElapsedMs;
      }
      if (typeof data.startedWithCount === 'number') {
        startedWithCount = Math.max(1, data.startedWithCount);
      }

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
          r.alive = aliveSet.has(r.id);
          if (!r.alive) {
            const av = context.getRemoteAvatar ? context.getRemoteAvatar(r.id) : null;
            if (av) av.container.setVisible(false);
          }
        });
      }

      if (prevPhase === 'READY' && subPhase === 'PLAYING') {
        playSfx('start');
      } else if (prevPhase !== 'MATCH_OVER' && subPhase === 'MATCH_OVER' && data.matchResult) {
        matchResult = data.matchResult;
        meteors = [];
        const view = buildPersonalResult(data.matchResult);
        showMatchOverlay(view);
        if (view.isWin) {
          playSfx('win');
          spawnConfettiBurst(sceneRef);
        } else if (!view.isDraw) {
          playSfx('lose');
        }
      }
      return;
    }

    if (data.event === 'playerEliminated') {
      const elimId = data.id || senderId;
      const r = remotes.get(elimId);
      if (r && !r.spectating) {
        r.alive = false;
        const av = context.getRemoteAvatar ? context.getRemoteAvatar(elimId) : null;
        if (av) av.container.setVisible(false);
        spawnExplosionFx(sceneRef, r.wx, r.wy, 42, true);
        recordElimination(r.id, r.label || data.label || 'P?');
      }
      if (context.isHost && subPhase === 'PLAYING' && getAliveEntries().length === 0) {
        pendingAllDeadTimer = 0.35;
      }
    }
  }

  function onRemoteDisconnect(fromId) {
    if (!fromId) {
      remotes.clear();
      return;
    }
    remotes.delete(fromId);
    if (context && context.isHost && !context.isSoloMode && subPhase === 'PLAYING') {
      if (getAliveEntries().length === 0) {
        pendingAllDeadTimer = 0.1;
      }
    }
  }

  window.Games.meteorDodge = {
    id: 'meteor-dodge',
    title: 'Meteor Dodge',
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
