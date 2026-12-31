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
  const GROUND_H = 84;
  const PLAY_H = H - GROUND_H;
  const LOOP_W = 1680; // 4x logical width for rich multi-landmark Lao Ghibli panorama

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

  // Deterministic PRNG for hand-painted Ghibli foliage/cloud textures
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createLayerCanvas(w, h) {
    const c = document.createElement("canvas");
    const scale = 1.5; // crisp yet memory-light on iPad Safari
    c.width = Math.round(w * scale);
    c.height = Math.round(h * scale);
    const cctx = c.getContext("2d");
    cctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (typeof cctx.roundRect !== "function") {
      cctx.roundRect = ctx.roundRect;
    }
    return { canvas: c, ctx: cctx, w, h };
  }

  function drawWrapped(targetCtx, x, fn) {
    fn(x);
    if (x < 260) fn(x + LOOP_W);
    if (x > LOOP_W - 260) fn(x - LOOP_W);
  }

  // =========================================================================
  // PRE-BAKED STUDIO GHIBLI LAOS SCENERY LAYERS
  // =========================================================================
  const CLOUD_H = 400;
  const MTN_H = 310;
  const LANDMARK_H = 330;
  const FOLIAGE_H = 165;

  const cloudLayer = createLayerCanvas(LOOP_W, CLOUD_H);
  const mountainLayer = createLayerCanvas(LOOP_W, MTN_H);
  const landmarkLayer = createLayerCanvas(LOOP_W, LANDMARK_H);
  const foliageLayer = createLayerCanvas(LOOP_W, FOLIAGE_H);

  // 1) Towering Studio Ghibli Cumulus Clouds (painterly cauliflower billows)
  function bakeClouds() {
    const c = cloudLayer.ctx;
    const rng = mulberry32(202611);

    function paintCumulusTower(cx, baseY, width, height) {
      const puffs = [];
      const cols = Math.max(7, Math.round(width / 26));
      for (let i = 0; i < cols; i++) {
        const u = cols === 1 ? 0.5 : i / (cols - 1);
        const bell = Math.sin(u * Math.PI);
        const colH = height * (0.28 + 0.72 * Math.pow(bell, 0.78)) * (0.82 + rng() * 0.3);
        const px = cx - width * 0.5 + u * width + (rng() - 0.5) * 12;
        const tiers = Math.max(3, Math.round(colH / 26));
        for (let t = 0; t <= tiers; t++) {
          const v = t / tiers;
          const py = baseY - v * colH;
          const r = (16 + (1 - v * 0.42) * 24) * (0.78 + rng() * 0.36);
          puffs.push({ x: px + (rng() - 0.5) * 14, y: py, r, v, u });
          // Add extra small cauliflower scallops along outer silhouette
          if (v > 0.35 && rng() > 0.35) {
            const ang = (rng() - 0.5) * Math.PI * 1.4 - Math.PI * 0.5;
            puffs.push({
              x: px + Math.cos(ang) * r * 0.72,
              y: py + Math.sin(ang) * r * 0.65,
              r: r * (0.45 + rng() * 0.25),
              v: Math.min(1, v + 0.12),
              u,
            });
          }
        }
      }

      // Pass 1: Cool Ghibli sky-blue underside shadow
      c.fillStyle = "rgba(154, 198, 238, 0.88)";
      for (const p of puffs) {
        c.beginPath();
        c.arc(p.x + 6, p.y + 8, p.r * 1.04, 0, Math.PI * 2);
        c.fill();
      }

      // Pass 2: Soft periwinkle-cream shadow body
      c.fillStyle = "rgba(210, 231, 248, 0.94)";
      for (const p of puffs) {
        c.beginPath();
        c.arc(p.x + 2.5, p.y + 3.5, p.r * 0.98, 0, Math.PI * 2);
        c.fill();
      }

      // Pass 3: Main sunlit warm cream-white Ghibli cloud mass (shifted slightly up-left so soft blue shadow stays cleanly underneath)
      c.fillStyle = "#faf8ec";
      for (const p of puffs) {
        c.beginPath();
        c.arc(p.x - 2, p.y - 3, p.r * 0.9, 0, Math.PI * 2);
        c.fill();
      }

      // Pass 4: Bright warm ivory sunlit crowns (upper-left sun)
      c.fillStyle = "#fffef5";
      for (const p of puffs) {
        if (p.v > 0.28) {
          c.beginPath();
          c.arc(p.x - p.r * 0.22, p.y - p.r * 0.24, p.r * 0.62, 0, Math.PI * 2);
          c.fill();
        }
      }
    }

    const banks = [
      { x: 96, y: 360, w: 255, h: 278 },
      { x: 348, y: 365, w: 235, h: 235 },
      { x: 585, y: 362, w: 265, h: 268 },
      { x: 845, y: 366, w: 245, h: 238 },
      { x: 1095, y: 358, w: 260, h: 274 },
      { x: 1365, y: 364, w: 245, h: 246 },
      { x: 1585, y: 362, w: 215, h: 222 },
    ];
    for (const b of banks) {
      drawWrapped(c, b.x, (wx) => paintCumulusTower(wx, b.y, b.w, b.h));
    }

    const mist = c.createLinearGradient(0, CLOUD_H - 85, 0, CLOUD_H);
    mist.addColorStop(0, "rgba(235, 247, 255, 0)");
    mist.addColorStop(1, "rgba(225, 245, 255, 0.72)");
    c.fillStyle = mist;
    c.fillRect(0, CLOUD_H - 85, LOOP_W, 85);
  }

  // 2) Misty Blue-Green Mountains + Dramatic Vang Vieng Karst Peaks
  function bakeMountains() {
    const c = mountainLayer.ctx;
    const rng = mulberry32(202602);
    const H_M = MTN_H;

    // Far misty ridge (blue-lavender aerial perspective)
    const farPts = [
      [0, 185], [140, 148], [290, 178], [430, 128], [520, 92], [585, 138],
      [660, 74], [735, 142], [860, 152], [1020, 122], [1190, 165],
      [1330, 108], [1465, 148], [1565, 118], [1680, 185]
    ];
    const farGrad = c.createLinearGradient(0, 65, 0, H_M);
    farGrad.addColorStop(0, "#7eb5d6");
    farGrad.addColorStop(0.55, "#6aa8be");
    farGrad.addColorStop(1, "#5596a3");
    c.fillStyle = farGrad;
    c.beginPath();
    c.moveTo(0, H_M);
    c.lineTo(farPts[0][0], farPts[0][1]);
    for (let i = 0; i < farPts.length - 1; i++) {
      const [x1, y1] = farPts[i];
      const [x2, y2] = farPts[i + 1];
      const mx = (x1 + x2) * 0.5;
      const my = (y1 + y2) * 0.5;
      c.quadraticCurveTo(x1, y1, mx, my);
    }
    c.lineTo(LOOP_W, farPts[farPts.length - 1][1]);
    c.lineTo(LOOP_W, H_M);
    c.closePath();
    c.fill();

    // Dramatic Vang Vieng limestone karst spires (iconic steep Lao peaks)
    function drawKarstPeak(px, peakY, baseW, tint) {
      c.save();
      const grad = c.createLinearGradient(px - baseW * 0.4, peakY, px + baseW * 0.4, H_M);
      grad.addColorStop(0, tint.light);
      grad.addColorStop(0.45, tint.mid);
      grad.addColorStop(1, tint.dark);
      c.fillStyle = grad;
      c.beginPath();
      c.moveTo(px - baseW * 0.55, H_M);
      c.bezierCurveTo(
        px - baseW * 0.42, H_M - (H_M - peakY) * 0.45,
        px - baseW * 0.24, peakY + 26,
        px - baseW * 0.08, peakY + 4
      );
      c.quadraticCurveTo(px, peakY - 4, px + baseW * 0.1, peakY + 10);
      c.bezierCurveTo(
        px + baseW * 0.24, peakY + 34,
        px + baseW * 0.42, H_M - (H_M - peakY) * 0.4,
        px + baseW * 0.55, H_M
      );
      c.closePath();
      c.fill();

      // Shaded right cliff face for dramatic depth
      c.fillStyle = "rgba(38, 88, 96, 0.28)";
      c.beginPath();
      c.moveTo(px + 2, peakY + 2);
      c.quadraticCurveTo(px + baseW * 0.15, peakY + 40, px + baseW * 0.12, H_M);
      c.lineTo(px + baseW * 0.55, H_M);
      c.bezierCurveTo(
        px + baseW * 0.42, H_M - (H_M - peakY) * 0.4,
        px + baseW * 0.24, peakY + 34,
        px + baseW * 0.1, peakY + 10
      );
      c.closePath();
      c.fill();

      // Painterly Ghibli foliage dabs dappled over karst slopes
      c.beginPath();
      c.moveTo(px - baseW * 0.55, H_M);
      c.bezierCurveTo(
        px - baseW * 0.42, H_M - (H_M - peakY) * 0.45,
        px - baseW * 0.24, peakY + 26,
        px - baseW * 0.08, peakY + 4
      );
      c.quadraticCurveTo(px, peakY - 4, px + baseW * 0.1, peakY + 10);
      c.bezierCurveTo(
        px + baseW * 0.24, peakY + 34,
        px + baseW * 0.42, H_M - (H_M - peakY) * 0.4,
        px + baseW * 0.55, H_M
      );
      c.closePath();
      c.clip();
      for (let d = 0; d < 28; d++) {
        const kx = px + (rng() - 0.5) * baseW * 0.85;
        const ky = peakY + 14 + rng() * (H_M - peakY - 22);
        c.fillStyle = d % 2 === 0 ? "rgba(110, 184, 142, 0.34)" : "rgba(44, 108, 102, 0.3)";
        c.beginPath();
        c.ellipse(kx, ky, 9 + rng() * 14, 5 + rng() * 8, (rng() - 0.5) * 0.5, 0, Math.PI * 2);
        c.fill();
      }
      c.restore();
    }

    const karstTint = { light: "#65ab9e", mid: "#4b918a", dark: "#357573" };
    const karsts = [
      { x: 545, y: 74, w: 150 },
      { x: 630, y: 50, w: 165 },
      { x: 705, y: 92, w: 140 },
      { x: 1380, y: 66, w: 170 },
      { x: 1470, y: 84, w: 155 },
    ];
    for (const k of karsts) {
      drawWrapped(c, k.x, (wx) => drawKarstPeak(wx, k.y, k.w, karstTint));
    }

    // Main Ghibli rolling forested hills (matching the lush teal-green mountain on left of ref image)
    function hillY(x) {
      const a = (x / LOOP_W) * Math.PI * 2;
      return (
        162 +
        Math.sin(a * 3 - 0.9) * 44 +
        Math.sin(a * 5 + 1.1) * 18 +
        Math.cos(a * 2 + 0.4) * 16
      );
    }

    const hillGrad = c.createLinearGradient(0, 95, 0, H_M);
    hillGrad.addColorStop(0, "#4f9f8e");
    hillGrad.addColorStop(0.5, "#3f8d7e");
    hillGrad.addColorStop(1, "#2f7568");

    c.save();
    c.beginPath();
    c.moveTo(0, H_M);
    for (let x = 0; x <= LOOP_W; x += 12) {
      c.lineTo(x, hillY(x));
    }
    c.lineTo(LOOP_W, H_M);
    c.closePath();
    c.fillStyle = hillGrad;
    c.fill();

    // Clip painterly Ghibli foliage dabs inside the mountain slopes (just like reference image!)
    c.clip();
    const dabColors = [
      "rgba(96, 174, 134, 0.58)",
      "rgba(75, 152, 126, 0.55)",
      "rgba(120, 192, 138, 0.45)",
      "rgba(47, 114, 108, 0.42)",
    ];
    for (let i = 0; i < 420; i++) {
      const dx = rng() * LOOP_W;
      const topY = hillY(dx);
      const dy = topY + 6 + rng() * (H_M - topY - 10);
      const rx = 10 + rng() * 20;
      const ry = 6 + rng() * 11;
      c.fillStyle = dabColors[Math.floor(rng() * dabColors.length)];
      c.beginPath();
      c.ellipse(dx, dy, rx, ry, (rng() - 0.5) * 0.4, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();

    // Subtle sunlit mist along valley base
    const valleyMist = c.createLinearGradient(0, H_M - 85, 0, H_M);
    valleyMist.addColorStop(0, "rgba(218, 244, 232, 0)");
    valleyMist.addColorStop(1, "rgba(182, 224, 198, 0.4)");
    c.fillStyle = valleyMist;
    c.fillRect(0, H_M - 85, LOOP_W, 85);
  }

  // Helper: Draw a Ghibli palm tree
  function drawPalmTree(c, x, baseY, height, lean) {
    c.save();
    const topX = x + lean;
    const topY = baseY - height;
    // Curved trunk
    c.strokeStyle = "#6c5b43";
    c.lineWidth = 4.2;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(x, baseY);
    c.quadraticCurveTo(x + lean * 0.35, baseY - height * 0.55, topX, topY);
    c.stroke();

    c.strokeStyle = "#8f7a5a";
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(x - 1, baseY);
    c.quadraticCurveTo(x + lean * 0.35 - 1, baseY - height * 0.55, topX - 0.8, topY);
    c.stroke();

    // Fronds
    const angles = [-2.55, -2.0, -1.35, -0.75, -0.25, 0.35];
    for (const ang of angles) {
      const len = 18 + Math.abs(Math.cos(ang)) * 8;
      const fx = topX + Math.cos(ang) * len;
      const fy = topY + Math.sin(ang) * len + 6;
      c.strokeStyle = "#2d783d";
      c.lineWidth = 3.2;
      c.beginPath();
      c.moveTo(topX, topY);
      c.quadraticCurveTo((topX + fx) * 0.5, topY + Math.sin(ang) * len * 0.45 - 4, fx, fy);
      c.stroke();
      c.strokeStyle = "#5cb34d";
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(topX, topY);
      c.quadraticCurveTo((topX + fx) * 0.5, topY + Math.sin(ang) * len * 0.45 - 5, fx, fy - 1);
      c.stroke();
    }
    c.restore();
  }

  // Helper: Draw a traditional Ghibli Lao village house (cream wall + terracotta roof)
  function drawLaoHouse(c, x, baseY, scale) {
    c.save();
    c.translate(x, baseY);
    c.scale(scale, scale);

    // Cream house body
    c.fillStyle = "#efe4ce";
    c.fillRect(-18, -22, 36, 22);
    // Shaded right wall
    c.fillStyle = "#d5c6ab";
    c.fillRect(3, -22, 15, 22);
    // Wooden eaves shadow
    c.fillStyle = "rgba(88, 56, 36, 0.35)";
    c.fillRect(-18, -22, 36, 4);

    // Windows
    c.fillStyle = "#5d4636";
    c.fillRect(-12, -14, 6, 7);
    c.fillRect(-2, -14, 6, 7);
    c.fillStyle = "#7a5b44";
    c.fillRect(8, -14, 5, 7);

    // Terracotta pitched Lao roof
    c.fillStyle = "#c97452";
    c.beginPath();
    c.moveTo(-24, -20);
    c.lineTo(-4, -37);
    c.lineTo(10, -37);
    c.lineTo(25, -20);
    c.closePath();
    c.fill();

    // Sunlit left roof plane
    c.fillStyle = "#df8d66";
    c.beginPath();
    c.moveTo(-24, -20);
    c.lineTo(-4, -37);
    c.lineTo(4, -20);
    c.closePath();
    c.fill();

    // Roof ridge trim
    c.strokeStyle = "#8a422b";
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(-24, -20);
    c.lineTo(-4, -37);
    c.lineTo(10, -37);
    c.lineTo(25, -20);
    c.stroke();

    c.restore();
  }

  // Helper: Draw a golden miniature spire for Pha That Luang
  function drawMiniStupa(c, x, baseY, h, w) {
    c.save();
    const grad = c.createLinearGradient(x - w, baseY - h, x + w, baseY);
    grad.addColorStop(0, "#fff29e");
    grad.addColorStop(0.5, "#f0bd42");
    grad.addColorStop(1, "#c4841c");
    c.fillStyle = grad;
    c.beginPath();
    c.moveTo(x, baseY - h);
    c.lineTo(x + w * 0.28, baseY - h * 0.45);
    c.lineTo(x + w * 0.6, baseY - h * 0.25);
    c.lineTo(x + w * 0.85, baseY);
    c.lineTo(x - w * 0.85, baseY);
    c.lineTo(x - w * 0.6, baseY - h * 0.25);
    c.lineTo(x - w * 0.28, baseY - h * 0.45);
    c.closePath();
    c.fill();
    c.restore();
  }

  // Landmark 1: PHA THAT LUANG (Vientiane — gleaming golden stupa)
  function drawPhaThatLuang(c, cx, baseY) {
    c.save();
    c.translate(cx, baseY);

    // Soft warm Ghibli sun glow behind the golden stupa
    const glow = c.createRadialGradient(0, -105, 8, 0, -105, 95);
    glow.addColorStop(0, "rgba(255, 248, 196, 0.55)");
    glow.addColorStop(0.6, "rgba(255, 230, 140, 0.18)");
    glow.addColorStop(1, "rgba(255, 230, 140, 0)");
    c.fillStyle = glow;
    c.beginPath();
    c.arc(0, -105, 95, 0, Math.PI * 2);
    c.fill();

    // Lower golden cloister terraces
    const baseGrad = c.createLinearGradient(-84, -45, 84, 0);
    baseGrad.addColorStop(0, "#f9df7b");
    baseGrad.addColorStop(0.52, "#e8b33c");
    baseGrad.addColorStop(1, "#bf801c");
    c.fillStyle = baseGrad;
    c.fillRect(-82, -26, 164, 28);
    c.fillRect(-66, -46, 132, 22);
    c.fillRect(-46, -64, 92, 20);

    // Decorative terrace line highlights
    c.fillStyle = "#fff4b2";
    c.fillRect(-82, -26, 164, 3);
    c.fillRect(-66, -46, 132, 3);
    c.fillRect(-46, -64, 92, 3);
    c.fillStyle = "rgba(150, 92, 16, 0.35)";
    c.fillRect(-66, -30, 132, 4);
    c.fillRect(-46, -50, 92, 4);

    // Ring of surrounding miniature golden spires (iconic That Luang silhouette!)
    const minis = [
      [-74, -25, 36, 10], [-56, -45, 32, 9], [-40, -45, 28, 8],
      [-26, -62, 26, 7], [26, -62, 26, 7],
      [40, -45, 28, 8], [56, -45, 32, 9], [74, -25, 36, 10],
    ];
    for (const [mx, my, mh, mw] of minis) {
      drawMiniStupa(c, mx, my, mh, mw);
    }

    // Iconic central curved lotus-bud golden stupa dome
    const domeGrad = c.createLinearGradient(-34, -140, 34, -62);
    domeGrad.addColorStop(0, "#fff5ae");
    domeGrad.addColorStop(0.38, "#f7ca4d");
    domeGrad.addColorStop(0.75, "#de9f28");
    domeGrad.addColorStop(1, "#b87616");
    c.fillStyle = domeGrad;
    c.beginPath();
    c.moveTo(-36, -62);
    c.bezierCurveTo(-35, -94, -20, -118, -9, -138);
    c.lineTo(9, -138);
    c.bezierCurveTo(20, -118, 35, -94, 36, -62);
    c.closePath();
    c.fill();

    // Sunlit vertical facet highlight on left of dome
    c.fillStyle = "rgba(255, 253, 224, 0.55)";
    c.beginPath();
    c.moveTo(-22, -64);
    c.bezierCurveTo(-20, -92, -11, -114, -4, -136);
    c.lineTo(1, -136);
    c.bezierCurveTo(-4, -114, -10, -92, -10, -64);
    c.closePath();
    c.fill();

    // Tiered lotus collar & tall gilded needle spire
    c.fillStyle = "#f4be3a";
    c.fillRect(-13, -142, 26, 6);
    c.fillStyle = "#fff199";
    c.fillRect(-10, -147, 20, 5);

    const spireGrad = c.createLinearGradient(-8, -204, 8, -146);
    spireGrad.addColorStop(0, "#fff8c7");
    spireGrad.addColorStop(0.55, "#f5c23e");
    spireGrad.addColorStop(1, "#c7861a");
    c.fillStyle = spireGrad;
    c.beginPath();
    c.moveTo(0, -204);
    c.lineTo(6.5, -147);
    c.lineTo(-6.5, -147);
    c.closePath();
    c.fill();

    // Subtle warm ink outline so it reads crisply against clouds
    c.strokeStyle = "rgba(155, 102, 22, 0.45)";
    c.lineWidth = 1.1;
    c.beginPath();
    c.moveTo(0, -204);
    c.lineTo(6.5, -147);
    c.lineTo(9, -138);
    c.bezierCurveTo(20, -118, 35, -94, 36, -62);
    c.stroke();

    c.restore();
  }

  // Landmark 2: PATUXAI (Vientiane Victory Monument)
  function drawPatuxai(c, cx, baseY) {
    c.save();
    c.translate(cx, baseY);

    // Main sandstone triumphal arch body
    const wallGrad = c.createLinearGradient(-56, -110, 56, 0);
    wallGrad.addColorStop(0, "#f6e7cb");
    wallGrad.addColorStop(0.6, "#e5cca2");
    wallGrad.addColorStop(1, "#c6a575");
    c.fillStyle = wallGrad;
    c.fillRect(-54, -108, 108, 108);

    // Ornate carved horizontal cornices & eaves
    c.fillStyle = "#cfa56d";
    c.fillRect(-60, -112, 120, 8);
    c.fillStyle = "#fff1d6";
    c.fillRect(-60, -112, 120, 2.5);
    c.fillStyle = "#c98e4b";
    c.fillRect(-58, -76, 116, 6);

    // Grand central archway opening (seeing bright sky/trees through)
    c.fillStyle = "#91b8a8";
    c.beginPath();
    c.moveTo(-21, 0);
    c.lineTo(-21, -48);
    c.arc(0, -48, 21, Math.PI, 0);
    c.lineTo(21, 0);
    c.closePath();
    c.fill();

    // Archway inner shadow depth
    c.strokeStyle = "#8a6740";
    c.lineWidth = 3.5;
    c.beginPath();
    c.moveTo(-21, 0);
    c.lineTo(-21, -48);
    c.arc(0, -48, 21, Math.PI, 0);
    c.lineTo(21, 0);
    c.stroke();

    // Side decorative arches & upper gallery windows
    c.fillStyle = "#87643e";
    for (const sx of [-42, -31, 31, 42]) {
      c.beginPath();
      c.roundRect(sx - 3.5, -100, 7, 16, 3);
      c.fill();
    }
    for (const sx of [-38, 38]) {
      c.beginPath();
      c.moveTo(sx - 7, -18);
      c.lineTo(sx - 7, -46);
      c.arc(sx, -46, 7, Math.PI, 0);
      c.lineTo(sx + 7, -18);
      c.closePath();
      c.fill();
    }

    // Helper for Patuxai's iconic Lao lotus-tiered Mondop roof towers
    function drawMondopTower(tx, ty, scale) {
      c.save();
      c.translate(tx, ty);
      c.scale(scale, scale);
      // Base pavilion
      c.fillStyle = "#f0dcb8";
      c.fillRect(-12, -16, 24, 16);
      c.fillStyle = "#8d663c";
      c.fillRect(-4, -12, 8, 12);
      // 3 stacked ornate Lao curved roofs (terracotta + gold trim)
      const tiers = [
        { y: -16, w: 18, h: 10 },
        { y: -26, w: 13.5, h: 9 },
        { y: -35, w: 9, h: 8 },
      ];
      for (const t of tiers) {
        c.fillStyle = "#b85c3c";
        c.beginPath();
        c.moveTo(-t.w, t.y);
        c.quadraticCurveTo(-t.w * 0.45, t.y - t.h * 0.4, 0, t.y - t.h);
        c.quadraticCurveTo(t.w * 0.45, t.y - t.h * 0.4, t.w, t.y);
        c.closePath();
        c.fill();
        c.strokeStyle = "#f4cb5a";
        c.lineWidth = 1.4;
        c.stroke();
      }
      // Golden finial spire
      c.fillStyle = "#f6cc52";
      c.beginPath();
      c.moveTo(0, -56);
      c.lineTo(3, -42);
      c.lineTo(-3, -42);
      c.closePath();
      c.fill();
      c.restore();
    }

    // 5 traditional towers: 2 outer, 2 inner-back, 1 grand center
    drawMondopTower(-44, -112, 0.72);
    drawMondopTower(44, -112, 0.72);
    drawMondopTower(-22, -112, 0.56);
    drawMondopTower(22, -112, 0.56);
    drawMondopTower(0, -112, 1.05);

    c.restore();
  }

  // Landmark 3: WAT XIENG THONG (Luang Prabang — sweeping multi-tiered curved roofs)
  function drawWatXiengThong(c, cx, baseY) {
    c.save();
    c.translate(cx, baseY);

    // Temple crimson & gold sanctuary body
    c.fillStyle = "#913226";
    c.fillRect(-52, -46, 104, 46);
    c.fillStyle = "#d99e32";
    // Golden temple columns
    for (const px of [-42, -24, -6, 12, 30, 44]) {
      c.fillRect(px - 2.5, -42, 5, 42);
    }

    // Sweeping low-hanging curved Luang Prabang roof tiers (back to front)
    function drawSweepingRoof(yTop, halfW, dropH, fillC) {
      c.fillStyle = fillC;
      c.beginPath();
      c.moveTo(0, yTop);
      c.bezierCurveTo(halfW * 0.36, yTop + dropH * 0.25, halfW * 0.72, yTop + dropH * 0.78, halfW, yTop + dropH);
      c.lineTo(halfW - 6, yTop + dropH + 5);
      c.lineTo(-halfW + 6, yTop + dropH + 5);
      c.lineTo(-halfW, yTop + dropH);
      c.bezierCurveTo(-halfW * 0.72, yTop + dropH * 0.78, -halfW * 0.36, yTop + dropH * 0.25, 0, yTop);
      c.closePath();
      c.fill();

      // Golden ornamental roof edges (Chofa & Naga eaves)
      c.strokeStyle = "#f7cf54";
      c.lineWidth = 2.4;
      c.beginPath();
      c.moveTo(-halfW - 4, yTop + dropH - 3);
      c.quadraticCurveTo(-halfW * 0.55, yTop + dropH * 0.7, 0, yTop);
      c.quadraticCurveTo(halfW * 0.55, yTop + dropH * 0.7, halfW + 4, yTop + dropH - 3);
      c.stroke();
    }

    drawSweepingRoof(-112, 76, 68, "#a6432b");
    drawSweepingRoof(-96, 60, 56, "#c25335");
    drawSweepingRoof(-78, 42, 42, "#d4653f");

    // Gilded triangular front gable (mặt tiền chạm khắc vàng)
    c.fillStyle = "#f3c142";
    c.beginPath();
    c.moveTo(0, -76);
    c.lineTo(24, -40);
    c.lineTo(-24, -40);
    c.closePath();
    c.fill();
    c.fillStyle = "#8a291e";
    c.beginPath();
    c.moveTo(0, -68);
    c.lineTo(16, -43);
    c.lineTo(-16, -43);
    c.closePath();
    c.fill();

    // Iconic Dok So Fa golden finial cluster atop the main ridge
    c.fillStyle = "#ffdf6b";
    c.strokeStyle = "#a66c12";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(0, -138);
    c.lineTo(4.5, -112);
    c.lineTo(-4.5, -112);
    c.closePath();
    c.fill();
    c.stroke();

    // Flanking small stupa beside the Wat
    drawMiniStupa(c, -86, -6, 44, 12);

    c.restore();
  }

  // Landmark 4: KUANG SI WATERFALL (Luang Prabang — tiered turquoise travertine falls)
  function drawKuangSiFalls(c, cx, baseY) {
    c.save();
    c.translate(cx, baseY);

    // Mossy tiered limestone cliff mass
    const rockGrad = c.createLinearGradient(-72, -135, 72, 0);
    rockGrad.addColorStop(0, "#5e8f6e");
    rockGrad.addColorStop(0.5, "#749272");
    rockGrad.addColorStop(1, "#4c6f59");
    c.fillStyle = rockGrad;
    c.beginPath();
    c.moveTo(-78, 0);
    c.quadraticCurveTo(-70, -75, -42, -124);
    c.quadraticCurveTo(0, -142, 44, -120);
    c.quadraticCurveTo(72, -74, 80, 0);
    c.closePath();
    c.fill();

    // Warm travertine limestone ledges
    const ledges = [
      { x: 0, y: -96, w: 36, h: 12 },
      { x: -12, y: -64, w: 50, h: 14 },
      { x: 6, y: -32, w: 66, h: 16 },
    ];
    for (const l of ledges) {
      c.fillStyle = "#b8ab8a";
      c.beginPath();
      c.ellipse(l.x, l.y, l.w, l.h, 0, 0, Math.PI * 2);
      c.fill();
      // Glowing milky-turquoise pool surface
      c.fillStyle = "#5ee0de";
      c.beginPath();
      c.ellipse(l.x, l.y - 2, l.w - 4, l.h - 4, 0, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#a8faf6";
      c.beginPath();
      c.ellipse(l.x - 4, l.y - 3, l.w * 0.55, l.h * 0.38, 0, 0, Math.PI * 2);
      c.fill();
    }

    // Silky cascading water curtains
    function drawCascade(x, yTop, w, h) {
      const wGrad = c.createLinearGradient(0, yTop, 0, yTop + h);
      wGrad.addColorStop(0, "rgba(255, 255, 255, 0.94)");
      wGrad.addColorStop(0.6, "rgba(182, 248, 250, 0.85)");
      wGrad.addColorStop(1, "rgba(255, 255, 255, 0.95)");
      c.fillStyle = wGrad;
      c.beginPath();
      c.roundRect(x - w * 0.5, yTop, w, h, 4);
      c.fill();

      // Vertical silky water streaks
      c.strokeStyle = "rgba(105, 212, 224, 0.55)";
      c.lineWidth = 1.4;
      for (let sx = -w * 0.35; sx <= w * 0.35; sx += 4.5) {
        c.beginPath();
        c.moveTo(x + sx, yTop + 2);
        c.lineTo(x + sx, yTop + h - 2);
        c.stroke();
      }
    }

    drawCascade(-4, -124, 22, 28);
    drawCascade(-16, -94, 26, 30);
    drawCascade(14, -92, 16, 28);
    drawCascade(-22, -62, 22, 30);
    drawCascade(10, -60, 28, 30);
    drawCascade(-6, -30, 38, 30);

    // Misty glowing spray at the bottom turquoise lagoon
    const mist = c.createRadialGradient(0, -8, 6, 0, -8, 52);
    mist.addColorStop(0, "rgba(224, 255, 255, 0.72)");
    mist.addColorStop(1, "rgba(180, 248, 250, 0)");
    c.fillStyle = mist;
    c.beginPath();
    c.ellipse(0, -8, 56, 22, 0, 0, Math.PI * 2);
    c.fill();

    c.restore();
  }

  // 3) Bake Landmarks + Lao Village Houses + Tropical Palms
  function bakeLandmarks() {
    const c = landmarkLayer.ctx;
    const baseY = LANDMARK_H - 54;

    // 1. Pha That Luang (gleaming right above the treeline on Start screen!)
    drawWrapped(c, 310, (wx) => drawPhaThatLuang(c, wx, baseY - 6));

    // 2. Patuxai Victory Monument
    drawWrapped(c, 742, (wx) => drawPatuxai(c, wx, baseY + 6));

    // 3. Wat Xieng Thong (Luang Prabang)
    drawWrapped(c, 1152, (wx) => drawWatXiengThong(c, wx, baseY + 4));

    // 4. Kuang Si Turquoise Waterfall
    drawWrapped(c, 1515, (wx) => drawKuangSiFalls(c, wx, baseY + 10));

    // Tall graceful Lao sugar/coconut palms
    const palms = [
      [112, baseY + 18, 84, -8],
      [446, baseY + 20, 78, 10],
      [648, baseY + 20, 82, -9],
      [838, baseY + 20, 78, 11],
      [1040, baseY + 20, 76, -7],
      [1262, baseY + 20, 80, 9],
      [1624, baseY + 18, 78, -8],
    ];
    for (const [px, py, ph, lean] of palms) {
      drawWrapped(c, px, (wx) => drawPalmTree(c, wx, py, ph, lean));
    }

    // Back organic foliage strip tucking landmark bases smoothly into forest
    const rng = mulberry32(202603);
    for (let x = 0; x < LOOP_W; x += 20) {
      const r = 16 + rng() * 14;
      const y = baseY + 16 + (rng() - 0.5) * 14;
      drawWrapped(c, x, (wx) => {
        c.fillStyle = "#2b7b44";
        c.beginPath();
        c.arc(wx, y, r, 0, Math.PI * 2);
        c.fill();
        for (let k = 0; k < 4; k++) {
          const ang = (k / 4) * Math.PI * 2 + rng() * 0.7;
          c.fillStyle = k % 2 === 0 ? "#439d4f" : "#5bb754";
          c.beginPath();
          c.arc(wx + Math.cos(ang) * r * 0.42, y - 3 + Math.sin(ang) * r * 0.35, r * 0.48, 0, Math.PI * 2);
          c.fill();
        }
      });
    }
  }

  // Helper: Draw delicate white-and-gold Dok Champa (Frangipani — National Flower of Laos)
  function drawDokChampa(c, x, y, r) {
    c.save();
    c.translate(x, y);
    for (let i = 0; i < 5; i++) {
      c.rotate((Math.PI * 2) / 5);
      c.fillStyle = "#fffef7";
      c.beginPath();
      c.ellipse(0, -r * 0.65, r * 0.38, r * 0.62, 0.18, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#ffd54f";
      c.beginPath();
      c.ellipse(0, -r * 0.28, r * 0.2, r * 0.28, 0.15, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = "#f5a623";
    c.beginPath();
    c.arc(0, 0, r * 0.22, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  // 4) Foreground Lush Painterly Ghibli Forest Canopy + Lao Village Houses + Dok Champa
  function bakeFoliage() {
    const c = foliageLayer.ctx;
    const rng = mulberry32(202614);
    const H_F = FOLIAGE_H;

    // Helper: painterly multi-lobe Ghibli leafy tree crown (organic, not smooth circles)
    function paintGhibliCanopy(cx, cy, radius, darkC, midC, lightC) {
      // Base shadow silhouette
      c.fillStyle = darkC;
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + rng() * 0.4;
        const dist = radius * (0.28 + rng() * 0.25);
        c.beginPath();
        c.arc(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist * 0.75 + 3, radius * (0.42 + rng() * 0.16), 0, Math.PI * 2);
        c.fill();
      }
      // Mid foliage body clusters
      c.fillStyle = midC;
      for (let i = 0; i < 7; i++) {
        const ang = (i / 7) * Math.PI * 2 + rng() * 0.5;
        const dist = radius * (0.2 + rng() * 0.34);
        c.beginPath();
        c.arc(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist * 0.72, radius * (0.34 + rng() * 0.14), 0, Math.PI * 2);
        c.fill();
      }
      // Sunlit upper-left Ghibli leaf dabs
      c.fillStyle = lightC;
      for (let i = 0; i < 5; i++) {
        const lx = cx - radius * 0.15 + (rng() - 0.5) * radius * 0.72;
        const ly = cy - radius * 0.28 + (rng() - 0.5) * radius * 0.45;
        c.beginPath();
        c.arc(lx, ly, radius * (0.18 + rng() * 0.12), 0, Math.PI * 2);
        c.fill();
      }
    }

    // Back forest canopy treeline (kept gently undulating so landmarks shine behind!)
    for (let x = 0; x < LOOP_W; x += 28) {
      const topH = 44 + Math.sin((x / LOOP_W) * Math.PI * 12) * 14 + rng() * 20;
      const r = 19 + rng() * 11;
      drawWrapped(c, x, (wx) => {
        c.fillStyle = "#226439";
        c.fillRect(wx - r, H_F - topH, r * 2, topH);
        paintGhibliCanopy(wx, H_F - topH, r, "#226439", "#348a48", "#58b552");
      });
    }

    // Traditional Lao tiled-roof village houses nestled visibly among the Ghibli trees!
    const houses = [
      [92, H_F - 20, 0.94],
      [152, H_F - 32, 0.64],
      [276, H_F - 24, 0.86],
      [344, H_F - 18, 0.94],
      [548, H_F - 22, 0.84],
      [938, H_F - 20, 0.92],
      [1002, H_F - 28, 0.72],
      [1330, H_F - 22, 0.88],
    ];
    for (const [hx, hy, hs] of houses) {
      drawWrapped(c, hx, (wx) => drawLaoHouse(c, wx, hy, hs));
    }

    // Foreground low leafy shrubs tucking around house bases
    for (let x = 0; x < LOOP_W; x += 22) {
      const topH = 16 + Math.cos((x / LOOP_W) * Math.PI * 16) * 8 + rng() * 14;
      const r = 13 + rng() * 8;
      drawWrapped(c, x, (wx) => {
        paintGhibliCanopy(wx, H_F - topH, r, "#28733d", "#45a44d", "#7ed158");
      });
    }

    // Solid rich deep foliage base right behind the grass line
    c.fillStyle = "#266b38";
    c.fillRect(0, H_F - 14, LOOP_W, 14);

    // Occasional delicate Dok Champa (Frangipani) blossoms
    for (let i = 0; i < 22; i++) {
      const fx = 38 + i * 76 + (rng() - 0.5) * 28;
      const fy = H_F - 12 - rng() * 18;
      drawWrapped(c, fx, (wx) => drawDokChampa(c, wx, fy, 4.3 + rng() * 1.2));
    }
  }

  bakeClouds();
  bakeMountains();
  bakeLandmarks();
  bakeFoliage();

  // =========================================================================
  // GAME STATE & PHYSICS
  // =========================================================================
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
  let worldScroll = 0;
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

  // Obstacles (Khene), pickups & particles
  let pipes = [];
  let pickups = [];
  let floatingTexts = [];
  let pipeCount = 0;
  let coffeesCollected = 0;
  let bunsCollected = 0;
  let pipeSpawnTimer = 0;
  let particles = [];

  // Sponsor hot-air balloons drifting gently over Vang Vieng / Lao mountains
  const sponsorImages = [new Image(), new Image()];
  sponsorImages[0].src = "sponsor-qkafe.png";
  sponsorImages[1].src = "sponsor-bunngon.png";

  const sponsorBalloons = [
    { x: 74, y: 96, baseY: 96, r: 34, speed: 15, imgIdx: 0, phase: 0.3, accent: "#c81e1e" },
    { x: 344, y: 120, baseY: 120, r: 35, speed: 12.5, imgIdx: 1, phase: 2.4, accent: "#c8922b" },
  ];

  const stars = Array.from({ length: 30 }, (_, i) => ({
    x: (i * 73 + 29) % W,
    y: (i * 41 + 17) % 245,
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
        bonusSummaryEl.textContent = `ໄດ້ຊີມແລ້ວ: ☕ Q' Ka Fé ×${coffeesCollected}  ·  🍜 Bún Ngon ×${bunsCollected}`;
        bonusSummaryEl.classList.remove("hidden");
      } else {
        bonusSummaryEl.classList.add("hidden");
      }
    }

    let medalText = "";
    if (score >= 50) medalText = "💎 ຄາປີບາຣາ ຕຳນານ";
    else if (score >= 30) medalText = "🥇 ຄາປີບາຣາ ຄຳ";
    else if (score >= 15) medalText = "🥈 ຄາປີບາຣາ ເງິນ";
    else if (score >= 5) medalText = "🥉 ຄາປີບາຣາ ທອງແດງ";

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
    const minTop = 86;
    const maxTop = PLAY_H - gap - 78;
    const topH = minTop + Math.random() * (maxTop - minTop);
    const pipeX = W + 48;
    const pipeW = 68;
    pipeCount += 1;
    pipes.push({
      x: pipeX,
      w: pipeW,
      topH,
      gap,
      scored: false,
      mouthDir: pipeCount % 2 === 0 ? -1 : 1,
    });

    // Spawn collectible sponsor treat (Coffee or Bún Ngon) inside Khene gap (+2 pts!)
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

    // Drift sponsor balloons gently in the background sky
    for (const b of sponsorBalloons) {
      b.x -= b.speed * dt;
      b.y = b.baseY + Math.sin(elapsed * 1.35 + b.phase) * 8;
      if (b.x < -75) {
        b.x = W + 78 + Math.random() * 65;
        b.baseY = 84 + Math.random() * 102;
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
      const menuSpd = BASE_SPEED * 0.52;
      groundOffset = (groundOffset + menuSpd * dt) % 48;
      worldScroll += menuSpd * dt * 0.35;
      capy.x = W * 0.5;
      capy.y = 104 + Math.sin(elapsed * 3.5) * 8;
      capy.rot = Math.sin(elapsed * 3.5) * 0.06;
      capy.wingPhase += dt * 10;
      capy.yuzuOffset = Math.sin(elapsed * 3.5 - 0.6) * 2.2;
      return;
    }

    if (state === STATE.PAUSED) return;

    if (state === STATE.GAMEOVER) {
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
    worldScroll += spd * dt;

    capy.vy = Math.min(capy.vy + GRAVITY * dt, MAX_FALL);
    capy.y += capy.vy * dt;

    const targetRot =
      capy.vy < 0
        ? -0.34
        : Math.min((capy.vy / MAX_FALL) * 1.05, 1.05);
    capy.rot += (targetRot - capy.rot) * Math.min(1, dt * 11);

    capy.wingBoost = Math.max(0, capy.wingBoost - dt * 4.5);
    capy.wingPhase += dt * (9 + capy.wingBoost * 24);
    capy.yuzuVel += (0 - capy.yuzuOffset) * 240 * dt;
    capy.yuzuVel *= Math.pow(0.06, dt);
    capy.yuzuOffset = Math.max(-11, Math.min(2, capy.yuzuOffset + capy.yuzuVel * dt));

    if (capy.y - capy.radiusY < 6) {
      capy.y = 6 + capy.radiusY;
      if (capy.vy < 0) capy.vy = 0;
    }

    if (capy.y + capy.radiusY >= PLAY_H) {
      capy.y = PLAY_H - capy.radiusY;
      triggerGameOver();
      return;
    }

    pipeSpawnTimer -= dt;
    if (pipeSpawnTimer <= 0) {
      spawnPipe();
      const interval = Math.max(1.22, 1.56 - score * 0.008);
      pipeSpawnTimer = interval;
    }

    for (let i = pipes.length - 1; i >= 0; i--) {
      const p = pipes[i];
      p.x -= spd * dt;

      if (!p.scored && p.x + p.w * 0.5 < capy.x) {
        p.scored = true;
        addScore(1);
        playScoreSound();
      }

      // Fair collision aligned with main bamboo bundle (decorative windchest tips are forgiving)
      const hitTop = circleRectCollide(
        capy.x, capy.y, capy.radiusX, capy.radiusY,
        p.x + 4, -40, p.w - 8, p.topH + 38
      );
      const bottomY = p.topH + p.gap;
      const hitBottom = circleRectCollide(
        capy.x, capy.y, capy.radiusX, capy.radiusY,
        p.x + 4, bottomY + 2, p.w - 8, PLAY_H - bottomY + 10
      );

      if (hitTop || hitBottom) {
        triggerGameOver();
        return;
      }

      if (p.x + p.w < -70) {
        pipes.splice(i, 1);
      }
    }

    // Move & collect sponsor bonus items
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

  // =========================================================================
  // RENDERING: STUDIO GHIBLI LAOS PARALLAX WORLD
  // =========================================================================
  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function lerpColor(c1, c2, t) {
    const r = Math.round(lerp(c1[0], c2[0], t));
    const g = Math.round(lerp(c1[1], c2[1], t));
    const b = Math.round(lerp(c1[2], c2[2], t));
    return `rgb(${r}, ${g}, ${b})`;
  }

  function drawScrollingLayer(layer, yPos, offsetPx) {
    const off = ((offsetPx % LOOP_W) + LOOP_W) % LOOP_W;
    ctx.drawImage(layer.canvas, 0, 0, layer.canvas.width, layer.canvas.height, -off, yPos, LOOP_W, layer.h);
    if (LOOP_W - off < W) {
      ctx.drawImage(layer.canvas, 0, 0, layer.canvas.width, layer.canvas.height, LOOP_W - off, yPos, LOOP_W, layer.h);
    }
  }

  function drawSky() {
    // Rich Ghibli cerulean day -> Golden Lao sunset -> Starry twilight (cycles every 400 pts — 10x slower)
    const DAY_CYCLE_POINTS = 400;
    const cycle = (score % DAY_CYCLE_POINTS) / DAY_CYCLE_POINTS;
    let topC, midC, botC;
    let sunsetFactor = 0;
    let nightFactor = 0;

    const dayTop = [70, 165, 240];
    const dayMid = [126, 204, 250];
    const dayBot = [208, 241, 252];

    const sunTop = [228, 122, 104];
    const sunMid = [248, 174, 122];
    const sunBot = [255, 226, 162];

    const nitTop = [26, 46, 86];
    const nitMid = [48, 78, 124];
    const nitBot = [92, 124, 160];

    if (cycle < 0.5) {
      const t = Math.max(0, (cycle - 0.32) / 0.18);
      topC = lerpColor(dayTop, sunTop, t);
      midC = lerpColor(dayMid, sunMid, t);
      botC = lerpColor(dayBot, sunBot, t);
      sunsetFactor = t;
    } else if (cycle < 0.8) {
      const t = (cycle - 0.5) / 0.3;
      topC = lerpColor(sunTop, nitTop, t);
      midC = lerpColor(sunMid, nitMid, t);
      botC = lerpColor(sunBot, nitBot, t);
      sunsetFactor = 1 - t;
      nightFactor = t;
    } else {
      const t = (cycle - 0.8) / 0.2;
      topC = lerpColor(nitTop, dayTop, t);
      midC = lerpColor(nitMid, dayMid, t);
      botC = lerpColor(nitBot, dayBot, t);
      nightFactor = 1 - t;
    }

    const grad = ctx.createLinearGradient(0, 0, 0, PLAY_H);
    grad.addColorStop(0, topC);
    grad.addColorStop(0.56, midC);
    grad.addColorStop(1, botC);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, PLAY_H);

    // Twinkling twilight stars
    if (nightFactor > 0.05) {
      for (const s of stars) {
        const twinkle = 0.55 + 0.45 * Math.sin(elapsed * 3 + s.phase);
        ctx.fillStyle = `rgba(255, 250, 224, ${nightFactor * twinkle})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Layer 1: Towering Studio Ghibli cumulus clouds
    ctx.save();
    if (nightFactor > 0.05) ctx.globalAlpha = 1 - nightFactor * 0.5;
    drawScrollingLayer(cloudLayer, 18, worldScroll * 0.07 + elapsed * 4.5);
    ctx.restore();

    // Sponsor hot-air balloons drifting gently in front of clouds (Vang Vieng vibe!)
    for (const b of sponsorBalloons) {
      const img = sponsorImages[b.imgIdx];
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.globalAlpha = state === STATE.PLAYING ? 0.92 : 0.98;

      ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
      ctx.beginPath();
      ctx.arc(0, 0, b.r + 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "rgba(92, 64, 38, 0.72)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-11, b.r - 4);
      ctx.lineTo(-7, b.r + 14);
      ctx.moveTo(11, b.r - 4);
      ctx.lineTo(7, b.r + 14);
      ctx.stroke();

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

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(0, 0, b.r, 0, Math.PI * 2);
      ctx.fill();

      if (img && img.complete && img.naturalWidth > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, b.r - 2.5, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(img, -(b.r - 2.5), -(b.r - 2.5), (b.r - 2.5) * 2, (b.r - 2.5) * 2);
        ctx.restore();
      }

      ctx.strokeStyle = b.accent;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, 0, b.r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
      ctx.beginPath();
      ctx.ellipse(-b.r * 0.35, -b.r * 0.35, b.r * 0.22, b.r * 0.13, -0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Layer 2: Misty blue-green mountains & Vang Vieng karst peaks
    drawScrollingLayer(mountainLayer, PLAY_H - MTN_H, worldScroll * 0.16);

    // Layer 3: Iconic Lao landmarks (Pha That Luang, Patuxai, Wat Xieng Thong, Kuang Si Falls) + village houses
    drawScrollingLayer(landmarkLayer, PLAY_H - LANDMARK_H, worldScroll * 0.28);

    // Layer 4: Lush layered Studio Ghibli forest canopy + Dok Champa blossoms
    drawScrollingLayer(foliageLayer, PLAY_H - FOLIAGE_H + 10, worldScroll * 0.44);

    // Atmospheric tint during Golden Sunset / Twilight so scenery harmonizes with sky
    if (sunsetFactor > 0.02) {
      ctx.fillStyle = `rgba(255, 148, 72, ${sunsetFactor * 0.18})`;
      ctx.fillRect(0, 0, W, PLAY_H);
    }
    if (nightFactor > 0.02) {
      ctx.fillStyle = `rgba(18, 34, 72, ${nightFactor * 0.38})`;
      ctx.fillRect(0, 0, W, PLAY_H);
    }
  }

  // =========================================================================
  // OBSTACLES: KHÈN LÀO (TRADITIONAL LAO BAMBOO MOUTH ORGAN)
  // =========================================================================
  function drawRattanBand(x, y, w, h) {
    const strands = 3;
    const sh = h / strands;
    for (let s = 0; s < strands; s++) {
      const sy = y + s * sh;
      const g = ctx.createLinearGradient(x - 3, sy, x + w + 3, sy);
      g.addColorStop(0, "#b87a24");
      g.addColorStop(0.3, "#f7d47c");
      g.addColorStop(0.65, "#e0a542");
      g.addColorStop(1, "#9a6016");
      ctx.fillStyle = g;
      ctx.strokeStyle = "#2b1708";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(x - 3.5, sy, w + 7, sh + 0.5, sh * 0.5);
      ctx.fill();
      ctx.stroke();

      // Subtle woven twine texture dashes
      ctx.strokeStyle = "rgba(110, 62, 16, 0.38)";
      ctx.lineWidth = 1;
      for (let tx = x + 3; tx < x + w - 2; tx += 9) {
        ctx.beginPath();
        ctx.moveTo(tx, sy + 1);
        ctx.lineTo(tx + 3, sy + sh - 1);
        ctx.stroke();
      }
    }
  }

  function drawWindchest(x, y, w, h, mouthDir) {
    ctx.save();
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    ctx.translate(cx, cy);
    ctx.scale(mouthDir, 1);

    const halfW = w * 0.5 + 8;
    const halfH = h * 0.5 + 1;

    // Dark polished mahogany wood barrel (bầu khèn bầu tròn chắc chắn như ảnh mẫu)
    const woodGrad = ctx.createLinearGradient(0, -halfH, 0, halfH);
    woodGrad.addColorStop(0, "#874b2a");
    woodGrad.addColorStop(0.26, "#623119");
    woodGrad.addColorStop(0.74, "#401d0d");
    woodGrad.addColorStop(1, "#2a1106");

    // Small rounded mouthpiece nib protruding cleanly on right end
    ctx.fillStyle = "#572b15";
    ctx.strokeStyle = "#241005";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(halfW - 4, -5.2, 12.5, 10.4, 5);
    ctx.fill();
    ctx.stroke();

    // Main chunky rounded barrel body
    ctx.fillStyle = woodGrad;
    ctx.strokeStyle = "#241005";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-halfW + 6, -halfH + 1);
    ctx.bezierCurveTo(-halfW * 0.25, -halfH - 3.5, halfW * 0.45, -halfH - 2.5, halfW - 4, -halfH + 3.5);
    ctx.quadraticCurveTo(halfW + 4, 0, halfW - 4, halfH - 3.5);
    ctx.bezierCurveTo(halfW * 0.45, halfH + 2.5, -halfW * 0.25, halfH + 3.5, -halfW + 6, halfH - 1);
    ctx.quadraticCurveTo(-halfW - 3, 0, -halfW + 6, -halfH + 1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Left wood collar ring accent
    ctx.fillStyle = "#522813";
    ctx.strokeStyle = "#241005";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(-halfW - 4, -halfH + 4, 7.5, (halfH - 4) * 2, 3.2);
    ctx.fill();
    ctx.stroke();

    // Glossy sunlit wood highlight along upper belly
    ctx.fillStyle = "rgba(255, 210, 158, 0.26)";
    ctx.beginPath();
    ctx.ellipse(-2, -halfH * 0.42, halfW * 0.58, halfH * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // Fine wood grain lines
    ctx.strokeStyle = "rgba(255, 198, 145, 0.14)";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-halfW + 9, -2);
    ctx.quadraticCurveTo(0, -5, halfW - 7, -1.5);
    ctx.moveTo(-halfW + 10, 5.5);
    ctx.quadraticCurveTo(2, 7.5, halfW - 8, 4.5);
    ctx.stroke();

    ctx.restore();
  }

  function drawKheneSegment(x, y, w, h, isTop, mouthDir) {
    if (h <= 0) return;
    ctx.save();

    const pipeCountN = 7;
    const reedW = w / pipeCountN;
    // Organic staggered reed lengths matching the Lao Khene silhouette in reference image
    const tipOffsets = isTop
      ? [14, 7, 2, 0, 2, 6, 13]
      : [13, 6, 1, 0, 2, 7, 15];

    // 1) Draw individual golden-amber bamboo reeds
    for (let i = 0; i < pipeCountN; i++) {
      const rx = x + i * reedW;
      const offset = Math.min(tipOffsets[i], Math.max(0, h - 22));
      const ry = isTop ? y : y + offset;
      const rh = Math.max(8, h - offset);

      const g = ctx.createLinearGradient(rx, 0, rx + reedW, 0);
      g.addColorStop(0, "#b87419");
      g.addColorStop(0.28, "#f9cf63");
      g.addColorStop(0.62, "#e8a836");
      g.addColorStop(1, "#a96615");

      ctx.fillStyle = g;
      ctx.fillRect(rx, ry, reedW, rh);

      // Crisp warm-cream highlight strip on each reed
      ctx.fillStyle = "rgba(255, 248, 210, 0.32)";
      ctx.fillRect(rx + reedW * 0.22, ry, reedW * 0.18, rh);

      // Subtle horizontal bamboo joint lines
      ctx.strokeStyle = "rgba(130, 74, 16, 0.45)";
      ctx.lineWidth = 1.1;
      for (let ny = ry + 42; ny < ry + rh - 24; ny += 64) {
        ctx.beginPath();
        ctx.moveTo(rx + 1, ny);
        ctx.lineTo(rx + reedW - 1, ny);
        ctx.stroke();
      }

      // Crisp dark ink outline around each bamboo reed
      ctx.strokeStyle = "#2b1708";
      ctx.lineWidth = 1.65;
      ctx.strokeRect(rx, ry, reedW, rh);

      // Tiny dark opening rim at the free reed tip
      ctx.fillStyle = "#5c330d";
      if (isTop) {
        ctx.fillRect(rx + 1.5, ry + rh - 2.6, reedW - 3, 2.2);
      } else {
        ctx.fillRect(rx + 1.5, ry + 0.5, reedW - 3, 2.2);
      }
    }

    // 2) Rattan binding bands, finger holes, and dark wooden windchest
    if (isTop) {
      const windY = Math.max(y + 12, y + h - 78);
      const windH = 30;

      // Upper rattan binding band
      if (windY - y > 46) {
        drawRattanBand(x, Math.max(y + 18, windY - 72), w, 13);
      }

      // Finger holes just above windchest
      ctx.fillStyle = "#2c1708";
      if (windY > y + 16) {
        for (let i = 0; i < pipeCountN; i++) {
          ctx.beginPath();
          ctx.arc(x + (i + 0.5) * reedW, windY - 12, 1.55, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Finger holes just below windchest
      if (windY + windH + 14 < y + h - 8) {
        for (let i = 1; i < pipeCountN - 1; i++) {
          ctx.beginPath();
          ctx.arc(x + (i + 0.5) * reedW, windY + windH + 12, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Iconic dark wooden windchest (bầu khèn)
      if (h > 56) {
        drawWindchest(x, windY, w, windH, mouthDir);
      }
    } else {
      // Bottom Khene: single woven rattan binding band near upper third + finger hole row near ground
      const bandY = y + Math.min(Math.max(46, h * 0.34), Math.max(46, h - 42));
      if (h > 64) {
        drawRattanBand(x, bandY, w, 13);
      }

      // Finger holes row near lower shaft (matching reference image!)
      if (h > 52) {
        const holeY = y + h - 22;
        ctx.fillStyle = "#2c1708";
        for (let i = 0; i < pipeCountN; i++) {
          ctx.beginPath();
          ctx.arc(x + (i + 0.5) * reedW, holeY, 1.55, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    ctx.restore();
  }

  function drawPipes() {
    for (const p of pipes) {
      drawKheneSegment(p.x, 0, p.w, p.topH, true, p.mouthDir);
      const bottomY = p.topH + p.gap;
      drawKheneSegment(p.x, bottomY, p.w, PLAY_H - bottomY, false, -p.mouthDir);
    }
  }

  // =========================================================================
  // GROUND: GHIBLI SCALLOPED LUSH GRASS & WARM LAO OCHRE EARTH
  // =========================================================================
  function drawGround() {
    // Warm ochre terracotta soil (matching reference image)
    const soilGrad = ctx.createLinearGradient(0, PLAY_H + 18, 0, H);
    soilGrad.addColorStop(0, "#d88f32");
    soilGrad.addColorStop(0.55, "#c97e24");
    soilGrad.addColorStop(1, "#b46c1b");
    ctx.fillStyle = soilGrad;
    ctx.fillRect(0, PLAY_H + 14, W, GROUND_H - 14);

    // Scrolling warm earthy pebbles / texture dots
    for (let px = -48 + (48 - groundOffset); px < W + 48; px += 48) {
      ctx.fillStyle = "rgba(145, 78, 16, 0.32)";
      ctx.beginPath();
      ctx.ellipse(px + 12, PLAY_H + 40, 5.5, 3.6, 0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(px + 35, PLAY_H + 56, 7, 4.2, -0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(px + 20, PLAY_H + 71, 4.5, 3, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255, 206, 120, 0.18)";
      ctx.beginPath();
      ctx.ellipse(px + 42, PLAY_H + 36, 4, 2.4, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Scalloped dark-green overhang shadow band
    const tileW = 24;
    const startX = -tileW * 2 + (tileW * 2 - (groundOffset % (tileW * 2)));

    ctx.fillStyle = "#3f8c22";
    ctx.beginPath();
    ctx.moveTo(startX, PLAY_H + 10);
    for (let gx = startX; gx < W + tileW * 2; gx += tileW) {
      ctx.quadraticCurveTo(gx + tileW * 0.5, PLAY_H + 31, gx + tileW, PLAY_H + 16);
    }
    ctx.lineTo(W + tileW * 2, PLAY_H);
    ctx.lineTo(startX, PLAY_H);
    ctx.closePath();
    ctx.fill();

    // Crisp dark outline along bottom of scalloped grass overhang
    ctx.strokeStyle = "#2b1c0b";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(startX, PLAY_H + 16);
    for (let gx = startX; gx < W + tileW * 2; gx += tileW) {
      ctx.quadraticCurveTo(gx + tileW * 0.5, PLAY_H + 31, gx + tileW, PLAY_H + 16);
    }
    ctx.stroke();

    // Bright sunlit top grass strip (lush lime-to-emerald gradient)
    const grassGrad = ctx.createLinearGradient(0, PLAY_H, 0, PLAY_H + 20);
    grassGrad.addColorStop(0, "#a7ea3f");
    grassGrad.addColorStop(0.55, "#74c72c");
    grassGrad.addColorStop(1, "#53a424");
    ctx.fillStyle = grassGrad;
    ctx.beginPath();
    ctx.moveTo(startX, PLAY_H + 12);
    for (let gx = startX; gx < W + tileW * 2; gx += tileW) {
      ctx.quadraticCurveTo(gx + tileW * 0.5, PLAY_H + 24, gx + tileW, PLAY_H + 12);
    }
    ctx.lineTo(W + tileW * 2, PLAY_H);
    ctx.lineTo(startX, PLAY_H);
    ctx.closePath();
    ctx.fill();

    // Crisp top sunlight highlight & dark top ink border line
    ctx.fillStyle = "rgba(225, 255, 148, 0.55)";
    ctx.fillRect(0, PLAY_H + 2.5, W, 3);
    ctx.fillStyle = "#24190c";
    ctx.fillRect(0, PLAY_H, W, 2.6);
  }

  // =========================================================================
  // CHARACTER: CAPYBARA (100% PRESERVED)
  // =========================================================================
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
      ctx.fillStyle = "#2b170b";
      ctx.beginPath();
      ctx.ellipse(14.5, -5.2, 2.8, 2.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(15.4, -6, 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(10.5, -7.2);
      ctx.quadraticCurveTo(14.5, -8.5, 18.2, -6.6);
      ctx.stroke();
    }

    // Little fluffy wing on side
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

    // Iconic Yuzu / Mandarin orange balanced on Capybara's head
    ctx.save();
    ctx.translate(10, -21 + capy.yuzuOffset);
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

    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.beginPath();
    ctx.ellipse(-2.5, -2.2, 2.2, 1.3, -0.5, 0, Math.PI * 2);
    ctx.fill();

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

  // =========================================================================
  // COLLECTIBLES, FLOATING TEXT & PARTICLES
  // =========================================================================
  function drawPickups() {
    for (const item of pickups) {
      ctx.save();
      ctx.translate(item.x, item.y);
      const pulse = 1 + Math.sin(elapsed * 6 + item.phase) * 0.06;
      ctx.scale(pulse, pulse);

      const isCoffee = item.kind === "coffee";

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

      ctx.fillStyle = "rgba(255, 253, 246, 0.92)";
      ctx.strokeStyle = isCoffee ? "#c81e1e" : "#c88a1e";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (isCoffee) {
        ctx.strokeStyle = "#c81e1e";
        ctx.lineWidth = 2.2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(2, -13);
        ctx.lineTo(5, -6);
        ctx.stroke();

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

        ctx.fillStyle = "#d12222";
        ctx.beginPath();
        ctx.moveTo(-7.3, -0.5);
        ctx.lineTo(7.3, -0.5);
        ctx.lineTo(6.6, 5.5);
        ctx.lineTo(-6.6, 5.5);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(0, 2.5, 1.9, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#f2e5d5";
        ctx.strokeStyle = "#4d2c19";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(-9.5, -8.5, 19, 3.8, 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.strokeStyle = "rgba(180, 130, 50, 0.7)";
        ctx.lineWidth = 1.4;
        ctx.lineCap = "round";
        for (const sx of [-4, 1, 5.5]) {
          ctx.beginPath();
          ctx.moveTo(sx, -6);
          ctx.quadraticCurveTo(sx - 2, -9.5, sx + 1, -12.5);
          ctx.stroke();
        }

        ctx.strokeStyle = "#6e3f19";
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.moveTo(-3, -3.5);
        ctx.lineTo(12, -8.5);
        ctx.moveTo(-1, -1.5);
        ctx.lineTo(12.5, -5.2);
        ctx.stroke();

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

        ctx.fillStyle = "#c88a1e";
        ctx.fillRect(-4.5, 9.5, 9, 2.2);
      }

      ctx.fillStyle = isCoffee ? "#c81e1e" : "#c87f0a";
      ctx.beginPath();
      ctx.roundRect(4, 7, 17, 11, 5);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.font = '800 8.5px "Noto Sans Lao", "Lao Sangam MN", "Segoe UI", sans-serif';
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
      ctx.font = '900 15px "Noto Sans Lao", "Lao Sangam MN", "Segoe UI", system-ui, sans-serif';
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

  // Main game loop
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

  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state === STATE.PLAYING) {
      togglePause();
    }
  });
})();
