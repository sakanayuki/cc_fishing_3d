// 2D effects on top of the 3D view: confetti, cheering stars and bubbles.
const COLORS = ["#b42800", "#ffb4a2", "#ffc83d", "#4fd1c5", "#b98bff", "#ff6fb5", "#ffffff"];

export function createFx(canvas) {
  const g = canvas.getContext("2d");
  let parts = [];
  let dpr = 1;

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(canvas.clientWidth * dpr);
    canvas.height = Math.round(canvas.clientHeight * dpr);
  }

  function confetti(n = 160) {
    const w = canvas.clientWidth;
    for (let i = 0; i < n; i++) {
      parts.push({
        kind: Math.random() < 0.3 ? "star" : "rect",
        x: Math.random() * w,
        y: -20 - Math.random() * 300,
        vx: (Math.random() - 0.5) * 60,
        vy: 80 + Math.random() * 140,
        r: 6 + Math.random() * 8,
        rot: Math.random() * 6,
        vr: (Math.random() - 0.5) * 8,
        c: COLORS[Math.floor(Math.random() * COLORS.length)],
        life: 6,
        sway: Math.random() * 6,
      });
    }
  }

  function cheer(x, y) {
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + Math.random() * 0.4;
      const sp = 120 + Math.random() * 160;
      parts.push({
        kind: i % 3 === 0 ? "star" : "bubble",
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 60,
        r: 7 + Math.random() * 9,
        rot: Math.random() * 6,
        vr: (Math.random() - 0.5) * 6,
        c: COLORS[Math.floor(Math.random() * COLORS.length)],
        life: 1.2,
        drag: 2.6,
        up: -120,
      });
    }
  }

  // bubbles (and sparks for a well-timed boost) behind the boosting fish
  function trail(x, y, good) {
    parts.push({
      kind: good && Math.random() < 0.5 ? "star" : "bubble",
      x: x + (Math.random() - 0.5) * 20,
      y: y + (Math.random() - 0.5) * 20,
      vx: (Math.random() - 0.5) * 60,
      vy: 40 + Math.random() * 60,
      r: 4 + Math.random() * 7,
      rot: Math.random() * 6,
      vr: (Math.random() - 0.5) * 6,
      c: good ? COLORS[2] : "#ffffff",
      life: 0.8,
      drag: 1.5,
      up: -80,
    });
  }

  function bubbles(n = 40) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    for (let i = 0; i < n; i++) {
      parts.push({
        kind: "bubble",
        x: Math.random() * w,
        y: h + 20 + Math.random() * 200,
        vx: 0,
        vy: -(80 + Math.random() * 120),
        r: 6 + Math.random() * 14,
        rot: 0,
        vr: 0,
        c: "#ffffff",
        life: 5,
        sway: Math.random() * 6,
      });
    }
  }

  function star(r) {
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 ? r * 0.45 : r;
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    g.closePath();
    g.fill();
  }

  function update(dt) {
    if (!parts.length) {
      g.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    const h = canvas.clientHeight;
    parts = parts.filter((p) => (p.life -= dt) > 0 && p.y < h + 80 && p.y > -600);
    for (const p of parts) {
      if (p.drag) {
        p.vx *= Math.exp(-p.drag * dt);
        p.vy = p.vy * Math.exp(-p.drag * dt) + p.up * dt;
      }
      if (p.sway != null) p.vx = Math.sin((p.sway += dt * 3)) * 40;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      g.save();
      g.globalAlpha = Math.min(1, p.life * 2);
      g.translate(p.x, p.y);
      g.rotate(p.rot);
      g.fillStyle = p.c;
      if (p.kind === "rect") g.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2);
      else if (p.kind === "star") star(p.r);
      else {
        g.strokeStyle = "rgba(255,255,255,0.9)";
        g.lineWidth = 2;
        g.fillStyle = "rgba(220,250,255,0.25)";
        g.beginPath();
        g.arc(0, 0, p.r, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.fillStyle = "rgba(255,255,255,0.9)";
        g.beginPath();
        g.arc(-p.r * 0.35, -p.r * 0.35, p.r * 0.22, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    }
  }

  resize();
  return { resize, update, confetti, cheer, bubbles, trail };
}
