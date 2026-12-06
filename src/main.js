import "@fontsource/m-plus-rounded-1c/700.css";
import "@fontsource/m-plus-rounded-1c/800.css";
import "./style.css";

import * as THREE from "three";
import { createFish, loadBakedFish, unloadFish } from "./vendor/fish-kit.js";
import { createWorld, COURSE, FISH_Y, LANES } from "./world.js";
import { BOOST, baseProgress, boostDistance, inSpurtWindow, planRace } from "./race.js";
import { isFlat, isSquid, nameOf, pickFour, styleOf } from "./fishdata.js";
import { createFx } from "./fx.js";
import { shapeClip, startLoader } from "./shapes.js";
import { initAudio, isMuted, playMusic, setMuted, sfx } from "./audio.js";

const $ = (id) => document.getElementById(id);
const app = $("app");
const BASE = import.meta.env.BASE_URL;
const FISH_BASE = `${BASE}fish/`;
const SQUID_BASE = BASE; // holds squid/<id>.json and images
// the squid code is only downloaded when a squid is in the race
let squidKit = null;
const loadSquidKit = () => import("./squid.js").then((m) => (squidKit = m));
const thumbUrl = (id) => `${BASE}thumbs/${id}.webp`; // pre-rendered by tools/make-thumbs.cjs
const STAR_SVG =
  '<svg viewBox="0 0 24 24" class="%c"><path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z"/></svg>';
const star = (cls) => STAR_SVG.replace("%c", cls);

// ---------------------------------------------------------------- renderer
const renderer = new THREE.WebGLRenderer({ canvas: $("gl"), antialias: true, powerPreference: "high-performance" });
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 120);
const world = createWorld(scene);
const fx = createFx($("fx"));

const landscape = () => innerWidth > innerHeight;

// Adaptive resolution: full sharpness where the device keeps up, fewer pixels
// on slow devices so the game stays smooth (the scene itself never changes).
const lowMemory = (navigator.deviceMemory ?? 8) <= 3;
const MAX_RATIO = Math.min(devicePixelRatio || 1, lowMemory ? 1.5 : 2);
let pixelRatio = MAX_RATIO;
let frameSum = 0;
let frameCount = 0;
let goodSeconds = 0;
function adaptResolution(rawDt) {
  frameSum += rawDt;
  frameCount++;
  if (frameSum < 1) return;
  const avg = frameSum / frameCount;
  frameSum = frameCount = 0;
  let next = pixelRatio;
  if (avg > 1 / 40) {
    next = Math.max(0.6, pixelRatio * 0.8);
    goodSeconds = 0;
  } else if (avg < 1 / 56 && ++goodSeconds >= 3) {
    next = Math.min(MAX_RATIO, pixelRatio * 1.15);
    goodSeconds = 0;
  }
  if (Math.abs(next - pixelRatio) > 0.01) {
    pixelRatio = next;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(innerWidth, innerHeight, false);
  }
}

function resize() {
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.fov = camera.aspect < 1 ? 56 : 44;
  camera.updateProjectionMatrix();
  fx.resize();
}
addEventListener("resize", resize);

// ---------------------------------------------------------------- state
let state = "boot";
const setState = (s) => {
  state = s;
  app.dataset.state = s;
};

let racers = [];
let chosen = -1;
let race = null;
let roundToken = 0;
const loaded = new Set();
const loading = new Map();

// ---------------------------------------------------------------- loading and memory
function loadIds(ids) {
  return Promise.all(
    ids.map((id) => {
      if (loaded.has(id)) return null;
      if (!loading.has(id)) {
        loading.set(
          id,
          (isSquid(id) ? loadSquidKit().then((m) => m.loadSquid(SQUID_BASE, id)) : loadBakedFish(FISH_BASE, [id])).then(
            () => {
              loaded.add(id);
              loading.delete(id);
            },
            (err) => {
              loading.delete(id); // let a later call try again
              throw err;
            },
          ),
        );
      }
      return loading.get(id);
    }),
  );
}

/** Keep only the models that are on screen or coming next. */
function releaseExcept(keep) {
  // the squid kit keeps its (small) squid data; only fish are freed
  const drop = [...loaded].filter((id) => !keep.includes(id) && !isSquid(id));
  unloadFish(drop);
  drop.forEach((id) => loaded.delete(id));
}

// ---------------------------------------------------------------- camera
const camPos = new THREE.Vector3(0, 2, -11);
const camLook = new THREE.Vector3(0, 1.5, 0);
const wantPos = new THREE.Vector3();
const wantLook = new THREE.Vector3();
let camFollowZ = 0;
let camSpeed = 2.2;

function fitDistance(halfW, halfH) {
  const vh = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const hh = vh * camera.aspect;
  return Math.max(halfW / hh, halfH / vh);
}

const SELECT_Z = -12;
function selectSlots() {
  return landscape()
    ? [
        { x: 0.9, y: 1.65 },
        { x: -0.9, y: 1.65 },
        { x: 0.9, y: 1.0 },
        { x: -0.9, y: 1.0 },
      ]
    : [
        { x: 0, y: 2.6 },
        { x: 0, y: 1.9 },
        { x: 0, y: 1.2 },
        { x: 0, y: 0.5 },
      ];
}

function cameraTarget(dt) {
  if (state === "title" || state === "boot" || state === "loading") {
    wantPos.set(0, 2.0, SELECT_Z - 7.5);
    wantLook.set(0, 1.6, SELECT_Z + 3);
    camSpeed = 1.5;
  } else if (state === "select") {
    const L = landscape();
    const d = L ? fitDistance(1.6, 0.95) : fitDistance(0.85, 1.85);
    // look a little higher than the fish so the headline has room at the top
    const cy = L ? 1.42 : 1.8;
    wantPos.set(0, cy, SELECT_Z - d);
    wantLook.set(0, cy, SELECT_Z);
    camSpeed = 2.4;
  } else if (state === "race") {
    let lead = 0;
    let mean = 0;
    for (const r of racers) {
      lead = Math.max(lead, r.pos.z);
      mean += r.pos.z / racers.length;
    }
    const z = Math.min(0.5 * lead + 0.5 * mean, COURSE + 1);
    camFollowZ += (z - camFollowZ) * (1 - Math.exp(-3 * dt));
    // behind and to one side (3/4 rear view) so the fish show their sides
    const d = Math.max(landscape() ? 2.5 : 2.9, fitDistance(1.0, 0.1));
    const yaw = THREE.MathUtils.degToRad(landscape() ? 34 : 26);
    const pitch = THREE.MathUtils.degToRad(24);
    wantPos.set(
      -d * Math.cos(pitch) * Math.sin(yaw),
      FISH_Y + d * Math.sin(pitch),
      camFollowZ - d * Math.cos(pitch) * Math.cos(yaw),
    );
    wantLook.set(0, FISH_Y, camFollowZ + (landscape() ? 0.6 : 1.4));
    camSpeed = race && race.t < 0 ? 1.6 : 4;
  } else if (state === "result") {
    const L = landscape();
    let fz = 0;
    for (const r of racers) fz += r.pos.z / racers.length;
    if (L) {
      // the result card is on the right: keep the fish on the left half
      const d = fitDistance(2.1, 0.7);
      wantPos.set(1.2, FISH_Y + 0.5, fz + d);
      wantLook.set(1.2, FISH_Y + 0.25, fz);
    } else {
      // the result card covers the lower part: put the fish near the top
      const d = fitDistance(1.15, 0.2);
      const down = Math.atan(0.6 / d) + THREE.MathUtils.degToRad(15);
      wantPos.set(0, FISH_Y + 0.6, fz + d);
      wantLook.set(0, FISH_Y + 0.6 - d * Math.tan(down), fz);
    }
    camSpeed = 1.8;
  }
  const k = 1 - Math.exp(-camSpeed * dt);
  camPos.lerp(wantPos, k);
  camLook.lerp(wantLook, k);
  camera.position.copy(camPos);
  camera.lookAt(camLook);
}

// ---------------------------------------------------------------- fish
const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
const easeD = (u) => (u < 0.5 ? 12 * u * u : 3 * Math.pow(-2 * u + 2, 2));
const angleLerp = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

function moveTo(r, to, yawTo, dur, after = "hover") {
  r.mode = "move";
  r.move = { from: r.pos.clone(), to: to.clone(), yawFrom: r.yaw, yawTo, t: 0, dur, after };
  r.actor.setMotion("swim");
}

function updateFish(r, dt, time) {
  const a = r.actor;
  if (r.mode === "orbit") {
    const o = r.orbit;
    o.th += o.w * dt;
    r.pos.set(o.cx + o.R * Math.cos(o.th), o.y + 0.25 * Math.sin(o.th * 2 + o.ph), o.cz + o.R * Math.sin(o.th) * 0.6);
    const vx = -o.R * Math.sin(o.th);
    const vz = o.R * 0.6 * Math.cos(o.th);
    r.yaw = Math.atan2(vx * Math.sign(o.w), vz * Math.sign(o.w));
    a.drive = { speed: Math.abs(o.w) * o.R * 0.8, turnRate: o.w };
  } else if (r.mode === "move") {
    const m = r.move;
    m.t += dt;
    const u = Math.min(1, m.t / m.dur);
    r.pos.lerpVectors(m.from, m.to, ease(u));
    r.yaw = angleLerp(m.yawFrom, m.yawTo, ease(Math.min(1, u * 1.4)));
    a.drive = { speed: (m.from.distanceTo(m.to) / m.dur) * easeD(u) * 0.6, turnRate: 0 };
    if (u >= 1) {
      r.mode = "idle";
      a.drive = null;
      a.setMotion(m.after);
    }
  } else if (r.mode === "idle") {
    a.drive = null;
  }
  if (r.jump >= 0) {
    r.jump += dt;
    if (r.jump > 1.4) {
      r.jump = -1;
      if (r.afterJump) a.setMotion(r.afterJump);
    }
  }
  const bob = r.mode === "idle" ? 0.03 * Math.sin(time * 1.6 + r.bobPh) : 0;
  a.object.position.set(r.pos.x, r.pos.y + bob + jumpHeight(r), r.pos.z);
  a.object.rotation.y = r.yaw;
  a.update(dt);
  // flatfish (ひらめ): roll the whole swimming pose 90° about the body's
  // forward axis, so the white side faces down and the body waves up and down
  if (r.flat) a.body.quaternion.multiply(FLAT_ROLL);
}

const FLAT_ROLL = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);

function jump(r, amp, motion = "air", after = "range") {
  r.jumpAmp = amp;
  r.jump = 0;
  r.afterJump = after;
  r.actor.setMotion(motion);
}

function jumpHeight(r) {
  if (r.jump < 0) return 0;
  const u = r.jump / 1.4;
  if (u >= 1) return 0;
  return r.jumpAmp * Math.sin(Math.PI * u);
}

function disposeRacers() {
  for (const r of racers) {
    r.actor.dispose();
    r.tag?.remove();
  }
  racers = [];
  $("tags").innerHTML = "";
  $("names").innerHTML = "";
}

function spawnRacers(ids, mode) {
  racers = ids.map((id, i) => {
    const actor = isSquid(id) ? squidKit.createSquidRacer(id) : createFish(id);
    scene.add(actor.object);
    const r = {
      id,
      name: nameOf(id),
      style: styleOf(id),
      flat: isFlat(id),
      actor,
      pos: new THREE.Vector3(),
      yaw: 0,
      mode,
      move: null,
      orbit: null,
      plan: null,
      boost: null,
      p: 0,
      finishT: Infinity,
      place: -1,
      jump: -1,
      jumpAmp: 0,
      afterJump: null,
      bobPh: Math.random() * 6,
      thumb: thumbUrl(id),
    };
    if (mode === "orbit") {
      r.orbit = {
        cx: 0,
        cz: SELECT_Z,
        R: 1.4 + i * 0.45,
        y: 0.9 + i * 0.4,
        th: Math.random() * 6,
        w: (i % 2 ? -1 : 1) * (0.35 + Math.random() * 0.15),
        ph: Math.random() * 6,
      };
      actor.setMotion("swim");
    }
    return r;
  });
}

/** Compile the fish shaders now, while the loader shows, not mid-animation. */
async function warmUp() {
  try {
    await renderer.compileAsync(scene, camera);
  } catch {
    /* compiling later on first draw is fine */
  }
}

// ---------------------------------------------------------------- select
function enterSelect(fromSide) {
  setState("select");
  chosen = -1;
  playMusic("calm");
  const slots = selectSlots();
  const tags = $("tags");
  tags.innerHTML = "";
  racers.forEach((r, i) => {
    const s = slots[i];
    const to = new THREE.Vector3(s.x, s.y, SELECT_Z);
    if (fromSide) {
      // swim in from the right side of the screen
      r.pos.set(s.x - 6 - i * 0.6, s.y, SELECT_Z + 0.5);
      r.yaw = Math.PI / 2;
    }
    moveTo(r, to, Math.PI / 2, 1.6 + i * 0.15);
    const tag = document.createElement("button");
    tag.className = "tag";
    tag.innerHTML = `${star("star")}<span>${r.name}</span>`;
    tag.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      choose(i);
    });
    tags.appendChild(tag);
    r.tag = tag;
  });
}

function choose(i) {
  if (state !== "select" || chosen >= 0) return;
  chosen = i;
  sfx.pick();
  racers.forEach((r, j) => r.tag.classList.add(j === i ? "chosen" : "other"));
  jump(racers[i], 0.3, "range", "hover");
  const token = roundToken;
  setTimeout(() => token === roundToken && toStart(), 1700);
}

// ---------------------------------------------------------------- race
// Countdown cues on the race clock (t = 0 is the start), so they can never
// drift from the race even when frames are slow.
const CUES = [
  { t: -2.4, text: "3", shape: "cookie9" },
  { t: -1.6, text: "2", shape: "sunny" },
  { t: -0.8, text: "1", shape: "flower" },
  { t: 0, text: "ゴー！", shape: "burst", go: true },
];

function toStart() {
  setState("race");
  $("tags").innerHTML = "";
  const plans = planRace(racers.map((r) => r.style));
  race = { t: -5.4, cue: 0, finished: [], shown: false, boostUsed: false };
  racers.forEach((r, i) => {
    r.plan = plans[i];
    r.boost = null;
    r.p = 0;
    r.finishT = Infinity;
    r.place = -1;
    r.jump = -1;
    moveTo(r, new THREE.Vector3(LANES[i], FISH_Y, -0.7), 0, 3.0);
  });
  camFollowZ = 0;
  buildNames();
  $("star").classList.add("show");
  $("star").style.clipPath = shapeClip("cookie9");
  const b = $("boost");
  b.disabled = true;
  b.classList.remove("used", "sparkle", "live", "hit");
}

function runCues() {
  while (race.cue < CUES.length && race.t >= CUES[race.cue].t) {
    const c = CUES[race.cue++];
    if (race.t - c.t > 0.5) continue; // skipped by a long stall: don't flash stale numbers
    showCue(c);
  }
}

function showCue(c) {
  const el = $("countdown");
  el.querySelector(".cd-text").textContent = c.text;
  el.querySelector(".cd-shape").style.clipPath = shapeClip(c.shape);
  el.classList.toggle("go", !!c.go);
  if (c.go) {
    sfx.go();
    playMusic("race");
    const b = $("boost");
    b.disabled = false;
    b.classList.add("live");
  } else sfx.beep();
  el.getAnimations().forEach((a) => a.cancel());
  // pop in with a spring, hold, then fade out (easing per step, not over the whole run)
  el.animate(
    [
      { transform: "translate(-50%,-50%) scale(0) rotate(-40deg)", opacity: 1, easing: "cubic-bezier(0.42, 1.67, 0.21, 0.9)" },
      { transform: "translate(-50%,-50%) scale(1) rotate(0deg)", opacity: 1, offset: 0.4 },
      { transform: "translate(-50%,-50%) scale(1) rotate(0deg)", opacity: 1, offset: 0.8, easing: "ease-in" },
      { transform: "translate(-50%,-50%) scale(1.3) rotate(10deg)", opacity: 0 },
    ],
    { duration: c.go ? 900 : 780, fill: "forwards" },
  );
}

// small name labels that follow each fish (the player's fish also gets the ★)
const SPARKLES = '<span class="sparkles" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
function buildNames() {
  const box = $("names");
  box.innerHTML = "";
  racers.forEach((r, i) => {
    const el = document.createElement("div");
    el.className = "fname" + (i === chosen ? " mine" : "");
    el.innerHTML = `<span class="rk medal"></span><span class="nm">${r.name}</span>${SPARKLES}`;
    box.appendChild(el);
    r.nameEl = el;
    r.nameW = 0;
    r.spurt = false;
  });
}

const namePos = new THREE.Vector3();
/** Screen point just above the fish (where its label sits). */
function aboveFish(r) {
  namePos.copy(r.actor.object.position);
  namePos.y += Math.max(0.1, r.actor.length * 0.12) + 0.04;
  namePos.project(camera);
  return [(namePos.x * 0.5 + 0.5) * innerWidth, (-namePos.y * 0.5 + 0.5) * innerHeight];
}

function updateNames() {
  for (const r of racers) {
    if (!r.nameEl) continue;
    let [x, y] = aboveFish(r);
    // keep the whole name on screen even when the fish is at the edge
    const half = (r.nameW ||= r.nameEl.offsetWidth) / 2 + 4;
    x = Math.min(Math.max(x, half), innerWidth - half);
    r.nameEl.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
  }
}

const MEDAL_SHAPES = ["sunny", "cookie6", "flower", "circle"];

function progressOf(r, t) {
  return baseProgress(r.plan, t) + boostDistance(r.boost, t) / COURSE;
}

function updateRace(dt) {
  const prevT = race.t;
  race.t += dt;
  const t = race.t;
  runCues();
  if (t < 0) return;
  const crossed = [];
  for (let i = 0; i < racers.length; i++) {
    const r = racers[i];
    if (r.mode === "move" || r.mode === "idle") {
      r.mode = "race";
      r.actor.drive = null;
    }
    const before = r.p;
    let p = progressOf(r, t);
    let speed = ((progressOf(r, t + 0.05) - p) * COURSE) / 0.05;
    if (r.finishT === Infinity && p >= 1) {
      r.spurt = false;
      // exact crossing time inside this frame
      const k = (1 - before) / Math.max(1e-6, p - before);
      r.finishT = Math.max(0, prevT) + k * (t - Math.max(0, prevT));
      r.vEnd = speed;
      crossed.push(r);
    }
    if (r.finishT < Infinity) {
      // glide to a stop after the line
      const tau = 2.0;
      const s = t - r.finishT;
      p = 1 + (r.vEnd * tau * (1 - Math.exp(-s / tau))) / COURSE;
      speed = r.vEnd * Math.exp(-s / tau);
    } else {
      const boosting = r.boost && t - r.boost.t0 < BOOST.duration;
      // the other fish show their own strong moment with the boost effect
      const spurt = i !== chosen && inSpurtWindow(r.plan, t);
      if (spurt !== r.spurt) {
        r.spurt = spurt;
        r.nameEl.classList.toggle("sparkle", spurt);
      }
      r.actor.setMotion(boosting || spurt || t > r.plan.T - 7 ? "power" : "swim");
    }
    r.p = p;
    const ph = r.plan.phase;
    r.pos.set(LANES[i] + 0.06 * Math.sin(t * 0.9 + ph), FISH_Y, p * COURSE - 0.7);
    r.yaw = 0.054 * Math.cos(t * 0.9 + ph);
    r.actor.drive = { speed: Math.min(speed, 6 * r.actor.length), turnRate: -0.05 * Math.sin(t * 0.9 + ph) };
  }
  crossed.sort((a, b) => a.finishT - b.finishT);
  for (const r of crossed) finish(r);
  updateBoostButton(t);
  if (!race.shown && race.finished.length === racers.length && t > race.lastT + 1.4) showResults();
}

function finish(r) {
  r.place = race.finished.length;
  race.finished.push(racers.indexOf(r));
  race.lastT = race.t;
  sfx.finish();
  const medal = r.nameEl.querySelector(".rk");
  medal.textContent = String(r.place + 1);
  medal.classList.add(`m${r.place + 1}`);
  medal.style.clipPath = shapeClip(MEDAL_SHAPES[r.place]);
  r.nameEl.classList.remove("sparkle");
  r.nameEl.classList.add("done");
  r.nameW = 0; // re-measure with the medal
  if (r.place === 0) {
    jump(r, 1.3);
    sfx.splash();
  } else r.actor.setMotion("hover");
  if (racers.indexOf(r) === chosen) endBoost();
}

// ---------------------------------------------------------------- boost
function updateBoostButton(t) {
  const b = $("boost");
  if (race.boostUsed || chosen < 0) return;
  const me = racers[chosen];
  const good = me.finishT === Infinity && inSpurtWindow(me.plan, t);
  if (good !== b.classList.contains("sparkle")) {
    b.classList.toggle("sparkle", good);
    if (good) sfx.twinkle();
  }
}

function useBoost() {
  if (state !== "race" || !race || race.t < 0 || race.boostUsed || chosen < 0) return;
  const me = racers[chosen];
  if (me.finishT < Infinity) return;
  const good = inSpurtWindow(me.plan, race.t);
  race.boostUsed = true;
  me.boost = { t0: race.t, gain: good ? BOOST.good[me.style] : BOOST.plain };
  sfx.boost(good);
  me.actor.setMotion("power");
  race.trail = { until: race.t + BOOST.duration, good };
  endBoost(good);
}

function endBoost(good) {
  const b = $("boost");
  b.disabled = true;
  b.classList.remove("sparkle", "live");
  b.classList.add("used");
  if (good) b.classList.add("hit");
}

const trailPos = new THREE.Vector3();
function emitTrail(r, good, rate) {
  if (Math.random() > rate) return;
  trailPos.copy(r.actor.object.position);
  trailPos.z -= r.actor.length * 0.6;
  trailPos.project(camera);
  fx.trail((trailPos.x * 0.5 + 0.5) * innerWidth, (-trailPos.y * 0.5 + 0.5) * innerHeight, good);
}

function updateTrail() {
  if (!race) return;
  if (race.trail && race.t <= race.trail.until && chosen >= 0) emitTrail(racers[chosen], race.trail.good, race.trail.good ? 0.5 : 0.25);
  for (const r of racers) if (r.spurt) emitTrail(r, true, 0.4);
}

function updateStar() {
  if (chosen < 0 || !racers[chosen]) return;
  const [x, y] = aboveFish(racers[chosen]);
  // above the name label
  $("star").style.transform = `translate(${(x - 32).toFixed(1)}px, ${(y - 90).toFixed(1)}px)`;
}

const tagPos = new THREE.Vector3();
function updateTags() {
  if (state !== "select") return;
  for (const r of racers) {
    if (!r.tag) continue;
    tagPos.set(r.pos.x, r.pos.y - Math.max(0.17, r.actor.length * 0.16), r.pos.z).project(camera);
    const x = (tagPos.x * 0.5 + 0.5) * innerWidth;
    const y = (-tagPos.y * 0.5 + 0.5) * innerHeight;
    r.tag.style.transform = `translate(calc(${x}px - 50%), ${y}px)`;
  }
}

// ---------------------------------------------------------------- result
let nextIds = null;
let nextLoad = null;

function showResults() {
  race.shown = true;
  const order = race.finished;
  const win = order[0] === chosen;
  const title = $("result-title");
  title.textContent = win ? "あたり！" : "がんばったね！";
  title.className = "display-s " + (win ? "win" : "lose");
  const list = $("ranking");
  list.innerHTML = "";
  order.forEach((idx, place) => {
    const r = racers[idx];
    const li = document.createElement("li");
    if (idx === chosen) li.className = "mine";
    li.innerHTML = `<div class="medal m${place + 1}" style="clip-path:${shapeClip(MEDAL_SHAPES[place])}">${
      place + 1
    }</div><img alt="" src="${r.thumb}"><span>${r.name}</span>${idx === chosen ? star("rstar") : "<span></span>"}`;
    list.appendChild(li);
  });
  setState("result");
  $("star").classList.remove("show");
  racers.forEach((r) => {
    r.mode = "idle";
    r.actor.drive = null;
  });
  race.cheerAt = race.t;
  race.shownAt = performance.now();
  jump(racers[order[0]], 0.6);
  if (win) {
    sfx.fanfare();
    fx.confetti();
  } else {
    sfx.cheerUp();
    fx.bubbles();
  }
  // fetch and prepare the next four fish while the child looks at the results
  nextIds = pickFour();
  nextLoad = new Promise((res) => setTimeout(res, 1500)).then(() => loadIds(nextIds));
}

function updateResult(dt) {
  race.t += dt;
  for (const r of racers) r.yaw = angleLerp(r.yaw, Math.PI, 1 - Math.exp(-2.5 * dt));
  // the winner jumps for joy every few seconds
  const w = racers[race.finished[0]];
  if (w && w.jump < 0 && race.t - race.cheerAt > 3.6) {
    race.cheerAt = race.t;
    jump(w, 0.6);
  }
}

/** Load these four (or, if that keeps failing, any four) and put them on screen. */
async function loadAndSpawn(ids, ready) {
  for (let attempt = 0; ; attempt++) {
    try {
      await ready;
      await loadIds(ids);
      releaseExcept(ids);
      await loadIds(ids); // nothing to do unless something was dropped meanwhile
      spawnRacers(ids, "move");
      return;
    } catch (err) {
      console.warn("fish load failed, retrying", err);
      disposeRacers();
      await new Promise((res) => setTimeout(res, Math.min(4000, 500 * (attempt + 1))));
      if (attempt >= 1) ids = pickFour();
      ready = null;
    }
  }
}

let roundBusy = false;
async function nextRound() {
  // only one round can be getting ready at a time (fast double taps used to
  // start two, and one freed the other's fish: the loader then never went away)
  if (roundBusy) return;
  roundBusy = true;
  try {
    roundToken++;
    sfx.tap();
    race = null;
    $("star").classList.remove("show");
    const ids = nextIds ?? pickFour();
    const ready = nextLoad ?? null;
    nextIds = nextLoad = null;
    disposeRacers();
    await withLoading(loadAndSpawn(ids, ready));
    enterSelect(true);
  } finally {
    roundBusy = false;
  }
  await warmUp();
}

let loaderAnim = null;
async function withLoading(p) {
  let shown = false;
  const timer = setTimeout(() => {
    shown = true;
    setState("loading");
    loaderAnim ??= startLoader(document.querySelector(".loader"));
    loaderAnim.play();
  }, 120);
  try {
    await p;
  } finally {
    clearTimeout(timer);
    if (shown) loaderAnim?.pause();
  }
}

// ---------------------------------------------------------------- input
// Big targets for small hands: on the title and result screens a tap anywhere
// works like the big button, and during the race a tap anywhere is びゅーん.
let started = false;
async function startGame() {
  if (started) return;
  started = true;
  initAudio();
  sfx.tap();
  $("play").disabled = true;
  try {
    await withLoading(firstLoad);
  } catch {
    // the first four failed to load: get a fresh four (retries until it works)
    await withLoading(loadAndSpawn(pickFour(), null));
  }
  enterSelect(racers[0].mode !== "orbit"); // a fresh four swims in from the side
}

function playAgain() {
  // a short pause so taps meant for the race don't skip the results
  if (state === "result" && race && !roundBusy && performance.now() - race.shownAt > 900) nextRound();
}

// click (not pointerdown) so the browser lets the first tap start the sound
app.addEventListener("click", (e) => {
  if (e.target.closest("#mute")) return;
  if (state === "title") startGame();
  else if (state === "result") playAgain();
});

const muteBtn = $("mute");
muteBtn.classList.toggle("muted", isMuted());
muteBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  initAudio();
  setMuted(!isMuted());
  muteBtn.classList.toggle("muted", isMuted());
});

const pickPos = new THREE.Vector3();
app.addEventListener("pointerdown", (e) => {
  if (e.target.closest("#mute")) return;
  if (state === "race") {
    useBoost();
    return;
  }
  if (e.target.closest("button")) return;
  if (state === "select" && chosen < 0) {
    // pick the fish nearest to the finger (very forgiving for small hands)
    let best = -1;
    let bd = Infinity;
    racers.forEach((r, i) => {
      pickPos.copy(r.actor.object.position).project(camera);
      const x = (pickPos.x * 0.5 + 0.5) * innerWidth;
      const y = (-pickPos.y * 0.5 + 0.5) * innerHeight;
      const d = Math.hypot(x - e.clientX, (y - e.clientY) * 1.6);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    if (best >= 0 && bd < Math.max(innerWidth, innerHeight) * 0.3) choose(best);
  }
});

document.addEventListener("contextmenu", (e) => e.preventDefault());

// ---------------------------------------------------------------- loop
const clock = new THREE.Clock();
let elapsed = 0;
renderer.setAnimationLoop(() => {
  const raw = clock.getDelta();
  const dt = Math.min(raw, 0.05);
  elapsed += dt;
  adaptResolution(raw);
  if (state === "race" && race) updateRace(dt);
  else if (state === "result" && race) updateResult(dt);
  for (const r of racers) updateFish(r, dt, elapsed);
  cameraTarget(dt);
  world.update(dt, camera);
  updateTags();
  if (state === "race") {
    updateNames();
    updateStar();
    updateTrail();
  }
  fx.update(dt);
  renderer.render(scene, camera);
});

// ---------------------------------------------------------------- boot
resize();
setState("title");
const firstIds = pickFour();
const firstLoad = loadIds(firstIds).then(async () => {
  if (racers.length === 0) spawnRacers(firstIds, "orbit");
  await warmUp();
});
firstLoad.catch(() => {}); // handled when あそぶ is pressed
// expose for automated smoke tests
window.__osakana = {
  get state() {
    return state;
  },
  get race() {
    return race;
  },
  get racers() {
    return racers;
  },
  get chosen() {
    return chosen;
  },
};
