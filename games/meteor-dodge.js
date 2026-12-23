(function () {
  'use strict';

  window.Games = window.Games || {};

  const SQRT3 = Math.sqrt(3);

  // ===== 720x480 캔버스 기준 사선 2.5D 12각형 아레나 상수 =====
  const ORIGIN_X = 360;
  const ORIGIN_Y = 250;
  const SQUASH_Y = 0.56;

  // 동심원(12각형) 반지름 — 월드 좌표 기준
  const OUTER_R = 300;         // 노란/검은 빗금 최외곽
  const HAZARD_IN_R = 278;     // 빗금 안쪽 / 회색 외곽 프레임 바깥쪽
  const FRAME_IN_R = 254;      // 회색 외곽 프레임 안쪽 / 벌집 철망 시작
  const MID_RING_OUT_R = 178;  // 중간 12각형 철제 링 바깥쪽
  const MID_RING_IN_R = 160;   // 중간 12각형 철제 링 안쪽
  const PIPE_R = 98;           // 중앙 기둥을 둘러싼 붉은 원형 파이프
  const HUB_R = 54;            // 중앙 원형 허브 캡
  const BEAM_HALF_W = 10.5;    // 십자(+) 철제 빔 반폭
  const WALL_H = 30;           // 2.5D 외곽 철판 측면 높이

  // 플레이어 이동 영역 & 물리 (이동 + 점프만)
  const WALK_R = 280;
  const MOVE_SPEED = 240;
  const JUMP_VEL = 420;
  const GRAVITY = 1380;
  const JUMP_BUFFER_TIME = 0.1;

  // 12각형 6개 슬롯 스폰 (중앙 허브를 피해서 원형 분산)
  const SPAWN_RING_R = 128;
  const SPAWN_ANGLES_DEG = [210, 330, 90, 270, 150, 30];

  const ARENA_TEX_KEY = 'meteor-dodge-arena-tex';

  // 사진 스타일 운석 그림자 미리보기 4개 (실제 피격 없음, P키 토글)
  const PREVIEW_SHADOWS = [
    { wx: -135, wy: -102, maxR: 48, period: 3.1, offset: 0.0 }, // 철망 위
    { wx:  142, wy:  -12, maxR: 56, period: 3.6, offset: 1.1 }, // 중간 링 걸침
    { wx:   -8, wy:  262, maxR: 44, period: 2.9, offset: 2.0 }, // 하단 경고 빗금 걸침
    { wx:  232, wy:   62, maxR: 42, period: 3.4, offset: 0.6 }  // 우측 외곽 림 걸침
  ];

  // ===== 모듈 내부 상태 =====
  let sceneRef = null;
  let context = null;
  let currentTheme = 'light';

  let lavaGfx = null;
  let underPillarGfx = null;
  let arenaImage = null;
  let shadowGfx = null;
  let embers = [];
  let lavaBlobs = [];

  let showShadowPreview = true;
  let previewToggleHandler = null;
  let elapsedSec = 0;

  // 내 아바타 물리 상태
  let myWx = 0;
  let myWy = SPAWN_RING_R;
  let myWz = 0;
  let myVz = 0;
  let myDir = 'down';
  let myOnGround = true;
  let jumpBufferTimer = 0;

  // 원격 플레이어 (다인원 맵 이동·점프 미리보기 지원)
  const remotes = new Map();
  let lastSendTime = -Infinity;
  let lastSentDir = 'down';
  let lastSentMoving = false;
  let lastSentAir = false;
  let lastHudText = null;

  // ===== 좌표 / 12각형 수학 유틸 =====
  function worldToScreen(wx, wy, wz = 0) {
    return {
      x: ORIGIN_X + wx,
      y: ORIGIN_Y + wy * SQUASH_Y - wz
    };
  }

  function getDodecagonVerts(radius) {
    const verts = [];
    for (let i = 0; i < 12; i++) {
      // 15도 회전 -> 상·하·좌·우 면이 수평/수직 평면으로 정렬됨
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
    // 인접한 두 변 교차 지점까지 매끈하게 밀어내기 위해 2패스 투영
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < 6; i++) {
        const ang = (i * Math.PI) / 6; // 0, 30, 60, 90, 120, 150도 법선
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

  function updateHud() {
    if (!context || typeof context.setHudText !== 'function') return;
    const status = showShadowPreview ? 'ON' : 'OFF';
    const text = `🌋 Meteor Dodge 맵 미리보기 · [P] 그림자 미리보기: ${status}`;
    if (text !== lastHudText) {
      lastHudText = text;
      context.setHudText(text);
    }
  }

  // ===== 1) 배경 용암 바다 (철망 구멍 아래까지 그대로 비쳐 보임) =====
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

    // 기본 용암 바닥 (밝은 주황~호박색, 다크모드에선 약간 깊은 마그마 톤)
    const baseTop = isDark ? 0x9a2a0a : 0xd9480f;
    const baseMid = isDark ? 0xc2410c : 0xf97316;
    const baseBot = isDark ? 0x7c1d0a : 0xea580c;

    lavaGfx.fillStyle(baseTop, 1);
    lavaGfx.fillRect(0, 0, 720, 170);
    lavaGfx.fillStyle(baseMid, 1);
    lavaGfx.fillRect(0, 170, 720, 180);
    lavaGfx.fillStyle(baseBot, 1);
    lavaGfx.fillRect(0, 350, 720, 130);

    // 아레나 중앙 직하부 더 밝은 용암 열기
    const heatPulse = 0.5 + 0.5 * Math.sin(t * 1.4);
    lavaGfx.fillStyle(isDark ? 0xf97316 : 0xfb923c, 0.45 + heatPulse * 0.14);
    lavaGfx.fillEllipse(ORIGIN_X, ORIGIN_Y + 6, 560, 310);
    lavaGfx.fillStyle(0xfacc15, (isDark ? 0.18 : 0.28) + heatPulse * 0.08);
    lavaGfx.fillEllipse(ORIGIN_X, ORIGIN_Y + 4, 340, 190);

    // 천천히 흐르는 용암 물결/기포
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

    // 가장자리 비네팅
    lavaGfx.lineStyle(18, isDark ? 0x2b0a04 : 0x7c2d12, 0.32);
    lavaGfx.strokeRect(0, 0, 720, 480);
  }

  // ===== 2) 철망 아래 비쳐 보이는 중앙 지지 기둥 =====
  function drawUnderPillar() {
    if (!underPillarGfx) return;
    underPillarGfx.clear();

    const colTopY = ORIGIN_Y;
    const colBotY = ORIGIN_Y + 112;
    const halfW = 36;

    // 용암과 만나는 기둥 밑동 어두운 그림자
    underPillarGfx.fillStyle(0x27130d, 0.38);
    underPillarGfx.fillEllipse(ORIGIN_X, colBotY, halfW * 2.9, 24);

    // 원통 명암 (좌 어둡게 -> 중 밝게 -> 우 어둡게)
    underPillarGfx.fillStyle(0x3f3c42, 0.88);
    underPillarGfx.fillRect(ORIGIN_X - halfW, colTopY, halfW * 2, colBotY - colTopY);

    underPillarGfx.fillStyle(0x6b666e, 0.72);
    underPillarGfx.fillRect(ORIGIN_X - halfW + 10, colTopY, 22, colBotY - colTopY);

    underPillarGfx.fillStyle(0x8a858e, 0.45);
    underPillarGfx.fillRect(ORIGIN_X - halfW + 16, colTopY, 8, colBotY - colTopY);

    underPillarGfx.fillStyle(0x262228, 0.55);
    underPillarGfx.fillRect(ORIGIN_X + halfW - 14, colTopY, 14, colBotY - colTopY);

    // 기둥 가로 띠(철제 보강 링)
    underPillarGfx.fillStyle(0x2d282e, 0.55);
    underPillarGfx.fillRect(ORIGIN_X - halfW, colTopY + 56, halfW * 2, 7);

    // 아래쪽 용암 반사광
    underPillarGfx.fillStyle(0xf97316, 0.32);
    underPillarGfx.fillRect(ORIGIN_X - halfW, colBotY - 14, halfW * 2, 14);
  }

  // ===== 3) 12각형 아레나 텍스처 베이킹 (구멍 뚫린 벌집 철망 + 테두리 + 빔 + 허브) =====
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

    // 3-1) 아레나 외곽 2.5D 측면 철판 벽 (용암과 닿는 앞쪽 면들)
    // 용암 그림자
    ctx.save();
    ctx.translate(ORIGIN_X, ORIGIN_Y + WALL_H + 6);
    ctx.scale(1, SQUASH_Y);
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, OUTER_R + 7);
    ctx.fillStyle = 'rgba(28, 8, 4, 0.36)';
    ctx.fill();
    ctx.restore();

    for (let i = 0; i < 12; i++) {
      const p1 = screenTop[i];
      const p2 = screenTop[(i + 1) % 12];
      // 앞쪽을 향하는 면만 그리기 (p2.x < p1.x 인 시계방향 하단 변)
      if (p2.x >= p1.x) continue;

      const midX = (p1.x + p2.x) * 0.5;
      const nx = (midX - ORIGIN_X) / OUTER_R;
      const lum = Math.max(0.55, Math.min(1.05, 0.85 - nx * 0.25));
      const r = Math.round(78 * lum);
      const g = Math.round(52 * lum);
      const b = Math.round(48 * lum);

      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineTo(p2.x, p2.y + WALL_H);
      ctx.lineTo(p1.x, p1.y + WALL_H);
      ctx.closePath();
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fill();

      // 벽 하단 용암 반사 띠
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y + WALL_H - 6);
      ctx.lineTo(p2.x, p2.y + WALL_H - 6);
      ctx.lineTo(p2.x, p2.y + WALL_H);
      ctx.lineTo(p1.x, p1.y + WALL_H);
      ctx.closePath();
      ctx.fillStyle = 'rgba(249, 115, 22, 0.32)';
      ctx.fill();

      // 최하단 정면 쪽 붉은 LED/포인트 라인
      if (Math.min(p1.y, p2.y) > ORIGIN_Y + 125) {
        ctx.beginPath();
        ctx.moveTo(p1.x + 2, p1.y + WALL_H - 3);
        ctx.lineTo(p2.x - 2, p2.y + WALL_H - 3);
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.88)';
        ctx.lineWidth = 3.2;
        ctx.stroke();
      }

      // 면 경계선
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x, p1.y + WALL_H);
      ctx.lineTo(p2.x, p2.y + WALL_H);
      ctx.lineTo(p2.x, p2.y);
      ctx.strokeStyle = '#1d1514';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // 여기서부터는 상단 평면 (월드 좌표계로 변환 후 SQUASH_Y 스케일 적용)
    ctx.save();
    ctx.translate(ORIGIN_X, ORIGIN_Y);
    ctx.scale(1, SQUASH_Y);

    // 3-2) 내부 벌집 철망 (어두운 철판에 육각 구멍을 destination-out 으로 뚫기)
    ctx.save();
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, FRAME_IN_R + 2);
    ctx.clip();

    // 철망 바탕 (구멍 사이 금속 막대 색)
    ctx.fillStyle = 'rgba(42, 22, 16, 0.94)';
    ctx.fillRect(-FRAME_IN_R - 4, -FRAME_IN_R - 4, (FRAME_IN_R + 4) * 2, (FRAME_IN_R + 4) * 2);

    // 육각형 구멍 뚫기 (뾰족한 육각 벌집 격자)
    ctx.globalCompositeOperation = 'destination-out';
    const stepX = 14.5;
    const stepY = stepX * (SQRT3 / 2);
    const holeR = 7.0; // 막대 두께 약 2.3px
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

    // 철망 테두리 근처 미세 음영 (입체감)
    ctx.globalCompositeOperation = 'source-over';
    const rimShade = ctx.createRadialGradient(0, 0, FRAME_IN_R * 0.55, 0, 0, FRAME_IN_R);
    rimShade.addColorStop(0, 'rgba(0, 0, 0, 0)');
    rimShade.addColorStop(1, 'rgba(26, 10, 6, 0.34)');
    ctx.fillStyle = rimShade;
    ctx.fillRect(-FRAME_IN_R - 4, -FRAME_IN_R - 4, (FRAME_IN_R + 4) * 2, (FRAME_IN_R + 4) * 2);

    ctx.restore();

    // 3-3) 외곽 회색 철제 프레임 링 (HAZARD_IN_R ~ FRAME_IN_R)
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

    // 내부 하이라이트 림 라인
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, FRAME_IN_R + 10);
    ctx.strokeStyle = 'rgba(255, 232, 210, 0.24)';
    ctx.lineWidth = 3;
    ctx.stroke();

    // 12개 꼭짓점 이음새 선
    ctx.strokeStyle = 'rgba(24, 18, 18, 0.65)';
    ctx.lineWidth = 2.2;
    for (let i = 0; i < 12; i++) {
      const ang = ((15 + i * 30) * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * FRAME_IN_R, Math.sin(ang) * FRAME_IN_R);
      ctx.lineTo(Math.cos(ang) * HAZARD_IN_R, Math.sin(ang) * HAZARD_IN_R);
      ctx.stroke();
    }

    // 경계 테두리
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, FRAME_IN_R);
    ctx.strokeStyle = '#1d1615';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();

    // 3-4) 최외곽 노란/검은 대각선 경고 빗금 테두리 (OUTER_R ~ HAZARD_IN_R)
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
    const stripePitch = 28;
    const stripeW = 14;
    for (let sx = -OUTER_R * 1.6; sx <= OUTER_R * 1.6; sx += stripePitch) {
      ctx.fillRect(sx, -OUTER_R * 1.6, stripeW, OUTER_R * 3.2);
    }
    ctx.restore();

    // 테두리 살짝 입체 음영
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, OUTER_R - 2);
    ctx.stroke();
    ctx.restore();

    // 경고 빗금 안팎 검은 윤곽선
    ctx.strokeStyle = '#161110';
    ctx.lineWidth = 3;
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, OUTER_R);
    ctx.stroke();
    ctx.beginPath();
    traceDodecagon(ctx, 0, 0, HAZARD_IN_R);
    ctx.stroke();

    // 3-5) 중간 12각형 회색 철제 링 (MID_RING_OUT_R ~ MID_RING_IN_R)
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

    // 3-6) 4방향 십자(+) 철제 빔
    const beamAngles = [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2];
    const beamLen = FRAME_IN_R * Math.cos(Math.PI / 12) + 4;
    beamAngles.forEach((ang) => {
      ctx.save();
      ctx.rotate(ang);

      // 빔 아래 그림자
      ctx.fillStyle = 'rgba(18, 8, 4, 0.36)';
      ctx.fillRect(HUB_R - 6, -BEAM_HALF_W + 6, beamLen - (HUB_R - 6), BEAM_HALF_W * 2);

      // 빔 본체
      const bg = ctx.createLinearGradient(0, -BEAM_HALF_W, 0, BEAM_HALF_W);
      bg.addColorStop(0, '#968b89');
      bg.addColorStop(0.5, '#786e6c');
      bg.addColorStop(1, '#58504f');
      ctx.fillStyle = bg;
      ctx.fillRect(HUB_R - 6, -BEAM_HALF_W, beamLen - (HUB_R - 6), BEAM_HALF_W * 2);

      // 빔 외곽선 & 중앙 하이라이트 선
      ctx.strokeStyle = '#1e1716';
      ctx.lineWidth = 2.2;
      ctx.strokeRect(HUB_R - 6, -BEAM_HALF_W, beamLen - (HUB_R - 6), BEAM_HALF_W * 2);

      ctx.strokeStyle = 'rgba(255, 244, 232, 0.25)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(HUB_R - 2, -2);
      ctx.lineTo(beamLen - 4, -2);
      ctx.stroke();

      // 중간 링 / 외곽 연결부 리벳
      ctx.fillStyle = '#332d2d';
      [MID_RING_IN_R - 2, beamLen - 12].forEach((rx) => {
        ctx.beginPath();
        ctx.arc(rx, -4.5, 2.2, 0, Math.PI * 2);
        ctx.arc(rx, 4.5, 2.2, 0, Math.PI * 2);
        ctx.fill();
      });

      ctx.restore();
    });

    // 3-7) 중앙 기둥을 둘러싼 붉은 원형 파이프 링
    ctx.save();
    // 그림자
    ctx.beginPath();
    ctx.arc(0, 7, PIPE_R, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(24, 8, 4, 0.42)';
    ctx.lineWidth = 9;
    ctx.stroke();

    // 어두운 테두리
    ctx.beginPath();
    ctx.arc(0, 0, PIPE_R, 0, Math.PI * 2);
    ctx.strokeStyle = '#3b100e';
    ctx.lineWidth = 11;
    ctx.stroke();

    // 붉은 파이프 본체
    ctx.beginPath();
    ctx.arc(0, 0, PIPE_R, 0, Math.PI * 2);
    ctx.strokeStyle = '#b43429';
    ctx.lineWidth = 7.5;
    ctx.stroke();

    // 윗면 광택 라인
    ctx.beginPath();
    ctx.arc(0, -1.2, PIPE_R, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 165, 130, 0.45)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();

    // 3-8) 중앙 원형 허브 캡 (회색 칼라 + 빨간 리벳 8개 + 주황 링 + 어두운 중앙)
    ctx.save();
    // 허브 측면 립
    ctx.beginPath();
    ctx.arc(0, 10, HUB_R, 0, Math.PI * 2);
    ctx.fillStyle = '#363033';
    ctx.fill();
    ctx.strokeStyle = '#181416';
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // 회색 외곽 칼라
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

    // 칼라 위 빨간 볼트/램프 8개
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4 + Math.PI / 8;
      const rx = Math.cos(ang) * (HUB_R * 0.83);
      const ry = Math.sin(ang) * (HUB_R * 0.83);
      ctx.beginPath();
      ctx.arc(rx, ry, 3.8, 0, Math.PI * 2);
      ctx.fillStyle = '#dc2626';
      ctx.fill();
      ctx.strokeStyle = '#450a0a';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // 빛나는 주황-빨강 내부 링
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

    // 중앙 어두운 원
    ctx.beginPath();
    ctx.arc(0, 0, HUB_R * 0.43, 0, Math.PI * 2);
    ctx.fillStyle = '#4c1d13';
    ctx.fill();
    ctx.strokeStyle = '#240b06';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();

    ctx.restore(); // 월드 좌표 변환 복귀

    tex.refresh();
    return tex;
  }

  // ===== 4) 운석 그림자 스타일 (철망·빔·빗금 위를 덮어 어둡게 표시) =====
  function drawShadowPreview() {
    if (!shadowGfx) return;
    shadowGfx.clear();
    if (!showShadowPreview) return;

    PREVIEW_SHADOWS.forEach((s) => {
      const u = ((elapsedSec + s.offset) % s.period) / s.period; // 0 -> 1 반복
      // 천천히 커지며 짙어짐 (운석 낙하 직전까지)
      const ease = 0.25 + 0.75 * Math.pow(u, 0.9);
      const r = s.maxR * ease;
      const p = worldToScreen(s.wx, s.wy, 0);

      // 사진처럼 평면 타원형 검은 반투명 그림자
      const fillAlpha = 0.18 + 0.34 * u;
      shadowGfx.fillStyle(0x110c10, fillAlpha);
      shadowGfx.fillEllipse(p.x, p.y, r * 2, r * 2 * SQUASH_Y);

      // 살짝 또렷한 어두운 외곽선
      shadowGfx.lineStyle(2, 0x090608, Math.min(0.75, fillAlpha + 0.18));
      shadowGfx.strokeEllipse(p.x, p.y, r * 2, r * 2 * SQUASH_Y);
    });
  }

  // ===== 5) 외곽에서 떠오르는 작은 불씨 =====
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
    const isDark = currentTheme === 'dark';
    const col = isDark ? 0xfb923c : 0xfef9c3;
    embers.forEach((e) => {
      e.y -= e.speed * dt;
      if (e.y < -12) e.y = 492;
      const x = e.baseX + Math.sin(time * 0.002 + e.phase) * e.drift;
      const alpha = 0.28 + 0.36 * (0.5 + 0.5 * Math.sin(time * 0.0045 + e.phase));
      e.el.setPosition(x, e.y);
      e.el.setFillStyle(col, alpha);
    });
  }

  // ===== 아바타 배치 / 동기화 =====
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
    avatar.shadow.setAlpha(currentTheme === 'dark' ? 0.34 : 0.24);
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
    lastSentDir = myDir;
    lastSentMoving = !!movingFlag;
    lastSentAir = !myOnGround;
    context.sendMove({
      wx: Math.round(myWx * 10) / 10,
      wy: Math.round(myWy * 10) / 10,
      wz: Math.round(myWz * 10) / 10,
      dir: myDir,
      moving: lastSentMoving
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
    if (context && context.myAvatar) {
      resetAvatarVisual(context.myAvatar);
      syncAvatarTransform(context.myAvatar, myWx, myWy, 0);
    }
    sendMyPosition(false);
  }

  function registerRemotePlayer(player) {
    if (!player || !player.id || !context || player.id === getMyId()) return null;
    let r = remotes.get(player.id);
    if (!r) {
      const sp = getSpawnForSlot(player.slot);
      r = {
        id: player.id,
        wx: sp.wx,
        wy: sp.wy,
        wz: 0,
        targetWx: sp.wx,
        targetWy: sp.wy,
        targetWz: 0,
        dir: 'down',
        isMoving: false,
        lastPacketTime: 0
      };
      remotes.set(player.id, r);
    }
    const av = context.getRemoteAvatar ? context.getRemoteAvatar(player.id) : null;
    if (av) {
      resetAvatarVisual(av);
      syncAvatarTransform(av, r.wx, r.wy, 0);
    }
    return r;
  }

  // ===== 생명주기 API =====
  function init(scene, ctx) {
    sceneRef = scene;
    context = ctx;
    currentTheme = ctx.theme === 'dark' ? 'dark' : 'light';
    elapsedSec = 0;
    lastHudText = null;
    lastSendTime = -Infinity;
    lastSentDir = 'down';
    lastSentMoving = false;
    lastSentAir = false;
    remotes.clear();

    initLavaData();
    lavaGfx = scene.add.graphics().setDepth(-5000);
    underPillarGfx = scene.add.graphics().setDepth(-4000);
    bakeArenaTexture(scene);
    arenaImage = scene.add.image(360, 240, ARENA_TEX_KEY).setDepth(-2000);
    shadowGfx = scene.add.graphics().setDepth(-1500);
    createEmbers(scene);

    drawLavaFrame(0);
    drawUnderPillar();
    drawShadowPreview();

    resetLocalPlayer();
    if (!ctx.isSoloMode && ctx.getRemotePlayers) {
      ctx.getRemotePlayers().forEach((p) => registerRemotePlayer(p));
    }

    // [P] 키로 그림자 미리보기 ON/OFF 토글
    previewToggleHandler = (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      if ((e.code === 'KeyP' || (e.key && e.key.toLowerCase() === 'p')) && !e.repeat) {
        showShadowPreview = !showShadowPreview;
        drawShadowPreview();
        updateHud();
      }
    };
    window.addEventListener('keydown', previewToggleHandler);

    updateHud();
  }

  function update(scene, time, dt, input) {
    if (!context || !context.myAvatar) return;
    elapsedSec += dt;

    drawLavaFrame(time);
    animateEmbers(time, dt);
    drawShadowPreview();

    let isMoving = false;
    if (input.canControl) {
      const ix = input.ix || 0;
      const iy = input.iy || 0;
      if (ix !== 0 || iy !== 0) {
        isMoving = true;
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
      } else if (jumpBufferTimer > 0) {
        jumpBufferTimer = Math.max(0, jumpBufferTimer - dt);
      }

      if (myOnGround && jumpBufferTimer > 0) {
        myOnGround = false;
        jumpBufferTimer = 0;
        myVz = JUMP_VEL;
        myWz += 0.8;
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

    syncAvatarTransform(context.myAvatar, myWx, myWy, myWz);
    context.animateAvatar(context.myAvatar, myDir, isMoving, myWz, false, time, dt);

    // 원격 아바타 보간
    if (context.isPeerConnected()) {
      remotes.forEach((r, id) => {
        const av = context.getRemoteAvatar ? context.getRemoteAvatar(id) : null;
        if (!av) return;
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
        const remoteMoving = r.isMoving && (performance.now() - r.lastPacketTime < 600);
        syncAvatarTransform(av, r.wx, r.wy, r.wz);
        context.animateAvatar(av, r.dir, remoteMoving, r.wz, false, time, dt);
      });
    }

    const isAir = !myOnGround;
    const stateChanged = myDir !== lastSentDir || isMoving !== lastSentMoving || isAir !== lastSentAir;
    if (
      context.isPeerConnected() &&
      !context.isSoloMode &&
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
    if (previewToggleHandler) {
      window.removeEventListener('keydown', previewToggleHandler);
      previewToggleHandler = null;
    }

    if (lavaGfx && lavaGfx.scene) lavaGfx.destroy();
    lavaGfx = null;

    if (underPillarGfx && underPillarGfx.scene) underPillarGfx.destroy();
    underPillarGfx = null;

    if (arenaImage && arenaImage.scene) arenaImage.destroy();
    arenaImage = null;

    if (shadowGfx && shadowGfx.scene) shadowGfx.destroy();
    shadowGfx = null;

    embers.forEach((e) => { if (e.el && e.el.scene) e.el.destroy(); });
    embers = [];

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
    lavaBlobs = [];
    lastHudText = null;
    sceneRef = null;
    context = null;
  }

  function onRemoteJoin(player) {
    registerRemotePlayer(player);
  }

  function onRemoteMove(data, fromId) {
    const id = fromId || data.fromId;
    if (!id || !context || id === getMyId()) return;
    let r = remotes.get(id);
    if (!r) {
      const info = context.getRemotePlayer ? context.getRemotePlayer(id) : null;
      r = registerRemotePlayer(info || { id, slot: 2, label: 'P?' });
      if (!r) return;
    }
    if (typeof data.wx === 'number') r.targetWx = data.wx;
    if (typeof data.wy === 'number') r.targetWy = data.wy;
    if (typeof data.wz === 'number') r.targetWz = data.wz;
    r.dir = data.dir || 'down';
    r.isMoving = !!data.moving;
    r.lastPacketTime = performance.now();
  }

  function onRemoteDisconnect(fromId) {
    if (!fromId) remotes.clear();
    else remotes.delete(fromId);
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
    onGameEvent: () => {},
    onRemoteDisconnect
  };
})();
