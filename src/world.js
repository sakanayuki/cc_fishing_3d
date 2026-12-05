// The sea: seabed with caustics, light shafts, bubbles, seaweed, rocks, coral,
// lane floats, start and goal arches.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export const COURSE = 36; // metres from start (z=0) to goal
export const FISH_Y = 0.8; // swimming height above the seabed
export const LANES = [-0.9, -0.3, 0.3, 0.9];

const WATER = new THREE.Color(0x1d7fa3);

// tiny deterministic PRNG so the scenery is the same every time
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTexture(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createWorld(scene) {
  const time = { value: 0 };
  const R = rng(7);

  scene.fog = new THREE.Fog(WATER, 9, 42);

  // ---- background: vertical gradient dome ----
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(90, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new THREE.Color(0x8fe3f0) },
        mid: { value: WATER },
        bot: { value: new THREE.Color(0x0a3550) },
      },
      vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 top, mid, bot; varying vec3 vP;
        void main(){ float y = vP.y; vec3 c = y > 0.0 ? mix(mid, top, smoothstep(0.0, 0.7, y)) : mix(mid, bot, smoothstep(0.2, 0.7, -y));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
        }`,
    }),
  );
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  scene.add(dome);

  // ---- lights ----
  scene.add(new THREE.HemisphereLight(0xd6f4ff, 0x56614a, 1.25));
  const sun = new THREE.DirectionalLight(0xfff6dc, 1.9);
  sun.position.set(-1.5, 6, 3);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xbfe6ff, 0.7);
  rim.position.set(1, 1.5, -3);
  scene.add(rim);

  // ---- seabed with animated caustics ----
  const sand = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = "#d9c49a";
    g.fillRect(0, 0, w, h);
    const r = rng(3);
    for (let i = 0; i < 2600; i++) {
      const v = 150 + r() * 90;
      g.fillStyle = `rgba(${v},${v * 0.9},${v * 0.68},${0.25 + r() * 0.35})`;
      g.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2);
    }
  });
  sand.wrapS = sand.wrapT = THREE.RepeatWrapping;
  sand.repeat.set(10, 24);
  const bedGeo = new THREE.PlaneGeometry(70, 150, 90, 200);
  bedGeo.rotateX(-Math.PI / 2);
  {
    const p = bedGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      const dunes = 0.08 * Math.sin(x * 0.9 + z * 0.35) + 0.06 * Math.sin(z * 0.8 - x * 0.3);
      const side = Math.max(0, Math.abs(x) - 3) * 0.12; // rises outside the course
      p.setY(i, dunes + side);
    }
    bedGeo.computeVertexNormals();
  }
  const bedMat = new THREE.MeshLambertMaterial({ map: sand, color: 0xffffff });
  bedMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vW;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvW = (modelMatrix * vec4(transformed,1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vW; uniform float uTime;
        float caustic(vec2 p, float t){
          float v = 0.0;
          for (int i = 0; i < 3; i++) {
            p = vec2(p.x + 0.6*sin(p.y*1.3 + t*0.8), p.y + 0.6*cos(p.x*1.1 - t*0.7));
            v += 1.0 / (1.0 + 9.0*abs(sin(p.x*1.7) + sin(p.y*1.9)));
          }
          return pow(v / 3.0, 1.6);
        }`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        diffuseColor.rgb += vec3(0.75, 0.95, 1.0) * caustic(vW.xz * 1.1, uTime) * 0.75;`,
      );
  };
  const bed = new THREE.Mesh(bedGeo, bedMat);
  bed.position.z = COURSE / 2;
  scene.add(bed);

  // ---- light shafts ----
  const shaftTex = canvasTexture(64, 256, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "rgba(255,255,255,0.9)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    const side = g.createLinearGradient(0, 0, w, 0);
    side.addColorStop(0, "rgba(0,0,0,1)");
    side.addColorStop(0.5, "rgba(0,0,0,0)");
    side.addColorStop(1, "rgba(0,0,0,1)");
    g.globalCompositeOperation = "destination-out";
    g.fillStyle = side;
    g.fillRect(0, 0, w, h);
  });
  const shafts = new THREE.Group();
  const shaftMat = new THREE.MeshBasicMaterial({
    map: shaftTex,
    color: 0xe8fbff,
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  for (let i = 0; i < 9; i++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1 + R() * 1.6, 16), shaftMat);
    m.geometry.translate(0, -8, 0);
    m.userData = { x: (R() - 0.5) * 16, z: R() * 30 - 6, ph: R() * 6, tilt: 0.25 + R() * 0.15 };
    shafts.add(m);
  }
  scene.add(shafts);

  // ---- bubbles ----
  const BUB = 260;
  const bubGeo = new THREE.BufferGeometry();
  const bubPos = new Float32Array(BUB * 3);
  const bubSpeed = new Float32Array(BUB);
  for (let i = 0; i < BUB; i++) {
    bubPos[i * 3] = (R() - 0.5) * 14;
    bubPos[i * 3 + 1] = R() * 7;
    bubPos[i * 3 + 2] = R() * 24 - 6;
    bubSpeed[i] = 0.3 + R() * 0.6;
  }
  bubGeo.setAttribute("position", new THREE.BufferAttribute(bubPos, 3));
  const bubTex = canvasTexture(64, 64, (g) => {
    const grad = g.createRadialGradient(28, 26, 2, 32, 32, 30);
    grad.addColorStop(0, "rgba(255,255,255,0.95)");
    grad.addColorStop(0.35, "rgba(220,250,255,0.25)");
    grad.addColorStop(0.85, "rgba(220,250,255,0.55)");
    grad.addColorStop(1, "rgba(220,250,255,0)");
    g.fillStyle = grad;
    g.beginPath();
    g.arc(32, 32, 30, 0, Math.PI * 2);
    g.fill();
  });
  const bubbles = new THREE.Points(
    bubGeo,
    new THREE.PointsMaterial({ map: bubTex, size: 0.09, transparent: true, depthWrite: false, opacity: 0.9 }),
  );
  bubbles.frustumCulled = false;
  scene.add(bubbles);

  // ---- seaweed (swaying ribbons) ----
  const weedGeo = new THREE.PlaneGeometry(0.22, 1, 1, 10);
  weedGeo.translate(0, 0.5, 0);
  const weedMat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  weedMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vec4 ip = instanceMatrix[3];
        float ph = ip.x * 1.7 + ip.z * 0.9;
        float k = pow(position.y, 1.6);
        transformed.x += sin(uTime * 1.3 + ph + position.y * 2.5) * 0.28 * k;
        transformed.z += cos(uTime * 1.0 + ph + position.y * 2.0) * 0.12 * k;`,
      );
  };
  const WEEDS = 220;
  const weeds = new THREE.InstancedMesh(weedGeo, weedMat, WEEDS);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const s = new THREE.Vector3();
  const col = new THREE.Color();
  for (let i = 0; i < WEEDS; i++) {
    const sideSign = R() < 0.5 ? -1 : 1;
    const x = sideSign * (2.4 + R() * 6);
    const z = -30 + R() * (COURSE + 44);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), R() * Math.PI);
    s.set(0.8 + R() * 0.8, 0.8 + R() * 2.2, 1);
    v.set(x, Math.max(0, Math.abs(x) - 3) * 0.12 - 0.05, z);
    weeds.setMatrixAt(i, m4.compose(v, q, s));
    weeds.setColorAt(i, col.setHSL(0.27 + R() * 0.12, 0.55 + R() * 0.3, 0.28 + R() * 0.18));
  }
  scene.add(weeds);

  // ---- rocks ----
  const rockGeo = new THREE.IcosahedronGeometry(1, 1);
  {
    const p = rockGeo.attributes.position;
    const r = rng(11);
    const seen = new Map();
    for (let i = 0; i < p.count; i++) {
      const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
      if (!seen.has(key)) seen.set(key, 0.8 + r() * 0.35);
      const k = seen.get(key);
      p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.75, p.getZ(i) * k);
    }
    rockGeo.computeVertexNormals();
  }
  const ROCKS = 80;
  const rocks = new THREE.InstancedMesh(rockGeo, new THREE.MeshLambertMaterial({ flatShading: true }), ROCKS);
  for (let i = 0; i < ROCKS; i++) {
    const sideSign = R() < 0.5 ? -1 : 1;
    const x = sideSign * (2.6 + R() * 7);
    const z = -30 + R() * (COURSE + 44);
    const sc = 0.25 + R() * 0.8;
    q.setFromEuler(new THREE.Euler(R() * 0.5, R() * 6, R() * 0.5));
    s.set(sc * (1 + R() * 0.6), sc, sc * (1 + R() * 0.4));
    v.set(x, Math.max(0, Math.abs(x) - 3) * 0.12, z);
    rocks.setMatrixAt(i, m4.compose(v, q, s));
    rocks.setColorAt(i, col.setHSL(0.08 + R() * 0.06, 0.15 + R() * 0.15, 0.32 + R() * 0.2));
  }
  scene.add(rocks);

  // ---- coral: branching tubes, brain coral, fans ----
  const coralColors = [0xff7a8a, 0xff9f43, 0xb98bff, 0xffd34d, 0xff6fb5, 0x4fd1c5];
  const branch = (() => {
    const parts = [];
    const r = rng(21);
    for (let i = 0; i < 7; i++) {
      const h = 0.4 + r() * 0.6;
      const c = new THREE.CylinderGeometry(0.035, 0.06, h, 6);
      c.translate(0, h / 2, 0);
      c.rotateZ((r() - 0.5) * 0.9);
      c.rotateX((r() - 0.5) * 0.9);
      parts.push(c);
      const tip = new THREE.SphereGeometry(0.05, 8, 6);
      tip.translate(0, h, 0);
      tip.rotateZ(0);
      parts.push(tip);
    }
    return mergeGeometries(parts.map((p) => p.toNonIndexed()));
  })();
  const brain = new THREE.SphereGeometry(0.4, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  const fan = new THREE.CircleGeometry(0.6, 20, 0, Math.PI);
  const coralKinds = [branch, brain, fan];
  coralKinds.forEach((geo, k) => {
    const COUNT = 34;
    const mesh = new THREE.InstancedMesh(
      geo,
      new THREE.MeshLambertMaterial({ side: k === 2 ? THREE.DoubleSide : THREE.FrontSide }),
      COUNT,
    );
    for (let i = 0; i < COUNT; i++) {
      const sideSign = R() < 0.5 ? -1 : 1;
      const x = sideSign * (2.3 + R() * 5);
      const z = -28 + R() * (COURSE + 40);
      const sc = 0.7 + R() * 0.9;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), R() * Math.PI * 2);
      s.set(sc, sc * (k === 1 ? 0.7 : 1), sc);
      v.set(x, Math.max(0, Math.abs(x) - 3) * 0.12 - 0.02, z);
      mesh.setMatrixAt(i, m4.compose(v, q, s));
      mesh.setColorAt(i, col.set(coralColors[Math.floor(R() * coralColors.length)]));
    }
    scene.add(mesh);
  });

  // ---- lane floats (dotted lines between lanes) ----
  const lines = [-1.2, -0.6, 0, 0.6, 1.2];
  const per = Math.floor(COURSE / 0.6) + 1;
  const floats = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.045, 10, 8),
    new THREE.MeshLambertMaterial(),
    lines.length * per,
  );
  let fi = 0;
  q.identity();
  s.set(1, 1, 1);
  for (const x of lines) {
    for (let j = 0; j < per; j++) {
      v.set(x, 0.32, j * 0.6);
      floats.setMatrixAt(fi, m4.compose(v, q, s));
      floats.setColorAt(fi, col.set(j % 2 ? 0xffffff : x === 0 ? 0xffc83d : 0xff7a59));
      fi++;
    }
  }
  scene.add(floats);

  // ---- arches ----
  function banner(text, checker) {
    const tex = canvasTexture(512, 128, (g, w, h) => {
      if (checker) {
        const c = 32;
        for (let y = 0; y < h; y += c) for (let x = 0; x < w; x += c) {
          g.fillStyle = (x / c + y / c) % 2 ? "#ffffff" : "#271814";
          g.fillRect(x, y, c, c);
        }
        g.fillStyle = "rgba(255,255,255,0.92)";
        g.beginPath();
        g.roundRect(90, 14, w - 180, h - 28, 50);
        g.fill();
      } else {
        g.fillStyle = "#ffdad2";
        g.beginPath();
        g.roundRect(0, 0, w, h, 64);
        g.fill();
      }
      g.fillStyle = "#b42800";
      g.font = '800 82px "M PLUS Rounded 1c", "Hiragino Maru Gothic ProN", sans-serif';
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(text, w / 2, h / 2 + 4);
    });
    tex.anisotropy = 4;
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 0.6),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true }),
    );
    return { mesh: m, tex };
  }
  function arch(z, colorA, colorB, text, checker) {
    const g = new THREE.Group();
    const R0 = 2.3;
    const segs = 12;
    for (let i = 0; i < segs; i++) {
      const seg = new THREE.Mesh(
        new THREE.TorusGeometry(R0, 0.13, 10, 8, Math.PI / segs),
        new THREE.MeshLambertMaterial({ color: i % 2 ? colorA : colorB }),
      );
      seg.rotation.z = (i * Math.PI) / segs;
      g.add(seg);
    }
    if (!text) {
      g.position.set(0, 0, z);
      scene.add(g);
      return { group: g };
    }
    const b = banner(text, checker);
    b.mesh.position.set(0, R0 + 0.05, -0.01);
    b.mesh.rotation.y = Math.PI; // readable from the -z side (race camera)
    g.add(b.mesh);
    const back = new THREE.Mesh(b.mesh.geometry, b.mesh.material.clone());
    back.position.set(0, R0 + 0.05, 0.01); // readable from the +z side
    g.add(back);
    b.back = back;
    g.position.set(0, 0, z);
    scene.add(g);
    return { group: g, banner: b };
  }
  arch(0, 0x4fd1c5, 0xffffff, null, false); // start: arch only, keeps the start view clear
  const goalArch = arch(COURSE, 0xffc83d, 0xff7a59, "ごーる", true);
  // redraw the banner once the web font is ready
  document.fonts?.ready.then(() => {
    for (const a of [goalArch]) {
      const nb = banner("ごーる", true);
      for (const m of [a.banner.mesh, a.banner.back]) {
        m.material.map = nb.tex;
        m.material.needsUpdate = true;
      }
    }
  });

  // ---- per-frame ----
  function update(dt, camera) {
    time.value += dt;
    dome.position.copy(camera.position); // the sky dome always surrounds the camera
    const cz = camera.position.z;
    // shafts follow the camera loosely and sway
    for (const m of shafts.children) {
      const d = m.userData;
      let z = d.z;
      while (z < cz - 4) z += 30;
      while (z > cz + 26) z -= 30;
      d.z = z;
      m.position.set(d.x + Math.sin(time.value * 0.2 + d.ph) * 0.6, 8, z);
      m.rotation.set(0, Math.atan2(camera.position.x - m.position.x, camera.position.z - m.position.z), d.tilt);
      m.material.opacity = 0.16;
    }
    // bubbles rise and wrap around the camera
    const p = bubGeo.attributes.position;
    for (let i = 0; i < BUB; i++) {
      let y = p.getY(i) + bubSpeed[i] * dt;
      let z = p.getZ(i);
      if (y > 7) y = 0;
      if (z < cz - 4) z += 30;
      else if (z > cz + 26) z -= 30;
      p.setXYZ(i, p.getX(i) + Math.sin(time.value * 2 + i) * 0.002, y, z);
    }
    p.needsUpdate = true;
  }

  return { update };
}
