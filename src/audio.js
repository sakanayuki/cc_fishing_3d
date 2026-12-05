// All sound is synthesised with Web Audio: no audio files, no licences.

let ctx = null;
let master = null;
let musicBus = null;
let sfxBus = null;
let muted = localStorage.getItem("osakana-muted") === "1";

// pentatonic scale (C major pentatonic), MIDI numbers
const PENTA = [0, 2, 4, 7, 9];
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

export function initAudio() {
  if (ctx) {
    if (ctx.state === "suspended") ctx.resume();
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.9;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 4;
  master.connect(comp).connect(ctx.destination);
  musicBus = ctx.createGain();
  musicBus.gain.value = 0.22;
  musicBus.connect(master);
  sfxBus = ctx.createGain();
  sfxBus.gain.value = 0.7;
  sfxBus.connect(master);
  document.addEventListener("visibilitychange", () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend();
    else ctx.resume();
  });
}

export const isMuted = () => muted;
export function setMuted(m) {
  muted = m;
  localStorage.setItem("osakana-muted", m ? "1" : "0");
  if (master) master.gain.setTargetAtTime(m ? 0 : 0.9, ctx.currentTime, 0.05);
}

function tone(freq, t, dur, { type = "sine", gain = 0.3, bus = sfxBus, attack = 0.005, slideTo = null } = {}) {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(bus);
  o.start(t);
  o.stop(t + dur + 0.05);
}

const now = () => (ctx ? ctx.currentTime : 0);

export const sfx = {
  tap() {
    tone(660, now(), 0.12, { type: "triangle", gain: 0.25, slideTo: 990 });
  },
  pick() {
    const t = now();
    [72, 76, 79, 84].forEach((n, i) => tone(midi(n), t + i * 0.07, 0.25, { type: "triangle", gain: 0.25 }));
  },
  beep() {
    tone(midi(76), now(), 0.22, { type: "square", gain: 0.12 });
  },
  go() {
    const t = now();
    tone(midi(84), t, 0.5, { type: "square", gain: 0.14 });
    tone(midi(88), t, 0.5, { type: "triangle", gain: 0.2 });
  },
  bubble() {
    const f = 380 + Math.random() * 500;
    tone(f, now(), 0.16, { type: "sine", gain: 0.3, slideTo: f * 2.4 });
  },
  twinkle() {
    const t = now();
    [96, 100, 103, 108].forEach((n, i) => tone(midi(n), t + i * 0.06, 0.18, { type: "sine", gain: 0.12 }));
  },
  boost(good) {
    const t = now();
    tone(220, t, 0.5, { type: "sawtooth", gain: 0.08, slideTo: good ? 1400 : 700 });
    tone(330, t, 0.5, { type: "triangle", gain: 0.2, slideTo: good ? 1760 : 880 });
    if (good) [84, 88, 91, 96].forEach((n, i) => tone(midi(n), t + 0.25 + i * 0.07, 0.25, { type: "square", gain: 0.08 }));
  },
  finish() {
    tone(midi(91), now(), 0.3, { type: "triangle", gain: 0.18 });
  },
  splash() {
    if (!ctx) return;
    const t = now();
    const len = 0.6;
    const buf = ctx.createBuffer(1, ctx.sampleRate * len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.setValueAtTime(1800, t);
    f.frequency.exponentialRampToValueAtTime(500, t + len);
    const g = ctx.createGain();
    g.gain.value = 0.35;
    src.connect(f).connect(g).connect(sfxBus);
    src.start(t);
  },
  fanfare() {
    const t = now();
    const seq = [
      [72, 0, 0.14],
      [76, 0.14, 0.14],
      [79, 0.28, 0.14],
      [84, 0.42, 0.3],
      [79, 0.74, 0.14],
      [84, 0.88, 0.7],
    ];
    for (const [n, s, d] of seq) {
      tone(midi(n), t + s, d, { type: "square", gain: 0.1 });
      tone(midi(n - 12), t + s, d, { type: "triangle", gain: 0.2 });
    }
  },
  cheerUp() {
    const t = now();
    [[79, 0], [76, 0.16], [77, 0.32], [79, 0.48], [84, 0.7]].forEach(([n, s]) =>
      tone(midi(n), t + s, 0.3, { type: "triangle", gain: 0.22 }),
    );
  },
};

// ---------- background music: a tiny step sequencer ----------
let musicTimer = null;
let step = 0;
let nextTime = 0;
let mode = "calm";
let melody = [];

function makeMelody() {
  // a gentle random walk on the pentatonic scale, 32 steps, with rests
  const out = [];
  let deg = 5;
  for (let i = 0; i < 32; i++) {
    if (i % 8 === 7 || Math.random() < 0.18) {
      out.push(null);
      continue;
    }
    deg += Math.floor(Math.random() * 5) - 2;
    deg = Math.max(0, Math.min(10, deg));
    out.push(60 + 12 * Math.floor(deg / 5) + PENTA[deg % 5]);
  }
  return out;
}

const BASS = [48, 48, 45, 45, 41, 41, 43, 43];

export function playMusic(m) {
  if (!ctx) return;
  mode = m;
  if (!melody.length || m === "race") melody = makeMelody();
  if (musicTimer) return;
  nextTime = ctx.currentTime + 0.05;
  step = 0;
  musicTimer = setInterval(schedule, 25);
}

export function stopMusic() {
  clearInterval(musicTimer);
  musicTimer = null;
}

function schedule() {
  const bpm = mode === "race" ? 150 : 100;
  const dt = 60 / bpm / 2; // eighth notes
  while (nextTime < ctx.currentTime + 0.12) {
    const n = melody[step % melody.length];
    if (n) tone(midi(n + 12), nextTime, dt * 1.6, { type: "triangle", gain: 0.5, bus: musicBus });
    if (step % 4 === 0) {
      const b = BASS[Math.floor(step / 4) % BASS.length];
      tone(midi(b), nextTime, dt * 3.5, { type: "sine", gain: 0.7, bus: musicBus });
    }
    if (mode === "race" && step % 2 === 1) {
      tone(2400, nextTime, 0.04, { type: "square", gain: 0.05, bus: musicBus });
    }
    nextTime += dt;
    step++;
  }
}
