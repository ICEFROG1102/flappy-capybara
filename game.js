(() => {
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  // Polyfill roundRect for older iPadOS Safari (< 16)
  if (typeof ctx.roundRect !== "function") {
    ctx.roundRect = function (x, y, w, h, r) {
      const radius = typeof r === "number" ? r : 0;
      this.moveTo(x + radius, y);
      this.arcTo(x + w, y, x + w, y + h, radius);
      this.arcTo(x + w, y + h, x, y + h, radius);
      this.arcTo(x, y + h, x, y, radius);
      this.arcTo(x, y, x + w, y, radius);
      this.closePath();
      return this;
    };
  }

  const startOverlay = document.getElementById("startOverlay");
  const pauseOverlay = document.getElementById("pauseOverlay");
  const gameOverOverlay = document.getElementById("gameOverOverlay");
  const scoreLive = document.getElementById("scoreLive");
  const startBestEl = document.getElementById("startBest");
  const finalScoreEl = document.getElementById("finalScore");
  const finalBestEl = document.getElementById("finalBest");
  const bonusSummaryEl = document.getElementById("bonusSummary");
  const newBestTag = document.getElementById("newBestTag");
  const medalBadge = document.getElementById("medalBadge");

  const startBtn = document.getElementById("startBtn");
  const restartBtn = document.getElementById("restartBtn");
  const resumeBtn = document.getElementById("resumeBtn");
  const pauseBtn = document.getElementById("pauseBtn");
  const soundBtn = document.getElementById("soundBtn");

  // Logical canvas size
  const W = 420;
  const H = 640;
  const GROUND_H = 88;
  const PLAY_H = H - GROUND_H;

  // High-DPI crispness
  function setupHiDPI() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  setupHiDPI();
  window.addEventListener("resize", setupHiDPI);

  // Storage
  const BEST_KEY = "flappy_capybara_best_v1";
  let bestScore = Number(localStorage.getItem(BEST_KEY) || 0);
  startBestEl.textContent = bestScore;

  // Web Audio sound effects (no external files required)
  let soundEnabled = true;
  let audioCtx = null;

  function ensureAudio() {
    if (!soundEnabled) return null;
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playFlapSound() {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.085);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  function playScoreSound() {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    [587.33, 880].forEach((freq, idx) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = "sine";
      const t = now + idx * 0.07;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.13, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(t);
      osc.stop(t + 0.19);
    });
  }

  function playHitSound() {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.22);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  function playBonusSound() {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    [659.25, 880, 1174.66].forEach((freq, idx) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = "triangle";
      const t = now + idx * 0.055;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.15, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(t);
      osc.stop(t + 0.17);
    });
  }

  // Game state
  const STATE = {
    MENU: "menu",
    PLAYING: "playing",
    PAUSED: "paused",
    GAMEOVER: "gameover",
  };

  let state = STATE.MENU;
  let score = 0;
  let elapsed = 0;
  let groundOffset = 0;
  let gameOverCooldown = 0;
  let flashAlpha = 0;
  let shakeTime = 0;

  // Capybara physics
  const GRAVITY = 1280;       // px/s^2
  const FLAP_VY = -395;       // px/s
  const MAX_FALL = 520;       // px/s
  const BASE_SPEED = 158;     // px/s

  const capy = {
    x: 118,
    y: PLAY_H * 0.45,
    vy: 0,
    rot: 0,
    wingPhase: 0,
    wingBoost: 0,
    yuzuOffset: 0,
    yuzuVel: 0,
    hit: false,
    radiusX: 21, // forgiving hitbox
    radiusY: 16,
  };

  // Pipes, pickups & background elements
  let pipes = [];
  let pickups = [];
  let floatingTexts = [];
  let pipeCount = 0;
  let coffeesCollected = 0;
  let bunsCollected = 0;
  let pipeSpawnTimer = 0;
  let particles = [];

  const clouds = [
    { x: 45, y: 88, scale: 0.9, speed: 14 },
    { x: 210, y: 62, scale: 1.15, speed: 10 },
    { x: 350, y: 124, scale: 0.78, speed: 18 },
  ];

  // Larger, crisper sponsor hot-air balloons drifting gently in the sky
  const sponsorImages = [new Image(), new Image()];
  sponsorImages[0].src = "sponsor-qkafe.png";
  sponsorImages[1].src = "sponsor-bunngon.png";

  const sponsorBalloons = [
    { x: 74, y: 98, baseY: 98, r: 35, speed: 15, imgIdx: 0, phase: 0.3, accent: "#c81e1e" },
    { x: 344, y: 122, baseY: 122, r: 36, speed: 12.5, imgIdx: 1, phase: 2.4, accent: "#c8922b" },
  ];

  const stars = Array.from({ length: 28 }, (_, i) => ({
    x: (i * 73 + 29) % W,
    y: (i * 41 + 17) % 250,
    r: (i % 3) * 0.6 + 1,
    phase: i * 0.7,
  }));

  function currentSpeed() {
    return Math.min(BASE_SPEED + score * 2.2, 230);
  }

  function currentGap() {
    return Math.max(158 - score * 1.1, 126);
  }

  function resetGame() {
    score = 0;
    pipes = [];
    pickups = [];
    floatingTexts = [];
    pipeCount = 0;
    coffeesCollected = 0;
    bunsCollected = 0;
    particles = [];
    pipeSpawnTimer = 0.75;
    capy.x = 118;
    capy.y = PLAY_H * 0.44;
    capy.vy = 0;
    capy.rot = 0;
    capy.wingBoost = 0;
    capy.yuzuOffset = 0;
    capy.yuzuVel = 0;
    capy.hit = false;
    flashAlpha = 0;
    shakeTime = 0;
    scoreLive.textContent = "0";
  }

  function addScore(points) {
    score += points;
    scoreLive.textContent = String(score);
    scoreLive.classList.remove("pop");
    void scoreLive.offsetWidth;
    scoreLive.classList.add("pop");
    setTimeout(() => scoreLive.classList.remove("pop"), 120);
  }

  function startGame() {
    resetGame();
    state = STATE.PLAYING;
    startOverlay.classList.add("hidden");
    pauseOverlay.classList.add("hidden");
    gameOverOverlay.classList.add("hidden");
    scoreLive.classList.remove("hidden");
    flap();
  }

  function togglePause() {
    if (state === STATE.PLAYING) {
      state = STATE.PAUSED;
      pauseOverlay.classList.remove("hidden");
      pauseBtn.textContent = "▶";
    } else if (state === STATE.PAUSED) {
      state = STATE.PLAYING;
      pauseOverlay.classList.add("hidden");
      pauseBtn.textContent = "⏸";
      lastTs = performance.now();
    }
  }

  function triggerGameOver() {
    if (state === STATE.GAMEOVER) return;
    state = STATE.GAMEOVER;
    capy.hit = true;
    flashAlpha = 0.65;
    shakeTime = 0.25;
    gameOverCooldown = 0.35;
    playHitSound();

    // Burst feathers/bubbles
    for (let i = 0; i < 14; i++) {
      const ang = (Math.PI * 2 * i) / 14 + Math.random() * 0.3;
      const spd = 70 + Math.random() * 140;
      particles.push({
        x: capy.x,
        y: capy.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 40,
        r: 3 + Math.random() * 4,
        life: 0.65 + Math.random() * 0.35,
        maxLife: 1,
        color: i % 3 === 0 ? "#ff9f1c" : "#fff4d9",
      });
    }

    let isNewBest = false;
    if (score > bestScore) {
      bestScore = score;
      localStorage.setItem(BEST_KEY, String(bestScore));
      isNewBest = true;
    }

    startBestEl.textContent = bestScore;
    finalScoreEl.textContent = score;
    finalBestEl.textContent = bestScore;
    newBestTag.classList.toggle("hidden", !isNewBest);

    if (bonusSummaryEl) {
      if (coffeesCollected > 0 || bunsCollected > 0) {
        bonusSummaryEl.textContent = `Đã thưởng thức: ☕ Q' Ka Fé ×${coffeesCollected}  ·  🍜 Bún Ngon ×${bunsCollected}`;
        bonusSummaryEl.classList.remove("hidden");
      } else {
        bonusSummaryEl.classList.add("hidden");
      }
    }

    // Medal calculation
    let medalText = "";
    if (score >= 50) medalText = "💎 Capybara Huyền Thoại";
    else if (score >= 30) medalText = "🥇 Capybara Vàng";
    else if (score >= 15) medalText = "🥈 Capybara Bạc";
    else if (score >= 5) medalText = "🥉 Capybara Đồng";

    if (medalText) {
      medalBadge.textContent = medalText;
      medalBadge.classList.remove("hidden");
    } else {
      medalBadge.classList.add("hidden");
    }

    scoreLive.classList.add("hidden");
    gameOverOverlay.classList.remove("hidden");
  }

  function flap() {
    if (state === STATE.MENU) {
      startGame();
      return;
    }
    if (state !== STATE.PLAYING) return;

    capy.vy = FLAP_VY;
    capy.wingBoost = 1;
    capy.yuzuVel = -125;
    playFlapSound();

    // Spawn cute air-puff particles
    for (let i = 0; i < 6; i++) {
      particles.push({
        x: capy.x - 16 + (Math.random() - 0.5) * 10,
        y: capy.y + 8 + (Math.random() - 0.5) * 8,
        vx: -55 - Math.random() * 50,
        vy: 30 + Math.random() * 65,
        r: 2.8 + Math.random() * 3.5,
        life: 0.42 + Math.random() * 0.2,
        maxLife: 0.62,
        color: i % 2 === 0 ? "rgba(255,255,255,0.9)" : "#ffe8b6",
      });
    }
  }

  function spawnPipe() {
    const gap = currentGap();
    const minTop = 74;
    const maxTop = PLAY_H - gap - 74;
    const topH = minTop + Math.random() * (maxTop - minTop);
    const pipeX = W + 44;
    const pipeW = 66;
    pipeCount += 1;
    pipes.push({
      x: pipeX,
      w: pipeW,
      topH,
      gap,
      scored: false,
      leafSide: Math.random() > 0.5 ? 1 : -1,
    });

    // Spawn collectible sponsor treat (Coffee or Bún Ngon) inside pipe gap (+2 pts!)
    if (pipeCount % 3 !== 0) {
      const kind = pipeCount % 2 === 1 ? "coffee" : "bun";
      const safeMargin = 34;
      const offsetRange = Math.max(0, gap * 0.5 - safeMargin);
      const yOffset = (Math.random() - 0.5) * offsetRange * 1.1;
      const baseY = topH + gap * 0.5 + yOffset;
      pickups.push({
        kind,
        x: pipeX + pipeW * 0.5,
        y: baseY,
        baseY,
        r: 20,
        phase: Math.random() * Math.PI * 2,
        collected: false,
      });
    }
  }

  function circleRectCollide(cx, cy, rx, ry, rectX, rectY, rectW, rectH) {
    // Approximate ellipse vs AABB by scaling Y into circle space
    const scaleY = rx / ry;
    const closestX = Math.max(rectX, Math.min(cx, rectX + rectW));
    const closestY = Math.max(rectY, Math.min(cy, rectY + rectH));
    const dx = cx - closestX;
    const dy = (cy - closestY) * scaleY;
    return dx * dx + dy * dy < rx * rx;
  }

  function update(dt) {
    elapsed += dt;
    if (flashAlpha > 0) flashAlpha = Math.max(0, flashAlpha - dt * 2.2);
    if (shakeTime > 0) shakeTime = Math.max(0, shakeTime - dt);
    if (gameOverCooldown > 0) gameOverCooldown = Math.max(0, gameOverCooldown - dt);

    // Move clouds gently
    for (const c of clouds) {
      c.x -= c.speed * dt;
      if (c.x < -90) c.x = W + 70;
    }

    // Drift sponsor balloons gently in the background sky
    for (const b of sponsorBalloons) {
      b.x -= b.speed * dt;
      b.y = b.baseY + Math.sin(elapsed * 1.35 + b.phase) * 8;
      if (b.x < -75) {
        b.x = W + 78 + Math.random() * 65;
        b.baseY = 86 + Math.random() * 105;
      }
    }

    // Update floating bonus texts
    for (let i = floatingTexts.length - 1; i >= 0; i--) {
      const ft = floatingTexts[i];
      ft.y += ft.vy * dt;
      ft.life -= dt;
      if (ft.life <= 0) floatingTexts.splice(i, 1);
    }

    // Update particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 120 * dt;
      p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
    }

    if (state === STATE.MENU) {
      groundOffset = (groundOffset + BASE_SPEED * 0.65 * dt) % 48;
      capy.x = W * 0.5;
      capy.y = 104 + Math.sin(elapsed * 3.5) * 8;
      capy.rot = Math.sin(elapsed * 3.5) * 0.06;
      capy.wingPhase += dt * 10;
      capy.yuzuOffset = Math.sin(elapsed * 3.5 - 0.6) * 2.2;
      return;
    }

    if (state === STATE.PAUSED) return;

    if (state === STATE.GAMEOVER) {
      // Capybara falls softly onto ground after hit
      if (capy.y + capy.radiusY < PLAY_H) {
        capy.vy = Math.min(capy.vy + GRAVITY * dt, MAX_FALL);
        capy.y = Math.min(capy.y + capy.vy * dt, PLAY_H - capy.radiusY);
        capy.rot = Math.min(capy.rot + dt * 4.5, Math.PI * 0.45);
      }
      return;
    }

    // PLAYING state
    const spd = currentSpeed();
    groundOffset = (groundOffset + spd * dt) % 48;

    // Capybara kinematics
    capy.vy = Math.min(capy.vy + GRAVITY * dt, MAX_FALL);
    capy.y += capy.vy * dt;

    // Smooth rotation
    const targetRot =
      capy.vy < 0
        ? -0.34
        : Math.min((capy.vy / MAX_FALL) * 1.05, 1.05);
    capy.rot += (targetRot - capy.rot) * Math.min(1, dt * 11);

    // Wing & Yuzu bounce
    capy.wingBoost = Math.max(0, capy.wingBoost - dt * 4.5);
    capy.wingPhase += dt * (9 + capy.wingBoost * 24);
    capy.yuzuVel += (0 - capy.yuzuOffset) * 240 * dt;
    capy.yuzuVel *= Math.pow(0.06, dt);
    capy.yuzuOffset = Math.max(-11, Math.min(2, capy.yuzuOffset + capy.yuzuVel * dt));

    // Ceiling clamp
    if (capy.y - capy.radiusY < 6) {
      capy.y = 6 + capy.radiusY;
      if (capy.vy < 0) capy.vy = 0;
    }

    // Ground collision
    if (capy.y + capy.radiusY >= PLAY_H) {
      capy.y = PLAY_H - capy.radiusY;
      triggerGameOver();
      return;
    }

    // Spawn bamboo pipes
    pipeSpawnTimer -= dt;
    if (pipeSpawnTimer <= 0) {
      spawnPipe();
      const interval = Math.max(1.22, 1.56 - score * 0.008);
      pipeSpawnTimer = interval;
    }

    // Move & check pipes
    for (let i = pipes.length - 1; i >= 0; i--) {
      const p = pipes[i];
      p.x -= spd * dt;

      // Score check
      if (!p.scored && p.x + p.w * 0.5 < capy.x) {
        p.scored = true;
        addScore(1);
        playScoreSound();
      }

      // Collision check (top & bottom bamboo)
      const hitTop = circleRectCollide(
        capy.x, capy.y, capy.radiusX, capy.radiusY,
        p.x + 3, -40, p.w - 6, p.topH + 40
      );
      const bottomY = p.topH + p.gap;
      const hitBottom = circleRectCollide(
        capy.x, capy.y, capy.radiusX, capy.radiusY,
        p.x + 3, bottomY, p.w - 6, PLAY_H - bottomY + 10
      );

      if (hitTop || hitBottom) {
        triggerGameOver();
        return;
      }

      if (p.x + p.w < -60) {
        pipes.splice(i, 1);
      }
    }

    // Move & collect sponsor bonus items (Coffee / Bún Ngon)
    for (let i = pickups.length - 1; i >= 0; i--) {
      const item = pickups[i];
      item.x -= spd * dt;
      item.y = item.baseY + Math.sin(elapsed * 4.5 + item.phase) * 6;

      const dx = capy.x - item.x;
      const dy = capy.y - item.y;
      const grabR = item.r + 22;
      if (!item.collected && dx * dx + dy * dy <= grabR * grabR) {
        item.collected = true;
        addScore(2);
        playBonusSound();

        const isCoffee = item.kind === "coffee";
        if (isCoffee) coffeesCollected += 1;
        else bunsCollected += 1;

        floatingTexts.push({
          x: item.x,
          y: item.y - 16,
          vy: -56,
          text: isCoffee ? "+2 ☕ Q' Ka Fé!" : "+2 🍜 Bún Ngon!",
          color: isCoffee ? "#ffe066" : "#fff1a8",
          stroke: isCoffee ? "#8f1313" : "#6b4400",
          life: 0.95,
          maxLife: 0.95,
        });

        for (let k = 0; k < 12; k++) {
          const ang = (Math.PI * 2 * k) / 12 + Math.random() * 0.2;
          const pSpd = 65 + Math.random() * 115;
          particles.push({
            x: item.x,
            y: item.y,
            vx: Math.cos(ang) * pSpd,
            vy: Math.sin(ang) * pSpd - 25,
            r: 2.6 + Math.random() * 3.2,
            life: 0.48 + Math.random() * 0.25,
            maxLife: 0.73,
            color: isCoffee
              ? (k % 2 === 0 ? "#ff6b6b" : "#ffd166")
              : (k % 2 === 0 ? "#ffbe3b" : "#fff5cc"),
          });
        }

        pickups.splice(i, 1);
        continue;
      }

      if (item.x < -50) {
        pickups.splice(i, 1);
      }
    }
  }

  // Color interpolation helper for day -> sunset -> twilight sky
  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function lerpColor(c1, c2, t) {
    const r = Math.round(lerp(c1[0], c2[0], t));
    const g = Math.round(lerp(c1[1], c2[1], t));
    const b = Math.round(lerp(c1[2], c2[2], t));
    return `rgb(${r}, ${g}, ${b})`;
  }

  function drawSky() {
    // Cycle smoothly every 25 points
    const cycle = (score % 30) / 30;
    let topC, botC, starAlpha = 0;
    const dayTop = [110, 206, 245];
    const dayBot = [212, 246, 236];
    const sunsetTop = [235, 134, 112];
    const sunsetBot = [255, 217, 152];
    const nightTop = [30, 50, 88];
    const nightBot = [78, 115, 148];

    if (cycle < 0.45) {
      const t = Math.max(0, (cycle - 0.25) / 0.2);
      topC = lerpColor(dayTop, sunsetTop, t);
      botC = lerpColor(dayBot, sunsetBot, t);
    } else if (cycle < 0.78) {
      const t = (cycle - 0.45) / 0.33;
      topC = lerpColor(sunsetTop, nightTop, t);
      botC = lerpColor(sunsetBot, nightBot, t);
      starAlpha = t;
    } else {
      const t = (cycle - 0.78) / 0.22;
      topC = lerpColor(nightTop, dayTop, t);
      botC = lerpColor(nightBot, dayBot, t);
      starAlpha = 1 - t;
    }

    const grad = ctx.createLinearGradient(0, 0, 0, PLAY_H);
    grad.addColorStop(0, topC);
    grad.addColorStop(1, botC);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, PLAY_H);

    // Twinkling stars at twilight
    if (starAlpha > 0.05) {
      for (const s of stars) {
        const twinkle = 0.55 + 0.45 * Math.sin(elapsed * 3 + s.phase);
        ctx.fillStyle = `rgba(255, 250, 224, ${starAlpha * twinkle})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Soft sun / moon
    ctx.save();
    ctx.fillStyle = starAlpha > 0.5 ? "rgba(255, 250, 222, 0.9)" : "rgba(255, 244, 196, 0.85)";
    ctx.beginPath();
    ctx.arc(336, 98, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
    ctx.beginPath();
    ctx.arc(336, 98, 42, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Distant hills
    ctx.fillStyle = starAlpha > 0.5 ? "rgba(44, 88, 84, 0.58)" : "rgba(116, 189, 146, 0.48)";
    ctx.beginPath();
    ctx.moveTo(0, PLAY_H);
    ctx.quadraticCurveTo(95, PLAY_H - 125, 210, PLAY_H - 58);
    ctx.quadraticCurveTo(325, PLAY_H - 135, W, PLAY_H - 46);
    ctx.lineTo(W, PLAY_H);
    ctx.closePath();
    ctx.fill();

    // Closer hills
    ctx.fillStyle = starAlpha > 0.5 ? "rgba(37, 74, 65, 0.65)" : "rgba(92, 168, 118, 0.55)";
    ctx.beginPath();
    ctx.moveTo(0, PLAY_H);
    ctx.quadraticCurveTo(130, PLAY_H - 72, 260, PLAY_H - 28);
    ctx.quadraticCurveTo(355, PLAY_H - 84, W, PLAY_H - 20);
    ctx.lineTo(W, PLAY_H);
    ctx.closePath();
    ctx.fill();

    // Fluffy clouds
    for (const c of clouds) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.scale(c.scale, c.scale);
      ctx.fillStyle = starAlpha > 0.5 ? "rgba(218, 232, 245, 0.35)" : "rgba(255, 255, 255, 0.84)";
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.arc(20, -6, 22, 0, Math.PI * 2);
      ctx.arc(43, 0, 17, 0, Math.PI * 2);
      ctx.arc(20, 6, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Larger, sharper sponsor hot-air balloons drifting behind pipes
    for (const b of sponsorBalloons) {
      const img = sponsorImages[b.imgIdx];
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.globalAlpha = state === STATE.PLAYING ? 0.9 : 0.98;

      // Subtle soft halo behind balloon
      ctx.fillStyle = "rgba(255, 255, 255, 0.2)";
      ctx.beginPath();
      ctx.arc(0, 0, b.r + 5, 0, Math.PI * 2);
      ctx.fill();

      // Ropes to basket
      ctx.strokeStyle = "rgba(92, 64, 38, 0.7)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-11, b.r - 4);
      ctx.lineTo(-7, b.r + 14);
      ctx.moveTo(11, b.r - 4);
      ctx.lineTo(7, b.r + 14);
      ctx.stroke();

      // Cute woven basket
      ctx.fillStyle = "#c0844b";
      ctx.strokeStyle = "#6c4521";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(-9, b.r + 13, 18, 11, 3.5);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = "rgba(108, 69, 33, 0.45)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-8, b.r + 18.5);
      ctx.lineTo(8, b.r + 18.5);
      ctx.stroke();

      // Balloon white circle backing
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(0, 0, b.r, 0, Math.PI * 2);
      ctx.fill();

      // Clipped sponsor logo inside balloon
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, b.r - 2.5, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(img, -(b.r - 2.5), -(b.r - 2.5), (b.r - 2.5) * 2, (b.r - 2.5) * 2);
        ctx.restore();
      }

      // Crisp outer rim
      ctx.strokeStyle = b.accent;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, 0, b.r, 0, Math.PI * 2);
      ctx.stroke();

      // Soft balloon gloss highlight
      ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
      ctx.beginPath();
      ctx.ellipse(-b.r * 0.35, -b.r * 0.35, b.r * 0.22, b.r * 0.13, -0.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }

  function drawBambooSegment(x, y, w, h, capAtBottom, leafSide) {
    if (h <= 0) return;
    ctx.save();

    // Main bamboo shaft gradient
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, "#2f6e31");
    grad.addColorStop(0.24, "#67b857");
    grad.addColorStop(0.55, "#4c9942");
    grad.addColorStop(0.85, "#337533");
    grad.addColorStop(1, "#235426");

    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);

    // Subtle specular highlight
    ctx.fillStyle = "rgba(229, 255, 198, 0.25)";
    ctx.fillRect(x + 11, y, 7, h);

    // Bamboo nodes (joints)
    const nodeSpacing = 54;
    const startY = capAtBottom ? y + h - 38 : y + 38;
    const dir = capAtBottom ? -1 : 1;
    for (let ny = startY; ny > y + 8 && ny < y + h - 8; ny += dir * nodeSpacing) {
      ctx.fillStyle = "#265a28";
      ctx.fillRect(x - 2, ny - 3, w + 4, 6);
      ctx.fillStyle = "#9ad97d";
      ctx.fillRect(x - 1, ny - 1.5, w + 2, 2);
    }

    // Thick rim cap at opening
    const capH = 22;
    const capY = capAtBottom ? y + h - capH : y;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(x - 5, capY, w + 10, capH, 6);
    ctx.fill();

    ctx.strokeStyle = "#1f4e22";
    ctx.lineWidth = 2.2;
    ctx.strokeRect(x, y, w, h);
    ctx.beginPath();
    ctx.roundRect(x - 5, capY, w + 10, capH, 6);
    ctx.stroke();

    // Cute bamboo leaves sprouting near the rim
    const leafX = leafSide > 0 ? x + w + 2 : x - 2;
    const leafY = capAtBottom ? capY - 2 : capY + capH + 2;
    ctx.save();
    ctx.translate(leafX, leafY);
    ctx.scale(leafSide, capAtBottom ? -1 : 1);
    ctx.fillStyle = "#5cb84d";
    ctx.strokeStyle = "#245727";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(15, -10, 22, -2);
    ctx.quadraticCurveTo(12, 8, 0, 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  function drawPipes() {
    for (const p of pipes) {
      drawBambooSegment(p.x, 0, p.w, p.topH, true, p.leafSide);
      const bottomY = p.topH + p.gap;
      drawBambooSegment(p.x, bottomY, p.w, PLAY_H - bottomY, false, -p.leafSide);
    }
  }

  function drawGround() {
    // Soft pond-edge grass strip
    ctx.fillStyle = "#52a84b";
    ctx.fillRect(0, PLAY_H, W, 18);

    // Repeating slanted grass pattern
    ctx.fillStyle = "#76c963";
    for (let gx = -48 + (48 - groundOffset); gx < W + 48; gx += 48) {
      ctx.beginPath();
      ctx.moveTo(gx, PLAY_H);
      ctx.lineTo(gx + 22, PLAY_H);
      ctx.lineTo(gx + 10, PLAY_H + 18);
      ctx.lineTo(gx - 12, PLAY_H + 18);
      ctx.closePath();
      ctx.fill();
    }

    // Warm sandy soil + hot-spring pebbles
    const soilGrad = ctx.createLinearGradient(0, PLAY_H + 18, 0, H);
    soilGrad.addColorStop(0, "#d8b482");
    soilGrad.addColorStop(1, "#b48654");
    ctx.fillStyle = soilGrad;
    ctx.fillRect(0, PLAY_H + 18, W, GROUND_H - 18);

    // Pebbles scrolling
    ctx.fillStyle = "rgba(130, 88, 48, 0.28)";
    for (let px = -48 + (48 - groundOffset); px < W + 48; px += 48) {
      ctx.beginPath();
      ctx.ellipse(px + 14, PLAY_H + 40, 8, 4.5, 0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(px + 36, PLAY_H + 62, 6, 3.5, -0.15, 0, Math.PI * 2);
      ctx.fill();
    }

    // Top border line
    ctx.fillStyle = "#2b632a";
    ctx.fillRect(0, PLAY_H, W, 3);
  }

  function drawCapybara() {
    ctx.save();
    ctx.translate(capy.x, capy.y);
    ctx.rotate(capy.rot);

    // Little angel/chubby wing (back wing)
    const flapAngle = Math.sin(capy.wingPhase) * 0.55;

    // Back stubby legs
    ctx.fillStyle = "#7a5338";
    ctx.strokeStyle = "#472c1a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(-11, 16, 6, 4.5, 0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(9, 16, 6, 4.5, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Cute small ear (back)
    ctx.fillStyle = "#8a5f40";
    ctx.beginPath();
    ctx.ellipse(-2, -16, 5.5, 6.5, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Main chubby capybara body (bean/potato silhouette)
    const bodyGrad = ctx.createRadialGradient(-4, -6, 4, 0, 2, 30);
    bodyGrad.addColorStop(0, "#c89566");
    bodyGrad.addColorStop(0.6, "#a67248");
    bodyGrad.addColorStop(1, "#855635");

    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.moveTo(-24, 2);
    ctx.bezierCurveTo(-25, -14, -8, -19, 8, -17);
    ctx.bezierCurveTo(21, -16, 28, -8, 28, 1);
    ctx.bezierCurveTo(28, 11, 19, 17, 5, 17);
    ctx.bezierCurveTo(-12, 18, -23, 14, -24, 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Soft lighter belly patch
    ctx.fillStyle = "rgba(244, 214, 177, 0.42)";
    ctx.beginPath();
    ctx.ellipse(-3, 9, 14, 6.5, 0.05, 0, Math.PI * 2);
    ctx.fill();

    // Snout / Nose area (iconic blocky-soft capybara snout)
    ctx.fillStyle = "#7a4e32";
    ctx.beginPath();
    ctx.ellipse(23.5, 0.5, 5.5, 7.2, 0.1, 0, Math.PI * 2);
    ctx.fill();

    // Nostril
    ctx.fillStyle = "#3a2112";
    ctx.beginPath();
    ctx.ellipse(24.5, -2.5, 1.8, 1.3, -0.2, 0, Math.PI * 2);
    ctx.fill();

    // Mouth line
    ctx.strokeStyle = "#3a2112";
    ctx.lineWidth = 1.6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(25.5, 3);
    ctx.quadraticCurveTo(21, 6.5, 16.5, 5.2);
    ctx.stroke();

    // Rosy cheek
    ctx.fillStyle = "rgba(255, 138, 128, 0.45)";
    ctx.beginPath();
    ctx.ellipse(12, 4.5, 4.5, 2.8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Front ear
    ctx.fillStyle = "#986844";
    ctx.strokeStyle = "#472c1a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(4, -14.5, 5.2, 6, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#6e462b";
    ctx.beginPath();
    ctx.ellipse(4.5, -14, 2.5, 3.2, -0.25, 0, Math.PI * 2);
    ctx.fill();

    // Eyes: chill half-closed normally, X_X when bumped!
    ctx.strokeStyle = "#2b170b";
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    if (capy.hit) {
      ctx.beginPath();
      ctx.moveTo(11, -8);
      ctx.lineTo(17, -2);
      ctx.moveTo(17, -8);
      ctx.lineTo(11, -2);
      ctx.stroke();
    } else {
      // Iconic chill capybara eye
      ctx.fillStyle = "#2b170b";
      ctx.beginPath();
      ctx.ellipse(14.5, -5.2, 2.8, 2.4, 0, 0, Math.PI * 2);
      ctx.fill();
      // Tiny eye shine
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(15.4, -6, 0.9, 0, Math.PI * 2);
      ctx.fill();
      // Chill eyelid line
      ctx.beginPath();
      ctx.moveTo(10.5, -7.2);
      ctx.quadraticCurveTo(14.5, -8.5, 18.2, -6.6);
      ctx.stroke();
    }

    // Little fluffy wing on side so it feels right in Flappy Bird!
    ctx.save();
    ctx.translate(-5, 1);
    ctx.rotate(flapAngle - 0.15);
    ctx.fillStyle = "#fff7e6";
    ctx.strokeStyle = "#5a3c24";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(4, -2);
    ctx.bezierCurveTo(-5, -12, -18, -7, -15, 2);
    ctx.bezierCurveTo(-13, 8, -2, 8, 4, 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Iconic Yuzu / Mandarin orange balanced on Capybara's head!
    ctx.save();
    ctx.translate(10, -21 + capy.yuzuOffset);
    // Orange body
    const yuzuGrad = ctx.createRadialGradient(-2, -2, 1, 0, 0, 8);
    yuzuGrad.addColorStop(0, "#ffd15c");
    yuzuGrad.addColorStop(0.6, "#ff9914");
    yuzuGrad.addColorStop(1, "#d96a00");
    ctx.fillStyle = yuzuGrad;
    ctx.strokeStyle = "#6e3700";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(0, 0, 7.6, 6.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Highlight on orange
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.beginPath();
    ctx.ellipse(-2.5, -2.2, 2.2, 1.3, -0.5, 0, Math.PI * 2);
    ctx.fill();

    // Tiny green leaf on top of orange
    ctx.fillStyle = "#55b848";
    ctx.strokeStyle = "#245721";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -6.2);
    ctx.quadraticCurveTo(6, -12, 9.5, -7.2);
    ctx.quadraticCurveTo(4.5, -4, 0, -6.2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  function drawPickups() {
    for (const item of pickups) {
      ctx.save();
      ctx.translate(item.x, item.y);
      const pulse = 1 + Math.sin(elapsed * 6 + item.phase) * 0.06;
      ctx.scale(pulse, pulse);

      const isCoffee = item.kind === "coffee";

      // Glowing collectible aura badge
      const auraGrad = ctx.createRadialGradient(0, 0, 4, 0, 0, 25);
      if (isCoffee) {
        auraGrad.addColorStop(0, "rgba(255, 245, 235, 0.95)");
        auraGrad.addColorStop(0.65, "rgba(235, 76, 66, 0.38)");
        auraGrad.addColorStop(1, "rgba(235, 76, 66, 0)");
      } else {
        auraGrad.addColorStop(0, "rgba(255, 250, 224, 0.95)");
        auraGrad.addColorStop(0.65, "rgba(242, 180, 48, 0.42)");
        auraGrad.addColorStop(1, "rgba(242, 180, 48, 0)");
      }
      ctx.fillStyle = auraGrad;
      ctx.beginPath();
      ctx.arc(0, 0, 25, 0, Math.PI * 2);
      ctx.fill();

      // Inner coin ring
      ctx.fillStyle = "rgba(255, 253, 246, 0.92)";
      ctx.strokeStyle = isCoffee ? "#c81e1e" : "#c88a1e";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (isCoffee) {
        // Cute Q' Ka Fé takeaway coffee cup
        // Straw
        ctx.strokeStyle = "#c81e1e";
        ctx.lineWidth = 2.2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(2, -13);
        ctx.lineTo(5, -6);
        ctx.stroke();

        // Cup body
        ctx.fillStyle = "#fff8ee";
        ctx.strokeStyle = "#4d2c19";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-8, -5);
        ctx.lineTo(8, -5);
        ctx.lineTo(6, 10);
        ctx.lineTo(-6, 10);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Red Q' Ka Fé coffee sleeve
        ctx.fillStyle = "#d12222";
        ctx.beginPath();
        ctx.moveTo(-7.3, -0.5);
        ctx.lineTo(7.3, -0.5);
        ctx.lineTo(6.6, 5.5);
        ctx.lineTo(-6.6, 5.5);
        ctx.closePath();
        ctx.fill();

        // Tiny white Q dot on sleeve
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(0, 2.5, 1.9, 0, Math.PI * 2);
        ctx.fill();

        // Cup lid
        ctx.fillStyle = "#f2e5d5";
        ctx.strokeStyle = "#4d2c19";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(-9.5, -8.5, 19, 3.8, 2);
        ctx.fill();
        ctx.stroke();
      } else {
        // Cute steaming Bún Ngon noodle bowl
        // Rising steam wisps
        ctx.strokeStyle = "rgba(180, 130, 50, 0.7)";
        ctx.lineWidth = 1.4;
        ctx.lineCap = "round";
        for (const sx of [-4, 1, 5.5]) {
          ctx.beginPath();
          ctx.moveTo(sx, -6);
          ctx.quadraticCurveTo(sx - 2, -9.5, sx + 1, -12.5);
          ctx.stroke();
        }

        // Chopsticks resting across top
        ctx.strokeStyle = "#6e3f19";
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.moveTo(-3, -3.5);
        ctx.lineTo(12, -8.5);
        ctx.moveTo(-1, -1.5);
        ctx.lineTo(12.5, -5.2);
        ctx.stroke();

        // White vermicelli noodles mound + green herbs + golden broth hint
        ctx.fillStyle = "#fff9e8";
        ctx.strokeStyle = "#c99738";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(0, -1, 9.5, 4.5, 0, Math.PI, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#4da644";
        ctx.beginPath();
        ctx.arc(-3.5, -2.5, 1.7, 0, Math.PI * 2);
        ctx.arc(3, -3, 1.6, 0, Math.PI * 2);
        ctx.fill();

        // Golden-rimmed ceramic bowl
        ctx.fillStyle = "#3a2518";
        ctx.strokeStyle = "#c88a1e";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(-11, -1);
        ctx.lineTo(11, -1);
        ctx.quadraticCurveTo(10, 9.5, 0, 10);
        ctx.quadraticCurveTo(-10, 9.5, -11, -1);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Bowl base
        ctx.fillStyle = "#c88a1e";
        ctx.fillRect(-4.5, 9.5, 9, 2.2);
      }

      // "+2" tiny pill tag at bottom right
      ctx.fillStyle = isCoffee ? "#c81e1e" : "#c87f0a";
      ctx.beginPath();
      ctx.roundRect(4, 7, 17, 11, 5);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.font = "800 8.5px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("+2", 12.5, 12.7);

      ctx.restore();
    }
  }

  function drawFloatingTexts() {
    for (const ft of floatingTexts) {
      const alpha = Math.max(0, Math.min(1, ft.life / ft.maxLife));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = "900 15px Segoe UI, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 4;
      ctx.strokeStyle = ft.stroke;
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }
  }

  function drawParticles() {
    for (const p of particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function render() {
    ctx.save();
    if (shakeTime > 0) {
      const mag = shakeTime * 20;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }

    drawSky();
    drawPipes();
    drawPickups();
    drawParticles();
    drawGround();
    drawCapybara();
    drawFloatingTexts();

    if (flashAlpha > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${flashAlpha})`;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
  }

  // Main game loop (deltaTime capped for tab-switch safety)
  let lastTs = performance.now();
  function loop(ts) {
    const dt = Math.min((ts - lastTs) / 1000, 0.05);
    lastTs = ts;
    update(dt);
    render();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // Input handlers
  function handlePrimaryAction() {
    if (state === STATE.PLAYING) {
      flap();
    } else if (state === STATE.MENU) {
      startGame();
    } else if (state === STATE.GAMEOVER && gameOverCooldown <= 0) {
      startGame();
    }
  }

  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    ensureAudio();
    handlePrimaryAction();
  });

  // Allow tapping anywhere outside HUD buttons on iPad/tablet while playing
  document.addEventListener("pointerdown", (e) => {
    if (state !== STATE.PLAYING) return;
    if (e.target === canvas || e.target.closest("button")) return;
    e.preventDefault();
    ensureAudio();
    flap();
  });

  startBtn.addEventListener("click", startGame);
  restartBtn.addEventListener("click", startGame);
  resumeBtn.addEventListener("click", togglePause);
  pauseBtn.addEventListener("click", togglePause);

  soundBtn.addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    soundBtn.textContent = soundEnabled ? "🔊" : "🔇";
  });

  window.addEventListener("keydown", (e) => {
    if (e.repeat) return;
    if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") {
      e.preventDefault();
      handlePrimaryAction();
    } else if (e.code === "KeyP" || e.code === "Escape") {
      if (state === STATE.PLAYING || state === STATE.PAUSED) {
        togglePause();
      }
    } else if (e.code === "KeyR") {
      if (state === STATE.GAMEOVER || state === STATE.PLAYING) {
        startGame();
      }
    } else if (e.code === "KeyM") {
      soundEnabled = !soundEnabled;
      soundBtn.textContent = soundEnabled ? "🔊" : "🔇";
    }
  });

  // Auto-pause if user switches browser tabs while playing
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state === STATE.PLAYING) {
      togglePause();
    }
  });
})();
