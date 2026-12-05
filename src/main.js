import "@fontsource/m-plus-rounded-1c/700.css";
import "@fontsource/m-plus-rounded-1c/800.css";
import "./style.css";

import * as THREE from "three";
import { createFish, loadFish } from "./vendor/fish-kit.js";
import { createWorld, COURSE, FISH_Y, LANES } from "./world.js";
import { planRace, progressAt } from "./race.js";
import { nameOf, pickFour } from "./fishdata.js";
import { thumbOf } from "./thumbs.js";
import { createFx } from "./fx.js";
import { shapeClip, startLoader } from "./shapes.js";
import { initAudio, isMuted, playMusic, setMuted, sfx } from "./audio.js";

const $ = (id) => document.getElementById(id);
const app = $("app");
const FISH_BASE = `${import.meta.env.BASE_URL}fish/`;
const STAR_SVG =
  '<svg viewBox="0 0 24 24" class="%c"><path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z"/></svg>';
const star = (cls) => STAR_SVG.replace("%c", cls);

// ---------------------------------------------------------------- renderer
const renderer = new THREE.WebGLRenderer({ canvas: $("gl"), antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 120);
const world = createWorld(scene);
const fx = createFx($("fx"));

const landscape = () => innerWidth > innerHeight;

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.fov = camera.aspect < 1 ? 56 : 44;
  camera.updateProjectionMatrix();
  fx.resize();
}
addEventListener("resize", resize);
resize();

// ---------------------------------------------------------------- state
let state = "boot";
const setState = (s) => {
  state = s;
  app.dataset.state = s;
};

/** @type {{id:string,name:string,actor:any,pos:THREE.Vector3,yaw:number,mode:string,move:any,orbit:any,plan:any,place:number,finished:boolean,jump:number,thumb:string,tag?:HTMLElement,laneEl?:HTMLElement}[]} */
let racers = [];
let chosen = -1;
let race = null; // {t, order, results, done}
let roundToken = 0;
const loaded = new Set();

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
  const bob = r.mode === "idle" ? 0.03 * Math.sin(time * 1.6 + r.bobPh) : 0;
  a.object.position.set(r.pos.x, r.pos.y + bob + jumpHeight(r), r.pos.z);
  a.object.rotation.y = r.yaw;
  a.update(dt);
}

function jumpHeight(r) {
  if (r.jump < 0) return 0;
  const u = r.jump / 1.4;
  if (u >= 1) return 0;
  return (r.jumpAmp ?? 1.3) * Math.sin(Math.PI * u);
}

function disposeRacers() {
  for (const r of racers) {
    r.actor.dispose();
    r.tag?.remove();
  }
  racers = [];
  $("tags").innerHTML = "";
  $("progress").innerHTML = "";
}

async function loadIds(ids) {
  const need = ids.filter((id) => !loaded.has(id));
  if (need.length) {
    await loadFish(FISH_BASE, need, { lo: false }); // high-detail models only
    need.forEach((id) => loaded.add(id));
  }
}

function spawnRacers(ids, mode) {
  racers = ids.map((id, i) => {
    const actor = createFish(id);
    scene.add(actor.object);
    const r = {
      id,
      name: nameOf(id),
      actor,
      pos: new THREE.Vector3(),
      yaw: 0,
      mode,
      move: null,
      orbit: null,
      plan: null,
      place: -1,
      finished: false,
      jump: -1,
      bobPh: Math.random() * 6,
      thumb: thumbOf(id),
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
  racers.forEach((r, j) => {
    r.tag.classList.add(j === i ? "chosen" : "other");
  });
  const r = racers[i];
  r.actor.setMotion("range");
  r.jumpAmp = 0.3;
  r.jump = 0;
  const token = roundToken;
  setTimeout(() => token === roundToken && toStart(), 1700);
}

// ---------------------------------------------------------------- race
function toStart() {
  setState("race");
  for (const r of racers) r.tag.classList.add("gone");
  $("tags").innerHTML = "";
  const { order, plans } = planRace(racers.length);
  race = { t: -5.4, order, results: [], shown: false };
  racers.forEach((r, i) => {
    r.plan = plans[i];
    r.place = order.indexOf(i);
    r.finished = false;
    r.jump = -1;
    moveTo(r, new THREE.Vector3(LANES[i], FISH_Y, -0.7), 0, 3.0);
  });
  camFollowZ = 0;
  buildProgress();
  $("star").classList.add("show");
  $("star").style.clipPath = shapeClip("cookie9");
  const token = roundToken;
  setTimeout(() => token === roundToken && countdown(token), 2900);
}

function countdown(token) {
  const el = $("countdown");
  const text = el.querySelector(".cd-text");
  const shape = el.querySelector(".cd-shape");
  const steps = [
    ["3", "cookie9"],
    ["2", "sunny"],
    ["1", "flower"],
    ["すたーと！", "burst"],
  ];
  playMusic("race");
  steps.forEach(([t, s], k) => {
    setTimeout(() => {
      if (token !== roundToken) return;
      text.textContent = t;
      shape.style.clipPath = shapeClip(s);
      el.classList.toggle("go", k === 3);
      if (k === 3) sfx.go();
      else sfx.beep();
      el.animate(
        [
          { transform: "translate(-50%,-50%) scale(0) rotate(-40deg)", opacity: 1 },
          { transform: "translate(-50%,-50%) scale(1) rotate(0deg)", opacity: 1, offset: 0.35 },
          { transform: "translate(-50%,-50%) scale(1) rotate(0deg)", opacity: 1, offset: 0.75 },
          { transform: "translate(-50%,-50%) scale(1.3) rotate(10deg)", opacity: 0 },
        ],
        { duration: 760, easing: "cubic-bezier(0.38, 1.21, 0.22, 1)", fill: "forwards" },
      );
    }, k * 800);
  });
}

function buildProgress() {
  const box = $("progress");
  box.innerHTML = "";
  racers.forEach((r, i) => {
    const lane = document.createElement("div");
    lane.className = "lane" + (i === chosen ? " mine" : "");
    lane.innerHTML = `<div class="goal"></div><div class="rank medal"></div><div class="icon"><img alt="" src="${r.thumb}">${
      i === chosen ? star("mini-star") : ""
    }</div>`;
    box.appendChild(lane);
    r.laneEl = lane;
  });
}

const MEDAL_SHAPES = ["sunny", "cookie6", "flower", "circle"];

function updateRace(dt) {
  race.t += dt;
  const t = race.t;
  for (let i = 0; i < racers.length; i++) {
    const r = racers[i];
    if (t < 0) continue;
    if (r.mode === "move") {
      r.mode = "race";
      r.actor.drive = null;
    }
    r.mode = "race";
    const p = r.plan;
    let z;
    let speed;
    if (t < p.T) {
      z = progressAt(p, t) * COURSE;
      speed = ((progressAt(p, t + 0.05) - progressAt(p, t)) * COURSE) / 0.05;
      if (t > p.T - 7) r.actor.setMotion("power");
      else r.actor.setMotion("swim");
    } else {
      const tau = 2.0;
      const vEnd = ((1 - progressAt(p, p.T - 0.05)) * COURSE) / 0.05;
      const s = t - p.T;
      z = COURSE + vEnd * tau * (1 - Math.exp(-s / tau));
      speed = vEnd * Math.exp(-s / tau);
      if (!r.finished) {
        r.finished = true;
        race.results.push(i);
        sfx.finish();
        const medal = r.laneEl.querySelector(".rank");
        medal.textContent = String(r.place + 1);
        medal.classList.add(`m${r.place + 1}`);
        medal.style.clipPath = shapeClip(MEDAL_SHAPES[r.place]);
        r.laneEl.classList.add("done");
        if (r.place === 0) {
          r.jumpAmp = 1.3;
          r.jump = 0;
          r.actor.setMotion("air");
          sfx.splash();
        } else r.actor.setMotion("hover");
      }
    }
    const L = r.actor.length;
    const wobble = 0.06 * Math.sin(t * 0.9 + p.phase);
    r.pos.set(LANES[i] + wobble, FISH_Y, z - 0.7);
    r.yaw = 0.06 * Math.cos(t * 0.9 + p.phase) * 0.9;
    r.actor.drive = { speed: Math.min(speed, 6 * L), turnRate: -0.05 * Math.sin(t * 0.9 + p.phase) };
  }
  // winner celebration
  for (const r of racers) {
    if (r.jump >= 0) {
      r.jump += dt;
      if (r.jump > 1.4) {
        r.jump = -1;
        r.actor.setMotion("range");
      }
    }
  }
  const last = racers.reduce((m, r) => Math.max(m, r.plan.T), 0);
  if (!race.shown && t > last + 1.4) showResults();
}

function updateStar() {
  const el = $("star");
  if (chosen < 0 || !racers[chosen]) return;
  const r = racers[chosen];
  const v = r.actor.object.position.clone();
  v.y += Math.max(0.12, r.actor.length * 0.15) + 0.08;
  v.project(camera);
  const x = (v.x * 0.5 + 0.5) * innerWidth;
  const y = (-v.y * 0.5 + 0.5) * innerHeight;
  el.style.transform = `translate(${x - 32}px, ${y - 64}px)`;
}

function updateProgress() {
  for (const r of racers) {
    const lane = r.laneEl;
    if (!lane) continue;
    const icon = lane.firstElementChild.nextElementSibling.nextElementSibling;
    const p = THREE.MathUtils.clamp(r.pos.z / COURSE, 0, 1);
    if (landscape()) {
      const h = lane.clientHeight - icon.clientHeight - 30;
      icon.style.transform = `translate(-50%, ${-p * h}px)`;
    } else {
      const w = lane.clientWidth - icon.clientWidth - 30;
      icon.style.transform = `translate(${p * w}px, -50%)`;
    }
  }
}

function updateTags() {
  if (state !== "select") return;
  for (const r of racers) {
    if (!r.tag) continue;
    const v = new THREE.Vector3(r.pos.x, r.pos.y - Math.max(0.17, r.actor.length * 0.16), r.pos.z);
    v.project(camera);
    const x = (v.x * 0.5 + 0.5) * innerWidth;
    const y = (-v.y * 0.5 + 0.5) * innerHeight;
    r.tag.style.transform = `translate(calc(${x}px - 50%), ${y}px)`;
  }
}

// ---------------------------------------------------------------- result
function showResults() {
  race.shown = true;
  const win = race.order[0] === chosen;
  const title = $("result-title");
  title.textContent = win ? "あたり！" : "がんばったね！";
  title.className = "display-s " + (win ? "win" : "lose");
  const list = $("ranking");
  list.innerHTML = "";
  race.order.forEach((idx, place) => {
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
  // the fish turn to face the camera, the winner jumps again
  racers.forEach((r) => {
    r.mode = "idle";
    r.actor.drive = null;
  });
  const winner = racers[race.order[0]];
  winner.jumpAmp = 0.6;
  winner.jump = 0;
  winner.actor.setMotion("air");
  if (win) {
    sfx.fanfare();
    fx.confetti();
  } else {
    sfx.cheerUp();
    fx.bubbles();
  }
}

function turnToCamera(dt) {
  if (state !== "result") return;
  for (const r of racers) {
    r.yaw = angleLerp(r.yaw, Math.PI, 1 - Math.exp(-2.5 * dt));
  }
}

async function nextRound() {
  roundToken++;
  sfx.tap();
  race = null;
  $("star").classList.remove("show");
  disposeRacers();
  const ids = pickFour();
  await withLoading(loadIds(ids));
  spawnRacers(ids, "move");
  enterSelect(true);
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
$("play").addEventListener("click", async () => {
  initAudio();
  sfx.tap();
  $("play").disabled = true;
  await withLoading(firstLoad);
  enterSelect(false);
});

$("again").addEventListener("click", () => {
  if (state === "result") nextRound();
});

const muteBtn = $("mute");
muteBtn.classList.toggle("muted", isMuted());
muteBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  initAudio();
  setMuted(!isMuted());
  muteBtn.classList.toggle("muted", isMuted());
});

app.addEventListener("pointerdown", (e) => {
  if (e.target.closest("button")) return;
  if (state === "select" && chosen < 0) {
    // pick the fish nearest to the finger (very forgiving for small hands)
    let best = -1;
    let bd = Infinity;
    racers.forEach((r, i) => {
      const v = r.actor.object.position.clone().project(camera);
      const x = (v.x * 0.5 + 0.5) * innerWidth;
      const y = (-v.y * 0.5 + 0.5) * innerHeight;
      const d = Math.hypot(x - e.clientX, (y - e.clientY) * 1.6);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    if (best >= 0 && bd < Math.max(innerWidth, innerHeight) * 0.3) choose(best);
  } else if (state === "race") {
    fx.cheer(e.clientX, e.clientY);
    sfx.bubble();
  }
});

document.addEventListener("contextmenu", (e) => e.preventDefault());

// ---------------------------------------------------------------- loop
const clock = new THREE.Clock();
let elapsed = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  elapsed += dt;
  if (state === "race" && race) updateRace(dt);
  else if (state === "result" && race) {
    race.t += dt;
    for (const r of racers) {
      if (r.jump >= 0) {
        r.jump += dt;
        if (r.jump > 1.4) {
          r.jump = -1;
          r.actor.setMotion("range");
          setTimeout(() => {
            if (state === "result" && r.jump < 0) {
              r.jump = 0;
              r.actor.setMotion("air");
            }
          }, 2200);
        }
      }
    }
  } else {
    for (const r of racers) {
      if (r.jump >= 0) {
        r.jump += dt;
        if (r.jump > 1.4) r.jump = -1;
      }
    }
  }
  turnToCamera(dt);
  for (const r of racers) updateFish(r, dt, elapsed);
  cameraTarget(dt);
  world.update(dt, camera);
  updateTags();
  if (state === "race") {
    updateStar();
    updateProgress();
  }
  fx.update(dt);
  renderer.render(scene, camera);
});

// ---------------------------------------------------------------- boot
setState("title");
const firstIds = pickFour();
const firstLoad = loadIds(firstIds).then(() => {
  if (racers.length === 0) spawnRacers(firstIds, "orbit");
});
// expose for automated smoke tests
window.__osakana = { get state() { return state; }, get race() { return race; }, get racers() { return racers; } };
