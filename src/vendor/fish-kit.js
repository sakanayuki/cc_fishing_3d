// fish-kit.js — 3D fish (glb) and their motion for three.js (r187). CC0 1.0. See README.md.
// 魚の 3D モデル（glb）と動き（three.js 用）。使い方は README.md。
//
// Sections (search for "// ====" to jump between them):
//   1. Fish list                  6. Loading and building
//   2. Per-fish mesh adjustments  7. Species and swimming style
//   3. Shaders                    8. Soft fins
//   4. Per-species head data      9. Pectoral fins
//   5. Preparing the mesh        10. Public API (MOTIONS, FISH, loadFish, createFish, FishActor)
//
// Units are metres. A fish faces +Z with its back up (+Y), centred on the body. Inside the glb the snout is +X.

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

// ====================================================================================================
// 1. Fish list
// FILES: fish id → file name in fish/ (<file>.glb, <file>_lo.glb, <file>_head.webp, <file>_cover.webp).
// ====================================================================================================
var FILES = {
	aji: "aji",
	saba: "saba",
	tachiuo: "tachiuo",
	sawara: "sawara",
	buri: "buri",
	madai: "madai",
	hirame: "hirame",
	kinmedai: "kinmedai",
	sanma: "sanma",
	shimaaji: "shimaaji",
	shirozake: "shirozake",
	maiwashi: "maiwashi",
	nishin: "nishin",
	suketoudara: "suketoudara",
	kawahagi: "kawahagi",
	katsuo: "katsuo",
	hokke: "hokke",
	maanago: "maanago",
	nodoguro: "nodoguro",
	kibinago: "kibinago",
	torafugu: "torafugu",
	amadai: "amadai",
	kue: "kue",
	
};

// ====================================================================================================
// 2. Per-fish mesh adjustments
// Small per-species fixes applied to the loaded mesh (tail base, fin folding, pectoral-fin base).
// ====================================================================================================
var TAIL_TAPER = {};
var STILL = new Set([]);
var FOLD_MAX = { "tachiuo": 1.52 };
var FIN_SUBDIV = { "tachiuo": 2 };
function addPectUV(geo) {
	const fin = geo.getAttribute("_fin");
	const pos = geo.getAttribute("position");
	if (!fin || !pos) return;
	const uv = new Float32Array(pos.count * 4);
	for (const side of [1, -1]) {
		const ids = [];
		for (let i = 0; i < pos.count; i++) if (partOf(fin, i) === 4 && Math.sign(pos.getZ(i)) === side) ids.push(i);
		if (ids.length < 3) continue;
		let xb = -Infinity;
		let xt = Infinity;
		for (const i of ids) {
			xb = Math.max(xb, pos.getX(i));
			xt = Math.min(xt, pos.getX(i));
		}
		const span = Math.max(1e-6, xb - xt);
		let yt = -Infinity;
		let yb = Infinity;
		for (const i of ids) if (pos.getX(i) > xb - span * .03) {
			yt = Math.max(yt, pos.getY(i));
			yb = Math.min(yb, pos.getY(i));
		}
		if (!(yt > yb)) for (const i of ids) yt = Math.max(yt, pos.getY(i)), yb = Math.min(yb, pos.getY(i));
		const h = Math.max(1e-6, yt - yb);
		for (const i of ids) {
			uv[i * 4] = (xb - pos.getX(i)) / span;
			uv[i * 4 + 1] = (yt - pos.getY(i)) / h;
			uv[i * 4 + 2] = h;
		}
	}
	geo.setAttribute("pectUV", new THREE.BufferAttribute(uv, 4));
}
function addPectFlat(geo) {
	const at = geo.getAttribute("pectUV");
	const fin = geo.getAttribute("_fin");
	const pos = geo.getAttribute("position");
	if (!at || at.itemSize < 4 || !fin || !pos) return;
	const NB = 8;
	for (const side of [1, -1]) {
		const ids = [];
		for (let i = 0; i < pos.count; i++) if (partOf(fin, i) === 4 && Math.sign(pos.getZ(i)) === side) ids.push(i);
		if (ids.length < 6) continue;
		const fit = [];
		for (let k = 0; k < NB; k++) {
			const c = (k + .5) / NB;
			let sw = 0, sy = 0, sz = 0, syy = 0, syz = 0;
			for (const i of ids) {
				const w = Math.max(0, 1 - Math.abs(THREE.MathUtils.clamp(at.getX(i), 0, 1) - c) * NB);
				if (w <= 0) continue;
				const y = pos.getY(i);
				const z = pos.getZ(i);
				sw += w;
				sy += w * y;
				sz += w * z;
				syy += w * y * y;
				syz += w * y * z;
			}
			const vy = syy * sw - sy * sy;
			if (sw < 1e-6 || vy <= 1e-12 * sw * sw) {
				fit.push({
					a: 0,
					b: 0,
					ok: false
				});
				continue;
			}
			const b = (syz * sw - sy * sz) / vy;
			fit.push({
				a: (sz - b * sy) / sw,
				b,
				ok: true
			});
		}
		for (const i of ids) {
			const t = THREE.MathUtils.clamp(at.getX(i), 0, 1) * NB - .5;
			const k0 = THREE.MathUtils.clamp(Math.floor(t), 0, 7);
			const k1 = Math.min(7, k0 + 1);
			const f = THREE.MathUtils.clamp(t - k0, 0, 1);
			const y = pos.getY(i);
			const z = pos.getZ(i);
			const d0 = fit[k0].ok ? z - (fit[k0].a + fit[k0].b * y) : 0;
			const d1 = fit[k1].ok ? z - (fit[k1].a + fit[k1].b * y) : d0;
			at.setW(i, d0 + (d1 - d0) * f);
		}
	}
	at.needsUpdate = true;
}
var PECT_BASE = {
	"mebaru": [[4.7, -.6], [4.6, -2.1]],
	"kasago": [[4.5, -.5], [5.2, -2.7]],
	"magochi": [[11.2, -.5], [12.5, -2.3]]
};
function hugPectBase(geo, base, length) {
	const pos = geo.getAttribute("position");
	const nor = geo.getAttribute("normal");
	const fin = geo.getAttribute("_fin");
	const piv = geo.getAttribute("_piv");
	const index = geo.getIndex();
	if (!pos || !nor || !fin || !piv || !index) return;
	const rings = new Map();
	for (let i = 0; i < pos.count; i++) {
		if (partOf(fin, i) !== 0) continue;
		const k = Math.round(pos.getX(i) / (5e-4 * length));
		let r = rings.get(k);
		if (!r) rings.set(k, r = []);
		r.push([pos.getY(i), Math.abs(pos.getZ(i))]);
	}
	const full = [...rings.keys()].sort((a, b) => a - b).filter((k) => rings.get(k).length >= 6);
	if (full.length < 2) return;
	for (const k of full) rings.get(k).sort((a, b) => a[0] - b[0]);
	const ringW = (k, y) => {
		const r = rings.get(k);
		if (y <= r[0][0] || y >= r[r.length - 1][0]) return 0;
		let j = 1;
		while (r[j][0] < y) j++;
		const [y0, w0] = r[j - 1];
		const [y1, w1] = r[j];
		return y1 - y0 < 1e-9 ? Math.max(w0, w1) : w0 + (w1 - w0) * (y - y0) / (y1 - y0);
	};
	const bodyW = (x, y) => {
		const kx = x / (5e-4 * length);
		let b = full.findIndex((k) => k >= kx);
		if (b < 0) b = full.length - 1;
		const a = Math.max(0, b - 1);
		if (a === b) return ringW(full[a], y);
		const t = THREE.MathUtils.clamp((kx - full[a]) / (full[b] - full[a]), 0, 1);
		return ringW(full[a], y) * (1 - t) + ringW(full[b], y) * t;
	};
	const [ax, ay] = [base[0][0] / 100, base[0][1] / 100];
	const [bx, by] = [base[1][0] / 100, base[1][1] / 100];
	const bl2 = (bx - ax) ** 2 + (by - ay) ** 2;
	const D = .14 * length;
	const moved = new Set();
	for (let i = 0; i < pos.count; i++) {
		if (partOf(fin, i) !== 4) continue;
		const x = pos.getX(i);
		const y = pos.getY(i);
		const z = pos.getZ(i);
		const wBase = Math.abs(piv.getY(i));
		if (!(wBase > 0)) continue;
		const t = THREE.MathUtils.clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / bl2, 0, 1);
		const rx = ax + (bx - ax) * t;
		const ry = ay + (by - ay) * t;
		const wRoot = bodyW(rx, ry);
		if (!(wRoot > 0)) continue;
		const f = THREE.MathUtils.smoothstep(Math.hypot(x - rx, y - ry), 0, D);
		const surf = bodyW(x, y);
		const dz = Math.max(surf, wRoot + (wBase - wRoot) * f) - Math.max(surf, wBase);
		if (Math.abs(dz) < 1e-7) continue;
		pos.setZ(i, z + Math.sign(z) * dz);
		moved.add(i);
	}
	if (!moved.size) return;
	pos.needsUpdate = true;
	const acc = new Map();
	const pa = new THREE.Vector3();
	const pb = new THREE.Vector3();
	const pc = new THREE.Vector3();
	for (let f = 0; f < index.count; f += 3) {
		const ia = index.getX(f);
		const ib = index.getX(f + 1);
		const ic = index.getX(f + 2);
		if (!moved.has(ia) && !moved.has(ib) && !moved.has(ic)) continue;
		pa.fromBufferAttribute(pos, ia);
		pb.fromBufferAttribute(pos, ib).sub(pa);
		pc.fromBufferAttribute(pos, ic).sub(pa);
		const n = pb.cross(pc);
		for (const i of [
			ia,
			ib,
			ic
		]) {
			if (!moved.has(i)) continue;
			let s = acc.get(i);
			if (!s) acc.set(i, s = new THREE.Vector3());
			if (n.x * nor.getX(i) + n.y * nor.getY(i) + n.z * nor.getZ(i) < 0) s.sub(n);
			else s.add(n);
		}
	}
	for (const [i, s] of acc) {
		if (s.lengthSq() < 1e-20) continue;
		s.normalize();
		nor.setXYZ(i, s.x, s.y, s.z);
	}
	nor.needsUpdate = true;
}
function subdivideFin(geo, part, passes) {
	for (let pass = 0; pass < passes; pass++) {
		const index = geo.getIndex();
		const fin = geo.getAttribute("_fin");
		if (!index || !fin) return;
		const names = Object.keys(geo.attributes);
		const src = names.map((n) => geo.getAttribute(n));
		const get = (a, i, k) => k === 0 ? a.getX(i) : k === 1 ? a.getY(i) : k === 2 ? a.getZ(i) : a.getW(i);
		const n0 = fin.count;
		const isFin = (i) => partOf(fin, i) === part;
		const extra = src.map(() => []);
		const mids = new Map();
		const mid = (a, b) => {
			if (!isFin(a) || !isFin(b)) return -1;
			const key = a < b ? `${a}_${b}` : `${b}_${a}`;
			let m = mids.get(key);
			if (m === void 0) {
				m = n0 + mids.size;
				mids.set(key, m);
				src.forEach((at, j) => {
					for (let k = 0; k < at.itemSize; k++) extra[j].push((get(at, a, k) + get(at, b, k)) / 2);
				});
			}
			return m;
		};
		const groups = geo.groups.length ? geo.groups.map((g) => ({ ...g })) : [{
			start: 0,
			count: index.count,
			materialIndex: 0
		}];
		const out = [];
		const newGroups = [];
		for (const g of groups) {
			const start = out.length;
			for (let t = g.start; t < g.start + g.count; t += 3) {
				const v = [
					index.getX(t),
					index.getX(t + 1),
					index.getX(t + 2)
				];
				const m = [
					mid(v[0], v[1]),
					mid(v[1], v[2]),
					mid(v[2], v[0])
				];
				const k = m.filter((x) => x >= 0).length;
				if (k === 3) out.push(v[0], m[0], m[2], m[0], v[1], m[1], m[2], m[1], v[2], m[0], m[1], m[2]);
				else if (k === 1) {
					const e = m.findIndex((x) => x >= 0);
					const a = v[e];
					const b = v[(e + 1) % 3];
					const c = v[(e + 2) % 3];
					out.push(a, m[e], c, m[e], b, c);
				} else out.push(v[0], v[1], v[2]);
			}
			newGroups.push({
				start,
				count: out.length - start,
				materialIndex: g.materialIndex
			});
		}
		if (!mids.size) return;
		const total = n0 + mids.size;
		names.forEach((n, j) => {
			const at = src[j];
			const arr = new Float32Array(total * at.itemSize);
			for (let i = 0; i < n0; i++) for (let k = 0; k < at.itemSize; k++) arr[i * at.itemSize + k] = get(at, i, k);
			arr.set(extra[j], n0 * at.itemSize);
			geo.setAttribute(n, new THREE.BufferAttribute(arr, at.itemSize));
		});
		geo.setIndex(new THREE.BufferAttribute(total > 65535 ? new Uint32Array(out) : new Uint16Array(out), 1));
		const hadGroups = geo.groups.length > 0;
		geo.clearGroups();
		if (hadGroups) for (const g of newGroups) geo.addGroup(g.start, g.count, g.materialIndex);
		geo.computeBoundingSphere();
	}
}

// ====================================================================================================
// 3. Shaders
// A glb holds the mesh, its texture and per-vertex data (_fin: which fin a vertex belongs to). Nothing moves in the file
// itself: SWIM_HEAD / SWIM_BODY (the vertex shader) bend the body, wave the fins and open the mouth and gill covers every
// frame from the values FishActor sets. The *_FRAG strings are the fragment shaders.
// ====================================================================================================
var GILL_EDGE_N = 40;
var GILL_HINGE_N = 40;
var MOUTH_N = 8;
var UPPER_N = 20;
var SWIM_HEAD = `
uniform float uTime, uSnout, uLen, uLam, uBreath, uSwimAmp, uPectRest, uLookAt, uGill, uMouth, uFloor;
uniform vec2 uEyeBulge;
uniform float uEyeTurn;
uniform vec3 uEyeSlide;
uniform float uGillRimSide;
uniform float uFoldFull;
uniform vec4 uMouthShape, uMouthUpper;
uniform vec4 uMouthUpper2;
uniform float uMouthClose;
attribute vec2 jaw;
varying vec3 vModel;
varying float vNz;
varying float vBlindView;
varying float vPart;
varying float vRim;
varying float vEyeBack;
uniform vec3 uEnv;
uniform vec4 uFin, uFinMove, uFinMove2;
uniform vec4 uFinGain;
uniform vec4 uEyeAim, uPect2, uRibbon, uPectNew, uPectNew2, uPectNew3, uPectNew4, uPectNew5, uPectNew6;
uniform vec2 uBend2;
uniform vec4 uRodS;
uniform vec3 uRodK[3];
uniform vec3 uRodO[3];
uniform vec4 uRodQ[3];
uniform vec4 uTwist;
uniform vec4 uRay;
uniform float uRayEnd;
attribute vec4 pectUV;
uniform float uEyeMix;
uniform vec2 uBreathe;
#ifdef FISH_INSTANCED
attribute vec4 iSwim, iNeck, iFlut;
attribute vec3 iMisc;
vec4 uSwim, uNeck, uFlut;
float uHead, uPower;
#else
uniform vec4 uSwim, uNeck, uFlut;
uniform float uHead, uPower;
#endif
attribute vec3 _fin;
attribute vec3 _piv;
attribute vec3 flutter;
attribute float finH;
float fishH(float s, float cyc, float amp) {
  float A0 = uEnv.x * uHead + uEnv.y * s + uEnv.z * s * s;
  float A1 = (uEnv.x + uEnv.y + uEnv.z) * (0.25 + 0.75 * pow(max(s, 0.0), 1.6));
  float A = mix(A0, A1, clamp(uPower, 0.0, 1.0));
  return uLen * amp * A * sin(6.2831853 * (s / uLam - cyc));
}
float lieH(float s, float cyc, float amp) {
  float h = fishH(s, cyc, amp);
  if (uFloor == 0.0) return h;
  float k = sign(uFloor), e = 0.004 * uLen;
  float up = 0.5 * (h * k + sqrt(h * h + e * e)) - 0.5 * e;
  return mix(h, k * up, abs(uFloor));
}
mat3 rotAxis(vec3 a, float t) {
  float c = cos(t), s = sin(t), k = 1.0 - c;
  return mat3(c + a.x * a.x * k, a.y * a.x * k + a.z * s, a.z * a.x * k - a.y * s,
              a.x * a.y * k - a.z * s, c + a.y * a.y * k, a.z * a.y * k + a.x * s,
              a.x * a.z * k + a.y * s, a.y * a.z * k - a.x * s, c + a.z * a.z * k);
}
float neckInt(float s, float a, float b) {
  if (s <= a) return 0.0;
  float w = b - a;
  if (s >= b) return 0.5 * w + (s - b);
  float u = (s - a) / w;
  return w * (u * u * u - 0.5 * u * u * u * u);
}
float fishHash(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }
float whimValue(float id, float seg) {
  if (fishHash(seg * 3.7 + id * 11.0) < 0.45) return 0.0;
  return mix(-0.6, 1.0, fishHash(seg * 1.3 + id * 23.0 + 5.0));
}
float finWhim(float id, float t) {
  float T = 1.4 + 2.6 * fishHash(id * 17.0 + 0.3);
  float k = t / T + fishHash(id * 5.0 + 1.7) * 9.0;
  float seg = floor(k);
  float move = mix(0.12, 0.3, fishHash(id + seg * 0.37));
  return mix(whimValue(id, seg - 1.0), whimValue(id, seg), smoothstep(0.0, move, fract(k)));
}
vec2 eyeJump(float id, float T) {
  float k = uTime / T + fishHash(id + 1.0) * 7.0, seg = floor(k);
  vec2 g0 = vec2(fishHash(seg * 1.7 + id), fishHash(seg * 2.3 + id + 11.0));
  vec2 g1 = vec2(fishHash(seg * 1.7 - 1.7 + id), fishHash(seg * 2.3 - 2.3 + id + 11.0));
  return mix(g1, g0, smoothstep(0.0, 0.08 / T, fract(k))) - 0.5;
}
vec2 eyeGaze(float id) {
  vec2 g = eyeJump(id, 0.35 + 0.85 * fishHash(id));
  g += 0.3 * eyeJump(id + 5.3, 0.2 + 0.3 * fishHash(id + 2.0));
  g += 0.06 * vec2(sin(uTime * 1.7 + id * 5.0), sin(uTime * 2.3 + id * 3.0));
  return g;
}
`;
var SWIM_BODY = `
#ifdef FISH_INSTANCED
uSwim = iSwim; uNeck = iNeck; uFlut = iFlut; uHead = iMisc.x; uPower = iMisc.y;
#endif
vec4 sw = uSwim, fs4 = uFin;
float seed = uSnout * 17.0;
float cyc = sw.x, amp = sw.y * uSwimAmp, bend = sw.z;
vec3 fishP = position;
vec3 objectNormal = normal;
float part = floor(_fin.x + 0.5);
float fw = _fin.y;
vModel = position;
vNz = normal.z;
vBlindView = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).z;
vPart = part;
vRim = part > 6.5 ? _fin.z : 0.0;
vEyeBack = part == 6.0 ? _fin.z : 0.0;
vec3 piv = vec3(_piv.x, _piv.z, -_piv.y);
bool hasPiv = dot(_piv, _piv) > 1e-10;
mat3 R = mat3(1.0);
if (part == 4.0 && uPectNew.x > 0.0) {
  float sd = sign(piv.z);
  bool shp = uPectNew6.w > 0.5;
  float pu = clamp(pectUV.x, 0.0, 1.0), pv = clamp(pectUV.y, 0.0, 1.0), ph = pectUV.z;
  if (shp) {
    float pr = pectUV.y;
    pv = pr < 0.0 ? -0.3 * (1.0 - exp(pr / 0.3)) : (pr > 1.0 ? 1.0 + 0.3 * (1.0 - exp((1.0 - pr) / 0.3)) : pr);
  }
  float psi = 6.2831853 * (fs4.x + (sd > 0.0 ? 0.0 : uPect2.z) - uPectNew2.y * pv - uPectNew2.z * mix(pu, pu * pu, uPectNew6.x) - uPectNew3.x * sin(3.1415927 * pv));
  float pa = 0.5 - 0.5 * cos(psi - uPect2.w * sin(psi));
  float pdn = 0.5 - 0.5 * cos(psi - 0.55 - uPect2.w * sin(psi - 0.55));
  float pk = fs4.y / 0.3 * (1.0 - uPectNew2.w * pv);
  float phz = mix(0.2, 0.5, fishHash(sd * 3.1 + uFlut.w * 7.0));
  float open = uPectRest + sw.w + uFinMove2.y + (sd > 0.0 ? uPect2.x : uPect2.y);
  open += uFinMove2.x * 0.36 * sin(6.2831853 * (phz * uFinMove.x + (sd > 0.0 ? 0.2 : 0.7)));
  open -= uFinMove2.z * 0.45 * finWhim((sd > 0.0 ? 0.13 : 0.57) + uFlut.w * 3.1, uFinMove.x);
  float wide = sd > 0.0 ? uPectNew4.x : uPectNew4.y;
  float abd0 = max(0.0, uPectNew.x * open + uPectNew.y * pk * pa + wide * (0.9 + 0.35 * pa));
  abd0 += uPectNew3.y * (0.35 + 0.65 * pu) * sin(6.2831853 * fs4.x - pv * 4.62 - pu * 1.2);
  float abd = shp ? (abd0 >= 0.15 ? abd0 : (abd0 <= -0.15 ? 0.0 : (abd0 + 0.15) * (abd0 + 0.15) / 0.6)) : max(0.0, abd0) * fw;
  float dep = uPectNew.z * pk * pdn * (shp ? 1.0 : fw);
  float fea = uPectNew.w * pk * max(0.0, sin(psi)) * pa * pu;
  float rl = sd > 0.0 ? uPectNew3.z : uPectNew3.w;
  fea += (min(rl, 1.0) + max(0.0, rl - 1.0) * mix(0.6, 1.15, pv) * pu) * smoothstep(0.12, 0.8, abd0) * smoothstep(0.0, shp ? 0.5 : 0.3, pu);
  vec3 q = fishP - piv;
  if (uPectNew4.z > 0.0) q.z -= uPectNew4.z * smoothstep(0.05, 0.5, abd0) * smoothstep(0.0, 0.3, pu) * pectUV.w;
  vec3 qb = shp ? vec3(0.0, q.y, 0.0) : vec3(0.0);
  float y0 = q.y + (shp ? pectUV.y : pv) * ph;
  if (uPectNew5.z > 0.0) {
    float fe = clamp(uPectNew5.x * (1.0 - uPectNew5.y * (1.0 - pa)), 0.0, 1.0);
    q.y += uPectNew5.z * (1.0 - fe) * pu * pv * ph;
  }
  q.y -= uPectNew2.x * pk * pa * pu * pv * ph;
  mat3 Rfe = rotAxis(vec3(1.0, 0.0, 0.0), sd * fea);
  vec3 qa = vec3(q.x, y0, q.z);
  q = qa + Rfe * (q - qa);
  mat3 Rdn = rotAxis(vec3(0.0, 0.0, 1.0), dep);
  vec3 pax = uPectNew6.w > 0.5 ? normalize(vec3(uPectNew6.y, 1.0, sd * uPectNew6.z)) : normalize(vec3(0.2, 1.0, 0.0));
  mat3 Rab = rotAxis(pax, sd * abd);
  mat3 Rall = Rab * Rdn;
  fishP = piv + qb + Rall * (q - qb);
  objectNormal = Rall * (Rfe * objectNormal);
  if (uPectNew5.w > 0.5) {
    float dz = sd * (fishP.z - position.z), kz = max(0.06 * ph, 1e-5);
    if (dz < 0.0) fishP.z = position.z + sd * kz * (exp(dz / kz) - 1.0);
  }
} else if (part == 4.0) {
  float sd = sign(piv.z);
  float psi = 6.2831853 * (fs4.x + (sd > 0.0 ? 0.0 : uPect2.z)) - fw * 0.9 - 1.5707963;
  float ang = uPectRest + sw.w + fs4.y * (0.5 + 0.5 * sin(psi - uPect2.w * sin(psi)));
  ang += sd > 0.0 ? uPect2.x : uPect2.y;
  float phz = mix(0.2, 0.5, fishHash(sd * 3.1 + uFlut.w * 7.0));
  ang += uFinMove2.y + uFinMove2.x * 0.36 * sin(6.2831853 * (phz * uFinMove.x + (sd > 0.0 ? 0.2 : 0.7)));
  ang -= uFinMove2.z * 0.45 * finWhim((sd > 0.0 ? 0.13 : 0.57) + uFlut.w * 3.1, uFinMove.x);
  ang = max(ang, 0.0);
  R = rotAxis(normalize(vec3(0.2, 1.0, 0.0)), sd * fw * ang);
} else if (part == 5.0) {
  float sd = sign(piv.z);
  float ang = mix(-0.12, 0.55, fs4.w) + 0.04 * sin(4.4 * uTime + seed);
  R = rotAxis(vec3(1.0, 0.0, 0.0), -sd * fw * ang);
} else if ((part == 1.0 || part == 2.0) && hasPiv) {
  R = rotAxis(vec3(0.0, 0.0, 1.0), _fin.z * (1.0 - fs4.z));
} else if (part == 3.0 && hasPiv) {
  R = rotAxis(vec3(0.0, 0.0, 1.0), _fin.z * 0.22 * (1.0 - clamp(amp * 1.5, 0.0, 1.0)));
} else if (part == 6.0 && hasPiv) {
  float sd = sign(piv.z);
  vec2 g = eyeGaze(seed * 7.13 + (sd > 0.0 ? 0.0 : 3.7)) * (1.0 - uEyeMix);
  vec2 aim = sd > 0.0 ? uEyeAim.xy : uEyeAim.zw;
  float fwd = g.x * 0.9 + aim.x, up = g.y * 0.5 + aim.y, lw = 0.0;
  if (uLookAt > 0.0) {
    vec3 d = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz - piv;
    float side = d.z * sd, hz = length(vec2(d.x, side));
    lw = uLookAt * smoothstep(0.0, 0.35, side / max(length(d), 1e-4));
    fwd = mix(fwd, clamp(atan(d.x, side), -0.65, 0.65) + g.x * 0.2, lw);
    up = mix(up, clamp(atan(d.y, hz), -0.45, 0.45) + g.y * 0.1, lw);
  }
  float yaw = (sd * fwd + clamp(bend * uLen, -1.0, 1.0) * 0.3 * (1.0 - lw) * (1.0 - uEyeMix)) * uEyeTurn;
  R = rotAxis(vec3(0.0, 1.0, 0.0), yaw) * rotAxis(vec3(1.0, 0.0, 0.0), -sd * up * uEyeTurn);
  if (uEyeSlide.x > 0.0) {
#ifdef USE_MAP
    vec2 sp = (fishP - piv).xy / uEyeSlide.x;
    float rr = dot(sp, sp);
    if (rr < 1.0) {
      vec3 m = vec3(sp, sd * sqrt(1.0 - rr));
      vec3 m2 = transpose(R) * m;
      float w = 1.0 - smoothstep(0.3, 0.46, acos(clamp(m.z * sd, -1.0, 1.0)) / 3.1415927);
      vMapUv += w * vec2(-0.5 * (m2.x - m.x) * uEyeSlide.y, -0.5 * (m2.y - m.y) * uEyeSlide.z);
    }
#endif
    if (uEyeSlide.y <= 0.0) {
      vec2 sq = (position - piv).xy / uEyeSlide.x;
      float qq = dot(sq, sq);
      if (qq < 1.0) {
        vec3 q = vec3(sq, sd * sqrt(1.0 - qq));
        vec3 q2 = transpose(R) * q;
        float wq = 1.0 - smoothstep(0.3, 0.46, acos(clamp(q.z * sd, -1.0, 1.0)) / 3.1415927);
        vModel.xy += wq * (q2.xy - q.xy) * uEyeSlide.x;
        vec2 np2 = sq + wq * (q2.xy - q.xy);
        float ln2 = length(np2);
        float lim2 = max(sqrt(qq), 0.85);
        if (ln2 > lim2) vModel.xy -= np2 * (1.0 - lim2 / ln2) * uEyeSlide.x;
      }
    }
    R = mat3(1.0);
  }
} else if (part == 7.0) {
  float sd = sign(fishP.z);
  if (uGillRimSide > 0.5 && _fin.z > 0.5) objectNormal = vec3(0.0, 0.0, sd);
  fishP.z += sd * fw * sin(uGill);
  fishP.x += fw * (1.0 - cos(uGill));
  float ga = sd * uGill * clamp(fw / (0.05 * uLen), 0.0, 1.0);
  float gc = cos(ga), gs = sin(ga);
  objectNormal = vec3(objectNormal.x * gc + objectNormal.z * gs, objectNormal.y, -objectNormal.x * gs + objectNormal.z * gc);
}
if (part == 6.0 && hasPiv) fishP = piv + (fishP - piv) * uEyeBulge.x + vec3(0.0, 0.0, sign(piv.z) * uEyeBulge.y);
if (part >= 1.0 && part <= 6.0) { fishP = piv + R * (fishP - piv); objectNormal = R * objectNormal; }
if (finH != 0.0 && part != 4.0 && flutter.z >= 0.0) {
  float mid = flutter.z;
  float mhz = mix(0.35, 0.8, fishHash(mid * 5.0 + uFlut.w * 11.0));
  float mph = 6.2831853 * (mhz * uFinMove.x + fishHash(mid * 3.0 + uFlut.w * 5.0));
  float side = finH > 0.0 ? 1.0 : -1.0;
  float mg = finH > 0.0 ? uFinGain.x : uFinGain.y;
  float tilt = side * (mg * uFinMove.y * (sin(mph) + 0.5 * sin(2.3 * mph + 1.1)) + uFinMove.w);
  float fhz = mix(0.2, 0.6, fishHash(mid * 9.0 + uFlut.w * 13.0));
  float fph = 6.2831853 * (fhz * uFinMove.x + fishHash(mid * 4.0 + uFlut.w * 3.0));
  float fold = uFinMove.z + mg * uFinMove2.x * (0.7 * sin(fph) + 0.3 * sin(2.6 * fph + 0.8));
  fold += mg * uFinMove2.z * finWhim(mid + uFlut.w * 3.1, uFinMove.x);
  fold = clamp(fold, 0.0, 1.0);
  fold = fold * uFinMove2.w + (uFoldFull > 0.5 ? max(0.0, 1.52 - uFinMove2.w) * pow(fold, 6.0) : 0.0);
  float h = abs(finH);
  vec3 base = vec3(fishP.x, fishP.y - finH, fishP.z);
  vec2 ray = vec2(-h * sin(fold), finH * cos(fold));
  fishP = base + vec3(ray.x, ray.y * cos(tilt), ray.y * sin(tilt));
  float tc = cos(tilt), ts = sin(tilt);
  objectNormal = vec3(objectNormal.x, objectNormal.y * tc - objectNormal.z * ts, objectNormal.y * ts + objectNormal.z * tc);
}
if (flutter.x > 0.0 && (uFlut.y > 0.0 || uFlut.z > 0.0)) {
  float fsF = (uSnout - fishP.x) / uLen;
  float arg = 6.2831853 * (2.5 * uFlut.x - fsF * 2.5 - fishP.y / uLen * 1.5);
  float fa = uLen * uFlut.y * pow(flutter.x, 1.5) * (part == 4.0 ? 0.1 : 1.0);
  float fz = fa * (sin(arg) + 0.35 * sin(1.7 * arg + 1.3));
  float dz = fa * (cos(arg) + 0.6 * cos(1.7 * arg + 1.3)) * 6.2831853 * 2.5 / uLen;
  float fid = part == 4.0 ? (piv.z > 0.0 ? 0.31 : 0.77) : flutter.z;
  if (fid >= 0.0 && uFlut.z > 0.0) {
    float hz = mix(1.1, 2.3, fishHash(fid * 13.0 + uFlut.w * 31.0));
    float ph = 6.2831853 * (hz * uFlut.x + fishHash(fid * 7.0 + uFlut.w * 17.0 + 3.0) - flutter.y * 0.8 - flutter.x * 0.3);
    float W = flutter.x * (0.35 + 0.65 * flutter.y);
    float fl = uLen * uFlut.z * W * W * (part == 4.0 ? 0.6 : part == 1.0 ? uFinGain.z : part == 2.0 || part == 5.0 ? uFinGain.w : 1.0);
    fz += fl * (sin(ph) + 0.45 * sin(1.73 * ph + 2.1 + 6.2831853 * 0.37 * uFlut.x));
  }
  if (part == 4.0) fishP += objectNormal * fz;
  else {
    fishP.z += fz;
    objectNormal = normalize(vec3(objectNormal.x - dz * objectNormal.z, objectNormal.y, objectNormal.z));
  }
}
if (uRibbon.x != 0.0 && part == 1.0 && finH > 0.0 && flutter.z >= 0.0) {
  float ry = flutter.y;
  float rth = 6.2831853 * (uRibbon.y - uRibbon.z * ry);
  float ra = uLen * uRibbon.x * pow(clamp(flutter.x, 0.0, 1.0), 1.2) * smoothstep(0.0, 0.08, ry) * (1.0 - 0.5 * smoothstep(0.7, 1.0, ry));
  fishP.z += ra * sin(rth);
  float rdz = ra * cos(rth) * 6.2831853 * uRibbon.z / (0.79 * uLen);
  objectNormal = normalize(vec3(objectNormal.x - rdz * objectNormal.z, objectNormal.y, objectNormal.z));
}
float jw = part == 8.0 ? 1.0 : part == 0.0 ? jaw.x : 0.0;
if (jw > 0.0) {
  float ja = (uMouthClose - min(uMouth, uMouthClose + 0.35)) * jw;
  if (ja != 0.0) {
    vec2 hp = fishP.xy - uMouthShape.xy;
    float jc = cos(ja), js = sin(ja);
    fishP.xy = uMouthShape.xy + vec2(hp.x * jc - hp.y * js, hp.x * js + hp.y * jc);
    objectNormal.xy = vec2(objectNormal.x * jc - objectNormal.y * js, objectNormal.x * js + objectNormal.y * jc);
  }
}
if (part == 9.0) {
  float uo = clamp(uMouth / uMouthUpper2.y, 0.0, 1.0);
  float ua = uMouthUpper2.x * uo * uo - uMouthUpper.z;
  fishP.xy += vec2(0.94, -0.34) * uMouthUpper2.w * uo * uo;
  vec2 hp = fishP.xy - uMouthUpper.xy;
  float uc = cos(ua), us = sin(ua);
  fishP.xy = uMouthUpper.xy + vec2(hp.x * uc - hp.y * us, hp.x * us + hp.y * uc);
  objectNormal.xy = vec2(objectNormal.x * uc - objectNormal.y * us, objectNormal.x * us + objectNormal.y * uc);
}
if (uBreathe.x != 0.0 && uMouthShape.x != 0.0) {
  float bs = (uSnout - position.x) / uLen;
  float bw = smoothstep(0.02, 0.11, bs) * (1.0 - smoothstep(0.16, 0.27, bs));
  float bl = smoothstep(uMouthShape.y + 0.05 * uLen, uMouthShape.y - 0.03 * uLen, position.y);
  float bb = uBreathe.x * uLen * bw;
  fishP.z += sign(position.z) * smoothstep(0.0, 0.004 * uLen, abs(position.z)) * bb * (0.45 + 0.55 * bl);
  fishP.y -= 0.7 * bb * bl;
}
float fs = (uSnout - fishP.x) / uLen;
if (uNeck.x != 0.0) {
  float psi = -uNeck.x * smoothstep(uNeck.y, uNeck.z, fs);
  float S = neckInt(fs, uNeck.y, uNeck.z);
  float nc = cos(psi), ns = sin(psi);
  fishP.x += uLen * 0.5 * uNeck.x * uNeck.x * S + fishP.z * ns;
  fishP.z = -uLen * uNeck.x * S + fishP.z * nc;
  objectNormal = vec3(objectNormal.x * nc + objectNormal.z * ns, objectNormal.y, -objectNormal.x * ns + objectNormal.z * nc);
}
float fd = (lieH(fs + 0.002, cyc, amp) - lieH(fs - 0.002, cyc, amp)) / 0.004 * (-1.0 / uLen);
float bx = (fs - 0.35) * uLen;
fishP.z += lieH(fs, cyc, amp) + 0.5 * bend * bx * bx;
if (uRay.x != 0.0) {
  float ry = abs(position.y) / uRay.y;
  float rw = smoothstep(0.18, 1.0, ry) * min(ry, 1.3);
  float rk = 1.0 - smoothstep(uRayEnd - 0.1, uRayEnd, fs);
  float rth = 6.2831853 * (uRay.w - uRay.z * fs);
  float rz = uLen * uRay.x * rw * rk * sin(rth);
  fishP.z += rz;
  float e = 0.02;
  float ry2 = ry + e;
  float rw2 = smoothstep(0.18, 1.0, ry2) * min(ry2, 1.3);
  float dzdy = uLen * uRay.x * (rw2 - rw) / (e * uRay.y) * rk * sin(rth) * sign(position.y);
  float dzdx = uLen * uRay.x * rw * rk * cos(rth) * 6.2831853 * uRay.z / uLen;
  objectNormal = normalize(vec3(objectNormal.x - dzdx * objectNormal.z, objectNormal.y - dzdy * objectNormal.z, objectNormal.z));
}
if (uBend2.x != 0.0) {
  float tx = max(0.0, fs - uBend2.y) * uLen;
  fishP.z += 0.5 * uBend2.x * tx * tx;
}
if (part == 3.0 && uBreathe.y != 0.0) {
  float tw = clamp(flutter.x, 0.0, 1.0);
  fishP.z += uBreathe.y * uLen * amp * (uEnv.x + uEnv.y + uEnv.z) * tw * tw * cos(6.2831853 * (fs / uLam - cyc));
}
fd += bend * bx * (-1.0);
if (uBend2.x != 0.0) fd -= uBend2.x * max(0.0, fs - uBend2.y) * uLen;
float sx = 0.35 * uLen;
fishP.z += 0.5 * uNeck.w * (bx * bx - sx * sx);
fd -= uNeck.w * bx;
objectNormal = normalize(vec3(objectNormal.x - fd * objectNormal.z, objectNormal.y, objectNormal.z));
if (uRodS.x > 0.0 && fs < uRodS.x) {
  vec2 yz = fishP.yz;
  vec2 nyz = objectNormal.yz;
  if (uTwist.x != 0.0) {
    float tw = uTwist.x * (1.0 - smoothstep(uTwist.y, uTwist.z, fs));
    float tc = cos(tw), tsn = sin(tw);
    yz = vec2(yz.x * tc - yz.y * tsn, yz.x * tsn + yz.y * tc);
    nyz = vec2(nyz.x * tc - nyz.y * tsn, nyz.x * tsn + nyz.y * tc);
  }
  int j = fs >= uRodS.y ? 0 : fs >= uRodS.z ? 1 : fs >= uRodS.w ? 2 : 3;
  float sj = j == 0 ? uRodS.x : j == 1 ? uRodS.y : j == 2 ? uRodS.z : uRodS.w;
  float u = (sj - fs) * uLen;
  vec3 lp = vec3(u, yz);
  vec3 ln = vec3(objectNormal.x, nyz);
  vec3 K = j < 3 ? uRodK[j] : vec3(0.0);
  float k = length(K.yz);
  if (k * u > 1e-5) {
    vec2 dr = K.yz / k;
    float th = k * u;
    float ac = cos(th), asn = sin(th);
    float aa = dot(yz, dr), aq = -yz.x * dr.y + yz.y * dr.x;
    float a2 = (1.0 - ac) / k + aa * ac;
    lp = vec3(asn / k - aa * asn, a2 * dr.x - aq * dr.y, a2 * dr.y + aq * dr.x);
    float na = dot(nyz, dr), nq = -nyz.x * dr.y + nyz.y * dr.x;
    float na2 = objectNormal.x * asn + na * ac;
    ln = vec3(objectNormal.x * ac - na * asn, na2 * dr.x - nq * dr.y, na2 * dr.y + nq * dr.x);
  }
  if (j > 0) {
    vec4 q = uRodQ[j - 1];
    lp = lp + 2.0 * cross(q.xyz, cross(q.xyz, lp) + q.w * lp) + uRodO[j - 1];
    ln = ln + 2.0 * cross(q.xyz, cross(q.xyz, ln) + q.w * ln);
  }
  fishP = vec3(uSnout - uRodS.x * uLen, 0.0, 0.0) + lp;
  objectNormal = ln;
}
`;
var FISH_LOOK = {
	day: {
		rough: .6,
		spec: 1,
		env: 0
	},
	night: {
		rough: .6,
		spec: 1,
		env: 0
	}
};
var lookU = {
	uRough: { value: FISH_LOOK.day.rough },
	uSpecK: { value: FISH_LOOK.day.spec },
	uEnvK: { value: FISH_LOOK.day.env },
	uMouthIn: { value: .4 },
	uAirLook: { value: new THREE.Vector3() }
};
var AIR_LOOK = {
	day: {
		max: .8,
		min: 0,
		k: .9
	},
	night: {
		max: .8,
		min: 0,
		k: .9
	}
};
var lookNight = false;
function setFishLook(night = lookNight) {
	lookNight = night;
	const l = night ? FISH_LOOK.night : FISH_LOOK.day;
	lookU.uRough.value = l.rough;
	lookU.uSpecK.value = l.spec;
	lookU.uEnvK.value = l.env;
	const a = night ? AIR_LOOK.night : AIR_LOOK.day;
	lookU.uAirLook.value.set(a.max, a.min, a.k);
}
setFishLook(false);
function swimMaterial(a, instanced = false) {
	const { map, swim, gill, mouth, eye, photos, headMap } = a;
	const env = swim.env ?? [
		.02,
		-.08,
		.16
	];
	const u = {
		uTime: { value: 0 },
		uSnout: { value: swim.snout },
		uLen: { value: swim.length },
		uLam: { value: swim.lambda },
		uSwimAmp: { value: swim.amp },
		uEnv: { value: new THREE.Vector3(...env) },
		uBreath: { value: .004 * swim.length },
		uPectRest: { value: swim.pect_rest ?? 0 },
		uLookAt: { value: 0 },
		uAir: { value: 0 },
		uFloor: { value: 0 },
		uHead: { value: 1 },
		uPower: { value: 0 },
		uNeck: { value: new THREE.Vector4(0, .23, .43, 0) },
		uFlut: { value: new THREE.Vector4(0, 0, 0, 0) },
		uFinMove: { value: new THREE.Vector4(0, 0, 0, 0) },
		uFinMove2: { value: new THREE.Vector4(0, 0, 0, a.foldMax) },
		uFinGain: { value: new THREE.Vector4(1, 1, 1, 1) },
		uEyeAim: { value: new THREE.Vector4(0, 0, 0, 0) },
		uEyeMix: { value: 0 },
		uPect2: { value: new THREE.Vector4(0, 0, 0, 0) },
		uBreathe: { value: new THREE.Vector2(0, 0) },
		uRibbon: { value: new THREE.Vector4(0, 0, 0, 0) },
		uPectNew: { value: new THREE.Vector4(0, 0, 0, 0) },
		uPectNew2: { value: new THREE.Vector4(0, 0, 0, 0) },
		uPectNew3: { value: new THREE.Vector4(0, 0, 0, 0) },
		uPectNew4: { value: new THREE.Vector4(0, 0, 0, 0) },
		uPectNew5: { value: new THREE.Vector4(0, 0, 0, 0) },
		uPectNew6: { value: new THREE.Vector4(0, 0, 0, 0) },
		uBend2: { value: new THREE.Vector2(0, .55) },
		uGaming: { value: new THREE.Vector4(swim.gaming ? 1 : 0, 0, swim.length, 0) },
		uRodS: { value: new THREE.Vector4(0, 0, 0, 0) },
		uRodK: { value: [
			new THREE.Vector3(),
			new THREE.Vector3(),
			new THREE.Vector3()
		] },
		uRodO: { value: [
			new THREE.Vector3(),
			new THREE.Vector3(),
			new THREE.Vector3()
		] },
		uRodQ: { value: [
			new THREE.Vector4(0, 0, 0, 1),
			new THREE.Vector4(0, 0, 0, 1),
			new THREE.Vector4(0, 0, 0, 1)
		] },
		uTwist: { value: new THREE.Vector4(0, .06, .28, 0) },
		uSwim: { value: new THREE.Vector4(0, 1, 0, .1) },
		uFin: { value: new THREE.Vector4(0, 0, .3, .2) },
		uGill: { value: 0 },
		uGillEdge: { value: padLine(gill?.edge, GILL_EDGE_N) },
		uGillHinge: { value: padLine(gill?.hinge, GILL_HINGE_N) },
		uGillShape2: { value: gill ? new THREE.Vector4(gill.top, gill.bottom, swim.crafted ? 0 : swim.gillRimSkin ? 2 : 1, .01 * swim.length) : new THREE.Vector4() },
		uGillBox: { value: gill ? new THREE.Vector2(Math.min(...gill.edge.map((p) => p[1])) - .006, Math.max(...gill.hinge.map((p) => p[1]))) : new THREE.Vector2() },
		uMouth: { value: 0 },
		uMouthShape: { value: mouth ? new THREE.Vector4(mouth.joint[0], mouth.joint[1], ...swim.crafted ? [1, 0] : mouthCutX(mouth)) : new THREE.Vector4() },
		uMouthEdge: { value: padXY(mouth && mouth.close === 0 ? mouth.lowerLip : mouth?.jawEdge, MOUTH_N) },
		uMouthUpper: { value: mouth ? new THREE.Vector4(mouth.upperPivot[0], mouth.upperPivot[1], mouth.upperClose, mouth.photoClose) : new THREE.Vector4() },
		uMouthUpper2: { value: mouth ? mouth.close > 0 ? new THREE.Vector4(0, mouth.close, 1, 0) : new THREE.Vector4(0, .4, 0, 0) : new THREE.Vector4(0, 1, 0, 0) },
		uMouthUpperPoly: { value: padXY(mouth?.upper, UPPER_N) },
		uMouthLip: { value: padXY(mouth?.lowerLip, MOUTH_N) },
		uMouthOn: { value: mouth ? swim.mouthNoCut ? swim.mouthTipKeep || swim.jawSingle ? 3 : 2 : 1 : 0 },
		uMouthClose: { value: mouth?.close ?? 0 },
		uHideFar: { value: swim.hideFar ? 1 : 0 },
		uEye: { value: eye ? new THREE.Vector4(eye.x, eye.y, eye.z, 1) : new THREE.Vector4() },
		uEyeBulge: { value: eye && !swim.crafted && !swim.eyeSlide ? new THREE.Vector2(1.1, .0012) : new THREE.Vector2(1, 0) },
		uEyeTurn: { value: swim.crafted ? .4 : 1 },
		uEyeSlide: { value: new THREE.Vector3(...swim.eyeSlide ?? [
			0,
			0,
			0
		]) },
		uGillRimSide: { value: swim.gillRimSkin ? 1 : 0 },
		uFoldFull: { value: swim.foldFull ? 1 : 0 },
		uHeadOn: { value: photos && !photos.headless ? 1 : 0 },
		uRay: { value: new THREE.Vector4(0, swim.rayHalf ?? 1, 1, 0) },
		uRayEnd: { value: swim.rayEnd ?? .7 },
		uBlind: { value: swim.blindSide && photos?.blind ? 1 : 0 },
		uBlindTex: { value: photos?.blind ?? blankTexture() },
		uBlindBox: { value: new THREE.Vector4(0, 0, photos?.blind ? 1672 : 1, photos?.blind ? 941 : 1) },
		uHeadTex: { value: photos?.head ?? blankTexture() },
		uCoverTex: { value: photos?.cover ?? blankTexture() },
		uHeadMap: { value: new THREE.Vector4(headMap.x0, headMap.z0, headMap.k, swim.photo ? 1 : 0) },
		uHeadBox: { value: new THREE.Vector4(...headMap.box) }
	};
	if (instanced) return {
		material: lightSwimMaterial(map, u),
		uniforms: u
	};
	const m = new THREE.MeshStandardMaterial({
		map,
		roughness: .4,
		metalness: 0,
		side: THREE.DoubleSide,
		alphaTest: .5
	});
	m.onBeforeCompile = (sh) => {
		Object.assign(sh.uniforms, u, lookU);
		sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\n" + SWIM_HEAD).replace("#include <beginnormal_vertex>", SWIM_BODY).replace("#include <begin_vertex>", "vec3 transformed = fishP;");
		sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\n" + GILL_FRAG_HEAD + "\nuniform float uRough, uSpecK, uEnvK, uMouthIn, uAir;\nuniform vec3 uAirLook;").replace("#include <map_fragment>", "#include <map_fragment>\n" + PHOTO_FRAG + GILL_FRAG + FACE_FRAG + BLIND_FRAG + GAMING_FRAG).replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += gameGlow;").replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nif (vEyeBack > 0.52 || (vEyeBack > 0.25 && (vModel.z > 0.0) == gl_FrontFacing)) discard;\nroughnessFactor = uRough;\nif (vPart > 5.5 && vPart < 6.5) roughnessFactor = 0.07;\nif (vRim > 0.5 || (!gl_FrontFacing && (vPart < 0.5 || vPart > 7.5))) roughnessFactor = 0.9;").replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nif (vPart < 0.5) roughnessFactor = mix(1.0, roughnessFactor, smoothstep(0.1, 0.6, abs(dot(normal, normalize(vViewPosition)))));").replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\nif (vPart < 0.5) { float graze = smoothstep(0.05, 0.45, abs(dot(normal, normalize(vViewPosition)))); reflectedLight.indirectSpecular *= graze; reflectedLight.directSpecular *= graze; }\nreflectedLight.directSpecular *= uSpecK; reflectedLight.indirectSpecular *= uEnvK;\nif (uAir > 0.0) {\n  float airEx = 1.0;\n  #ifdef TONE_MAPPING\n  airEx = toneMappingExposure;\n  #endif\n  vec3 airW = vec3(0.2126, 0.7152, 0.0722);\n  float airE = max(dot(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, airW) / max(dot(material.diffuseColor, airW), 0.02), 1e-4) * airEx;\n  float airS = airE > uAirLook.x ? pow(uAirLook.x / airE, uAirLook.z) : airE < uAirLook.y ? min(pow(uAirLook.y / airE, uAirLook.z), 4.0) : 1.0;\n  airS = mix(1.0, airS, uAir);\n  reflectedLight.directDiffuse *= airS; reflectedLight.indirectDiffuse *= airS;\n}").replace("#include <opaque_fragment>", "if ((uMouthOn > 0.5 && !gl_FrontFacing && vRim < 0.5 && (vPart < 0.5 || vPart > 7.5)) || (uHideFar > 0.5 && vRim > 0.5 && vPart > 6.5 && vPart < 7.5 && vModel.z * vBlindView < 0.0)) outgoingLight = (uHideFar > 0.5 ? vec3(dot(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, vec3(1.0)) / max(dot(diffuseColor.rgb, vec3(1.0)), 0.004)) : (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) / max(diffuseColor.rgb, vec3(0.03))) * vec3(0.36, 0.25, 0.23) * uMouthIn;\n#include <opaque_fragment>");
	};
	if (instanced) m.defines = { FISH_INSTANCED: "" };
	m.customProgramCacheKey = () => instanced ? "photo-fish-instanced" : "photo-fish";
	return {
		material: m,
		uniforms: u
	};
}
var LIGHT_LOOK = { ambient: .97 };
function lightSwimMaterial(map, u) {
	const lu = {
		...u,
		uAmbL: { value: LIGHT_LOOK.ambient }
	};
	const m = new THREE.MeshLambertMaterial({
		map,
		side: THREE.DoubleSide,
		alphaTest: .5
	});
	m.onBeforeCompile = (sh) => {
		Object.assign(sh.uniforms, lu);
		sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\n" + SWIM_HEAD).replace("#include <beginnormal_vertex>", SWIM_BODY).replace("#include <begin_vertex>", "vec3 transformed = fishP;");
		sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\n" + GILL_FRAG_HEAD + "\nuniform float uAmbL;").replace("#include <map_fragment>", "#include <map_fragment>\n" + PHOTO_FRAG + GILL_FRAG + FACE_FRAG + BLIND_FRAG + GAMING_FRAG).replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\nreflectedLight.indirectDiffuse *= uAmbL;").replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += gameGlow;");
	};
	m.defines = { FISH_INSTANCED: "" };
	m.customProgramCacheKey = () => "photo-fish-instanced-light";
	return m;
}
function shadowMaterial(map, u, instanced = false) {
	const m = new THREE.MeshBasicMaterial({
		map,
		side: THREE.DoubleSide,
		alphaTest: .5,
		transparent: true,
		depthWrite: false,
		polygonOffset: true,
		polygonOffsetFactor: -2,
		polygonOffsetUnits: -4
	});
	m.onBeforeCompile = (sh) => {
		Object.assign(sh.uniforms, u);
		sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\n" + SWIM_HEAD + "\nvarying float vShadeI;").replace("#include <begin_vertex>", SWIM_BODY + "\nvec3 transformed = fishP;\n#ifdef FISH_INSTANCED\nvShadeI = iMisc.z;\n#else\nvShadeI = 1.0;\n#endif");
		sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uShade;\nuniform vec3 uShadeColor;\nvarying float vShadeI;").replace("#include <opaque_fragment>", "if (vShadeI < 0.005) discard;\ngl_FragColor = vec4(uShadeColor, uShade * vShadeI);");
	};
	if (instanced) m.defines = { FISH_INSTANCED: "" };
	m.customProgramCacheKey = () => instanced ? "photo-fish-shadow-instanced" : "photo-fish-shadow";
	return m;
}
var GILL_FRAG_HEAD = `
uniform vec4 uGaming;
uniform float uBlind;
uniform sampler2D uBlindTex;
uniform vec4 uBlindBox;
uniform vec4 uGillShape2, uEye;
uniform vec2 uGillBox;
uniform vec2 uGillEdge[${GILL_EDGE_N}];
uniform vec2 uGillHinge[${GILL_HINGE_N}];
float gillEdgeX(float y) {
  float x = uGillEdge[0].y;
  for (int i = 0; i < 39; i++) {
    vec2 a = uGillEdge[i], b = uGillEdge[i + 1];
    if (y >= a.x && y <= b.x && b.x > a.x) x = mix(a.y, b.y, (y - a.x) / (b.x - a.x));
  }
  return y > uGillEdge[39].x ? uGillEdge[39].y : x;
}
float gillHingeX(float y) {
  float x = uGillHinge[0].y;
  for (int i = 0; i < 39; i++) {
    vec2 a = uGillHinge[i], b = uGillHinge[i + 1];
    if (y >= a.x && y <= b.x && b.x > a.x) x = mix(a.y, b.y, (y - a.x) / (b.x - a.x));
  }
  return y > uGillHinge[39].x ? uGillHinge[39].y : x;
}
uniform float uGill, uMouth, uMouthOn, uMouthClose, uHeadOn;
uniform vec4 uMouthShape, uMouthUpper, uHeadMap, uHeadBox;
uniform vec4 uMouthUpper2;
uniform sampler2D uHeadTex, uCoverTex;
vec2 headUv(vec2 p) { return (vec2(uHeadMap.x - p.x * uHeadMap.z, uHeadMap.y - p.y * uHeadMap.z) - uHeadBox.xy) / uHeadBox.zw; }
float headIn(vec2 uv) { return step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0); }
uniform vec2 uMouthEdge[${MOUTH_N}];
uniform vec2 uMouthLip[${MOUTH_N}];
uniform vec2 uMouthUpperPoly[${UPPER_N}];
bool inUpperJaw(vec2 p) {
  bool inside = false;
  for (int i = 0; i < ${UPPER_N}; i++) {
    vec2 a = uMouthUpperPoly[i], b = uMouthUpperPoly[i == 0 ? 19 : i - 1];
    if ((a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
float mouthLineY(vec2 l[${MOUTH_N}], float x) {
  float y = l[0].y;
  for (int i = 0; i < 7; i++) if (x >= l[i].x && x <= l[i + 1].x && l[i + 1].x > l[i].x) y = mix(l[i].y, l[i + 1].y, (x - l[i].x) / (l[i + 1].x - l[i].x));
  return x > l[7].x ? l[7].y : y;
}
varying vec3 vModel;
varying float vNz;
varying float vBlindView;
varying float vPart;
varying float vRim;
varying float vEyeBack;
uniform float uHideFar;
`;
var PHOTO_FRAG = `
if (uHeadOn > 0.5) {
  if (vPart < 0.5 && gl_FrontFacing) {
    vec2 hp = headUv(vModel.xy);
    vec4 hd = texture2D(uHeadTex, hp);
    float under = step(0.5, texture2D(uCoverTex, hp).a) * step(vModel.x, uGillBox.y);
    if (uGillShape2.z > 0.5 && under > 0.0) {
      float gy = vModel.y;
      under *= step(0.0, min(min(vModel.x - gillEdgeX(gy), gillHingeX(gy) - vModel.x), min(uGillShape2.x - gy, gy - uGillShape2.y))) * step(0.3, abs(vNz));
      under *= step(uGillShape2.w, gillHingeX(gy) - vModel.x) * step(0.6 * uGillShape2.w, uGillShape2.x - gy);
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, hd.rgb, under * hd.a * headIn(hp));
  }
  if (uHeadMap.w > 0.5 && vPart > 5.5 && vPart < 6.5) {
    vec2 hp = headUv(vModel.xy);
    vec4 hd = texture2D(uHeadTex, hp);
    diffuseColor.rgb = mix(diffuseColor.rgb, hd.rgb, hd.a * headIn(hp));
  }
  if (vPart > 6.5 && vPart < 7.5 && gl_FrontFacing && vRim < 0.5) {
    vec2 hp = headUv(vModel.xy);
    vec4 cv = texture2D(uCoverTex, hp);
    diffuseColor.rgb = mix(diffuseColor.rgb, cv.rgb, cv.a * headIn(hp));
  }
  if (vPart > 7.5 && vPart < 8.5 && gl_FrontFacing && vRim < 0.5) {
    vec2 d = vModel.xy - uMouthShape.xy;
    float c = cos(uMouthUpper.w), s = sin(uMouthUpper.w);
    vec2 hp = headUv(uMouthShape.xy + vec2(d.x * c - d.y * s, d.x * s + d.y * c));
    vec4 hd = texture2D(uHeadTex, hp);
    diffuseColor.rgb = mix(diffuseColor.rgb, hd.rgb, hd.a * headIn(hp) * smoothstep(uMouthShape.x, uMouthShape.x + 0.008, vModel.x));
  }
  if (vPart > 7.5 && vPart < 8.5 && vRim > 0.5) {
    vec2 d = vModel.xy + vec2(-0.001, -0.002) - uMouthShape.xy;
    float c = cos(uMouthUpper.w), s = sin(uMouthUpper.w);
    vec2 hp = headUv(uMouthShape.xy + vec2(d.x * c - d.y * s, d.x * s + d.y * c));
    vec4 hd = texture2D(uHeadTex, hp);
    diffuseColor.rgb = mix(diffuseColor.rgb, hd.rgb, hd.a * headIn(hp));
  }
}
`;
var GAMING_FRAG = `
vec3 gameGlow = vec3(0.0);
if (uGaming.x > 0.5 && (vPart < 5.5 || vPart > 6.5)) {
  float gT = uGaming.y;
  float gs = vModel.x / max(uGaming.z, 1e-4);
  vec3 gc = diffuseColor.rgb;
  float gl = dot(gc, vec3(0.2126, 0.7152, 0.0722));
  float gk = smoothstep(0.06, 0.25, gl);
  float ga = 6.2831853 * (gT * 0.22 - gs * 1.3);
  vec3 yiq = mat3(0.299, 0.596, 0.211, 0.587, -0.274, -0.523, 0.114, -0.322, 0.312) * gc;
  float gcs = cos(ga), gsn = sin(ga);
  yiq.yz = mat2(gcs, gsn, -gsn, gcs) * yiq.yz;
  vec3 grot = mat3(1.0, 1.0, 1.0, 0.956, -0.272, -1.106, 0.621, -0.647, 1.703) * yiq;
  float gh = fract(gT * 0.22 - gs * 1.3);
  vec3 grb = clamp(abs(mod(gh * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  vec3 gcol = mix(max(grot, 0.0), gl * (0.35 + 1.0 * grb), 0.35);
  diffuseColor.rgb = mix(gc, gcol, gk);
  float gwave = pow(0.5 + 0.5 * sin(6.2831853 * (gT * 0.8 + gs * 2.2)), 8.0);
  float gbreath = 0.5 + 0.5 * sin(gT * 2.3);
  gameGlow = gk * mix(grb, gcol, 0.4) * (0.06 + 0.12 * gbreath + 0.6 * gwave);
}
`;
var BLIND_FRAG = `
if (uBlind > 0.5) {
  vec2 bp = (vec2(uHeadMap.x - vModel.x * uHeadMap.z, uHeadMap.y - vModel.y * uHeadMap.z) - uBlindBox.xy) / uBlindBox.zw;
  vec3 bc = texture2D(uBlindTex, clamp(bp, 0.0, 1.0)).rgb;
  if (vPart < 0.5 || (vPart > 6.5 && vPart < 8.5)) {
    diffuseColor.rgb = mix(diffuseColor.rgb, bc, smoothstep(-0.02, 0.3, vNz));
  } else if (vBlindView > 0.0) {
    diffuseColor.rgb = bc;
  }
}
`;
var FACE_FRAG = `
if (uMouthOn > 0.5) {
  float mx = vModel.x;
  if (vPart < 0.5 && mx > uMouthShape.z && mx < uMouthShape.w) {
    if (uMouthOn < 1.5 && vModel.y > mouthLineY(uMouthLip, mx) - 0.003 && ((uMouthUpper2.z > 0.5 && inUpperJaw(vModel.xy)) ||
        (mx > uMouthEdge[0].x && mx < uMouthLip[7].x + 0.002 && vModel.y < mouthLineY(uMouthEdge, mx)))) {
      discard;
    }
    if (uMouthUpper2.z < 0.5 && vModel.y > mouthLineY(uMouthLip, mx) && !inUpperJaw(vModel.xy)) {
      float uFront = uMouthUpperPoly[0].x;
      for (int i = 1; i < ${UPPER_N}; i++) uFront = max(uFront, uMouthUpperPoly[i].x);
      vec2 peak = uMouthLip[0];
      for (int i = 1; i < ${MOUTH_N}; i++) if (uMouthLip[i].y > peak.y) peak = uMouthLip[i];
      bool under = false;
      for (int i = 0; i < ${UPPER_N}; i++) {
        vec2 a = uMouthUpperPoly[i], b = uMouthUpperPoly[i == 0 ? 19 : i - 1];
        if ((a.x > mx) != (b.x > mx)) {
          float yc = a.y + (b.y - a.y) * (mx - a.x) / (b.x - a.x);
          if (yc > vModel.y && yc < vModel.y + uGillShape2.w * 1.5) under = true;
        }
      }
      float uBack = uMouthUpperPoly[0].x;
      for (int i = 1; i < ${UPPER_N}; i++) uBack = min(uBack, uMouthUpperPoly[i].x);
      if (uMouthOn < 2.5 && (mx > uFront || (mx > peak.x && under) || (uMouthOn > 1.5 && under && mx > uFront - 0.15 * (uFront - uBack)))) discard;
    }
  }
  if (!gl_FrontFacing && (vPart > 7.5 || (vPart < 0.5 && mx > uMouthEdge[0].x - 0.01))) diffuseColor.rgb = vec3(0.75, 0.77, 0.81);
  if (vPart > 8.5 && gl_FrontFacing && vRim > 0.5) diffuseColor.rgb *= 0.8;
  if (vPart > 7.5 && vPart < 8.5 && gl_FrontFacing) {
    if (vRim > 0.5) diffuseColor.rgb = uMouthUpper2.z > 0.5 ? vec3(0.62, 0.57, 0.57) : diffuseColor.rgb * 0.75;
    else diffuseColor.rgb *= 1.0 - 0.2 * (1.0 - smoothstep(0.0002, 0.0005, abs(mouthLineY(uMouthLip, mx) - vModel.y)));
  }
}
#ifndef FISH_INSTANCED
if (uEye.w > 0.5 && vPart < 0.5) {
  float ed = length(vModel.xy - uEye.xy) / uEye.z;
  diffuseColor.rgb *= 1.0 - 0.28 * exp(-pow((ed - 1.08) / 0.14, 2.0));
}
#endif
`;
var GILL_FRAG = `
if (uGillShape2.z > 0.5) {
  float gy = vModel.y, gx = vModel.x;
  if (vPart < 0.5 && abs(vModel.z) > 0.004 && gx > uGillBox.x && gx < uGillBox.y && gy < uGillShape2.x && gy > uGillShape2.y) {
    float ex = gillEdgeX(gy);
    float hx = gillHingeX(gy);
    float inX = gx - ex;
    float inside = min(min(inX, hx - gx), min(uGillShape2.x - gy, gy - uGillShape2.y));
    if (inside <= 0.0 && inX > -0.006 && gx < hx && uGillShape2.z < 1.5) {
      diffuseColor.rgb *= 1.0 - min(0.6, 0.3 * (1.0 + uGill * 2.0)) * (1.0 + inX / 0.006);
    }
  }
  if (vPart > 6.5 && vPart < 7.5) {
    if (vRim > 0.5 && uGillShape2.z > 1.5) {
      vec2 hp = headUv(vModel.xy + vec2(0.005, 0.0));
      vec4 cv = texture2D(uCoverTex, hp);
      diffuseColor.rgb = mix(diffuseColor.rgb, cv.rgb, uHeadOn * cv.a * headIn(hp));
    } else if (vRim > 0.5) diffuseColor.rgb = vec3(0.07, 0.065, 0.07);
    else if (!gl_FrontFacing) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.24, 0.12, 0.13), 0.75);
  }
}
`;

// ====================================================================================================
// 4. Per-species head data
// GILLS: gill cover outline and hinge. HEAD_FILES: the images shown when the mouth or gill covers open.
// MOUTHS: the jaw joint and lip lines. Coordinates are measured on the side image of each fish.
// ====================================================================================================
var assets = new Map();
var cmY = (pts) => pts.map(([x, y]) => [y / 100, x / 100]);
var GILL_OPEN = {
	
};
var GILLS = {
	"aji": {
		edge: cmY([
			[8.82, -2.08],
			[8.46, -1.99],
			[8.19, -1.89],
			[8.1, -1.8],
			[8.01, -1.71],
			[7.94, -1.61],
			[7.88, -1.52],
			[7.82, -1.42],
			[7.75, -1.33],
			[7.69, -1.24],
			[7.63, -1.14],
			[7.57, -1.05],
			[7.5, -.96],
			[7.44, -.86],
			[7.38, -.77],
			[7.32, -.67],
			[7.25, -.58],
			[7.2, -.49],
			[7.16, -.39],
			[7.13, -.3],
			[7.1, -.21],
			[7.1, -.11],
			[7.1, -.02],
			[7.1, .07],
			[7.13, .17],
			[7.18, .26],
			[7.24, .36],
			[7.3, .45],
			[7.36, .54],
			[7.42, .64],
			[7.47, .73],
			[7.51, .82],
			[7.54, .92],
			[7.57, 1.01],
			[7.61, 1.11],
			[7.7, 1.2],
			[7.79, 1.29],
			[7.97, 1.39],
			[8.16, 1.48]
		]),
		hinge: cmY([
			[8.98, -2.08],
			[9.35, -1.99],
			[9.38, -1.89],
			[9.38, -1.8],
			[9.38, -1.71],
			[9.38, -1.61],
			[8.73, -1.52],
			[8.62, -1.42],
			[8.53, -1.33],
			[8.48, -1.24],
			[8.46, -1.14],
			[8.44, -1.05],
			[8.41, -.96],
			[8.39, -.86],
			[8.36, -.77],
			[8.32, -.67],
			[8.3, -.58],
			[8.33, -.49],
			[8.35, -.39],
			[8.38, -.3],
			[8.4, -.21],
			[8.43, -.11],
			[8.46, -.02],
			[8.49, .07],
			[8.52, .17],
			[8.55, .26],
			[8.59, .36],
			[8.6, .45],
			[8.6, .54],
			[8.6, .64],
			[8.61, .73],
			[8.64, .82],
			[8.67, .92],
			[8.7, 1.01],
			[8.7, 1.11],
			[8.7, 1.2],
			[8.61, 1.29],
			[8.34, 1.39],
			[8.22, 1.48]
		]),
		top: .015,
		bottom: -.021,
		pivotMax: .0875
	},
	"saba": {
		edge: cmY([
			[10.34, -2.88],
			[10.07, -2.75],
			[9.98, -2.62],
			[9.9, -2.5],
			[9.87, -2.37],
			[9.84, -2.24],
			[9.8, -2.11],
			[9.78, -1.98],
			[9.75, -1.86],
			[9.73, -1.73],
			[9.7, -1.6],
			[9.7, -1.47],
			[9.7, -1.35],
			[9.7, -1.22],
			[9.7, -1.09],
			[9.67, -.96],
			[9.65, -.83],
			[9.62, -.71],
			[9.6, -.58],
			[9.6, -.45],
			[9.6, -.32],
			[9.6, -.19],
			[9.67, -.07],
			[9.73, .06],
			[9.79, .19],
			[9.86, .32],
			[9.92, .45],
			[9.99, .57],
			[10.05, .7],
			[10.11, .83],
			[10.18, .96],
			[10.28, 1.08],
			[10.41, 1.21],
			[10.55, 1.34],
			[10.72, 1.47],
			[10.9, 1.6],
			[11.21, 1.72],
			[11.66, 1.85],
			[12.3, 1.98]
		]),
		hinge: cmY([
			[11.02, -2.88],
			[11.79, -2.75],
			[12.33, -2.62],
			[12.72, -2.5],
			[13.15, -2.37],
			[13.15, -2.24],
			[13.15, -2.11],
			[11, -1.98],
			[11, -1.86],
			[11.03, -1.73],
			[11.08, -1.6],
			[11.13, -1.47],
			[11.18, -1.35],
			[11.24, -1.22],
			[11.31, -1.09],
			[11.37, -.96],
			[11.43, -.83],
			[11.5, -.71],
			[11.57, -.58],
			[11.64, -.45],
			[11.72, -.32],
			[11.79, -.19],
			[11.86, -.07],
			[11.93, .06],
			[11.99, .19],
			[12.06, .32],
			[12.12, .45],
			[12.19, .57],
			[12.25, .7],
			[12.31, .83],
			[12.38, .96],
			[12.44, 1.08],
			[12.51, 1.21],
			[12.57, 1.34],
			[12.63, 1.47],
			[12.7, 1.6],
			[12.76, 1.72],
			[12.83, 1.85],
			[12.89, 1.98]
		]),
		top: .02,
		bottom: -.029,
		pivotMax: .1227
	},
	"tachiuo": {
		edge: cmY([
			[41.36, -2.78],
			[40.65, -2.62],
			[40.33, -2.47],
			[40.06, -2.31],
			[39.83, -2.15],
			[39.59, -2],
			[39.41, -1.84],
			[39.22, -1.68],
			[39.03, -1.53],
			[38.87, -1.37],
			[38.71, -1.21],
			[38.55, -1.05],
			[38.4, -.9],
			[38.24, -.74],
			[38.08, -.58],
			[37.94, -.43],
			[37.82, -.27],
			[37.69, -.11],
			[37.59, .04],
			[37.56, .2],
			[37.53, .36],
			[37.51, .51],
			[37.57, .67],
			[37.63, .83],
			[37.69, .98],
			[37.81, 1.14],
			[37.94, 1.3],
			[38.06, 1.45],
			[38.24, 1.61],
			[38.44, 1.77],
			[38.64, 1.93],
			[38.87, 2.08],
			[39.11, 2.24],
			[39.42, 2.4],
			[39.79, 2.55],
			[40.28, 2.71],
			[40.83, 2.87],
			[41.38, 3.02],
			[41.93, 3.18]
		]),
		hinge: cmY([
			[41.66, -2.78],
			[42.61, -2.62],
			[43.23, -2.47],
			[43.86, -2.31],
			[44.49, -2.15],
			[45.06, -2],
			[45.52, -1.84],
			[45.61, -1.68],
			[42.75, -1.53],
			[42.44, -1.37],
			[42.25, -1.21],
			[42.15, -1.05],
			[42.06, -.9],
			[41.99, -.74],
			[41.96, -.58],
			[41.94, -.43],
			[41.91, -.27],
			[41.91, -.11],
			[41.93, .04],
			[41.96, .2],
			[41.98, .36],
			[42, .51],
			[42.05, .67],
			[42.09, .83],
			[42.14, .98],
			[42.18, 1.14],
			[42.24, 1.3],
			[42.31, 1.45],
			[42.38, 1.61],
			[42.44, 1.77],
			[42.51, 1.93],
			[42.56, 2.08],
			[42.61, 2.24],
			[42.67, 2.4],
			[42.69, 2.55],
			[42.67, 2.71],
			[42.64, 2.87],
			[42.61, 3.02],
			[42.12, 3.18]
		]),
		top: .032,
		bottom: -.028,
		pivotMax: .4311
	},
	"sawara": {
		edge: cmY([
			[27.45, -4.78],
			[26.98, -4.58],
			[26.68, -4.38],
			[26.48, -4.18],
			[26.29, -3.97],
			[26.21, -3.77],
			[26.14, -3.57],
			[26.06, -3.37],
			[26, -3.17],
			[25.97, -2.97],
			[25.95, -2.76],
			[25.93, -2.56],
			[25.91, -2.36],
			[25.9, -2.16],
			[25.9, -1.96],
			[25.9, -1.76],
			[25.9, -1.55],
			[25.89, -1.35],
			[25.87, -1.15],
			[25.84, -.95],
			[25.82, -.75],
			[25.81, -.55],
			[25.84, -.35],
			[25.87, -.14],
			[25.89, .06],
			[26.01, .26],
			[26.14, .46],
			[26.28, .66],
			[26.46, .86],
			[26.67, 1.07],
			[26.87, 1.27],
			[27.1, 1.47],
			[27.33, 1.67],
			[27.57, 1.87],
			[27.95, 2.07],
			[28.35, 2.28],
			[28.87, 2.48],
			[29.51, 2.68],
			[30.64, 2.88]
		]),
		hinge: cmY([
			[28.39, -4.78],
			[29.27, -4.58],
			[29.94, -4.38],
			[30.66, -4.18],
			[31.44, -3.97],
			[32.5, -3.77],
			[33.24, -3.57],
			[33.89, -3.37],
			[34.41, -3.17],
			[34.41, -2.97],
			[31.73, -2.76],
			[31.63, -2.56],
			[31.53, -2.36],
			[31.5, -2.16],
			[31.5, -1.96],
			[31.5, -1.76],
			[31.5, -1.55],
			[31.53, -1.35],
			[31.57, -1.15],
			[31.61, -.95],
			[31.65, -.75],
			[31.69, -.55],
			[31.73, -.35],
			[31.77, -.14],
			[31.81, .06],
			[31.85, .26],
			[31.89, .46],
			[31.93, .66],
			[31.97, .86],
			[32.01, 1.07],
			[32.05, 1.27],
			[32.09, 1.47],
			[32.12, 1.67],
			[32.14, 1.87],
			[32.16, 2.07],
			[32.18, 2.28],
			[32.2, 2.48],
			[31.84, 2.68],
			[30.96, 2.88]
		]),
		top: .029,
		bottom: -.048,
		pivotMax: .3241
	},
	"buri": {
		edge: cmY([
			[26.2, -6.58],
			[24.31, -6.29],
			[23.54, -6],
			[23.08, -5.71],
			[22.62, -5.42],
			[22.35, -5.12],
			[22.09, -4.83],
			[21.83, -4.54],
			[21.63, -4.25],
			[21.48, -3.96],
			[21.33, -3.67],
			[21.19, -3.38],
			[21.07, -3.09],
			[20.98, -2.8],
			[20.89, -2.51],
			[20.8, -2.21],
			[20.71, -1.92],
			[20.68, -1.63],
			[20.65, -1.34],
			[20.62, -1.05],
			[20.6, -.76],
			[20.57, -.47],
			[20.54, -.18],
			[20.51, .11],
			[20.4, .41],
			[20.25, .7],
			[20.11, .99],
			[20.43, 1.28],
			[20.73, 1.57],
			[20.84, 1.86],
			[20.98, 2.15],
			[21.12, 2.44],
			[21.27, 2.73],
			[21.52, 3.02],
			[21.82, 3.32],
			[22.19, 3.61],
			[22.72, 3.9],
			[23.42, 4.19],
			[24.96, 4.48]
		]),
		hinge: cmY([
			[26.65, -6.58],
			[28.36, -6.29],
			[29.26, -6],
			[29.26, -5.71],
			[29.26, -5.42],
			[29.26, -5.12],
			[29.26, -4.83],
			[29.26, -4.54],
			[29.26, -4.25],
			[29.26, -3.96],
			[26.26, -3.67],
			[26.1, -3.38],
			[25.98, -3.09],
			[25.93, -2.8],
			[25.87, -2.51],
			[25.82, -2.21],
			[25.81, -1.92],
			[25.84, -1.63],
			[25.86, -1.34],
			[25.89, -1.05],
			[25.93, -.76],
			[26, -.47],
			[26.07, -.18],
			[26.13, .11],
			[26.2, .41],
			[26.31, .7],
			[26.41, .99],
			[26.51, 1.28],
			[26.62, 1.57],
			[26.73, 1.86],
			[26.86, 2.15],
			[27, 2.44],
			[27.13, 2.73],
			[27.27, 3.02],
			[27.35, 3.32],
			[27.43, 3.61],
			[27.5, 3.9],
			[27.57, 4.19],
			[26.61, 4.48]
		]),
		top: .045,
		bottom: -.066,
		pivotMax: .2726
	},
	"madai": {
		edge: cmY([
			[15.32, -5.98],
			[14.25, -5.72],
			[13.75, -5.47],
			[13.39, -5.21],
			[13.05, -4.95],
			[12.8, -4.7],
			[12.54, -4.44],
			[12.34, -4.18],
			[12.16, -3.93],
			[11.98, -3.67],
			[11.84, -3.41],
			[11.69, -3.15],
			[11.54, -2.9],
			[11.39, -2.64],
			[11.25, -2.38],
			[11.05, -2.13],
			[10.82, -1.87],
			[10.6, -1.61],
			[10.54, -1.36],
			[10.61, -1.1],
			[10.69, -.84],
			[10.79, -.59],
			[10.91, -.33],
			[11.02, -.07],
			[11.14, .18],
			[11.27, .44],
			[11.4, .7],
			[11.53, .95],
			[11.67, 1.21],
			[11.82, 1.47],
			[11.98, 1.73],
			[12.13, 1.98],
			[12.32, 2.24],
			[12.55, 2.5],
			[12.78, 2.75],
			[13.01, 3.01],
			[13.4, 3.27],
			[13.78, 3.52],
			[14.8, 3.78]
		]),
		hinge: cmY([
			[15.7, -5.98],
			[16.48, -5.72],
			[16.48, -5.47],
			[16.48, -5.21],
			[16.48, -4.95],
			[16.48, -4.7],
			[16.48, -4.44],
			[16.48, -4.18],
			[15.14, -3.93],
			[15.03, -3.67],
			[14.98, -3.41],
			[14.95, -3.15],
			[14.92, -2.9],
			[14.9, -2.64],
			[14.9, -2.38],
			[14.9, -2.13],
			[14.9, -1.87],
			[14.9, -1.61],
			[14.9, -1.36],
			[14.9, -1.1],
			[14.9, -.84],
			[14.9, -.59],
			[14.9, -.33],
			[14.9, -.07],
			[14.9, .18],
			[14.91, .44],
			[14.94, .7],
			[14.97, .95],
			[14.99, 1.21],
			[15.02, 1.47],
			[15.05, 1.73],
			[15.08, 1.98],
			[15.11, 2.24],
			[15.21, 2.5],
			[15.31, 2.75],
			[15.41, 3.01],
			[15.58, 3.27],
			[15.75, 3.52],
			[14.99, 3.78]
		]),
		top: .038,
		bottom: -.06,
		pivotMax: .1535
	},
	"hirame": {
		edge: cmY([
			[19.43, -5.28],
			[18.72, -5.05],
			[18.35, -4.83],
			[17.97, -4.6],
			[17.65, -4.38],
			[17.37, -4.15],
			[17.16, -3.93],
			[16.98, -3.7],
			[16.83, -3.48],
			[16.69, -3.25],
			[16.58, -3.03],
			[16.5, -2.8],
			[16.43, -2.58],
			[16.36, -2.35],
			[16.29, -2.13],
			[16.23, -1.9],
			[16.18, -1.68],
			[16.14, -1.45],
			[16.1, -1.23],
			[16.06, -1],
			[16.01, -.77],
			[15.91, -.55],
			[15.77, -.32],
			[15.64, -.1],
			[15.5, .13],
			[15.35, .35],
			[15.12, .58],
			[15.1, .8],
			[15.33, 1.03],
			[15.55, 1.25],
			[15.75, 1.48],
			[15.88, 1.7],
			[16.04, 1.93],
			[16.32, 2.15],
			[16.63, 2.38],
			[17.01, 2.6],
			[17.69, 2.83],
			[18.39, 3.05],
			[19.46, 3.28]
		]),
		hinge: cmY([
			[21.02, -5.28],
			[21.33, -5.05],
			[21.33, -4.83],
			[21.33, -4.6],
			[21.33, -4.38],
			[21.33, -4.15],
			[21.26, -3.93],
			[20.94, -3.7],
			[20.47, -3.48],
			[19.93, -3.25],
			[19.59, -3.03],
			[19.35, -2.8],
			[19.24, -2.58],
			[19.13, -2.35],
			[19.05, -2.13],
			[18.99, -1.9],
			[18.92, -1.68],
			[18.9, -1.45],
			[18.9, -1.23],
			[18.9, -1],
			[18.93, -.77],
			[18.98, -.55],
			[19.03, -.32],
			[19.08, -.1],
			[19.13, .13],
			[19.18, .35],
			[19.23, .58],
			[19.28, .8],
			[19.35, 1.03],
			[19.43, 1.25],
			[19.52, 1.48],
			[19.6, 1.7],
			[19.7, 1.93],
			[19.79, 2.15],
			[19.89, 2.38],
			[19.99, 2.6],
			[20.08, 2.83],
			[20.18, 3.05],
			[19.66, 3.28]
		]),
		top: .033,
		bottom: -.053,
		pivotMax: .1996
	},
	"kinmedai": {
		edge: cmY([
			[12, -4.38],
			[11.32, -4.19],
			[11.02, -4],
			[10.88, -3.81],
			[10.74, -3.62],
			[10.59, -3.42],
			[10.45, -3.23],
			[10.31, -3.04],
			[10.16, -2.85],
			[10.02, -2.66],
			[9.88, -2.47],
			[9.75, -2.28],
			[9.62, -2.09],
			[9.5, -1.9],
			[9.37, -1.71],
			[9.21, -1.51],
			[9.02, -1.32],
			[8.87, -1.13],
			[8.77, -.94],
			[8.69, -.75],
			[8.64, -.56],
			[8.6, -.37],
			[8.6, -.18],
			[8.63, .01],
			[8.68, .21],
			[8.72, .4],
			[8.76, .59],
			[8.8, .78],
			[8.83, .97],
			[8.87, 1.16],
			[8.92, 1.35],
			[9, 1.54],
			[9.07, 1.73],
			[9.16, 1.92],
			[9.26, 2.12],
			[9.41, 2.31],
			[9.6, 2.5],
			[10.07, 2.69],
			[10.55, 2.88]
		]),
		hinge: cmY([
			[12.2, -4.38],
			[12.7, -4.19],
			[12.7, -4],
			[12.7, -3.81],
			[12.7, -3.62],
			[12.7, -3.42],
			[12.7, -3.23],
			[12.7, -3.04],
			[12.5, -2.85],
			[12.3, -2.66],
			[12.15, -2.47],
			[12.03, -2.28],
			[11.91, -2.09],
			[11.8, -1.9],
			[11.74, -1.71],
			[11.69, -1.51],
			[11.64, -1.32],
			[11.58, -1.13],
			[11.53, -.94],
			[11.47, -.75],
			[11.42, -.56],
			[11.38, -.37],
			[11.36, -.18],
			[11.34, .01],
			[11.31, .21],
			[11.3, .4],
			[11.3, .59],
			[11.3, .78],
			[11.3, .97],
			[11.3, 1.16],
			[11.32, 1.35],
			[11.35, 1.54],
			[11.38, 1.73],
			[11.4, 1.92],
			[11.44, 2.12],
			[11.47, 2.31],
			[11.5, 2.5],
			[11.55, 2.69],
			[11.59, 2.88]
		]),
		top: .029,
		bottom: -.044,
		pivotMax: .1183
	},
	"sanma": {
		edge: cmY([
			[10.06, -1.18],
			[9.96, -1.13],
			[9.88, -1.08],
			[9.83, -1.03],
			[9.79, -.98],
			[9.77, -.94],
			[9.74, -.89],
			[9.72, -.84],
			[9.69, -.79],
			[9.67, -.74],
			[9.65, -.69],
			[9.62, -.64],
			[9.6, -.59],
			[9.6, -.54],
			[9.6, -.49],
			[9.6, -.45],
			[9.6, -.4],
			[9.57, -.35],
			[9.55, -.3],
			[9.53, -.25],
			[9.5, -.2],
			[9.5, -.15],
			[9.5, -.1],
			[9.5, -.05],
			[9.5, -.01],
			[9.54, .04],
			[9.59, .09],
			[9.64, .14],
			[9.69, .19],
			[9.74, .24],
			[9.79, .29],
			[9.82, .34],
			[9.84, .39],
			[9.87, .44],
			[9.89, .48],
			[9.97, .53],
			[10.06, .58],
			[10.39, .63],
			[10.54, .68]
		]),
		hinge: cmY([
			[10.46, -1.18],
			[10.61, -1.13],
			[11.05, -1.08],
			[11.2, -1.03],
			[11.65, -.98],
			[11.79, -.94],
			[12.18, -.89],
			[12.18, -.84],
			[12.18, -.79],
			[12.18, -.74],
			[11.39, -.69],
			[11.34, -.64],
			[11.3, -.59],
			[11.27, -.54],
			[11.25, -.49],
			[11.22, -.45],
			[11.2, -.4],
			[11.17, -.35],
			[11.15, -.3],
			[11.12, -.25],
			[11.1, -.2],
			[11.1, -.15],
			[11.1, -.1],
			[11.1, -.05],
			[11.1, -.01],
			[11.1, .04],
			[11.1, .09],
			[11.1, .14],
			[11.1, .19],
			[11.12, .24],
			[11.14, .29],
			[11.17, .34],
			[11.19, .39],
			[11.22, .44],
			[11.24, .48],
			[11.27, .53],
			[11.29, .58],
			[11.24, .63],
			[11.14, .68]
		]),
		top: .007,
		bottom: -.012,
		pivotMax: .1143
	},
	"shimaaji": {
		edge: cmY([
			[14.25, -3.98],
			[13.83, -3.81],
			[13.59, -3.65],
			[13.38, -3.48],
			[13.21, -3.31],
			[13.04, -3.14],
			[12.88, -2.98],
			[12.71, -2.81],
			[12.57, -2.64],
			[12.49, -2.47],
			[12.4, -2.31],
			[12.32, -2.14],
			[12.25, -1.97],
			[12.18, -1.8],
			[12.11, -1.64],
			[12.05, -1.47],
			[11.98, -1.3],
			[11.91, -1.13],
			[11.85, -.97],
			[11.78, -.8],
			[11.71, -.63],
			[11.67, -.47],
			[11.62, -.3],
			[11.57, -.13],
			[11.54, .04],
			[11.7, .2],
			[11.76, .37],
			[11.81, .54],
			[11.85, .71],
			[11.89, .87],
			[11.95, 1.04],
			[12, 1.21],
			[12.06, 1.38],
			[12.14, 1.54],
			[12.31, 1.71],
			[12.52, 1.88],
			[12.77, 2.05],
			[13.03, 2.21],
			[13.36, 2.38]
		]),
		hinge: cmY([
			[14.4, -3.98],
			[15.24, -3.81],
			[15.54, -3.65],
			[15.54, -3.48],
			[15.54, -3.31],
			[15.54, -3.14],
			[15.54, -2.98],
			[15.54, -2.81],
			[15.35, -2.64],
			[14.97, -2.47],
			[14.81, -2.31],
			[14.64, -2.14],
			[14.5, -1.97],
			[14.38, -1.8],
			[14.28, -1.64],
			[14.22, -1.47],
			[14.17, -1.3],
			[14.11, -1.13],
			[14.08, -.97],
			[14.06, -.8],
			[14.03, -.63],
			[14.01, -.47],
			[14, -.3],
			[14, -.13],
			[14, .04],
			[14, .2],
			[14.02, .37],
			[14.04, .54],
			[14.06, .71],
			[14.08, .87],
			[14.11, 1.04],
			[14.13, 1.21],
			[14.16, 1.38],
			[14.19, 1.54],
			[14.23, 1.71],
			[14.28, 1.88],
			[14.33, 2.05],
			[14.38, 2.21],
			[14, 2.38]
		]),
		top: .024,
		bottom: -.04,
		pivotMax: .1454
	},
	"shirozake": {
		edge: cmY([
			[21.47, -4.88],
			[21.12, -4.67],
			[20.78, -4.47],
			[20.46, -4.26],
			[20.25, -4.05],
			[20.05, -3.85],
			[19.84, -3.64],
			[19.63, -3.43],
			[19.43, -3.23],
			[19.23, -3.02],
			[19.07, -2.81],
			[18.9, -2.6],
			[18.81, -2.4],
			[18.72, -2.19],
			[18.64, -1.98],
			[18.58, -1.78],
			[18.55, -1.57],
			[18.52, -1.36],
			[18.51, -1.16],
			[18.54, -.95],
			[18.58, -.74],
			[18.62, -.54],
			[18.68, -.33],
			[18.74, -.12],
			[18.8, .08],
			[18.85, .29],
			[18.91, .5],
			[18.97, .7],
			[19.06, .91],
			[19.18, 1.12],
			[19.3, 1.33],
			[19.42, 1.53],
			[19.54, 1.74],
			[19.65, 1.95],
			[19.77, 2.15],
			[19.96, 2.36],
			[20.17, 2.57],
			[20.45, 2.77],
			[20.86, 2.98]
		]),
		hinge: cmY([
			[21.64, -4.88],
			[22.64, -4.67],
			[23.37, -4.47],
			[24.09, -4.26],
			[24.69, -4.05],
			[25.29, -3.85],
			[25.74, -3.64],
			[24.56, -3.43],
			[24.53, -3.23],
			[24.56, -3.02],
			[24.6, -2.81],
			[24.57, -2.6],
			[24.53, -2.4],
			[24.5, -2.19],
			[24.39, -1.98],
			[24.29, -1.78],
			[24.19, -1.57],
			[24.08, -1.36],
			[23.98, -1.16],
			[23.87, -.95],
			[23.75, -.74],
			[23.64, -.54],
			[23.52, -.33],
			[23.44, -.12],
			[23.37, .08],
			[23.3, .29],
			[23.37, .5],
			[23.43, .7],
			[23.5, .91],
			[23.57, 1.12],
			[23.63, 1.33],
			[23.67, 1.53],
			[23.72, 1.74],
			[23.77, 1.95],
			[23.8, 2.15],
			[23.8, 2.36],
			[23.8, 2.57],
			[23.8, 2.77],
			[21.67, 2.98]
		]),
		top: .03,
		bottom: -.049,
		pivotMax: .2432
	},
	"maiwashi": {
		edge: cmY([
			[6.58, -1.38],
			[6.52, -1.32],
			[6.45, -1.25],
			[6.27, -1.19],
			[6.14, -1.12],
			[6.06, -1.06],
			[5.99, -.99],
			[5.93, -.93],
			[5.88, -.86],
			[5.85, -.8],
			[5.82, -.73],
			[5.78, -.67],
			[5.75, -.6],
			[5.72, -.54],
			[5.7, -.47],
			[5.7, -.41],
			[5.7, -.34],
			[5.7, -.28],
			[5.7, -.21],
			[5.7, -.15],
			[5.7, -.09],
			[5.7, -.02],
			[5.7, .04],
			[5.7, .11],
			[5.7, .17],
			[5.72, .24],
			[5.75, .3],
			[5.78, .37],
			[5.8, .43],
			[5.8, .5],
			[5.8, .56],
			[5.81, .63],
			[5.85, .69],
			[5.88, .76],
			[5.94, .82],
			[6.07, .89],
			[6.15, .95],
			[7.13, 1.02],
			[7.26, 1.08]
		]),
		hinge: cmY([
			[7.46, -1.38],
			[7.65, -1.32],
			[7.85, -1.25],
			[7.98, -1.19],
			[7.98, -1.12],
			[7.98, -1.06],
			[7.78, -.99],
			[7.65, -.93],
			[7.58, -.86],
			[7.55, -.8],
			[7.52, -.73],
			[7.49, -.67],
			[7.47, -.6],
			[7.45, -.54],
			[7.42, -.47],
			[7.4, -.41],
			[7.38, -.34],
			[7.36, -.28],
			[7.34, -.21],
			[7.32, -.15],
			[7.3, -.09],
			[7.27, -.02],
			[7.25, .04],
			[7.23, .11],
			[7.21, .17],
			[7.18, .24],
			[7.15, .3],
			[7.12, .37],
			[7.11, .43],
			[7.12, .5],
			[7.13, .56],
			[7.15, .63],
			[7.16, .69],
			[7.17, .76],
			[7.18, .82],
			[7.2, .89],
			[7.23, .95],
			[7.26, 1.02],
			[7.29, 1.08]
		]),
		top: .011,
		bottom: -.014,
		pivotMax: .0748
	},
	"nishin": {
		edge: cmY([
			[10.04, -1.88],
			[9.79, -1.8],
			[9.63, -1.71],
			[9.5, -1.63],
			[9.37, -1.55],
			[9.26, -1.46],
			[9.18, -1.38],
			[9.1, -1.3],
			[9.01, -1.21],
			[8.93, -1.13],
			[8.87, -1.05],
			[8.83, -.97],
			[8.79, -.88],
			[8.77, -.8],
			[8.74, -.72],
			[8.71, -.63],
			[8.7, -.55],
			[8.7, -.47],
			[8.7, -.38],
			[8.7, -.3],
			[8.7, -.22],
			[8.72, -.13],
			[8.75, -.05],
			[8.78, .03],
			[8.81, .12],
			[8.83, .2],
			[8.86, .28],
			[8.89, .37],
			[8.92, .45],
			[8.97, .53],
			[9.01, .61],
			[9.05, .7],
			[9.09, .78],
			[9.16, .86],
			[9.25, .95],
			[9.33, 1.03],
			[9.41, 1.11],
			[9.5, 1.2],
			[9.66, 1.28]
		]),
		hinge: cmY([
			[10.48, -1.88],
			[10.81, -1.8],
			[11.15, -1.71],
			[11.25, -1.63],
			[11.25, -1.55],
			[11.25, -1.46],
			[11.25, -1.38],
			[11.25, -1.3],
			[11.22, -1.21],
			[11.06, -1.13],
			[10.9, -1.05],
			[10.78, -.97],
			[10.74, -.88],
			[10.7, -.8],
			[10.67, -.72],
			[10.64, -.63],
			[10.62, -.55],
			[10.6, -.47],
			[10.6, -.38],
			[10.6, -.3],
			[10.6, -.22],
			[10.6, -.13],
			[10.6, -.05],
			[10.6, .03],
			[10.6, .12],
			[10.6, .2],
			[10.6, .28],
			[10.6, .37],
			[10.6, .45],
			[10.6, .53],
			[10.6, .61],
			[10.6, .7],
			[10.6, .78],
			[10.6, .86],
			[10.6, .95],
			[10.6, 1.03],
			[10.57, 1.11],
			[10.41, 1.2],
			[10.24, 1.28]
		]),
		top: .013,
		bottom: -.019,
		pivotMax: .1082
	},
	"suketoudara": {
		edge: cmY([
			[14.76, -2.88],
			[14.51, -2.75],
			[14.26, -2.63],
			[14.01, -2.5],
			[13.88, -2.38],
			[13.75, -2.25],
			[13.65, -2.13],
			[13.55, -2],
			[13.46, -1.88],
			[13.35, -1.75],
			[13.23, -1.63],
			[13.1, -1.5],
			[13.02, -1.38],
			[12.94, -1.25],
			[12.87, -1.13],
			[12.79, -1],
			[12.71, -.88],
			[12.63, -.75],
			[12.55, -.63],
			[12.47, -.5],
			[12.39, -.37],
			[12.36, -.25],
			[12.33, -.12],
			[12.3, 0],
			[12.22, .13],
			[12.13, .25],
			[12.1, .38],
			[12.1, .5],
			[12.23, .63],
			[12.35, .75],
			[12.48, .88],
			[12.6, 1],
			[12.71, 1.13],
			[12.78, 1.25],
			[12.88, 1.38],
			[13.01, 1.5],
			[13.19, 1.63],
			[13.46, 1.75],
			[13.92, 1.88]
		]),
		hinge: cmY([
			[15.88, -2.88],
			[15.88, -2.75],
			[15.88, -2.63],
			[15.88, -2.5],
			[15.88, -2.38],
			[15.88, -2.25],
			[15.88, -2.13],
			[15.88, -2],
			[15.7, -1.88],
			[15.45, -1.75],
			[15.33, -1.63],
			[15.2, -1.5],
			[15.09, -1.38],
			[15.03, -1.25],
			[14.96, -1.13],
			[14.9, -1],
			[14.88, -.88],
			[14.85, -.75],
			[14.83, -.63],
			[14.8, -.5],
			[14.82, -.37],
			[14.84, -.25],
			[14.85, -.12],
			[14.87, 0],
			[14.89, .13],
			[14.91, .25],
			[14.93, .38],
			[14.94, .5],
			[14.96, .63],
			[14.98, .75],
			[15, .88],
			[15.01, 1],
			[15.03, 1.13],
			[15.04, 1.25],
			[15.06, 1.38],
			[15.08, 1.5],
			[15.09, 1.63],
			[14.94, 1.75],
			[14.16, 1.88]
		]),
		top: .019,
		bottom: -.029,
		pivotMax: .1537
	},
	"kawahagi": {
		edge: cmY([
			[8.32, -1.48],
			[7.98, -1.39],
			[7.63, -1.31],
			[7.45, -1.22],
			[7.27, -1.14],
			[7.1, -1.05],
			[6.93, -.97],
			[6.77, -.88],
			[6.64, -.79],
			[6.51, -.71],
			[6.42, -.62],
			[6.34, -.54],
			[6.3, -.45],
			[6.28, -.36],
			[6.24, -.28],
			[6.2, -.19],
			[6.2, -.11],
			[6.2, -.02],
			[6.17, .06],
			[6.12, .15],
			[6.08, .24],
			[6.04, .32],
			[6, .41],
			[5.95, .49],
			[5.91, .58],
			[5.87, .66],
			[5.82, .75],
			[5.82, .84],
			[5.86, .92],
			[5.9, 1.01],
			[5.9, 1.09],
			[5.9, 1.18],
			[5.92, 1.27],
			[5.95, 1.35],
			[5.98, 1.44],
			[6.01, 1.52],
			[6.05, 1.61],
			[6.1, 1.69],
			[6.26, 1.78]
		]),
		hinge: cmY([
			[8.66, -1.48],
			[8.66, -1.39],
			[8.66, -1.31],
			[8.66, -1.22],
			[8.66, -1.14],
			[8.66, -1.05],
			[8.66, -.97],
			[8.66, -.88],
			[8.66, -.79],
			[8.61, -.71],
			[8.52, -.62],
			[8.45, -.54],
			[8.39, -.45],
			[8.32, -.36],
			[8.26, -.28],
			[8.19, -.19],
			[8.13, -.11],
			[8.07, -.02],
			[8, .06],
			[7.94, .15],
			[7.87, .24],
			[7.81, .32],
			[7.74, .41],
			[7.68, .49],
			[7.62, .58],
			[7.55, .66],
			[7.49, .75],
			[7.42, .84],
			[7.36, .92],
			[7.29, 1.01],
			[7.18, 1.09],
			[7.06, 1.18],
			[6.95, 1.27],
			[6.85, 1.35],
			[6.76, 1.44],
			[6.68, 1.52],
			[6.59, 1.61],
			[6.51, 1.69],
			[6.34, 1.78]
		]),
		top: .018,
		bottom: -.015,
		pivotMax: .0811
	},
	"katsuo": {
		edge: cmY([
			[15.38, -4.18],
			[14.39, -3.99],
			[14.14, -3.8],
			[13.94, -3.61],
			[13.82, -3.43],
			[13.77, -3.24],
			[13.73, -3.05],
			[13.69, -2.86],
			[13.65, -2.67],
			[13.62, -2.48],
			[13.58, -2.3],
			[13.54, -2.11],
			[13.5, -1.92],
			[13.51, -1.73],
			[13.53, -1.54],
			[13.55, -1.35],
			[13.56, -1.17],
			[13.58, -.98],
			[13.59, -.79],
			[13.62, -.6],
			[13.66, -.41],
			[13.7, -.22],
			[13.73, -.03],
			[13.77, .15],
			[13.82, .34],
			[13.89, .53],
			[13.97, .72],
			[14.04, .91],
			[14.12, 1.1],
			[14.19, 1.28],
			[14.29, 1.47],
			[14.4, 1.66],
			[14.5, 1.85],
			[14.6, 2.04],
			[14.71, 2.23],
			[14.81, 2.41],
			[14.95, 2.6],
			[15.09, 2.79],
			[16.36, 2.98]
		]),
		hinge: cmY([
			[15.78, -4.18],
			[17.63, -3.99],
			[17.73, -3.8],
			[17.73, -3.61],
			[17.73, -3.43],
			[17.73, -3.24],
			[17.73, -3.05],
			[17.34, -2.86],
			[17.02, -2.67],
			[16.84, -2.48],
			[16.75, -2.3],
			[16.67, -2.11],
			[16.61, -1.92],
			[16.54, -1.73],
			[16.51, -1.54],
			[16.54, -1.35],
			[16.57, -1.17],
			[16.61, -.98],
			[16.68, -.79],
			[16.76, -.6],
			[16.86, -.41],
			[16.98, -.22],
			[17.11, -.03],
			[17.24, .15],
			[17.4, .34],
			[17.56, .53],
			[17.72, .72],
			[17.73, .91],
			[17.73, 1.1],
			[17.73, 1.28],
			[17.73, 1.47],
			[17.73, 1.66],
			[17.73, 1.85],
			[17.73, 2.04],
			[17.73, 2.23],
			[17.73, 2.41],
			[17.73, 2.6],
			[17.73, 2.79],
			[16.85, 2.98]
		]),
		top: .03,
		bottom: -.042,
		pivotMax: .178
	},
	"hokke": {
		edge: cmY([
			[12.32, -2.48],
			[11.96, -2.38],
			[11.81, -2.27],
			[11.68, -2.17],
			[11.61, -2.06],
			[11.54, -1.96],
			[11.45, -1.85],
			[11.35, -1.75],
			[11.26, -1.65],
			[11.19, -1.54],
			[11.13, -1.44],
			[11.07, -1.33],
			[11.01, -1.23],
			[10.96, -1.13],
			[10.91, -1.02],
			[10.87, -.92],
			[10.84, -.81],
			[10.8, -.71],
			[10.75, -.6],
			[10.7, -.5],
			[10.67, -.4],
			[10.63, -.29],
			[10.59, -.19],
			[10.54, -.08],
			[10.51, .02],
			[10.54, .13],
			[10.58, .23],
			[10.61, .33],
			[10.65, .44],
			[10.68, .54],
			[10.71, .65],
			[10.74, .75],
			[10.76, .85],
			[10.79, .96],
			[10.84, 1.06],
			[10.91, 1.17],
			[10.98, 1.27],
			[11.15, 1.38],
			[11.44, 1.48]
		]),
		hinge: cmY([
			[12.76, -2.48],
			[13.45, -2.38],
			[13.57, -2.27],
			[13.57, -2.17],
			[13.57, -2.06],
			[13.57, -1.96],
			[13.57, -1.85],
			[13.57, -1.75],
			[13.33, -1.65],
			[13.19, -1.54],
			[13.05, -1.44],
			[12.98, -1.33],
			[12.94, -1.23],
			[12.91, -1.13],
			[12.88, -1.02],
			[12.86, -.92],
			[12.84, -.81],
			[12.82, -.71],
			[12.8, -.6],
			[12.8, -.5],
			[12.8, -.4],
			[12.8, -.29],
			[12.8, -.19],
			[12.8, -.08],
			[12.82, .02],
			[12.85, .13],
			[12.87, .23],
			[12.89, .33],
			[12.91, .44],
			[12.94, .54],
			[12.96, .65],
			[12.99, .75],
			[13.01, .85],
			[13.03, .96],
			[13.05, 1.06],
			[13.07, 1.17],
			[13.09, 1.27],
			[12.8, 1.38],
			[11.98, 1.48]
		]),
		top: .015,
		bottom: -.025,
		pivotMax: .1322
	},
	"nodoguro": {
		edge: cmY([
			[7.74, -2.48],
			[7.37, -2.37],
			[7.03, -2.26],
			[6.87, -2.14],
			[6.7, -2.03],
			[6.53, -1.92],
			[6.41, -1.81],
			[6.3, -1.7],
			[6.24, -1.58],
			[6.19, -1.47],
			[6.13, -1.36],
			[6.07, -1.25],
			[6.02, -1.13],
			[5.96, -1.02],
			[5.91, -.91],
			[5.85, -.8],
			[5.79, -.69],
			[5.72, -.57],
			[5.64, -.46],
			[5.55, -.35],
			[5.44, -.24],
			[5.25, -.13],
			[5.16, -.01],
			[5.1, .1],
			[5.03, .21],
			[4.95, .32],
			[4.95, .43],
			[5.1, .55],
			[5.25, .66],
			[5.36, .77],
			[5.45, .88],
			[5.55, 1],
			[5.64, 1.11],
			[5.73, 1.22],
			[5.83, 1.33],
			[5.94, 1.44],
			[6.11, 1.56],
			[6.34, 1.67],
			[6.64, 1.78]
		]),
		hinge: cmY([
			[7.98, -2.48],
			[8.24, -2.37],
			[8.24, -2.26],
			[8.24, -2.14],
			[8.24, -2.03],
			[8.24, -1.92],
			[8.24, -1.81],
			[8.24, -1.7],
			[7.89, -1.58],
			[7.8, -1.47],
			[7.71, -1.36],
			[7.62, -1.25],
			[7.53, -1.13],
			[7.48, -1.02],
			[7.45, -.91],
			[7.42, -.8],
			[7.4, -.69],
			[7.37, -.57],
			[7.34, -.46],
			[7.31, -.35],
			[7.3, -.24],
			[7.3, -.13],
			[7.3, -.01],
			[7.3, .1],
			[7.3, .21],
			[7.3, .32],
			[7.32, .43],
			[7.34, .55],
			[7.35, .66],
			[7.37, .77],
			[7.38, .88],
			[7.4, 1],
			[7.4, 1.11],
			[7.4, 1.22],
			[7.4, 1.33],
			[7.41, 1.44],
			[7.44, 1.56],
			[7.47, 1.67],
			[7.5, 1.78]
		]),
		top: .018,
		bottom: -.025,
		pivotMax: .0761
	},
	"kibinago": {
		edge: cmY([
			[3.11, -.42],
			[3.08, -.4],
			[3.05, -.39],
			[3.03, -.37],
			[3.01, -.35],
			[3, -.34],
			[2.98, -.32],
			[2.96, -.3],
			[2.95, -.29],
			[2.94, -.27],
			[2.94, -.25],
			[2.93, -.23],
			[2.93, -.22],
			[2.92, -.2],
			[2.91, -.18],
			[2.91, -.17],
			[2.91, -.15],
			[2.9, -.13],
			[2.9, -.12],
			[2.9, -.1],
			[2.91, -.08],
			[2.91, -.07],
			[2.92, -.05],
			[2.93, -.03],
			[2.94, -.02],
			[2.95, 0],
			[2.95, .02],
			[2.96, .03],
			[2.97, .05],
			[2.98, .07],
			[2.99, .09],
			[3, .1],
			[3.01, .12],
			[3.03, .14],
			[3.04, .15],
			[3.06, .17],
			[3.09, .19],
			[3.12, .2],
			[3.15, .22]
		]),
		hinge: cmY([
			[3.48, -.42],
			[3.53, -.4],
			[3.53, -.39],
			[3.53, -.37],
			[3.53, -.35],
			[3.53, -.34],
			[3.52, -.32],
			[3.49, -.3],
			[3.48, -.29],
			[3.46, -.27],
			[3.44, -.25],
			[3.43, -.23],
			[3.42, -.22],
			[3.41, -.2],
			[3.4, -.18],
			[3.39, -.17],
			[3.39, -.15],
			[3.38, -.13],
			[3.37, -.12],
			[3.36, -.1],
			[3.36, -.08],
			[3.35, -.07],
			[3.35, -.05],
			[3.34, -.03],
			[3.34, -.02],
			[3.34, 0],
			[3.34, .02],
			[3.34, .03],
			[3.34, .05],
			[3.34, .07],
			[3.35, .09],
			[3.35, .1],
			[3.36, .12],
			[3.36, .14],
			[3.37, .15],
			[3.37, .17],
			[3.38, .19],
			[3.39, .2],
			[3.41, .22]
		]),
		top: .0024,
		bottom: -.0044,
		pivotMax: .0345
	},
	"torafugu": {
		edge: cmY([
			[11.1, -3.68],
			[9.97, -3.49],
			[9.4, -3.3],
			[9.01, -3.11],
			[8.63, -2.92],
			[8.34, -2.72],
			[8.05, -2.53],
			[7.91, -2.34],
			[7.79, -2.15],
			[7.68, -1.96],
			[7.61, -1.77],
			[7.53, -1.58],
			[7.5, -1.39],
			[7.5, -1.2],
			[7.5, -1.01],
			[7.5, -.81],
			[7.5, -.62],
			[7.5, -.43],
			[7.5, -.24],
			[7.45, -.05],
			[7.39, .14],
			[7.32, .33],
			[7.18, .52],
			[7.04, .71],
			[7.14, .91],
			[7.4, 1.1],
			[7.63, 1.29],
			[7.87, 1.48],
			[8.04, 1.67],
			[8.19, 1.86],
			[8.35, 2.05],
			[8.54, 2.24],
			[8.73, 2.43],
			[8.96, 2.62],
			[9.19, 2.82],
			[9.48, 3.01],
			[9.8, 3.2],
			[10.11, 3.39],
			[10.7, 3.58]
		]),
		hinge: cmY([
			[11.39, -3.68],
			[12.23, -3.49],
			[12.58, -3.3],
			[12.58, -3.11],
			[12.58, -2.92],
			[12.58, -2.72],
			[12.58, -2.53],
			[12.58, -2.34],
			[12.58, -2.15],
			[12.58, -1.96],
			[12.37, -1.77],
			[12.22, -1.58],
			[12.06, -1.39],
			[11.9, -1.2],
			[11.8, -1.01],
			[11.71, -.81],
			[11.61, -.62],
			[11.52, -.43],
			[11.42, -.24],
			[11.33, -.05],
			[11.26, .14],
			[11.21, .33],
			[11.15, .52],
			[11.1, .71],
			[11.04, .91],
			[10.99, 1.1],
			[10.93, 1.29],
			[10.91, 1.48],
			[10.94, 1.67],
			[10.97, 1.86],
			[10.99, 2.05],
			[11.04, 2.24],
			[11.08, 2.43],
			[11.13, 2.62],
			[11.18, 2.82],
			[11.29, 3.01],
			[11.45, 3.2],
			[11.61, 3.39],
			[11.38, 3.58]
		]),
		top: .036,
		bottom: -.037,
		pivotMax: .117
	},
	"amadai": {
		edge: cmY([
			[13, -3.28],
			[12.43, -3.09],
			[12.16, -2.89],
			[11.9, -2.7],
			[11.8, -2.51],
			[11.71, -2.31],
			[11.56, -2.12],
			[11.42, -1.92],
			[11.32, -1.73],
			[11.22, -1.54],
			[11.11, -1.34],
			[10.99, -1.15],
			[10.88, -.96],
			[10.78, -.76],
			[10.68, -.57],
			[10.59, -.37],
			[10.49, -.18],
			[10.39, .01],
			[10.3, .21],
			[10.2, .4],
			[10.3, .59],
			[10.39, .79],
			[10.47, .98],
			[10.55, 1.17],
			[10.62, 1.37],
			[10.67, 1.56],
			[10.71, 1.76],
			[10.75, 1.95],
			[10.79, 2.14],
			[10.83, 2.34],
			[10.87, 2.53],
			[10.91, 2.72],
			[11.03, 2.92],
			[11.15, 3.11],
			[11.25, 3.31],
			[11.35, 3.5],
			[11.49, 3.69],
			[11.69, 3.89],
			[12.15, 4.08]
		]),
		hinge: cmY([
			[13.2, -3.28],
			[13.66, -3.09],
			[13.66, -2.89],
			[13.66, -2.7],
			[13.52, -2.51],
			[12.94, -2.31],
			[12.81, -2.12],
			[12.68, -1.92],
			[12.6, -1.73],
			[12.58, -1.54],
			[12.57, -1.34],
			[12.55, -1.15],
			[12.54, -.96],
			[12.53, -.76],
			[12.51, -.57],
			[12.5, -.37],
			[12.47, -.18],
			[12.45, .01],
			[12.42, .21],
			[12.4, .4],
			[12.4, .59],
			[12.4, .79],
			[12.4, .98],
			[12.4, 1.17],
			[12.44, 1.37],
			[12.49, 1.56],
			[12.54, 1.76],
			[12.59, 1.95],
			[12.63, 2.14],
			[12.67, 2.34],
			[12.72, 2.53],
			[12.76, 2.72],
			[12.81, 2.92],
			[12.87, 3.11],
			[12.94, 3.31],
			[13, 3.5],
			[13.04, 3.69],
			[13.08, 3.89],
			[12.78, 4.08]
		]),
		top: .041,
		bottom: -.033,
		pivotMax: .1288
	},
	"kue": {
		edge: cmY([
			[17.47, -5.77],
			[16.63, -5.51],
			[15.9, -5.25],
			[15.33, -4.98],
			[14.93, -4.72],
			[14.56, -4.46],
			[14.26, -4.2],
			[13.97, -3.94],
			[13.68, -3.68],
			[13.45, -3.41],
			[13.22, -3.15],
			[12.99, -2.89],
			[12.83, -2.63],
			[12.67, -2.37],
			[12.5, -2.1],
			[12.36, -1.84],
			[12.21, -1.58],
			[12.07, -1.32],
			[11.9, -1.06],
			[11.73, -.79],
			[11.56, -.53],
			[11.37, -.27],
			[11.05, -.01],
			[10.73, .25],
			[10.36, .51],
			[9.95, .78],
			[9.42, 1.04],
			[9.1, 1.3],
			[9.36, 1.56],
			[9.62, 1.82],
			[9.89, 2.09],
			[10.17, 2.35],
			[10.47, 2.61],
			[10.77, 2.87],
			[11, 3.13],
			[11.22, 3.39],
			[11.48, 3.66],
			[11.88, 3.92],
			[13.64, 4.18]
		]),
		hinge: cmY([
			[17.53, -5.77],
			[17.53, -5.51],
			[17.53, -5.25],
			[17.53, -4.98],
			[17.53, -4.72],
			[17.13, -4.46],
			[16.47, -4.2],
			[16.15, -3.94],
			[16.06, -3.68],
			[16, -3.41],
			[16, -3.15],
			[16, -2.89],
			[15.92, -2.63],
			[15.85, -2.37],
			[15.79, -2.1],
			[15.76, -1.84],
			[15.73, -1.58],
			[15.7, -1.32],
			[15.72, -1.06],
			[15.74, -.79],
			[15.76, -.53],
			[15.78, -.27],
			[15.8, -.01],
			[15.83, .25],
			[15.86, .51],
			[15.9, .78],
			[15.93, 1.04],
			[15.96, 1.3],
			[16, 1.56],
			[16.09, 1.82],
			[16.19, 2.09],
			[16.3, 2.35],
			[16.41, 2.61],
			[16.55, 2.87],
			[16.7, 3.13],
			[16.86, 3.39],
			[17.02, 3.66],
			[17.19, 3.92],
			[15.54, 4.18]
		]),
		top: .042,
		bottom: -.0579,
		pivotMax: .1648
	},
	
};
function lineX(line, y) {
	if (y <= line[0][0]) return line[0][1];
	for (let i = 0; i + 1 < line.length; i++) {
		const [y0, x0] = line[i];
		const [y1, x1] = line[i + 1];
		if (y <= y1) return x0 + (x1 - x0) * (y - y0) / Math.max(y1 - y0, 1e-9);
	}
	return line[line.length - 1][1];
}
var HEAD_PHOTO = {
	x0: 832,
	z0: 451.5,
	k: 2720
};
var HEAD_FILES = {
	"aji": {
		file: "aji",
		box: [
			0,
			309,
			433,
			354
		]
	},
	"saba": {
		file: "saba",
		box: [
			0,
			311,
			456,
			347
		]
	},
	"tachiuo": {
		file: "tachiuo",
		box: [
			4,
			373,
			312,
			212
		]
	},
	"sawara": {
		file: "sawara",
		box: [
			0,
			340,
			373,
			275
		]
	},
	"buri": {
		file: "buri",
		box: [
			0,
			322,
			498,
			341
		]
	},
	"madai": {
		file: "madai",
		box: [
			0,
			281,
			538,
			466
		]
	},
	"hirame": {
		file: "hirame",
		box: [
			0,
			317,
			446,
			376
		]
	},
	"kinmedai": {
		file: "kinmedai",
		box: [
			0,
			283,
			510,
			449
		]
	},
	"sanma": {
		file: "sanma",
		box: [
			0,
			365,
			388,
			222
		]
	},
	"shimaaji": {
		file: "shimaaji",
		box: [
			0,
			301,
			431,
			377
		]
	},
	"shirozake": {
		file: "shirozake",
		box: [
			0,
			340,
			436,
			317
		]
	},
	"maiwashi": {
		file: "maiwashi",
		box: [
			0,
			335,
			429,
			324
		]
	},
	"nishin": {
		file: "nishin",
		box: [
			0,
			332,
			394,
			305
		]
	},
	"suketoudara": {
		file: "suketoudara",
		box: [
			0,
			333,
			459,
			292
		]
	},
	"kawahagi": {
		file: "kawahagi",
		box: [
			0,
			291,
			474,
			363
		]
	},
	"katsuo": {
		file: "katsuo",
		box: [
			0,
			346,
			472,
			348
		]
	},
	"hokke": {
		file: "hokke",
		box: [
			0,
			325,
			420,
			302
		]
	},
	"maanago": {
		file: "maanago",
		box: [
			0,
			369,
			308,
			215
		]
	},
	"nodoguro": {
		file: "nodoguro",
		box: [
			0,
			275,
			581,
			397
		]
	},
	"kibinago": {
		file: "kibinago",
		box: [
			0,
			377,
			377,
			242
		]
	},
	"torafugu": {
		file: "torafugu",
		box: [
			0,
			233,
			574,
			456
		]
	},
	"amadai": {
		file: "amadai",
		box: [
			0,
			195,
			436,
			453
		]
	},
	"kue": {
		file: "kue",
		box: [
			0,
			307,
			648,
			398
		]
	},
	
};
var blank = null;
function blankTexture() {
	if (!blank) {
		blank = new THREE.DataTexture(new Uint8Array([
			0,
			0,
			0,
			0
		]), 1, 1);
		blank.needsUpdate = true;
	}
	return blank;
}
function padXY(line, n) {
	const pts = (line ?? [[0, 0]]).map(([x, y]) => new THREE.Vector2(x, y));
	while (pts.length < n) pts.push(pts[pts.length - 1].clone());
	return pts.slice(0, n);
}
function padLine(line, n) {
	const pts = (line ?? [[0, 0]]).map(([y, x]) => new THREE.Vector2(y, x));
	while (pts.length < n) pts.push(pts[pts.length - 1].clone());
	return pts.slice(0, n);
}
var cm = (pts) => pts.map(([x, y]) => [x / 100, y / 100]);
var MOUTHS = {
	"aji": {
		joint: [.106, -.009],
		close: 0,
		lowerLip: cm([
			[10.7, -.7],
			[11.05, -.58],
			[11.39, -.44],
			[11.71, -.26],
			[12.06, -.12],
			[12.4, 0]
		]),
		under: cm([
			[10.5, -1.7],
			[10.89, -1.45],
			[11.3, -1.23],
			[11.67, -.95],
			[12.03, -.67],
			[12.32, -.31],
			[12.5, -.1]
		]),
		jawEdge: cm([
			[10.7, -.64],
			[11.05, -.52],
			[11.39, -.38],
			[11.71, -.2],
			[12.06, -.06],
			[12.4, .06]
		]),
		upper: cm([
			[12.4, .2],
			[12.23, .07],
			[12.05, -.05],
			[11.9, -.2],
			[11.7, -.27],
			[11.49, -.34],
			[11.29, -.41],
			[11.11, -.53],
			[10.92, -.63],
			[10.72, -.69],
			[10.79, -.53],
			[10.94, -.4],
			[11.16, -.38],
			[11.36, -.31],
			[11.56, -.25],
			[11.75, -.15],
			[11.9, 0],
			[12.06, .16],
			[12.1, .35],
			[12.25, .35]
		]),
		upperPivot: [.121, .004],
		upperClose: 0,
		upperOpen: .07,
		photoClose: 0
	},
	"saba": {
		joint: [.143, -.016],
		close: 0,
		lowerLip: cm([
			[14.5, -1.5],
			[15.11, -1.23],
			[15.68, -.89],
			[16.25, -.55],
			[16.85, -.26],
			[17.5, -.1]
		]),
		under: cm([
			[14, -2],
			[14.65, -1.78],
			[15.29, -1.56],
			[15.89, -1.24],
			[16.46, -.87],
			[17.07, -.56],
			[17.5, -.1]
		]),
		jawEdge: cm([
			[14.5, -1.41],
			[15.11, -1.15],
			[15.68, -.8],
			[16.25, -.46],
			[16.85, -.17],
			[17.5, -.01]
		]),
		upper: cm([
			[17.4, 0],
			[17.34, .36],
			[17.02, .56],
			[16.98, .35],
			[16.76, .06],
			[16.44, -.15],
			[16.11, -.35],
			[15.78, -.55],
			[15.47, -.79],
			[15.16, -1.02],
			[14.83, -1.22],
			[14.47, -1.38],
			[14.66, -1.44],
			[15.02, -1.29],
			[15.35, -1.09],
			[15.68, -.89],
			[16.01, -.69],
			[16.35, -.49],
			[16.69, -.32],
			[17.05, -.17]
		]),
		upperPivot: [.171, .005],
		upperClose: 0,
		upperOpen: .175,
		photoClose: 0
	},
	"tachiuo": {
		joint: [.437, -.02],
		close: 0,
		lowerLip: cm([
			[44, -1.8],
			[45.14, -1.26],
			[46.32, -.81],
			[47.54, -.48],
			[48.8, -.4],
			[50, -.6]
		]),
		under: cm([
			[43.5, -2.5],
			[44.64, -2.39],
			[45.76, -2.11],
			[46.9, -1.92],
			[48.01, -1.65],
			[49.09, -1.24],
			[50, -.6]
		]),
		jawEdge: cm([
			[44, -1.55],
			[45.14, -1.01],
			[46.32, -.56],
			[47.54, -.23],
			[48.8, -.15],
			[50, -.35]
		]),
		upper: cm([
			[50, -.1],
			[49.43, .26],
			[48.77, .44],
			[48.1, .44],
			[47.56, .06],
			[47.01, -.33],
			[46.38, -.57],
			[45.73, -.79],
			[45.09, -1.01],
			[44.49, -1.35],
			[44.01, -1.8],
			[44.62, -1.49],
			[45.24, -1.22],
			[45.87, -.97],
			[46.52, -.74],
			[47.17, -.55],
			[47.84, -.43],
			[48.52, -.4],
			[49.2, -.4],
			[49.85, -.5]
		]),
		upperPivot: [.498, .002],
		upperClose: 0,
		upperOpen: .044,
		photoClose: 0
	},
	"sawara": {
		joint: [.327, -.024],
		close: 0,
		lowerLip: cm([
			[33, -2],
			[34.41, -1.57],
			[35.82, -1.14],
			[37.23, -.71],
			[38.66, -.36],
			[40, -.5]
		]),
		under: cm([
			[32.7, -3.8],
			[34.03, -3.49],
			[35.34, -3.12],
			[36.63, -2.66],
			[37.87, -2.1],
			[39.08, -1.47],
			[40, -.5]
		]),
		jawEdge: cm([
			[33, -1.8],
			[34.41, -1.37],
			[35.82, -.94],
			[37.23, -.51],
			[38.66, -.16],
			[40, -.3]
		]),
		upper: cm([
			[39.5, .3],
			[38.83, .64],
			[38.05, .59],
			[37.34, .23],
			[36.79, -.34],
			[36.1, -.73],
			[35.36, -1.04],
			[34.59, -1.27],
			[33.83, -1.52],
			[33.11, -1.84],
			[32.73, -2.49],
			[33.27, -2.77],
			[33.87, -2.23],
			[34.51, -1.77],
			[35.22, -1.39],
			[35.98, -1.14],
			[36.74, -.89],
			[37.49, -.62],
			[38.25, -.36],
			[39.02, -.14]
		]),
		upperPivot: [.392, .007],
		upperClose: 0,
		upperOpen: .157,
		photoClose: 0
	},
	"buri": {
		joint: [.327, -.016],
		close: 0,
		lowerLip: cm([
			[33.1, -1],
			[34.45, -.86],
			[35.79, -.66],
			[37.13, -.45],
			[38.46, -.22],
			[39.8, 0]
		]),
		under: cm([
			[32.6, -5.1],
			[34.13, -4.44],
			[35.64, -3.73],
			[37.11, -2.93],
			[38.52, -2.04],
			[39.53, -.82],
			[39.9, -.8]
		]),
		jawEdge: cm([
			[33.1, -.8],
			[34.45, -.66],
			[35.79, -.46],
			[37.13, -.25],
			[38.46, -.02],
			[39.8, .2]
		]),
		upper: cm([
			[39.8, .2],
			[39.53, 1],
			[38.99, 1.13],
			[38.32, .6],
			[37.54, .23],
			[36.72, -.04],
			[35.87, -.24],
			[35.02, -.38],
			[34.16, -.51],
			[33.31, -.66],
			[33.06, -1.33],
			[33.27, -2.17],
			[33.78, -2.84],
			[34.59, -2.84],
			[35.28, -2.33],
			[35.98, -1.83],
			[36.72, -1.37],
			[37.49, -.99],
			[38.29, -.65],
			[39.05, -.23]
		]),
		upperPivot: [.392, .014],
		upperClose: 0,
		upperOpen: .175,
		photoClose: 0
	},
	"madai": {
		joint: [.19, -.034],
		close: 0,
		lowerLip: cm([
			[19.3, -3.1],
			[19.9, -3.05],
			[20.49, -2.76],
			[21.1, -2.53],
			[21.75, -2.41],
			[22.4, -2.4]
		]),
		under: cm([
			[18, -5.1],
			[18.84, -4.82],
			[19.67, -4.49],
			[20.45, -4.09],
			[21.23, -3.66],
			[21.95, -3.14],
			[22.4, -2.4]
		]),
		jawEdge: cm([
			[19.3, -2.99],
			[19.9, -2.94],
			[20.49, -2.64],
			[21.1, -2.42],
			[21.75, -2.3],
			[22.4, -2.29]
		]),
		upper: cm([
			[22.4, -2.4],
			[22.47, -1.97],
			[22.34, -1.53],
			[22, -1.5],
			[21.68, -1.81],
			[21.27, -2.01],
			[20.84, -2.15],
			[20.4, -2.25],
			[19.96, -2.35],
			[19.53, -2.49],
			[19.08, -2.5],
			[18.97, -2.77],
			[19.14, -3.18],
			[19.51, -3.38],
			[19.86, -3.14],
			[20.22, -2.89],
			[20.63, -2.69],
			[21.06, -2.55],
			[21.5, -2.45],
			[21.95, -2.4]
		]),
		upperPivot: [.223, -.014],
		upperClose: 0,
		upperOpen: .262,
		photoClose: 0
	},
	"hirame": {
		joint: [.231, -.034],
		close: 0,
		lowerLip: cm([
			[23.7, -3],
			[24.15, -2.15],
			[24.69, -1.35],
			[25.42, -.73],
			[26.24, -.23],
			[27.1, .2]
		]),
		under: cm([
			[23, -4.6],
			[24.13, -3.81],
			[25.23, -2.98],
			[26.24, -2.06],
			[27.02, -1],
			[27.15, .03],
			[27.5, -.3]
		]),
		jawEdge: cm([
			[23.7, -2.86],
			[24.15, -2.01],
			[24.69, -1.22],
			[25.42, -.59],
			[26.24, -.1],
			[27.1, .34]
		]),
		upper: cm([
			[27.1, .4],
			[26.85, .95],
			[26.37, 1.02],
			[25.88, .62],
			[25.37, .24],
			[24.85, -.13],
			[24.33, -.5],
			[23.8, -.86],
			[23.32, -1.28],
			[22.93, -1.76],
			[22.8, -2.38],
			[23.06, -2.94],
			[23.59, -3.11],
			[23.92, -2.57],
			[24.22, -2.01],
			[24.58, -1.49],
			[25.01, -1.02],
			[25.53, -.65],
			[26.05, -.28],
			[26.6, .02]
		]),
		upperPivot: [.266, .012],
		upperClose: 0,
		upperOpen: .157,
		photoClose: 0
	},
	"kinmedai": {
		joint: [.14, -.029],
		close: 0,
		lowerLip: cm([
			[14.4, -2.7],
			[15, -2.05],
			[15.5, -1.32],
			[16.04, -.61],
			[16.64, .04],
			[17.2, .7]
		]),
		under: cm([
			[13.7, -3.9],
			[14.92, -3.16],
			[16.03, -2.27],
			[16.84, -1.12],
			[17.12, .28],
			[17.29, -.29],
			[17.5, .1]
		]),
		jawEdge: cm([
			[14.4, -2.61],
			[15, -1.96],
			[15.5, -1.23],
			[16.04, -.52],
			[16.64, .13],
			[17.2, .79]
		]),
		upper: cm([
			[17.1, .9],
			[16.69, 1.19],
			[16.32, .79],
			[16, .35],
			[15.7, -.11],
			[15.41, -.58],
			[14.99, -.92],
			[14.52, -1.19],
			[14.02, -1.41],
			[13.5, -1.6],
			[13.7, -2.1],
			[14.04, -2.54],
			[14.5, -2.6],
			[14.89, -2.21],
			[15.19, -1.76],
			[15.51, -1.31],
			[15.84, -.88],
			[16.17, -.44],
			[16.51, -.01],
			[16.86, .42]
		]),
		upperPivot: [.168, .012],
		upperClose: 0,
		upperOpen: .131,
		photoClose: 0
	},
	"sanma": {
		joint: [.123, -.006],
		close: 0,
		lowerLip: cm([
			[12.5, -.5],
			[12.99, -.33],
			[13.49, -.18],
			[13.99, -.05],
			[14.5, .07],
			[15, 0]
		]),
		under: cm([
			[12.1, -.9],
			[12.6, -.82],
			[13.1, -.7],
			[13.56, -.49],
			[14.05, -.36],
			[14.53, -.19],
			[15, 0]
		]),
		jawEdge: cm([
			[12.5, -.42],
			[12.99, -.25],
			[13.49, -.1],
			[13.99, .02],
			[14.5, .15],
			[15, .07]
		]),
		upper: cm([
			[14.7, .2],
			[14.51, .26],
			[14.29, .2],
			[14.05, .18],
			[13.83, .11],
			[13.6, .03],
			[13.37, -.04],
			[13.15, -.12],
			[12.92, -.19],
			[12.71, -.3],
			[12.54, -.46],
			[12.67, -.42],
			[12.89, -.35],
			[13.12, -.29],
			[13.35, -.22],
			[13.58, -.15],
			[13.81, -.1],
			[14.04, -.04],
			[14.27, .02],
			[14.51, .08]
		]),
		upperPivot: [.146, .003],
		upperClose: 0,
		upperOpen: .044,
		photoClose: 0
	},
	"shimaaji": {
		joint: [.171, -.026],
		close: 0,
		lowerLip: cm([
			[17.4, -2.4],
			[17.85, -2.07],
			[18.28, -1.72],
			[18.69, -1.34],
			[19.18, -1.11],
			[19.7, -.9]
		]),
		under: cm([
			[16.6, -3.4],
			[17.41, -2.99],
			[18.24, -2.62],
			[19, -2.14],
			[19.47, -1.4],
			[19.75, -1.26],
			[20, -1.1]
		]),
		jawEdge: cm([
			[17.4, -2.3],
			[17.85, -1.97],
			[18.28, -1.62],
			[18.69, -1.24],
			[19.18, -1.01],
			[19.7, -.8]
		]),
		upper: cm([
			[19.6, -.2],
			[19.85, -.49],
			[19.77, -.83],
			[19.45, -1.02],
			[19.08, -1.14],
			[18.74, -1.31],
			[18.45, -1.55],
			[18.17, -1.82],
			[17.87, -2.05],
			[17.56, -2.28],
			[17.27, -2.27],
			[17.07, -1.95],
			[17.04, -1.59],
			[17.19, -1.28],
			[17.56, -1.19],
			[17.94, -1.11],
			[18.31, -1],
			[18.66, -.86],
			[18.99, -.67],
			[19.3, -.44]
		]),
		upperPivot: [.196, -.002],
		upperClose: 0,
		upperOpen: .175,
		photoClose: 0
	},
	"shirozake": {
		joint: [.255, -.03],
		close: 0,
		lowerLip: cm([
			[25.5, -3],
			[26.88, -2.29],
			[28.26, -1.6],
			[29.64, -.94],
			[31.02, -.31],
			[32.4, .3]
		]),
		under: cm([
			[25, -4.2],
			[26.4, -3.66],
			[27.81, -3.11],
			[29.18, -2.5],
			[30.48, -1.75],
			[31.74, -.92],
			[32.4, .3]
		]),
		jawEdge: cm([
			[25.5, -2.84],
			[26.88, -2.13],
			[28.26, -1.44],
			[29.64, -.78],
			[31.02, -.15],
			[32.4, .46]
		]),
		upper: cm([
			[32.4, .3],
			[32.23, 1],
			[31.55, 1.11],
			[30.9, .67],
			[30.18, .32],
			[29.44, .03],
			[28.69, -.24],
			[27.95, -.52],
			[27.26, -.92],
			[26.67, -1.44],
			[26.16, -2.06],
			[26.05, -2.7],
			[26.82, -2.63],
			[27.51, -2.22],
			[28.15, -1.75],
			[28.8, -1.29],
			[29.5, -.91],
			[30.21, -.55],
			[30.91, -.18],
			[31.61, .2]
		]),
		upperPivot: [.321, .012],
		upperClose: 0,
		upperOpen: .044,
		photoClose: 0
	},
	"maiwashi": {
		joint: [.083, -.006],
		close: 0,
		lowerLip: cm([
			[8.5, -.4],
			[8.79, -.26],
			[9.08, -.11],
			[9.4, -.1],
			[9.7, 0],
			[10, -.1]
		]),
		under: cm([
			[8.1, -1.2],
			[8.46, -1.08],
			[8.83, -.99],
			[9.17, -.82],
			[9.49, -.61],
			[9.8, -.4],
			[10, -.1]
		]),
		jawEdge: cm([
			[8.5, -.35],
			[8.79, -.21],
			[9.08, -.06],
			[9.4, -.05],
			[9.7, .05],
			[10, -.05]
		]),
		upper: cm([
			[9.9, .2],
			[9.85, .35],
			[9.7, .39],
			[9.62, .23],
			[9.48, .14],
			[9.32, .06],
			[9.16, -.02],
			[9, -.1],
			[8.83, -.1],
			[8.67, -.17],
			[8.56, -.29],
			[8.55, -.38],
			[8.7, -.3],
			[8.86, -.22],
			[9.02, -.14],
			[9.19, -.1],
			[9.36, -.1],
			[9.52, -.04],
			[9.69, 0],
			[9.85, .05]
		]),
		upperPivot: [.098, .004],
		upperClose: 0,
		upperOpen: .052,
		photoClose: 0
	},
	"nishin": {
		joint: [.119, -.009],
		close: 0,
		lowerLip: cm([
			[11.9, -.9],
			[12.32, -.55],
			[12.74, -.31],
			[13.16, -.17],
			[13.58, -.13],
			[14, -.2]
		]),
		under: cm([
			[11.6, -1.7],
			[12.02, -1.49],
			[12.43, -1.24],
			[12.87, -1.05],
			[13.27, -.8],
			[13.66, -.53],
			[14, -.2]
		]),
		jawEdge: cm([
			[11.9, -.83],
			[12.32, -.48],
			[12.74, -.24],
			[13.16, -.1],
			[13.58, -.06],
			[14, -.13]
		]),
		upper: cm([
			[13.9, .2],
			[13.76, .34],
			[13.58, .39],
			[13.4, .3],
			[13.21, .24],
			[13.02, .2],
			[12.82, .2],
			[12.64, .12],
			[12.49, -.02],
			[12.4, -.2],
			[12.26, -.34],
			[12.31, -.4],
			[12.51, -.4],
			[12.7, -.33],
			[12.9, -.3],
			[13.1, -.3],
			[13.28, -.21],
			[13.47, -.14],
			[13.64, -.06],
			[13.81, .05]
		]),
		upperPivot: [.137, .004],
		upperClose: 0,
		upperOpen: .044,
		photoClose: 0
	},
	"suketoudara": {
		joint: [.181, -.019],
		close: 0,
		lowerLip: cm([
			[18.1, -1.9],
			[18.98, -1.37],
			[19.86, -.96],
			[20.74, -.66],
			[21.62, -.47],
			[22.5, -.4]
		]),
		under: cm([
			[17.6, -2.5],
			[18.48, -2.28],
			[19.36, -2.08],
			[20.23, -1.79],
			[21.07, -1.46],
			[21.87, -1.04],
			[22.5, -.4]
		]),
		jawEdge: cm([
			[18.1, -1.79],
			[18.98, -1.26],
			[19.86, -.85],
			[20.74, -.55],
			[21.62, -.36],
			[22.5, -.29]
		]),
		upper: cm([
			[22.3, .2],
			[21.91, .4],
			[21.48, .24],
			[21.06, .06],
			[20.63, -.09],
			[20.2, -.25],
			[19.79, -.45],
			[19.37, -.63],
			[18.96, -.84],
			[18.59, -1.11],
			[18.41, -1.51],
			[18.69, -1.75],
			[19.09, -1.52],
			[19.49, -1.29],
			[19.89, -1.07],
			[20.27, -.82],
			[20.66, -.58],
			[21.1, -.46],
			[21.53, -.29],
			[21.93, -.08]
		]),
		upperPivot: [.22, .004],
		upperClose: 0,
		upperOpen: .087,
		photoClose: 0
	},
	"kawahagi": {
		joint: [.103, -.003],
		close: 0,
		lowerLip: cm([
			[10.3, -.3],
			[10.44, -.15],
			[10.58, -.05],
			[10.72, .01],
			[10.86, .03],
			[11, 0]
		]),
		under: cm([
			[10.1, -.8],
			[10.29, -.7],
			[10.48, -.61],
			[10.64, -.48],
			[10.83, -.37],
			[10.95, -.2],
			[11, 0]
		]),
		jawEdge: cm([
			[10.3, -.24],
			[10.44, -.1],
			[10.58, .01],
			[10.72, .07],
			[10.86, .08],
			[11, .06]
		]),
		upper: cm([
			[11, .05],
			[11, .13],
			[11, .22],
			[11, .3],
			[10.94, .36],
			[10.88, .42],
			[10.82, .48],
			[10.75, .5],
			[10.68, .48],
			[10.62, .42],
			[10.56, .36],
			[10.5, .3],
			[10.5, .22],
			[10.5, .13],
			[10.5, .05],
			[10.58, .05],
			[10.67, .05],
			[10.75, .05],
			[10.83, .05],
			[10.92, .05]
		]),
		upperPivot: [.106, .004],
		upperClose: 0,
		upperOpen: .044,
		photoClose: 0
	},
	"katsuo": {
		joint: [.21, -.02],
		close: 0,
		lowerLip: cm([
			[21, -2],
			[21.8, -1.39],
			[22.6, -.89],
			[23.4, -.49],
			[24.2, -.19],
			[25, 0]
		]),
		under: cm([
			[20.5, -3.2],
			[21.38, -2.85],
			[22.22, -2.4],
			[23.03, -1.9],
			[23.81, -1.36],
			[24.59, -.81],
			[25, 0]
		]),
		jawEdge: cm([
			[21, -1.88],
			[21.8, -1.27],
			[22.6, -.76],
			[23.4, -.36],
			[24.2, -.07],
			[25, .12]
		]),
		upper: cm([
			[25, 0],
			[24.67, .39],
			[24.27, .72],
			[23.95, .72],
			[23.9, .2],
			[23.56, -.17],
			[23.09, -.38],
			[22.61, -.57],
			[22.12, -.76],
			[21.64, -.95],
			[21.14, -1.07],
			[21.05, -1.46],
			[21.39, -1.76],
			[21.79, -1.46],
			[22.08, -1.03],
			[22.56, -.85],
			[23.04, -.65],
			[23.52, -.46],
			[24.01, -.3],
			[24.52, -.19]
		]),
		upperPivot: [.247, .004],
		upperClose: 0,
		upperOpen: .044,
		photoClose: 0
	},
	"hokke": {
		joint: [.15, -.016],
		close: 0,
		lowerLip: cm([
			[15, -1.6],
			[15.46, -1.35],
			[15.92, -1.1],
			[16.38, -.84],
			[16.84, -.57],
			[17.3, -.3]
		]),
		under: cm([
			[14.7, -2],
			[15.27, -1.86],
			[15.79, -1.56],
			[16.34, -1.33],
			[16.88, -1.06],
			[17.24, -.67],
			[17.4, -.5]
		]),
		jawEdge: cm([
			[15, -1.51],
			[15.46, -1.27],
			[15.92, -1.01],
			[16.38, -.75],
			[16.84, -.49],
			[17.3, -.21]
		]),
		upper: cm([
			[17.3, -.3],
			[17.5, -.09],
			[17.36, .14],
			[17.16, .26],
			[16.95, .06],
			[16.71, -.1],
			[16.48, -.27],
			[16.24, -.43],
			[15.98, -.56],
			[15.71, -.66],
			[15.48, -.82],
			[15.32, -1.06],
			[15.33, -1.33],
			[15.57, -1.32],
			[15.81, -1.16],
			[16.06, -1.02],
			[16.32, -.89],
			[16.56, -.73],
			[16.8, -.57],
			[17.06, -.45]
		]),
		upperPivot: [.172, .003],
		upperClose: 0,
		upperOpen: .044,
		photoClose: 0
	},
	"maanago": {
		joint: [.215, -.01],
		close: 0,
		lowerLip: cm([
			[21.5, -1],
			[22.18, -.74],
			[22.86, -.54],
			[23.54, -.4],
			[24.22, -.32],
			[24.9, -.3]
		]),
		under: cm([
			[21.1, -1.3],
			[21.78, -1.3],
			[22.45, -1.22],
			[23.12, -1.13],
			[23.78, -.96],
			[24.41, -.73],
			[24.9, -.3]
		]),
		jawEdge: cm([
			[21.5, -.88],
			[22.18, -.62],
			[22.86, -.42],
			[23.54, -.28],
			[24.22, -.2],
			[24.9, -.18]
		]),
		upper: cm([
			[25, 0],
			[24.78, .16],
			[24.45, .06],
			[24.12, -.02],
			[23.78, -.08],
			[23.44, -.15],
			[23.1, -.22],
			[22.77, -.31],
			[22.43, -.39],
			[22.14, -.57],
			[21.85, -.77],
			[22.07, -.73],
			[22.41, -.65],
			[22.75, -.57],
			[23.09, -.5],
			[23.42, -.44],
			[23.77, -.4],
			[24.11, -.4],
			[24.45, -.31],
			[24.78, -.23]
		]),
		upperPivot: [.248, .002],
		upperClose: 0,
		upperOpen: .131,
		photoClose: 0
	},
	"nodoguro": {
		joint: [.095, -.018],
		close: 0,
		lowerLip: cm([
			[10, -1.7],
			[10.41, -1.29],
			[10.82, -.88],
			[11.28, -.52],
			[11.79, -.25],
			[12.3, 0]
		]),
		under: cm([
			[9.2, -2.3],
			[9.93, -2.09],
			[10.61, -1.75],
			[11.3, -1.43],
			[11.91, -.98],
			[12.19, -.28],
			[12.5, -.4]
		]),
		jawEdge: cm([
			[10, -1.64],
			[10.41, -1.23],
			[10.82, -.82],
			[11.28, -.45],
			[11.79, -.19],
			[12.3, .06]
		]),
		upper: cm([
			[12.3, 0],
			[12.1, .3],
			[11.84, .24],
			[11.53, .03],
			[11.21, -.17],
			[10.88, -.36],
			[10.54, -.53],
			[10.21, -.7],
			[9.85, -.83],
			[9.5, -.96],
			[9.36, -1.21],
			[9.55, -1.52],
			[9.9, -1.67],
			[10.19, -1.51],
			[10.46, -1.24],
			[10.72, -.98],
			[11, -.72],
			[11.3, -.5],
			[11.62, -.3],
			[11.98, -.2]
		]),
		upperPivot: [.12, .003],
		upperClose: 0,
		upperOpen: .175,
		photoClose: 0
	},
	"kibinago": {
		joint: [.0378, -.0022],
		close: 0,
		lowerLip: cm([
			[3.78, -.22],
			[3.92, -.15],
			[4.07, -.1],
			[4.21, -.06],
			[4.36, -.04],
			[4.5, -.03]
		]),
		under: cm([
			[3.71, -.38],
			[3.86, -.36],
			[4, -.32],
			[4.14, -.27],
			[4.27, -.21],
			[4.39, -.13],
			[4.5, -.03]
		]),
		jawEdge: cm([
			[3.78, -.2],
			[3.92, -.13],
			[4.07, -.08],
			[4.21, -.04],
			[4.36, -.02],
			[4.5, -.01]
		]),
		upper: cm([
			[4.46, .03],
			[4.41, .07],
			[4.35, .06],
			[4.28, .04],
			[4.22, .03],
			[4.15, .02],
			[4.1, -.02],
			[4.04, -.05],
			[3.99, -.09],
			[3.93, -.13],
			[3.88, -.16],
			[3.9, -.16],
			[3.96, -.14],
			[4.02, -.12],
			[4.09, -.1],
			[4.15, -.09],
			[4.22, -.07],
			[4.28, -.05],
			[4.34, -.03],
			[4.41, -.01]
		]),
		upperPivot: [.0442, 7e-4],
		upperClose: 0,
		upperOpen: .044,
		photoClose: 0
	},
	"torafugu": {
		joint: [.161, -.007],
		close: 0,
		lowerLip: cm([
			[16.1, -.7],
			[16.38, -.55],
			[16.66, -.41],
			[16.94, -.29],
			[17.22, -.19],
			[17.5, -.1]
		]),
		under: cm([
			[15.5, -2.7],
			[15.99, -2.4],
			[16.44, -2.05],
			[16.8, -1.6],
			[17.16, -1.15],
			[17.45, -.66],
			[17.5, -.1]
		]),
		jawEdge: cm([
			[16.1, -.61],
			[16.38, -.46],
			[16.66, -.32],
			[16.94, -.2],
			[17.22, -.1],
			[17.5, -.01]
		]),
		upper: cm([
			[17.5, -.1],
			[17.45, .05],
			[17.4, .2],
			[17.33, .34],
			[17.22, .44],
			[17.07, .5],
			[16.91, .5],
			[16.77, .43],
			[16.66, .33],
			[16.59, .19],
			[16.52, .04],
			[16.5, -.11],
			[16.5, -.27],
			[16.56, -.41],
			[16.64, -.46],
			[16.77, -.36],
			[16.91, -.29],
			[17.05, -.22],
			[17.2, -.15],
			[17.34, -.1]
		]),
		upperPivot: [.17, .005],
		upperClose: 0,
		upperOpen: .131,
		photoClose: 0
	},
	"amadai": {
		joint: [.149, -.024],
		close: 0,
		lowerLip: cm([
			[14.9, -2.4],
			[15.38, -2.16],
			[15.86, -1.95],
			[16.34, -1.77],
			[16.82, -1.62],
			[17.3, -1.5]
		]),
		under: cm([
			[14.5, -3.2],
			[15.06, -3.06],
			[15.62, -2.88],
			[16.16, -2.67],
			[16.66, -2.37],
			[17.13, -2.04],
			[17.3, -1.5]
		]),
		jawEdge: cm([
			[14.9, -2.31],
			[15.38, -2.07],
			[15.86, -1.86],
			[16.34, -1.68],
			[16.82, -1.53],
			[17.3, -1.41]
		]),
		upper: cm([
			[17.3, -.8],
			[17.02, -.85],
			[16.76, -1],
			[16.5, -1.15],
			[16.24, -1.28],
			[15.98, -1.43],
			[15.72, -1.57],
			[15.46, -1.72],
			[15.2, -1.85],
			[15.1, -2.09],
			[15.34, -2.19],
			[15.62, -2.09],
			[15.89, -1.96],
			[16.16, -1.85],
			[16.44, -1.73],
			[16.7, -1.6],
			[16.98, -1.51],
			[17.28, -1.5],
			[17.5, -1.35],
			[17.43, -1.07]
		]),
		upperPivot: [.172, -.007],
		upperClose: 0,
		upperOpen: .175,
		photoClose: 0
	},
	"kue": {
		joint: [.208, -.046],
		close: 0,
		lowerLip: cm([
			[20.8, -4.6],
			[22.48, -3.81],
			[24.16, -2.92],
			[25.84, -1.94],
			[27.52, -.87],
			[29.2, .3]
		]),
		under: cm([
			[20.3, -6.1],
			[22.6, -5.4],
			[24.86, -4.55],
			[27, -3.45],
			[28.92, -2.06],
			[29.21, .27],
			[30, -.6]
		]),
		jawEdge: cm([
			[20.8, -4.45],
			[22.48, -3.66],
			[24.16, -2.77],
			[25.84, -1.79],
			[27.52, -.72],
			[29.2, .45]
		]),
		upper: cm([
			[29.2, .3],
			[28.67, 1.18],
			[27.75, 1.09],
			[26.72, .86],
			[25.7, .58],
			[24.7, .19],
			[23.72, -.22],
			[22.74, -.64],
			[21.84, -1.21],
			[21.03, -1.89],
			[20.65, -2.81],
			[21.15, -3.74],
			[22.02, -4.24],
			[22.97, -3.76],
			[23.86, -3.18],
			[24.7, -2.53],
			[25.59, -1.94],
			[26.51, -1.4],
			[27.36, -.77],
			[28.25, -.18]
		]),
		upperPivot: [.283, .014],
		upperClose: 0,
		upperOpen: .244,
		photoClose: 0
	},
	
};

// ====================================================================================================
// 5. Preparing the mesh
// Run once after loading: cut the lips apart and add the jaw, gill-cover and fin-base data the shader needs.
// ====================================================================================================
function lineXofX(line, x) {
	if (x <= line[0][0]) return line[0][1];
	for (let i = 0; i + 1 < line.length; i++) {
		const [x0, y0] = line[i];
		const [x1, y1] = line[i + 1];
		if (x <= x1) return y0 + (y1 - y0) * (x - x0) / Math.max(x1 - x0, 1e-9);
	}
	return line[line.length - 1][1];
}
function mouthCutX(m) {
	const ux = m.upper.map((p) => p[0]);
	return [Math.min(m.jawEdge[0][0], ...ux), Math.max(m.lowerLip[m.lowerLip.length - 1][0] + .002, ...ux)];
}
function polyInside(poly, x, y) {
	let inside = false;
	let d = Infinity;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [xi, yi] = poly[i];
		const [xj, yj] = poly[j];
		if (yi > y !== yj > y && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
		const ex = xj - xi;
		const ey = yj - yi;
		const t = THREE.MathUtils.clamp(((x - xi) * ex + (y - yi) * ey) / Math.max(ex * ex + ey * ey, 1e-12), 0, 1);
		d = Math.min(d, Math.hypot(x - xi - ex * t, y - yi - ey * t));
	}
	return inside ? d : -d;
}
function flattenAhead(geo, m, length) {
	const pos = geo.getAttribute("position");
	const fin = geo.getAttribute("_fin");
	if (m.close > 0 || !pos || !fin) return;
	const front = upperFront(m);
	const peak = m.lowerLip.reduce((a, b) => b[1] > a[1] ? b : a)[0];
	const reach = .015 * length;
	const underUpper = (x, y) => m.upper.some((a, i) => {
		const b = m.upper[(i + m.upper.length - 1) % m.upper.length];
		if (a[0] > x === b[0] > x) return false;
		const yc = a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]);
		return yc > y && yc < y + reach;
	});
	for (let i = 0; i < pos.count; i++) {
		if (partOf(fin, i) !== 0) continue;
		const x = pos.getX(i);
		const y = pos.getY(i);
		const yl = lineXofX(m.lowerLip, x);
		if (y <= yl || polyInside(m.upper, x, y) > 0) continue;
		if (x <= front && (x <= peak || !underUpper(x, y))) continue;
		pos.setY(i, yl - 6e-4 + .03 * (y - yl));
	}
	pos.needsUpdate = true;
}
function lipCut(m, x) {
	const end = m.lowerLip[m.lowerLip.length - 1][0];
	return lineXofX(m.lowerLip, x) + (m.close > 0 && x > end ? .004 : 0);
}
function upperFront(m) {
	return Math.max(...m.upper.map((p) => p[0]));
}
function splitAtLip(geo, m) {
	const index = geo.getIndex();
	const pos = geo.getAttribute("position");
	const fin = geo.getAttribute("_fin");
	if (!index || !pos || !fin) return;
	const names = Object.keys(geo.attributes);
	const attrs = names.map((n) => geo.getAttribute(n));
	const offsets = [];
	let stride = 0;
	for (const a of attrs) {
		offsets.push(stride);
		stride += a.itemSize;
	}
	const iPos = offsets[names.indexOf("position")];
	const vert = (i) => {
		const v = [];
		attrs.forEach((a) => {
			for (let k = 0; k < a.itemSize; k++) v.push(comp(a, i, k));
		});
		return v;
	};
	const corner = Math.min(m.lowerLip[0][0], m.joint[0] - .008);
	const front = Math.max(...m.under.map((p) => p[0])) + .015;
	const f = (v) => v[iPos + 1] - lipCut(m, v[iPos]);
	const added = [];
	const sides = [];
	const keys = new Map();
	const addVert = (v, side) => {
		const key = `${side},${v[iPos].toFixed(6)},${v[iPos + 1].toFixed(6)},${v[iPos + 2].toFixed(6)}`;
		const found = keys.get(key);
		if (found !== void 0) return found;
		const id = pos.count + added.length;
		added.push(v.slice());
		sides.push(side);
		keys.set(key, id);
		return id;
	};
	const keep = [];
	const tris = [];
	for (let t = 0; t < index.count; t += 3) {
		const ids = [
			index.getX(t),
			index.getX(t + 1),
			index.getX(t + 2)
		];
		const tri = ids.map(vert);
		const xs = tri.map((v) => v[iPos]);
		const fs = tri.map(f);
		if (ids.some((i) => partOf(fin, i) !== 0) || Math.max(...xs) < corner || Math.min(...xs) > front || fs.every((x) => x >= 0) || fs.every((x) => x < 0)) {
			keep.push(...ids);
			continue;
		}
		for (const side of [1, -1]) {
			const poly = [];
			const own = [];
			for (let k = 0; k < 3; k++) {
				const a = tri[k];
				const b = tri[(k + 1) % 3];
				const fa = fs[k];
				const fb = fs[(k + 1) % 3];
				if (fa >= 0 === side > 0) {
					poly.push(a);
					own.push(true);
				}
				if (fa >= 0 !== fb >= 0) {
					const s = fa / (fa - fb);
					poly.push(a.map((x, j) => x + (b[j] - x) * s));
					own.push(false);
				}
			}
			if (poly.length < 3) continue;
			const vs = poly.map((v, k) => own[k] ? ids[tri.indexOf(v)] : addVert(v, side));
			for (let k = 1; k + 1 < vs.length; k++) tris.push(vs[0], vs[k], vs[k + 1]);
		}
	}
	if (!tris.length) return;
	const total = pos.count + added.length;
	attrs.forEach((a, n) => {
		const arr = new Float32Array(total * a.itemSize);
		for (let i = 0; i < pos.count; i++) for (let k = 0; k < a.itemSize; k++) arr[i * a.itemSize + k] = comp(a, i, k);
		added.forEach((v, j) => {
			for (let k = 0; k < a.itemSize; k++) arr[(pos.count + j) * a.itemSize + k] = v[offsets[n] + k];
		});
		geo.setAttribute(names[n], new THREE.BufferAttribute(arr, a.itemSize));
	});
	const idx = new Uint32Array(keep.length + tris.length);
	idx.set(keep);
	idx.set(tris, keep.length);
	geo.setIndex(new THREE.BufferAttribute(idx, 1));
	geo.computeBoundingSphere();
	const lipSide = new Int8Array(total);
	lipSide.set(sides, pos.count);
	geo.userData.lipSide = lipSide;
}
function roundUpperTip(geo, m, length) {
	const pos = geo.getAttribute("position");
	const fin = geo.getAttribute("_fin");
	if (!pos || !fin) return;
	const lipSide = geo.userData.lipSide;
	const r = .015 * length;
	const cx = upperFront(m) - r;
	const cy = lineXofX(m.lowerLip, cx) + r;
	for (let i = 0; i < pos.count; i++) {
		if (partOf(fin, i) !== 0) continue;
		const x = pos.getX(i);
		const y = pos.getY(i);
		if ((lipSide?.[i] || (y - lipCut(m, x) >= 0 ? 1 : -1)) < 0 || x <= cx || y >= cy) continue;
		const dx = x - cx;
		const dy = y - cy;
		const d = Math.hypot(dx, dy);
		if (d <= r) continue;
		pos.setXY(i, cx + dx * r / d, cy + dy * r / d);
	}
	pos.needsUpdate = true;
	geo.computeBoundingSphere();
}
function addJawWeights(geo, mouth) {
	const fin = geo.getAttribute("_fin");
	const pos = geo.getAttribute("position");
	if (!fin || !pos) return;
	const w = new Float32Array(pos.count * 2);
	if (mouth) {
		const front = Math.max(...mouth.under.map((p) => p[0]));
		const fall = Math.min(.008, .5 * (front - mouth.joint[0]));
		for (let i = 0; i < pos.count; i++) {
			if (partOf(fin, i) !== 0) continue;
			const x = pos.getX(i);
			const y = pos.getY(i);
			if (x > front + .015) continue;
			const yLip = lipCut(mouth, x);
			const side = geo.userData.lipSide?.[i] ?? 0;
			if (side > 0) continue;
			let k;
			if (side < 0 || y <= yLip) {
				k = 1 - THREE.MathUtils.smoothstep(lineXofX(mouth.under, x) - y, 0, fall);
				if (mouth.close === 0) {
					const span = front - mouth.joint[0];
					k = Math.max(k, THREE.MathUtils.smoothstep(x, front - .6 * span, front - .3 * span));
				}
			} else continue;
			w[i * 2] = k * THREE.MathUtils.smoothstep(x, mouth.joint[0] - fall, mouth.joint[0]);
		}
	}
	geo.setAttribute("jaw", new THREE.BufferAttribute(w, 2));
}
function addEyePivots(geo) {
	const fin = geo.getAttribute("_fin");
	const piv = geo.getAttribute("_piv");
	const pos = geo.getAttribute("position");
	if (!fin || !piv || !pos) return null;
	const eye = [];
	for (let i = 0; i < pos.count; i++) if (partOf(fin, i) === 6) eye.push(i);
	if (!eye.length || eye.some((i) => piv.getX(i) !== 0 || piv.getY(i) !== 0 || piv.getZ(i) !== 0)) return null;
	let out = null;
	for (const side of [1, -1]) {
		const vs = eye.filter((i) => Math.sign(pos.getZ(i)) === side);
		if (!vs.length) continue;
		const c = new THREE.Vector3();
		for (const i of vs) c.add(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)));
		c.divideScalar(vs.length);
		for (const i of vs) piv.setXYZ(i, c.x, -c.z, c.y);
		if (!out) {
			let r = 0;
			for (const i of vs) r = Math.max(r, Math.hypot(pos.getX(i) - c.x, pos.getY(i) - c.y));
			out = new THREE.Vector3(c.x, c.y, r);
		}
	}
	piv.needsUpdate = true;
	return out;
}
var comp = (a, i, k) => k === 0 ? a.getX(i) : k === 1 ? a.getY(i) : k === 2 ? a.getZ(i) : a.getW(i);
function cutPlate(geo, o) {
	const index = geo.getIndex();
	const pos = geo.getAttribute("position");
	const fin = geo.getAttribute("_fin");
	if (!index || !pos || !geo.getAttribute("normal") || !fin) return;
	const names = Object.keys(geo.attributes);
	const attrs = names.map((n) => geo.getAttribute(n));
	const offsets = [];
	let stride = 0;
	for (const a of attrs) {
		offsets.push(stride);
		stride += a.itemSize;
	}
	const at = (n) => offsets[names.indexOf(n)];
	const iPos = at("position");
	const iNor = at("normal");
	const iFin = at("_fin");
	const vert = (i) => {
		const v = [];
		attrs.forEach((a) => {
			for (let k = 0; k < a.itemSize; k++) v.push(comp(a, i, k));
		});
		return v;
	};
	const limits = o.limits.map((f) => (v) => f(v[iPos], v[iPos + 1]));
	const clip = (poly, f) => {
		const out = [];
		for (let k = 0; k < poly.length; k++) {
			const a = poly[k];
			const b = poly[(k + 1) % poly.length];
			const fa = f(a);
			const fb = f(b);
			if (fa >= 0) out.push(a);
			if (fa >= 0 !== fb >= 0) {
				const t = fa / (fa - fb);
				out.push(a.map((x, j) => x + (b[j] - x) * t));
			}
		}
		return out;
	};
	const mid = (a, b) => a.map((x, j) => (x + b[j]) / 2);
	const subdivide = (tri) => {
		const s = o.subdiv;
		if (!s) return [tri];
		const [x0, x1, y0, y1] = s.box;
		const xs = tri.map((v) => v[iPos]);
		const ys = tri.map((v) => v[iPos + 1]);
		if (Math.max(...xs) < x0 || Math.min(...xs) > x1 || Math.max(...ys) < y0 || Math.min(...ys) > y1) return [tri];
		let out = [tri];
		for (let k = 0; k < s.n; k++) out = out.flatMap(([a, b, c]) => {
			const ab = mid(a, b);
			const bc = mid(b, c);
			const ca = mid(c, a);
			return [
				[
					a,
					ab,
					ca
				],
				[
					ab,
					b,
					bc
				],
				[
					ca,
					bc,
					c
				],
				[
					ab,
					bc,
					ca
				]
			];
		});
		return out;
	};
	const lift = o.lift;
	const thick = o.thick;
	const added = [];
	const keys = new Map();
	const tris = [];
	const addVert = (v) => {
		const key = `${v[iPos].toFixed(6)},${v[iPos + 1].toFixed(6)},${v[iPos + 2].toFixed(6)}`;
		const found = keys.get(key);
		if (found !== void 0) return found;
		const id = pos.count + added.length;
		added.push(v);
		keys.set(key, id);
		return id;
	};
	for (let t = 0; t < index.count; t += 3) {
		const ids = [
			index.getX(t),
			index.getX(t + 1),
			index.getX(t + 2)
		];
		if (ids.some((i) => partOf(fin, i) !== 0)) continue;
		const tri = ids.map(vert);
		const nz = tri.reduce((s, v) => s + v[iNor + 2], 0) / 3;
		if (o.sidesOnly && Math.abs(nz) < .3) continue;
		for (let poly of subdivide(tri)) {
			for (const f of limits) poly = clip(poly, f);
			if (poly.length < 3) continue;
			const vs = poly.map((v) => {
				const w = v.slice();
				const n = new THREE.Vector3(w[iNor], w[iNor + 1], w[iNor + 2]).normalize();
				w[iPos] += n.x * lift;
				w[iPos + 1] += n.y * lift;
				w[iPos + 2] += n.z * lift;
				w[iNor] = n.x;
				w[iNor + 1] = n.y;
				w[iNor + 2] = n.z;
				w[iFin] = o.part;
				w[iFin + 1] = o.weight(w[iPos], w[iPos + 1]);
				w[iFin + 2] = 0;
				return addVert(w);
			});
			for (let k = 1; k + 1 < vs.length; k++) tris.push(vs[0], vs[k], vs[k + 1]);
		}
	}
	if (!tris.length) return;
	const edgeUse = new Map();
	const ek = (a, b) => a < b ? `${a}_${b}` : `${b}_${a}`;
	for (let t = 0; t < tris.length; t += 3) for (let k = 0; k < 3; k++) {
		const e = ek(tris[t + k], tris[t + (k + 1) % 3]);
		edgeUse.set(e, (edgeUse.get(e) ?? 0) + 1);
	}
	const vOf = (i) => added[i - pos.count];
	const center = [
		0,
		0,
		0
	];
	for (const v of added) for (let k = 0; k < 3; k++) center[k] += v[iPos + k] / added.length;
	const flapTris = tris.length;
	for (let t = 0; t < flapTris; t += 3) for (let k = 0; k < 3; k++) {
		const a = tris[t + k];
		const b = tris[t + (k + 1) % 3];
		if (edgeUse.get(ek(a, b)) !== 1) continue;
		if (!o.rim(vOf(a)[iPos], vOf(a)[iPos + 1]) || !o.rim(vOf(b)[iPos], vOf(b)[iPos + 1])) continue;
		const rim = (i, depth) => {
			const w = vOf(i).slice();
			const n = new THREE.Vector3(w[iNor], w[iNor + 1], w[iNor + 2]);
			w[iPos] -= n.x * depth;
			w[iPos + 1] -= n.y * depth;
			w[iPos + 2] -= n.z * depth;
			const o = new THREE.Vector3(w[iPos] - center[0], w[iPos + 1] - center[1], 0).normalize();
			w[iNor] = o.x;
			w[iNor + 1] = o.y;
			w[iNor + 2] = 0;
			w[iFin + 2] = 1;
			return pos.count + added.push(w) - 1;
		};
		const [oa, ob, ia, ib] = [
			rim(a, 0),
			rim(b, 0),
			rim(a, thick),
			rim(b, thick)
		];
		tris.push(oa, ob, ib, oa, ib, ia);
	}
	const total = pos.count + added.length;
	attrs.forEach((a, n) => {
		const arr = new Float32Array(total * a.itemSize);
		for (let i = 0; i < pos.count; i++) for (let k = 0; k < a.itemSize; k++) arr[i * a.itemSize + k] = comp(a, i, k);
		added.forEach((v, j) => {
			for (let k = 0; k < a.itemSize; k++) arr[(pos.count + j) * a.itemSize + k] = v[offsets[n] + k];
		});
		geo.setAttribute(names[n], new THREE.BufferAttribute(arr, a.itemSize));
	});
	const idx = new Uint32Array(index.count + tris.length);
	for (let i = 0; i < index.count; i++) idx[i] = index.getX(i);
	idx.set(tris, index.count);
	geo.setIndex(new THREE.BufferAttribute(idx, 1));
	geo.computeBoundingSphere();
}
function addGillCover(geo, g, length) {
	const edgeX = (y) => lineX(g.edge, y);
	const hingeX = (y) => lineX(g.hinge, y);
	cutPlate(geo, {
		limits: [
			(x, y) => x - edgeX(y),
			(x, y) => hingeX(y) - x,
			(_x, y) => g.top - y,
			(_x, y) => y - g.bottom
		],
		part: 7,
		lift: .002 * length,
		thick: .004 * length,
		sidesOnly: true,
		weight: (x, y) => Math.max(0, Math.min(hingeX(y), g.pivotMax) - x) * THREE.MathUtils.smoothstep(g.top - y, 0, .02 * length),
		rim: (x, y) => Math.min(hingeX(y), g.pivotMax) - x > .006 * length && g.top - y > .004 * length,
		subdiv: {
			box: [
				Math.min(...g.edge.map((p) => p[1])),
				Math.max(...g.hinge.map((p) => p[1])),
				g.bottom,
				g.top
			],
			n: 2
		}
	});
}
function addJawPlate(geo, m, length) {
	const lip = m.lowerLip;
	const front = Math.max(...m.under.map((p) => p[0]));
	const x0 = m.lowerLip[0][0];
	const raise = (x) => .003 * (1 - THREE.MathUtils.smoothstep(x, x0, x0 + .025));
	cutPlate(geo, {
		limits: [
			(x, y) => lineXofX(lip, x) + raise(x) - y,
			(x, y) => y - lineXofX(m.under, x),
			(x) => x - m.joint[0],
			(x) => front - x
		],
		part: 8,
		lift: .0015 * length,
		thick: .003 * length,
		sidesOnly: false,
		weight: () => 1,
		rim: (x, y) => lineXofX(lip, x) + raise(x) - y < .0015 && x > m.joint[0] + .004
	});
}
function addUpperJawPlate(geo, m, length) {
	cutPlate(geo, {
		limits: m.close > 0 ? [(x, y) => polyInside(m.upper, x, y)] : [(x, y) => polyInside(m.upper, x, y), (x, y) => y - lipCut(m, x)],
		part: 9,
		lift: (m.close > 0 ? .0025 : .001) * length,
		thick: (m.close > 0 ? .003 : .0012) * length,
		sidesOnly: false,
		weight: () => 1,
		rim: (x, y) => Math.hypot(x - m.upperPivot[0], y - m.upperPivot[1]) > .004,
		subdiv: {
			box: [
				Math.min(...m.upper.map((p) => p[0])),
				Math.max(...m.upper.map((p) => p[0])),
				Math.min(...m.upper.map((p) => p[1])),
				Math.max(...m.upper.map((p) => p[1]))
			],
			n: m.close > 0 ? 3 : 2
		}
	});
}
var partOf = (fin, i) => Math.round(fin.getX(i));
function padAttr(at, n) {
	const out = new Float32Array(at.count * n);
	for (let i = 0; i < at.count; i++) for (let c = 0; c < Math.min(n, at.itemSize); c++) out[i * n + c] = at.getComponent(i, c);
	return new THREE.BufferAttribute(out, n);
}
function fixFinEdges(geo, texHeight) {
	const fin = geo.getAttribute("_fin");
	const uv = geo.getAttribute("uv");
	if (!fin || !uv) return;
	let bodyV = 0;
	for (let i = 0; i < uv.count; i++) if (partOf(fin, i) === 0) bodyV = Math.max(bodyV, uv.getY(i));
	const minV = bodyV + 4 / texHeight;
	const maxV = bodyV - 1 / texHeight;
	for (let i = 0; i < uv.count; i++) {
		const p = partOf(fin, i);
		if (p !== 0 && p !== 6 && p !== 7 && uv.getY(i) < minV) uv.setY(i, minV);
		if (p === 0 && uv.getY(i) > maxV) uv.setY(i, maxV);
	}
	uv.needsUpdate = true;
}
function finLayout(geo) {
	const fin = geo.getAttribute("_fin");
	const pos = geo.getAttribute("position");
	const index = geo.getIndex();
	if (!fin || !pos || !index) return null;
	let x0 = Infinity;
	let x1 = -Infinity;
	for (let i = 0; i < pos.count; i++) {
		if (partOf(fin, i) !== 0) continue;
		x0 = Math.min(x0, pos.getX(i));
		x1 = Math.max(x1, pos.getX(i));
	}
	const N = 100;
	const top = new Float32Array(N).fill(-Infinity);
	const bottom = new Float32Array(N).fill(Infinity);
	const bin = (x) => THREE.MathUtils.clamp(Math.floor((x - x0) / (x1 - x0) * N), 0, 99);
	for (let i = 0; i < pos.count; i++) {
		if (partOf(fin, i) !== 0) continue;
		const b = bin(pos.getX(i));
		top[b] = Math.max(top[b], pos.getY(i));
		bottom[b] = Math.min(bottom[b], pos.getY(i));
	}
	for (const arr of [top, bottom]) {
		const filled = [...arr.keys()].filter((k) => Number.isFinite(arr[k]));
		if (!filled.length) continue;
		for (let k = 0; k < N; k++) {
			if (Number.isFinite(arr[k])) continue;
			const a = filled.filter((j) => j < k).pop();
			const b = filled.find((j) => j > k);
			arr[k] = a === void 0 ? arr[b] : b === void 0 ? arr[a] : arr[a] + (arr[b] - arr[a]) * (k - a) / (b - a);
		}
	}
	const bodyAt = (x, upper) => {
		const b = bin(x);
		let y = upper ? Infinity : -Infinity;
		for (let k = Math.max(0, b - 1); k <= Math.min(99, b + 1); k++) {
			if (upper && Number.isFinite(top[k])) y = Math.min(y, top[k]);
			if (!upper && Number.isFinite(bottom[k])) y = Math.max(y, bottom[k]);
		}
		return y;
	};
	let bodyTop = -Infinity;
	let bodyBottom = Infinity;
	for (let k = 0; k < N; k++) {
		if (Number.isFinite(top[k])) bodyTop = Math.max(bodyTop, top[k]);
		if (Number.isFinite(bottom[k])) bodyBottom = Math.min(bodyBottom, bottom[k]);
	}
	const bodyMid = (bodyTop + bodyBottom) / 2;
	const parent = new Int32Array(pos.count).map((_, i) => i);
	const root = (i) => parent[i] === i ? i : parent[i] = root(parent[i]);
	for (let t = 0; t < index.count; t += 3) {
		const a = index.getX(t);
		if (partOf(fin, a) === 0) continue;
		parent[root(index.getX(t + 1))] = root(a);
		parent[root(index.getX(t + 2))] = root(a);
	}
	const plates = new Map();
	for (let i = 0; i < pos.count; i++) {
		const p = partOf(fin, i);
		if (p !== 1 && p !== 2) continue;
		const r = root(i);
		if (!plates.has(r)) plates.set(r, []);
		plates.get(r).push(i);
	}
	const outline = (upper) => [...upper ? top : bottom].map((y, k) => [x0 + (k + .5) / N * (x1 - x0), y]).filter(([, y]) => Number.isFinite(y));
	return {
		x0,
		x1,
		bodyAt,
		bodyMid,
		outline,
		plates: [...plates.values()]
	};
}
var GAMING = new Set(["gamingchinanago"]);
var NO_MOUTH = new Set([
	"tatsunootoshigo",
	"hakofugu",
	"pandacory",
	"sterbai",
	"fueyakko",
	"otocinclus",
	"kamatsuka",
	"shimadojou",
	"tsunodashi",
	"bristlenose",
	"sayori",
	"akaei"
]);
var FIN_NEAREST = new Set([
	"discus_blue",
	"discus_red",
	"discus_turq",
	"plush_turq",
	"plush_blue",
	"discus_pigeon",
	"angelfish",
	"tsubameuo",
	"fueyakko",
	"tatejima",
	"kiirohagi",
	"togecho",
	"tsunodashi"
]);
function tailOnlyFlutter(geo) {
	const fin = geo.getAttribute("_fin");
	const fl = geo.getAttribute("flutter");
	if (!fin || !fl) return;
	for (let i = 0; i < fl.count; i++) if (partOf(fin, i) !== 3) fl.setX(i, 0);
	fl.needsUpdate = true;
}
function addFlutterWeights(geo, nearest = false) {
	const fin = geo.getAttribute("_fin");
	const pos = geo.getAttribute("position");
	if (!fin || !pos) return;
	const own = geo.getAttribute("_flutter");
	if (own) {
		const hh = new Float32Array(pos.count);
		for (let i = 0; i < pos.count; i++) if (partOf(fin, i) !== 0) hh[i] = own.getX(i) * .01 + 1e-4;
		geo.setAttribute("flutter", own);
		geo.setAttribute("finH", new THREE.BufferAttribute(hh, 1));
		return;
	}
	const w = new Float32Array(pos.count * 3);
	const h = new Float32Array(pos.count);
	for (let i = 0; i < pos.count; i++) if (partOf(fin, i) === 4) w[i * 3] = fin.getY(i);
	const layout = finLayout(geo);
	if (layout) {
		const { x0, bodyAt, bodyMid, plates } = layout;
		const lines = nearest ? {
			up: layout.outline(true),
			down: layout.outline(false)
		} : null;
		const cx = plates.map((vs) => vs.reduce((s, i) => s + pos.getX(i), 0) / vs.length);
		const rank = cx.map((x) => cx.filter((o) => o > x).length);
		plates.forEach((vs, n) => {
			let ymin = Infinity;
			let ymax = -Infinity;
			let xmin = Infinity;
			let xmax = -Infinity;
			for (const i of vs) {
				ymin = Math.min(ymin, pos.getY(i));
				ymax = Math.max(ymax, pos.getY(i));
				xmin = Math.min(xmin, pos.getX(i));
				xmax = Math.max(xmax, pos.getX(i));
			}
			let upper = ymin > bodyMid;
			let lower = ymax < bodyMid;
			if (!upper && !lower && (xmin + xmax) / 2 > x0 + .15 * (layout.x1 - x0)) {
				upper = vs.reduce((s, i) => s + pos.getY(i), 0) / vs.length > bodyMid;
				lower = !upper;
			}
			const d = vs.map((i) => {
				const x = pos.getX(i);
				const y = pos.getY(i);
				const v = upper ? y - bodyAt(x, true) : lower ? bodyAt(x, false) - y : x0 - x;
				if (lines && (upper || lower) && !(Number.isFinite(v) && v <= 0)) {
					let best = Infinity;
					for (const [px, py] of upper ? lines.up : lines.down) best = Math.min(best, (x - px) ** 2 + (y - py) ** 2);
					return Number.isFinite(best) ? Math.sqrt(best) : 0;
				}
				return Number.isFinite(v) ? Math.max(0, v) : 0;
			});
			const far = Math.max(...d);
			if (far <= 0) return;
			if (vs.some((i) => fin.getY(i) < -.5)) return;
			const id = upper || lower ? (rank[n] + 1) * .618034 % 1 : -1;
			vs.forEach((i, k) => {
				w[i * 3] = d[k] / far;
				w[i * 3 + 1] = xmax > xmin ? (xmax - pos.getX(i)) / (xmax - xmin) : 0;
				w[i * 3 + 2] = id;
				if (upper || lower) h[i] = upper ? d[k] : -d[k];
			});
		});
	}
	geo.setAttribute("flutter", new THREE.BufferAttribute(w, 3));
	geo.setAttribute("finH", new THREE.BufferAttribute(h, 1));
}
function reshapeEnd(geo, dir, R, grow, want) {
	const pos = geo.getAttribute("position");
	const nor = geo.getAttribute("normal");
	const fin = geo.getAttribute("_fin");
	if (!pos || !nor || !fin) return;
	let tip = -Infinity;
	for (let i = 0; i < pos.count; i++) if (partOf(fin, i) === 0) tip = Math.max(tip, dir * pos.getX(i));
	const dxOf = (i) => tip - dir * pos.getX(i);
	const key = (dx) => Math.round(dx / R * 2e3);
	const rings = new Map();
	for (let i = 0; i < pos.count; i++) {
		if (partOf(fin, i) !== 0) continue;
		const dx = dxOf(i);
		if (dx > 2 * R) continue;
		const k = key(dx);
		rings.set(k, Math.max(rings.get(k) ?? 0, Math.abs(pos.getZ(i))));
	}
	const ks = [...rings.keys()].sort((a, b) => a - b);
	const kR = key(R);
	const a = ks.filter((k) => k <= kR).pop();
	const b = ks.find((k) => k >= kR);
	if (a === void 0 || b === void 0) return;
	const wR = a === b ? rings.get(a) : rings.get(a) + (rings.get(b) - rings.get(a)) * (kR - a) / (b - a);
	if (wR <= 0) return;
	for (let i = 0; i < pos.count; i++) {
		if (partOf(fin, i) !== 0) continue;
		const dx = dxOf(i);
		if (dx >= R) continue;
		const h = rings.get(key(dx)) ?? 0;
		if (h <= 0) continue;
		const s = grow ? Math.max(1, want(dx, wR) / h) : Math.min(1, want(dx, wR) / h);
		if (s === 1) continue;
		pos.setZ(i, pos.getZ(i) * s);
		const n = new THREE.Vector3(nor.getX(i), nor.getY(i), nor.getZ(i) / s).normalize();
		nor.setXYZ(i, n.x, n.y, n.z);
	}
	pos.needsUpdate = true;
	nor.needsUpdate = true;
}
function roundSnout(geo, length) {
	const R = .04 * length;
	reshapeEnd(geo, 1, R, true, (dx, wR) => wR * Math.sqrt(dx / R));
}
function thinTailEnd(geo, length) {
	const R = .09 * length;
	reshapeEnd(geo, -1, R, false, (dx, wR) => wR * (.1 + .9 * THREE.MathUtils.smoothstep(dx, 0, R)));
}
function reachTailIntoBody(geo, length) {
	const layout = finLayout(geo);
	const pos = geo.getAttribute("position");
	if (!layout || !pos) return;
	const want = layout.x0 + .01 * length;
	for (const vs of layout.plates) {
		let xmin = Infinity;
		let xmax = -Infinity;
		for (const i of vs) {
			xmin = Math.min(xmin, pos.getX(i));
			xmax = Math.max(xmax, pos.getX(i));
		}
		if (xmin >= layout.x0 - .01 * length || xmax >= want) continue;
		for (const i of vs) if (pos.getX(i) > xmax - .002 * length) pos.setX(i, pos.getX(i) + want - xmax);
		pos.needsUpdate = true;
	}
}
function morph(src, w, h, r, grow) {
	const tmp = new Uint8Array(w * h);
	const out = new Uint8Array(w * h);
	const want = grow ? 1 : 0;
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
		let v = !grow && (x < r || x >= w - r) ? 0 : 1 - want;
		for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r) && v !== want; k++) if (src[y * w + k] === want) v = want;
		tmp[y * w + x] = v;
	}
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
		let v = !grow && (y < r || y >= h - r) ? 0 : 1 - want;
		for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r) && v !== want; k++) if (tmp[k * w + x] === want) v = want;
		out[y * w + x] = v;
	}
	return out;
}
function fillTailPlate(px, W, box, inv, cu, layout, length, taper = 0, tailJoin = false, finSmooth = false) {
	const { u0, u1, v0, v1 } = box;
	if (finSmooth && tailJoin) return;
	const w = u1 - u0 + 1;
	const h = v1 - v0 + 1;
	if (w < 4 || h < 4) return;
	const at = (x, y) => ((v0 + y) * W + u0 + x) * 4;
	const solid = new Uint8Array(w * h);
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) solid[y * w + x] = px[at(x, y) + 3] >= 128 ? 1 : 0;
	const perM = Math.hypot(cu.x, cu.y);
	const r = THREE.MathUtils.clamp(Math.round(.004 * length * perM), 2, 6);
	const closed = morph(morph(solid, w, h, r, true), w, h, r, false);
	const outside = new Uint8Array(w * h);
	const stack = [];
	const push = (i) => {
		if (!outside[i] && !closed[i] && !solid[i]) {
			outside[i] = 1;
			stack.push(i);
		}
	};
	for (let x = 0; x < w; x++) {
		push(x);
		push((h - 1) * w + x);
	}
	for (let y = 0; y < h; y++) {
		push(y * w);
		push(y * w + w - 1);
	}
	while (stack.length) {
		const i = stack.pop();
		const x = i % w;
		const y = (i - x) / w;
		if (x > 0) push(i - 1);
		if (x < w - 1) push(i + 1);
		if (y > 0) push(i - w);
		if (y < h - 1) push(i + w);
	}
	const S = new Float64Array((w + 1) * (h + 1) * 4);
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
		const o = ((y + 1) * (w + 1) + x + 1) * 4;
		const a = ((y + 1) * (w + 1) + x) * 4;
		const b = (y * (w + 1) + x + 1) * 4;
		const c = (y * (w + 1) + x) * 4;
		const k = at(x, y);
		const s = solid[y * w + x];
		for (let ch = 0; ch < 4; ch++) S[o + ch] = (ch < 3 ? px[k + ch] * s : s) + S[a + ch] + S[b + ch] - S[c + ch];
	}
	const boxSum = (x, y, R, ch) => {
		const xa = Math.max(0, x - R), xb = Math.min(w, x + R + 1), ya = Math.max(0, y - R), yb = Math.min(h, y + R + 1);
		const I = (xx, yy) => S[(yy * (w + 1) + xx) * 4 + ch];
		return I(xb, yb) - I(xa, yb) - I(xb, ya) + I(xa, ya);
	};
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
		const i = y * w + x;
		if (solid[i] || !closed[i] && outside[i]) continue;
		let R = r + 2;
		let n = boxSum(x, y, R, 3);
		while (n < 1 && R < 64) n = boxSum(x, y, R *= 2, 3);
		if (n < 1) continue;
		const k = at(x, y);
		for (let ch = 0; ch < 3; ch++) px[k + ch] = boxSum(x, y, R, ch) / n * .88;
		px[k + 3] = 255;
		solid[i] = 1;
	}
	if (tailJoin) return;
	const { x0, bodyAt } = layout;
	const xIn = x0 + .01 * length;
	const yTop = bodyAt(xIn, true);
	const yBot = bodyAt(xIn, false);
	if (!Number.isFinite(yTop) || !Number.isFinite(yBot)) return;
	const margin = .015 * length;
	const p = new THREE.Vector3();
	const dir = cu.x > 0 ? 1 : -1;
	for (let y = 0; y < h; y++) {
		p.set(u0 + w / 2, v0 + y, 1).applyMatrix3(inv);
		const yr = p.y;
		if (yr > yTop + margin || yr < yBot - margin) continue;
		const offBody = yr > yTop || yr < yBot;
		const xEnd = offBody ? x0 : xIn;
		const maxGap = (offBody ? .012 : .03) * length;
		let last = -1;
		let lastX = -Infinity;
		for (let n = 0; n < w; n++) {
			const x = dir > 0 ? n : w - 1 - n;
			p.set(u0 + x, v0 + y, 1).applyMatrix3(inv);
			if (p.x > xEnd) break;
			if (solid[y * w + x]) {
				const xb = x - 3 * dir;
				last = xb >= 0 && xb < w && solid[y * w + xb] ? xb : x;
				lastX = p.x;
				continue;
			}
			if (last < 0 || p.x < x0 - .03 * length || xEnd - lastX > maxGap) continue;
			const k = at(x, y);
			const kf = at(last, y);
			px[k] = px[kf];
			px[k + 1] = px[kf + 1];
			px[k + 2] = px[kf + 2];
			px[k + 3] = 255;
			solid[y * w + x] = 1;
		}
	}
	const inset = .004 * length;
	const ys = new Float64Array(h);
	for (let x = 0; x < w; x++) {
		p.set(u0 + x, v0 + h / 2, 1).applyMatrix3(inv);
		const xc = p.x;
		if (xc < x0) continue;
		for (let y = 0; y < h; y++) ys[y] = p.set(u0 + x, v0 + y, 1).applyMatrix3(inv).y;
		for (const up of [true, false]) {
			const surf = bodyAt(xc, up);
			if (!Number.isFinite(surf)) continue;
			let best = -1;
			for (let y = 0; y < h; y++) {
				if (!solid[y * w + x] || (up ? ys[y] <= surf : ys[y] >= surf)) continue;
				if (best < 0 || (up ? ys[y] < ys[best] : ys[y] > ys[best])) best = y;
			}
			if (best < 0 || Math.abs(ys[best] - surf) > .015 * length) continue;
			const away = up === ys[Math.min(h - 1, best + 1)] > ys[best] ? 1 : -1;
			const yf = THREE.MathUtils.clamp(best + 3 * away, 0, h - 1);
			const kf = at(x, solid[yf * w + x] ? yf : best);
			const lim = up ? surf - inset : surf + inset;
			for (let y = 0; y < h; y++) {
				if (solid[y * w + x]) continue;
				const yy = ys[y];
				if (up ? yy >= ys[best] || yy < lim : yy <= ys[best] || yy > lim) continue;
				const k = at(x, y);
				px[k] = px[kf];
				px[k + 1] = px[kf + 1];
				px[k + 2] = px[kf + 2];
				px[k + 3] = 255;
			}
		}
	}
	if (taper > 0) {
		const yT = bodyAt(x0 + .005 * length, true);
		const yB = bodyAt(x0 + .005 * length, false);
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
			const k = at(x, y);
			if (px[k + 3] === 0) continue;
			p.set(u0 + x, v0 + y, 1).applyMatrix3(inv);
			const room = taper * Math.max(0, x0 - p.x);
			if (p.y - yT > room || yB - p.y > room) px[k + 3] = 0;
		}
	}
}
function fillFinBases(geo, map, length, minV, tailTaper = 0, tailJoin = false, finSmooth = false) {
	const fin = geo.getAttribute("_fin");
	const uv = geo.getAttribute("uv");
	const pos = geo.getAttribute("position");
	const index = geo.getIndex();
	const img = map.image;
	if (!fin || !uv || !pos || !index || !img?.width) return map;
	const W = img.width;
	const H = img.height;
	const canvas = document.createElement("canvas");
	canvas.width = W;
	canvas.height = H;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) return map;
	ctx.drawImage(img, 0, 0);
	const data = ctx.getImageData(0, 0, W, H);
	const px = data.data;
	const layout = finLayout(geo);
	if (!layout) return map;
	const { x0, x1, bodyAt, bodyMid, plates } = layout;
	const inset = .006 * length;
	const maxGap = .01 * length;
	for (const vs of plates) {
		let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0, su = 0, sxu = 0, syu = 0, sv = 0, sxv = 0, syv = 0;
		let xmin = Infinity, ymin = Infinity, ymax = -Infinity, umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity;
		for (const i of vs) {
			const x = pos.getX(i), y = pos.getY(i), u = uv.getX(i) * W, v = uv.getY(i) * H;
			sx += x;
			sy += y;
			sxx += x * x;
			sxy += x * y;
			syy += y * y;
			su += u;
			sxu += x * u;
			syu += y * u;
			sv += v;
			sxv += x * v;
			syv += y * v;
			xmin = Math.min(xmin, x);
			ymin = Math.min(ymin, y);
			ymax = Math.max(ymax, y);
			umin = Math.min(umin, u);
			umax = Math.max(umax, u);
			vmin = Math.min(vmin, v);
			vmax = Math.max(vmax, v);
		}
		const m = new THREE.Matrix3().set(sxx, sxy, sx, sxy, syy, sy, sx, sy, vs.length);
		if (Math.abs(m.determinant()) < 1e-12) continue;
		m.invert();
		const cu = new THREE.Vector3(sxu, syu, su).applyMatrix3(m);
		const cv = new THREE.Vector3(sxv, syv, sv).applyMatrix3(m);
		const inv = new THREE.Matrix3().set(cu.x, cu.y, cu.z, cv.x, cv.y, cv.z, 0, 0, 1);
		if (Math.abs(inv.determinant()) < 1e-12) continue;
		inv.invert();
		const p = new THREE.Vector3();
		const v0 = Math.max(Math.ceil(vmin), Math.ceil(minV * H));
		const v1 = Math.min(Math.floor(vmax), H - 1);
		if (xmin < x0 - .01 * length) {
			fillTailPlate(px, W, {
				u0: Math.max(0, Math.ceil(umin)),
				u1: Math.min(W - 1, Math.floor(umax)),
				v0,
				v1
			}, inv, cu, layout, length, tailTaper, tailJoin, finSmooth);
			continue;
		}
		const upper = ymin > bodyMid;
		if (!upper && ymax > bodyMid) continue;
		for (let u = Math.max(0, Math.ceil(umin)); u <= Math.min(W - 1, Math.floor(umax)); u++) {
			let vo = -1;
			if (upper) {
				for (let v = v1; v >= v0 && vo < 0; v--) if (px[(v * W + u) * 4 + 3] >= 128) vo = v;
			} else for (let v = v0; v <= v1 && vo < 0; v++) if (px[(v * W + u) * 4 + 3] >= 128) vo = v;
			if (vo < 0) continue;
			p.set(u, vo, 1).applyMatrix3(inv);
			if (p.x < x0 || p.x > x1) continue;
			const yIn = upper ? bodyAt(p.x, true) - inset : bodyAt(p.x, false) + inset;
			if (!Number.isFinite(yIn)) continue;
			if ((upper ? p.y - yIn : yIn - p.y) > inset + maxGap) continue;
			const vIn = Math.round(cv.x * p.x + cv.y * yIn + cv.z);
			const c = (THREE.MathUtils.clamp(upper ? vo - 3 : vo + 3, v0, v1) * W + u) * 4;
			const r = px[c];
			const g = px[c + 1];
			const b = px[c + 2];
			const a0 = upper ? vo + 1 : Math.max(vIn, v0);
			const a1 = upper ? Math.min(vIn, v1) : vo - 1;
			for (let v = a0; v <= a1; v++) {
				const k = (v * W + u) * 4;
				px[k] = r;
				px[k + 1] = g;
				px[k + 2] = b;
				px[k + 3] = 255;
			}
		}
	}
	ctx.putImageData(data, 0, 0);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = map.colorSpace;
	tex.flipY = map.flipY;
	tex.wrapS = map.wrapS;
	tex.wrapT = map.wrapT;
	tex.anisotropy = map.anisotropy;
	map.dispose();
	return tex;
}

// ====================================================================================================
// 6. Loading and building
// loadPhotoFish reads the glb files; buildPhotoFish makes one fish mesh (with a light version for distance).
// ====================================================================================================
async function loadPhotoFish(base = `/fish/`, pick = {}) {
	const loader = new GLTFLoader();
	const want = Object.entries(FILES).filter(([id]) => (!pick.only || pick.only.includes(id)) && !pick.skip?.includes(id));
	const lo = pick.lo === false ? null : "_lo";
	await Promise.all(want.map(async ([id, file]) => {
		await loadOne(loader, base, id, file, lo);
		if (pick.fixed !== false) await loadOne(loader, base, id, file, FIXED_SUFFIX, id + FIXED_SUFFIX + "_fixed", true, true);
	}));
}
var urlOf = (base, name) => typeof base === "string" ? base + name : base(name);
var FISH_V2_REBUILT = new Set(["aji", "katakuchi"]);
[...FISH_V2_REBUILT];
var FISH_V2_DRAFT = new Set([]);
function photoFishFiles() {
	return { ...FILES };
}
var FIXED_SUFFIX = "_lo3";
var OWN_FIXED_TEXTURE = new Set(["seabass"]);
async function loadOne(loader, base, id, file, loSuffix = "_lo", key = id, needLo = false, fixed = false) {
	try {
		const hi0 = fixed ? null : first(await loader.loadAsync(urlOf(base, `${file}.glb`)));
		if (!fixed && !hi0) return;
		const lo0 = loSuffix === null ? null : await loader.loadAsync(urlOf(base, `${file}${loSuffix}.glb`)).then(first, () => null);
		if ((needLo || fixed) && !lo0) return;
		const hi = fixed ? lo0 : hi0;
		const lo = fixed ? null : lo0;
		const fileTris = {
			hi: triCount(hi.geometry),
			lo: lo ? triCount(lo.geometry) : 0
		};
		const swim = hi.userData.swim;
		if (GAMING.has(id)) swim.gaming = true;
		const tk = FISH_V2_REBUILT.has(file) && urlOf(base, `${file}.glb`).includes("/v2/") ? id + "@v2" : id;
		const shared = fixed && !OWN_FIXED_TEXTURE.has(tk) ? assets.get(id)?.map ?? null : null;
		const photo = shared ?? hi.material.map;
		if (!photo) return;
		const texHeight = photo.image?.height ?? 640;
		let bodyV = 0;
		const fin = hi.geometry.getAttribute("_fin");
		const uvs = hi.geometry.getAttribute("uv");
		if (fin && uvs) {
			for (let i = 0; i < uvs.count; i++) if (partOf(fin, i) === 0) bodyV = Math.max(bodyV, uvs.getY(i));
		}
		const crafted = !!swim.crafted;
		const map = shared ?? (crafted ? photo : fillFinBases(hi.geometry, photo, swim.length, bodyV + 4 / texHeight, TAIL_TAPER[tk] ?? 0, !!swim.tailJoin, !!swim.finSmooth));
		const mouth = fixed || NO_MOUTH.has(tk) ? null : swim.mouth ?? MOUTHS[tk] ?? null;
		for (const g of lo ? [hi.geometry, lo.geometry] : [hi.geometry]) {
			if (!crafted) {
				fixFinEdges(g, texHeight);
				if (!fixed || g !== hi.geometry) roundSnout(g, swim.length);
				thinTailEnd(g, swim.length);
				reachTailIntoBody(g, swim.length);
			}
			addFlutterWeights(g, FIN_NEAREST.has(tk));
		}
		if (fixed) tailOnlyFlutter(hi.geometry);
		const gill = fixed ? null : swim.gill ?? GILLS[tk] ?? null;
		if (gill && !crafted) {
			addGillCover(hi.geometry, gill, swim.length);
			if (lo) addGillCover(lo.geometry, gill, swim.length);
		}
		if (crafted) for (const g of lo ? [hi.geometry, lo.geometry] : [hi.geometry]) {
			const j = g.getAttribute("_jaw");
			if (j) g.setAttribute("jaw", j);
			else addJawWeights(g, null);
			const pu = g.getAttribute("_puv");
			if (pu) g.setAttribute("pectUV", pu.itemSize === 4 ? pu : padAttr(pu, 4));
		}
		if (mouth && !crafted) {
			if (mouth.close === 0) {
				if (!swim.snoutKeep) flattenAhead(hi.geometry, mouth, swim.length);
				if (lo && !swim.snoutKeep) flattenAhead(lo.geometry, mouth, swim.length);
				splitAtLip(hi.geometry, mouth);
				if (lo) splitAtLip(lo.geometry, mouth);
			}
			if (!swim.jawSingle) addJawPlate(hi.geometry, mouth, swim.length);
			if (mouth.close > 0) addUpperJawPlate(hi.geometry, mouth, swim.length);
			if (lo) {
				if (!swim.jawSingle) addJawPlate(lo.geometry, mouth, swim.length);
				if (mouth.close > 0) addUpperJawPlate(lo.geometry, mouth, swim.length);
			}
			if (swim.mouthTipKeep && mouth.close === 0) for (const g of lo ? [hi.geometry, lo.geometry] : [hi.geometry]) roundUpperTip(g, mouth, swim.length);
		}
		if (!crafted) {
			addJawWeights(hi.geometry, mouth);
			if (lo) addJawWeights(lo.geometry, mouth);
		}
		const still = fixed || STILL.has(tk);
		const eye = still ? null : addEyePivots(hi.geometry);
		if (eye && lo) addEyePivots(lo.geometry);
		map.anisotropy = 4;
		map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
		let photos = null;
		const hf = HEAD_FILES[tk];
		if (hf) {
			const tl = new THREE.TextureLoader();
			const load = async (f) => {
				const t = await tl.loadAsync(urlOf(base, f));
				t.colorSpace = THREE.SRGBColorSpace;
				t.flipY = false;
				t.anisotropy = 4;
				t.needsUpdate = true;
				return t;
			};
			photos = await Promise.all([load(`${hf.file}_head.webp`), load(`${hf.file}_cover.webp`)]).then(([head, cover]) => ({
				head,
				cover
			}), () => null);
		}
		if (swim.blindSide) {
			const blind = await new THREE.TextureLoader().loadAsync(urlOf(base, `${hf?.file ?? FILES[tk] ?? tk}_blind.webp`)).then((t) => {
				t.colorSpace = THREE.SRGBColorSpace;
				t.flipY = false;
				t.anisotropy = 4;
				t.needsUpdate = true;
				return t;
			}, () => void 0);
			if (blind) photos = {
				...photos ?? {
					head: blankTexture(),
					cover: blankTexture(),
					headless: true
				},
				blind
			};
		}
		const [x0, z0, k] = swim.photo ?? [
			HEAD_PHOTO.x0,
			HEAD_PHOTO.z0,
			HEAD_PHOTO.k
		];
		const headMap = {
			x0,
			z0,
			k,
			box: hf?.box ?? [
				0,
				0,
				1,
				1
			]
		};
		const sub = FIN_SUBDIV[tk] ?? 0;
		if (sub) for (const g of lo ? [hi.geometry, lo.geometry] : [hi.geometry]) subdivideFin(g, 1, sub);
		if (!crafted) for (const g of lo ? [hi.geometry, lo.geometry] : [hi.geometry]) {
			addPectUV(g);
			subdivideFin(g, 4, g === hi.geometry && !fixed ? 2 : 1);
			const pb = PECT_BASE[tk];
			if (pb) hugPectBase(g, pb, swim.length);
			addPectFlat(g);
		}
		const foldMax = FOLD_MAX[tk] ?? 1.1;
		assets.set(key, {
			hi: hi.geometry,
			lo: lo?.geometry ?? null,
			map,
			swim,
			gill,
			mouth,
			eye,
			photos,
			headMap,
			still,
			foldMax,
			fileTris,
			tailFlutter: fixed
		});
	} catch {}
}
function first(gltf) {
	let mesh = null;
	gltf.scene.traverse((o) => {
		if (!mesh && o.isMesh) mesh = o;
	});
	return mesh;
}
var triCount = (g) => g ? (g.index ? g.index.count : g.attributes.position.count) / 3 : 0;
function photoFishInfo(id) {
	const a = assets.get(id);
	if (!a) return null;
	const img = a.map.image;
	return {
		hi: triCount(a.hi),
		lo: triCount(a.lo),
		file: a.fileTris,
		texture: `${img?.width ?? "?"}×${img?.height ?? "?"}`,
		swim: a.swim
	};
}
new THREE.Matrix4();
new THREE.Matrix4();
function buildBatchedFish(key, a, length, batches) {
	const root = new THREE.Group();
	const anchor = new THREE.Object3D();
	const s = length / a.swim.length;
	anchor.scale.setScalar(s);
	anchor.rotation.y = -Math.PI / 2;
	anchor.position.z = s * (.47 * a.swim.length - a.swim.snout);
	root.add(anchor);
	const m = {
		anchor,
		swim: new THREE.Vector4(0, 1, 0, 0),
		neck: new THREE.Vector4(0, .23, .43, 0),
		flut: new THREE.Vector4(0, 0, 0, 0),
		head: 1,
		power: 0,
		shade: 0
	};
	const batch = batches.get(key, a);
	batch.add(m);
	const env = a.swim.env ?? [
		.02,
		-.08,
		.16
	];
	const tipEnv = env[0] + env[1] + env[2];
	return {
		root,
		shadows: [batch.shadow],
		dispose() {
			batch.remove(m);
		},
		detail(_on) {},
		shade(opacity) {
			m.shade = opacity;
		},
		swim(phase, amp, bend = 0) {
			m.swim.set(phase / (Math.PI * 2), amp / (a.swim.amp * tipEnv), THREE.MathUtils.clamp(bend, -4, 4) * s, 0);
		},
		lieOnFloor(_up) {},
		lookAtViewer(_amount) {},
		finMove(_clock, _tilt, _fold, _steer, _wobble = 0, _pect = 0, _whim = 0) {},
		mouth(_open) {},
		mouthMax: 0,
		gill(_open) {},
		flutter(clock, amp, flag = 0, seed = 0) {
			m.flut.set(clock, amp, flag, seed);
		},
		flex(neck, from, to, cBend, head, power = 0) {
			m.neck.set(neck, from, to, THREE.MathUtils.clamp(cBend, -6, 6) * s);
			m.head = head;
			m.power = power;
		}
	};
}
function buildPhotoFish(id, length, batches) {
	const a = assets.get(id);
	if (!a) return null;
	if (batches) return buildBatchedFish(id, a, length, batches);
	const { material, uniforms } = swimMaterial(a);
	const root = new THREE.Group();
	const lod = new THREE.LOD();
	const s = length / a.swim.length;
	lod.scale.setScalar(s);
	lod.rotation.y = -Math.PI / 2;
	lod.position.z = s * (.47 * a.swim.length - a.swim.snout);
	const shadeU = {
		...uniforms,
		uShade: { value: 0 },
		uShadeColor: { value: new THREE.Color(397332) }
	};
	const shadowMat = shadowMaterial(a.map, shadeU);
	const shadows = [];
	const level = (geo) => {
		const mesh = new THREE.Mesh(geo, material);
		const sh = new THREE.Mesh(geo, shadowMat);
		sh.renderOrder = 3;
		sh.visible = false;
		mesh.add(sh);
		shadows.push(sh);
		return mesh;
	};
	lod.addLevel(level(a.hi), 0);
	const loDist = 2.5 + length * 8;
	if (a.lo) lod.addLevel(level(a.lo), loDist, .1);
	root.add(lod);
	const env = a.swim.env ?? [
		.02,
		-.08,
		.16
	];
	const tipEnv = env[0] + env[1] + env[2];
	let lastPhase = 0;
	let flap = Math.random();
	return {
		root,
		shadows,
		detail(on) {
			const l = lod.levels[1];
			if (l) l.distance = on ? loDist : 0;
		},
		uniforms,
		skin(other) {
			const b = other ? assets.get(other) : a;
			if (!b) return false;
			material.map = b.map;
			uniforms.uHeadTex.value = b.photos?.head ?? blankTexture();
			uniforms.uCoverTex.value = b.photos?.cover ?? blankTexture();
			uniforms.uGaming.value.x = b.swim.gaming ? 1 : 0;
			return true;
		},
		shade(opacity) {
			shadeU.uShade.value = opacity;
			for (const s of shadows) s.visible = opacity > .005;
		},
		swim(phase, amp, bend = 0, time = performance.now() / 1e3) {
			const cyc = phase / (Math.PI * 2);
			const slow = THREE.MathUtils.clamp(1 - (amp - .04) / .06, 0, 1);
			flap += Math.max(0, cyc - lastPhase) * .8;
			lastPhase = cyc;
			uniforms.uTime.value = time;
			uniforms.uGaming.value.y = time;
			uniforms.uSwim.value.set(cyc, amp / (a.swim.amp * tipEnv), THREE.MathUtils.clamp(bend, -4, 4) * s, a.still ? 0 : .03 + slow * .08);
			if (a.still) uniforms.uFin.value.set(0, 0, 1, 0);
			else uniforms.uFin.value.set(flap, slow * .3, .15 + slow * .6, slow * .5);
		},
		lieOnFloor(up) {
			uniforms.uFloor.value = up;
		},
		lookAtViewer(amount) {
			uniforms.uLookAt.value = amount;
		},
		air(amount) {
			uniforms.uAir.value = amount;
		},
		finMove(clock, tilt, fold, steer, wobble = 0, pect = 0, whim = 0) {
			if (a.still) return;
			uniforms.uFinMove.value.set(clock, tilt, fold, steer);
			uniforms.uFinMove2.value.set(wobble, pect, whim, a.foldMax);
		},
		finGain(top, low, topFlag, lowFlag) {
			uniforms.uFinGain.value.set(top, low, topFlag, lowFlag);
		},
		mouth(open) {
			uniforms.uMouth.value = a.mouth ? open : 0;
		},
		mouthMax: a.mouth ? a.mouth.close + .35 : 0,
		gill(open) {
			uniforms.uGill.value = a.gill ? open * (GILL_OPEN[id] ?? 1) : 0;
		},
		flutter(clock, amp, flag = 0, seed = 0) {
			if (a.still && !a.tailFlutter) return;
			uniforms.uFlut.value.set(clock, amp, flag, seed);
		},
		flex(neck, from, to, cBend, head, power = 0) {
			uniforms.uNeck.value.set(neck, from, to, THREE.MathUtils.clamp(cBend, -6, 6) * s);
			uniforms.uHead.value = head;
			uniforms.uPower.value = power;
		}
	};
}

// ====================================================================================================
// 7. Species and swimming style
// ALL_SPECIES: size range and swimming numbers of each fish. GAME_STYLE: how the body bends and the gills breathe.
// ====================================================================================================
var ALL_SPECIES = [
	{
		"name": "アジ",
		"id": "aji",
		"en": "Horse Mackerel",
		"lengthCm": [16, 48],
		"bodyHeight": .25,
		"cruise": .4,
		"burst": 2,
		"glide": .35,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "サバ",
		"id": "saba",
		"en": "Mackerel",
		"lengthCm": [20, 40],
		"bodyHeight": .2,
		"cruise": .6,
		"burst": 4,
		"glide": .25,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "タチウオ",
		"id": "tachiuo",
		"en": "Cutlassfish",
		"lengthCm": [65, 145],
		"bodyHeight": .07,
		"cruise": .3,
		"burst": 2.5,
		"glide": .6,
		"hoverPitch": 0,
		"upright": 1.31,
		"maxBend": .08,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "サワラ",
		"id": "sawara",
		"en": "Spanish Mackerel",
		"lengthCm": [50, 100],
		"bodyHeight": .16,
		"cruise": .8,
		"burst": 4.5,
		"glide": .25,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "ブリ",
		"id": "buri",
		"en": "Yellowtail",
		"lengthCm": [40, 100],
		"bodyHeight": .22,
		"cruise": .9,
		"burst": 5,
		"glide": .25,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "マダイ",
		"id": "madai",
		"en": "Red Sea Bream",
		"lengthCm": [28, 90],
		"bodyHeight": .38,
		"cruise": .4,
		"burst": 3,
		"glide": .5,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "マイワシ",
		"id": "maiwashi",
		"en": "Japanese Sardine",
		"lengthCm": [12, 24],
		"bodyHeight": .2,
		"cruise": .45,
		"burst": 2,
		"glide": .2,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "カワハギ",
		"id": "kawahagi",
		"en": "Thread-sail filefish",
		"lengthCm": [20, 25],
		"bodyHeight": .5,
		"cruise": .25,
		"burst": 1.2,
		"glide": .5,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "カツオ",
		"id": "katsuo",
		"en": "Skipjack tuna",
		"lengthCm": [40, 55],
		"bodyHeight": .28,
		"cruise": .8,
		"burst": 3,
		"glide": .2,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "スケトウダラ",
		"id": "suketoudara",
		"en": "Alaska pollock",
		"lengthCm": [40, 50],
		"bodyHeight": .17,
		"cruise": .45,
		"burst": 2,
		"glide": .3,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "シロザケ",
		"id": "shirozake",
		"en": "Chum salmon",
		"lengthCm": [60, 70],
		"bodyHeight": .2,
		"cruise": .45,
		"burst": 2,
		"glide": .3,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "ニシン",
		"id": "nishin",
		"en": "Pacific herring",
		"lengthCm": [25, 30],
		"bodyHeight": .2,
		"cruise": .6,
		"burst": 2.5,
		"glide": .2,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "ヒラメ",
		"id": "hirame",
		"en": "Japanese flounder",
		"lengthCm": [40, 70],
		"bodyHeight": .4,
		"cruise": .2,
		"burst": 1.2,
		"glide": .5,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "マアナゴ",
		"id": "maanago",
		"en": "Whitespotted conger",
		"lengthCm": [40, 60],
		"bodyHeight": .07,
		"cruise": .15,
		"burst": 1,
		"glide": .2,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "ホッケ",
		"id": "hokke",
		"en": "Arabesque greenling",
		"lengthCm": [30, 40],
		"bodyHeight": .22,
		"cruise": .25,
		"burst": 1.5,
		"glide": .5,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "シマアジ",
		"id": "shimaaji",
		"en": "White trevally",
		"lengthCm": [30, 50],
		"bodyHeight": .35,
		"cruise": .45,
		"burst": 2,
		"glide": .3,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "キンメダイ",
		"id": "kinmedai",
		"en": "Splendid alfonsino",
		"lengthCm": [25, 40],
		"bodyHeight": .38,
		"cruise": .25,
		"burst": 1.5,
		"glide": .5,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "サンマ",
		"id": "sanma",
		"en": "Pacific saury",
		"lengthCm": [25, 35],
		"bodyHeight": .12,
		"cruise": .6,
		"burst": 2.5,
		"glide": .2,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "ノドグロ",
		"id": "nodoguro",
		"en": "Blackthroat Seaperch",
		"lengthCm": [20, 35],
		"bodyHeight": .29,
		"cruise": .25,
		"burst": 1.5,
		"glide": .5,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "キビナゴ",
		"id": "kibinago",
		"en": "Silver-stripe round herring",
		"lengthCm": [8, 10],
		"bodyHeight": .17,
		"cruise": .6,
		"burst": 2.5,
		"glide": .2,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "トラフグ",
		"id": "torafugu",
		"en": "Tiger puffer",
		"lengthCm": [30, 40],
		"bodyHeight": .3,
		"cruise": .2,
		"burst": 1,
		"glide": .6,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "アマダイ",
		"id": "amadai",
		"en": "Red tilefish",
		"lengthCm": [30, 40],
		"bodyHeight": .25,
		"cruise": .3,
		"burst": 2,
		"glide": .2,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	{
		"name": "クエ",
		"id": "kue",
		"en": "Longtooth grouper",
		"lengthCm": [50, 70],
		"bodyHeight": .3,
		"cruise": .25,
		"burst": 1.5,
		"glide": .5,
		"hoverPitch": 0,
		"finFlutter": .008,
		"finFlag": .035,
		"finMove": 1
	},
	
];
var RESERVE_SPECIES = [];
var recordKey = (sp, _young) => sp.name;
var GILL_MAX = .35;
var BREATH_HZ = .8;
var GAME_STYLE = {
	neckFlex: .65,
	neckAt: .4,
	bodyBend: 1.5,
	tailLock: 0,
	tailOffset: 0,
	recoil: .2,
	flutter: 1,
	flag: 1,
	finMove: 1,
	finWhim: .55,
	gill: 1,
	mouth: 1,
	burst: 1,
	airAmp: .35,
	airFreq: .5,
	airGill: 1.5,
	airMouth: 1.5
};

// ====================================================================================================
// 8. Soft fins
// addSoftFins draws the fins semi-transparent: the body keeps the cut-out fins hidden and a copy of the fin triangles
// is drawn with a fading alpha from the fin base (FishActor.softFins).
// ====================================================================================================
var LOW = false;
var SOFT_FINS = {
	k: { value: .75 },
	root: { value: .3 },
	cut: { value: .03 },
	near: .18,
	far: .14,
	force: null,
	parts: [
		1,
		2,
		3,
		4,
		5
	]
};
var byMat = new WeakMap();
var all = new Set();
var finGeo = new WeakMap();
var SEL = () => SOFT_FINS.parts.map((p) => `abs(vPart - ${p.toFixed(1)}) < 0.5`).join(" || ");
function finsOnly(g) {
	let f = finGeo.get(g);
	if (f) return f;
	const fin = g.getAttribute("_fin");
	const idx = g.getIndex();
	if (!fin || !idx) return g;
	const want = new Set(SOFT_FINS.parts);
	const part = (i) => Math.floor(fin.getX(i) + .5);
	const out = [];
	for (let t = 0; t < idx.count; t += 3) {
		const a = idx.getX(t);
		const b = idx.getX(t + 1);
		const c = idx.getX(t + 2);
		if (want.has(part(a)) || want.has(part(b)) || want.has(part(c))) out.push(a, b, c);
	}
	f = new THREE.BufferGeometry();
	for (const [k, v] of Object.entries(g.attributes)) f.setAttribute(k, v);
	f.setIndex(out);
	f.boundingSphere = g.boundingSphere;
	f.boundingBox = g.boundingBox;
	finGeo.set(g, f);
	return f;
}
function photoFishMesh(me) {
	const m = me.material;
	if (!me.isMesh || Array.isArray(me.material) || !m || me.userData.softFin) return false;
	if (me.isInstancedMesh) return false;
	if (!(m.isMeshStandardMaterial || m.isMeshLambertMaterial)) return false;
	if (!me.geometry.getAttribute("_fin") || !me.geometry.getAttribute("flutter")) return false;
	return m.alphaTest > 0 && !m.customProgramCacheKey().includes("shadow");
}
function addSoftFins(root, on = true) {
	if (LOW) return [];
	const sel = SEL();
	const found = [];
	const walk = (o) => {
		if (o.userData.noSoftFins) return;
		const me = o;
		if (photoFishMesh(me) && !me.children.some((c) => c.userData.softFin)) found.push(me);
		for (const c of o.children) walk(c);
	};
	walk(root);
	const made = new Set();
	for (const mesh of found) {
		const m = mesh.material;
		let e = byMat.get(m);
		if (!e) {
			e = {
				on: { value: on ? 1 : 0 },
				fins: [],
				body: mesh
			};
			const onU = e.on;
			const prev = m.onBeforeCompile;
			const key = m.customProgramCacheKey.bind(m);
			const finMat = (dense) => {
				const c = m.clone();
				c.clippingPlanes = m.clippingPlanes;
				c.transparent = true;
				c.depthWrite = dense;
				c.alphaTest = 0;
				c.onBeforeCompile = (sh, r) => {
					prev.call(m, sh, r);
					Object.assign(sh.uniforms, {
						uSfK: SOFT_FINS.k,
						uSfCut: SOFT_FINS.cut,
						uSfRoot: SOFT_FINS.root
					});
					sh.vertexShader = "varying float vSfW;\n" + sh.vertexShader.replace("vPart = part;", "vPart = part;\nvSfW = flutter.x;");
					sh.fragmentShader = "uniform float uSfK, uSfCut, uSfRoot;\nvarying float vSfW;\n" + sh.fragmentShader.replace("void main() {", `void main() {\n  if (!(${sel})) discard;`).replace("#include <opaque_fragment>", `float sfA = mix(1.0, uSfK, smoothstep(0.0, uSfRoot, vSfW)) * clamp(diffuseColor.a, 0.0, 1.0);\nif (sfA < uSfCut || sfA ${dense ? "<" : ">="} 0.5) discard;\ndiffuseColor.a = sfA;\n#include <opaque_fragment>`);
				};
				c.customProgramCacheKey = () => key() + (dense ? "-softfin-dense" : "-softfin");
				c.userData.softFinMat = c;
				return c;
			};
			const c = finMat(true);
			const c2 = finMat(false);
			m.onBeforeCompile = (sh, r) => {
				prev.call(m, sh, r);
				sh.uniforms.uSfOn = onU;
				sh.fragmentShader = "uniform float uSfOn;\n" + sh.fragmentShader.replace("void main() {", `void main() {\n  if (uSfOn > 0.5 && (${sel})) discard;`);
			};
			m.customProgramCacheKey = () => key() + "-nofins";
			m.needsUpdate = true;
			m.userData.softFinClone = [c, c2];
			byMat.set(m, e);
			all.add(e);
		}
		const bodyMat = m;
		const bodyBefore = mesh.onBeforeRender;
		for (const fm of m.userData.softFinClone) {
			const fin = new THREE.Mesh(finsOnly(mesh.geometry), fm);
			fin.frustumCulled = mesh.frustumCulled;
			fin.renderOrder = mesh.renderOrder + (fm.depthWrite ? 1 : 2);
			fin.userData.softFin = true;
			fin.onBeforeRender = function(...a) {
				const fmat = fm;
				if (fmat.map !== bodyMat.map) fmat.map = bodyMat.map;
				bodyBefore.apply(this, a);
			};
			fin.layers.mask = mesh.layers.mask;
			fin.visible = e.on.value > .5;
			mesh.add(fin);
			e.fins.push(fin);
		}
		made.add(e);
	}
	return [...made];
}
new THREE.Sphere();

// ====================================================================================================
// 9. Pectoral fins
// pectTargets decides the shape of each pectoral fin (spread, flap phase, twist) from speed, braking and turning,
// and applyPectPose passes it to the shader (FishActor.pectAuto).
// ====================================================================================================
function smoothRange(x, a, b) {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
}
var lerp = THREE.MathUtils.lerp;
function pectHover() {
	return {
		ph: 0,
		amp: .85,
		rest: .06,
		reach: 0,
		dvAmp: .6,
		dvLag: .3,
		cup: .7,
		duty: .5,
		pause: 0,
		sweep: .22,
		sweepLag: .5,
		spread: .85,
		area: .5,
		spanLag: 1,
		flow: 0,
		upOff: 0,
		lowOff: 0,
		jet: 0,
		flut: .004,
		ripple: .17,
		roll: 0
	};
}
new THREE.Quaternion();
new THREE.Quaternion();
new THREE.Vector3();
new THREE.Vector3();
new THREE.Vector3();
new THREE.Vector3();
new THREE.Vector3();
var PECT_HOVER = pectHover();
function pectTargets(out, v, vf, o, lean) {
	out.forEach((p, k) => {
		Object.assign(p, PECT_HOVER);
		p.amp = .85 - .15 * v;
		p.dvAmp = .6 - .3 * v;
		p.dvLag = .3 * (1 - smoothRange(v, .3, .9));
		p.cup = .7 - .3 * v;
		p.pause = .25 * smoothRange(v, .6, 1);
		p.flow = .35 * Math.max(0, vf);
		p.sweep = .22 + .1 * v;
		p.spread = .85 - .15 * v;
		p.roll = lean[k] * (1 - smoothRange(v, .2, .5));
		const sp = o.spread;
		p.spread = lerp(p.spread, 1, sp);
		p.reach += .3 * sp;
		p.roll += .35 * sp;
		const b = o.brake;
		p.reach += 1.35 * b;
		p.amp = lerp(p.amp, .25, b);
		p.spread = lerp(p.spread, 1, b);
		p.area = lerp(p.area, 0, b);
		p.lowOff += .45 * b;
		p.dvLag = lerp(p.dvLag, -.3, b);
		p.sweep = lerp(p.sweep, .05, b);
		p.roll = lerp(p.roll, .8, b);
		const bk = o.back;
		p.reach += .9 * bk;
		p.amp = lerp(p.amp, .7, bk);
		p.duty = lerp(p.duty, .38, bk);
		p.dvLag = lerp(p.dvLag, -.45, bk);
		p.dvAmp = lerp(p.dvAmp, .85, bk);
		p.spread = lerp(p.spread, 1, bk);
		p.area = lerp(p.area, .25, bk);
		p.sweep = lerp(p.sweep, .1, bk);
		p.roll = lerp(p.roll, .6, bk);
	});
	const s = Math.abs(o.turn);
	if (s > 0) {
		const outer = o.turn > 0 ? out[0] : out[1];
		const inner = o.turn > 0 ? out[1] : out[0];
		outer.amp = lerp(outer.amp, 1.15, s);
		outer.reach += .35 * s;
		outer.dvAmp = lerp(outer.dvAmp, .3, s);
		outer.lowOff -= .1 * s;
		outer.ripple = lerp(outer.ripple, .2, s);
		outer.roll = lerp(outer.roll, .3, s);
		inner.amp = lerp(inner.amp, .45, s);
		inner.reach += .75 * s;
		inner.upOff += .45 * s;
		inner.lowOff += .05 * s;
		inner.spread = lerp(inner.spread, 1, s);
		inner.cup = lerp(inner.cup, .2, s);
		inner.ripple = lerp(inner.ripple, .22, s);
		inner.roll = lerp(inner.roll, .95, s);
	}
	const f = o.fold;
	if (f > 0) for (const p of out) {
		p.amp *= 1 - f;
		p.rest *= 1 - f;
		p.reach *= 1 - f;
		p.spread = lerp(p.spread, .08, f);
		p.area *= 1 - f;
		p.flow = lerp(p.flow, .6, f);
		p.sweep *= 1 - f;
		p.roll *= 1 - f;
		p.ripple *= 1 - .7 * f;
	}
}
var TAU = Math.PI * 2;
var PECT_MAP = {
	amp: .9,
	phase: 0,
	close: .1,
	narrow: 1,
	stiff: 1,
	axisFwd: .35,
	axisOut: -.15,
	roll: .5,
	cup: .3,
	tipLag: .4,
	sweep: 1.4,
	feather: 0,
	spread: 0,
	ripple: .3
};
function applyPectPose(u, L, R) {
	if (!u.uPectNew) return;
	const M = PECT_MAP;
	const avg = (k) => (L[k] + R[k]) / 2;
	const amp = Math.max(L.amp, R.amp, .001);
	u.uFin.value.x = L.ph / TAU + M.phase;
	u.uFin.value.y = .3;
	u.uPectNew.value.set(1, M.amp * amp, M.sweep * avg("sweep"), M.feather);
	u.uPectNew2.value.set(M.spread * avg("spread"), avg("dvLag") / TAU, M.tipLag * avg("spanLag") / TAU, clamp(1 - avg("dvAmp"), 0, 1));
	u.uPectNew3.value.set(M.cup * avg("cup") / TAU, M.ripple * avg("ripple"), M.roll * L.roll, M.roll * R.roll);
	u.uPectNew5?.value.set(avg("spread"), avg("area"), M.narrow, 1);
	u.uPectNew6?.value.set(M.stiff, M.axisFwd, M.axisOut, 1);
	u.uPectNew4.value.set(clamp((L.amp - R.amp) / amp, 0, 1) * .5, clamp((R.amp - L.amp) / amp, 0, 1) * .5, 0, 0);
	const base = (u.uSwim?.value.w ?? 0) + (u.uPectRest?.value ?? 0);
	const open = (P) => P.rest + P.reach + .5 * (P.upOff + P.lowOff) - P.flow * .5 - base - M.close;
	u.uPect2.value.set(open(L), open(R), (R.ph - L.ph) / TAU, 0);
}

// ====================================================================================================
// 10. Public API
// MOTIONS, FISH, loadFish, fishStats, createFish. FishActor is one fish: update(dt) runs its behaviour for the current
// motion and sets the shader values (swim, flex, flutter, finMove, mouth, gill, lookAtViewer, lieOnFloor).
// ====================================================================================================
var MOTIONS = [
	{
		id: "swim",
		ja: "ゆったり泳ぐ",
		en: "Cruise",
		noteJa: "ふだんの速さ。ゆっくりの魚は尾を数回振っては体をまっすぐにして滑るのをくり返す",
		noteEn: "Everyday cruising speed. Slow species beat the tail a few times, then glide with a straight body.",
		onLine: false
	},
	{
		id: "power",
		ja: "全速で泳ぐ",
		en: "Full speed",
		noteJa: "その魚のいちばん速い泳ぎ。頭から尾まで体全体を大きくうねらせ、ひれを畳む",
		noteEn: "Top speed. The whole body undulates from head to tail and the fins fold back.",
		onLine: false
	},
	{
		id: "turn",
		ja: "曲がる",
		en: "Turning",
		noteJa: "左右へゆっくり向きを変えながら泳ぐ。体が曲がる側へ弧になり、ひれを舵のように傾ける",
		noteEn: "Swims while slowly turning left and right. The body arcs into the turn and the fins steer.",
		onLine: false
	},
	{
		id: "hover",
		ja: "止まる",
		en: "Hover",
		noteJa: "その場に止まって呼吸する。胸びれで漕ぎ、目がきょろきょろ動く（メバルは頭を上げ、タチウオは立ち泳ぎ）",
		noteEn: "Holds still and breathes, sculling with the pectoral fins while the eyes dart around (some species tilt up or stand vertical).",
		onLine: false
	},
	{
		id: "range",
		ja: "口・えら・ひれを開く",
		en: "Full range",
		noteJa: "4 秒に 1 回、口とえらぶたをいっぱいに開け、ひれを大きく広げてから体にぴったり畳む（動かせる範囲の見本）",
		noteEn: "Every 4 s the mouth and gill covers open fully and the fins spread wide, then everything closes and folds flat (range-of-motion demo).",
		onLine: false
	},
	{
		id: "bite",
		ja: "くわえて首を振る",
		en: "Bite & shake",
		noteJa: "ルアーをくわえて小さく首を振る。首で曲げ、体も C 字にしなる",
		noteEn: "Holds a lure and shakes its head gently, bending at the neck with a C-shaped body.",
		onLine: true
	},
	{
		id: "hooked",
		ja: "掛かって暴れる",
		en: "Hooked fight",
		noteJa: "針に掛かり、大きく首を振って粘る。ひれをいっぱいに広げる",
		noteEn: "Hooked and fighting with big head shakes, fins spread wide.",
		onLine: true
	},
	{
		id: "tired",
		ja: "弱って横倒し",
		en: "Exhausted",
		noteJa: "力が抜けて横に倒れ、尾をゆっくり小さく振る",
		noteEn: "Worn out, rolls onto its side and beats the tail slowly.",
		onLine: true
	},
	{
		id: "air",
		ja: "空中で暴れる",
		en: "Out of water",
		noteJa: "抜き上げられて糸にぶら下がり、尾を振ってねじれる。えらと口を大きくあえがせ、目がこちらを見る",
		noteEn: "Lifted out on the line: hangs head-up, twists and kicks, gasps with mouth and gills, and looks at you.",
		onLine: true
	},
	{
		id: "landed",
		ja: "床で跳ねる",
		en: "Flopping",
		noteJa: "床に横たわってピチピチ跳ねる。はじめは強く、だんだん弱く（2.4 秒ごとにくり返す）",
		noteEn: "Lies on its side on the deck and flops, strong at first then weaker (repeats every 2.4 s).",
		onLine: false
	}
];
var ON_LINE = new Set([
	"bite",
	"hooked",
	"tired",
	"air"
]);
var YOUNG = {
	isaki_young: {
		of: "isaki",
		ja: "イサキ（幼魚）",
		en: "Grunt (juvenile)",
		lengthCm: [15, 28]
	},
	plush_tetra: {
		of: "cardinal",
		ja: "ぬいぐるみのカージナルテトラ",
		en: "Plush cardinal tetra",
		lengthCm: [8, 10]
	},
	plush_turq: {
		of: "discus_turq",
		ja: "ぬいぐるみのディスカス・赤",
		en: "Plush discus, red turquoise",
		lengthCm: [18, 22]
	},
	plush_blue: {
		of: "discus_blue",
		ja: "ぬいぐるみのディスカス・青",
		en: "Plush discus, blue diamond",
		lengthCm: [18, 22]
	}
};
var speciesById = (id) => [...ALL_SPECIES, ...RESERVE_SPECIES].find((s) => s.id === id);
function paramsOf(id) {
	const sp = speciesById(YOUNG[id]?.of ?? id);
	return {
		cruise: sp.cruise,
		burst: sp.burst,
		glide: sp.glide,
		hoverPitch: sp.hoverPitch,
		upright: sp.upright ?? 0,
		maxBend: sp.maxBend ?? .15,
		finFlutter: sp.finFlutter ?? (v2dev(sp.id) ? .008 : 0),
		finFlag: sp.finFlag ?? (v2dev(sp.id) ? .035 : 0),
		finMove: sp.finMove ?? (v2dev(sp.id) ? 1 : 0),
		bodyHeight: sp.bodyHeight
	};
}
var FISH = listFish();
function refreshFish() {
	FISH.splice(0, FISH.length, ...listFish());
}
function listFish() {
	return Object.entries(photoFishFiles()).flatMap(([id, file]) => {
		const y = YOUNG[id];
		if (y) return [{
			id,
			file,
			ja: y.ja,
			en: y.en,
			lengthCm: y.lengthCm,
			typicalCm: (y.lengthCm[0] + y.lengthCm[1]) / 2
		}];
		const sp = speciesById(id);
		if (!sp) return [];
		const lengthCm = [sp.lengthCm[0], sp.lengthCm[1]];
		return [{
			id,
			file,
			ja: recordKey(sp, false),
			en: sp.en,
			lengthCm,
			typicalCm: Math.round((lengthCm[0] + lengthCm[1]) / 2 * 10) / 10
		}];
	});
}
async function loadFish(baseUrl, ids, opts = {}) {
	await loadPhotoFish(baseUrl, {
		only: ids,
		fixed: false,
		lo: opts.lo
	});
}
function fishStats(id) {
	const i = photoFishInfo(id);
	return i ? {
		hiTris: i.file.hi,
		loTris: i.file.lo,
		texture: i.texture
	} : null;
}
var v2dev = (id) => FISH_V2_DRAFT.has(id);
var rand = (a, b) => a + (b - a) * Math.random();
var clamp = THREE.MathUtils.clamp;
var smooth = THREE.MathUtils.smoothstep;
var AXIS_X = new THREE.Vector3(1, 0, 0);
var AXIS_Y = new THREE.Vector3(0, 1, 0);
var AXIS_Z = new THREE.Vector3(0, 0, 1);
var MOUTH = .47;
var SAMPLE_BL = {
	swim: {
		knee: 1.5,
		top: 2
	},
	power: {
		knee: 7,
		top: 10
	}
};
var SWIM_FIN_GAIN = [
	.35,
	.1,
	.6,
	.35
];
var FIN_GAIN_ONE = [
	1,
	1,
	1,
	1
];
var SWIM_PECT_FLAT = 1;
function softCap(bl, c) {
	if (bl <= c.knee) return bl;
	const w = c.top - c.knee;
	return c.knee + w * (1 - Math.exp(-(bl - c.knee) / w));
}
var Gaze = class {
	on = true;
	left = 1 + Math.random() * 2;
	amount = 0;
	update(dt) {
		this.left -= dt;
		if (this.left <= 0) {
			this.on = !this.on;
			this.left = this.on ? 2 + Math.random() * 2 : .8 + Math.random() * 1.2;
		}
		this.amount += ((this.on ? 1 : 0) - this.amount) * Math.min(1, dt * 6);
		return this.amount;
	}
};
var SHAKE = {
	bite: THREE.MathUtils.degToRad(9),
	hooked: THREE.MathUtils.degToRad(25),
	tired: .04
};
var PECT_FREE = new Set([
	"swim",
	"power",
	"turn",
	"hover",
	"range",
	"bite"
]);
var FishActor = class FishActor {
	object = new THREE.Group();
	info;
	length;
	floorY;
	motion = "swim";
	style = { ...GAME_STYLE };
	drive = null;
	pectAuto = true;
	static softFins = true;
	body = new THREE.Group();
	plush;
	pectSt = {
		ph: Math.random(),
		P: [pectHover(), pectHover()],
		flat: null
	};
	mesh;
	p;
	gaze = new Gaze();
	seed = Math.random() * 100;
	base = new THREE.Quaternion();
	time = Math.random() * 100;
	phase = Math.random() * 10;
	finClock = Math.random() * 100;
	finFold = 0;
	finPect = .12;
	finGain = null;
	gillPhase = Math.random() * 10;
	mouthOpen = 0;
	shakePhase = Math.random() * 10;
	shakeAmp = 0;
	shakeAngle = 0;
	shakeShown = 0;
	roll = 0;
	pitch = 0;
	yaw = 0;
	exert = 0;
	speed = 0;
	prevSpeed = 0;
	decel = 0;
	intent = 0;
	turn = 0;
	thrust = 1;
	bursting = true;
	gaitT = Math.random();
	flop = 2.4;
	constructor(id, lengthCm) {
		const info = FISH.find((f) => f.id === id);
		if (!info) throw new Error(`unknown fish: ${id}`);
		this.info = info;
		this.length = (lengthCm ?? info.typicalCm) / 100;
		const mesh = buildPhotoFish(id, this.length);
		if (!mesh) throw new Error(`fish not loaded: ${id} (call loadFish first)`);
		this.mesh = mesh;
		this.p = paramsOf(id);
		this.floorY = -this.length * this.p.bodyHeight * .2;
		this.plush = id.startsWith("plush_");
		this.body.add(mesh.root);
		this.object.add(this.body);
		if (FishActor.softFins && !this.plush) addSoftFins(this.object, true);
	}
	setMotion(m) {
		if (m === this.motion) return;
		this.motion = m;
		this.flop = 2.4;
	}
	setDetail(d) {
		const lod = this.mesh.root.children[0];
		lod.autoUpdate = d === "auto";
		if (d !== "auto") lod.levels.forEach((l, i) => l.object.visible = d === "low" ? i === lod.levels.length - 1 : i === 0);
		else this.mesh.detail(true);
	}
	get currentSpeed() {
		return this.speed;
	}
	getMouth(out = new THREE.Vector3()) {
		return out.set(0, 0, this.length * MOUTH).applyQuaternion(this.body.quaternion);
	}
	update(dt) {
		const L = this.length;
		const m = this.motion;
		const p = this.p;
		const st = this.style;
		const lure = ON_LINE.has(m) || m === "landed";
		this.time += dt;
		const drive = this.drive;
		if (!lure) {
			const Lb = Math.max(L, .05);
			const want = drive ? Math.max(0, drive.speed) : m === "swim" || m === "turn" ? softCap(p.cruise / Lb, SAMPLE_BL.swim) * Lb : m === "power" ? softCap(p.burst / Lb, SAMPLE_BL.power) * Lb : 0;
			const bl = want / Lb;
			const inter = p.glide * (1 - smooth(bl, 1, 2.5));
			let target = want;
			let accel = 1.5;
			if (inter < .05) {
				this.thrust += (1 - this.thrust) * Math.min(1, dt * 4);
				this.intent = want;
			} else {
				this.gaitT -= dt;
				if (this.gaitT <= 0) {
					this.bursting = !this.bursting;
					this.gaitT = this.bursting ? rand(.3, .7) : rand(.3, 1.4) * inter * 2.5;
				}
				if (this.bursting) {
					this.thrust += (1 - this.thrust) * Math.min(1, dt * 8);
					target = want * (1 + inter * 1.5);
					accel = 3;
					this.intent = target;
				} else {
					this.thrust += (.12 - this.thrust) * Math.min(1, dt * 5);
					target = 0;
					accel = .8;
					this.intent = want;
				}
			}
			this.speed += (target - this.speed) * Math.min(1, dt * accel);
			let yawRate = 0;
			if (drive) yawRate = drive.turnRate;
			else if (m === "turn") {
				const k = this.bursting || inter < .05 ? 1 : .15;
				yawRate = .9 * Math.cos(this.time * .45) * k - .3 * this.yaw;
			}
			this.yaw = m === "turn" && !drive ? this.yaw + yawRate * dt : this.yaw * (1 - Math.min(1, dt * 2));
			this.turn += (yawRate - this.turn) * Math.min(1, dt * 5);
		} else {
			this.speed += (0 - this.speed) * Math.min(1, dt * 3);
			this.intent = 0;
			this.yaw *= 1 - Math.min(1, dt * 2);
			this.turn -= this.turn * Math.min(1, dt * 5);
		}
		this.shakeShown = this.shakeAngle;
		this.shakeAmp += ((SHAKE[m] ?? 0) - this.shakeAmp) * Math.min(1, dt * 4);
		const shakeHz = 1.3 / Math.sqrt(Math.max(L, .1));
		this.shakePhase += dt * Math.PI * 2 * shakeHz;
		this.shakeAngle = this.shakeAmp * Math.sin(this.shakePhase);
		let freq;
		let amp;
		let roll = clamp(-this.turn * .35, -.6, .6);
		let exert = 0;
		if (m === "landed") {
			this.flop -= dt;
			if (this.flop <= 0) this.flop = 2.4;
			const vigor = Math.max(.25, this.flop / 2.4);
			freq = 4 + 4 * vigor;
			amp = .12 + .25 * vigor;
			roll = -Math.PI / 2;
		} else if (m === "air") {
			freq = 7 * st.airFreq;
			amp = .3 * st.airAmp;
			roll = Math.sin(this.time * 9) * .7;
		} else if (m === "tired") {
			freq = 1.8;
			amp = .05;
			roll = -1.3;
		} else if (m === "hooked") {
			freq = 4.5;
			amp = .18;
		} else if (m === "bite") {
			freq = 4;
			amp = .11;
		} else {
			const bl = this.speed / Math.max(L, .05);
			freq = (4 * bl + 4) / 3 * (.35 + .65 * this.thrust);
			amp = (.035 + Math.min(bl / 6, 1) * .09) * (.2 + .8 * this.thrust);
			exert = smooth(bl, 3, 6);
		}
		exert *= st.burst;
		this.exert += (exert - this.exert) * Math.min(1, dt * 3);
		freq /= 1 + .8 * this.exert;
		amp *= 1 + .5 * this.exert;
		const lock = m === "bite" || m === "hooked" ? st.tailLock : 0;
		if (lock > 0) {
			freq = THREE.MathUtils.lerp(freq, shakeHz, lock);
			amp *= 1 + .6 * lock;
		}
		this.phase += dt * Math.PI * 2 * freq;
		if (lock > 0) {
			const d = this.shakePhase + st.tailOffset - this.phase;
			this.phase += Math.atan2(Math.sin(d), Math.cos(d)) * lock * Math.min(1, dt * 6);
		}
		const shaking = ON_LINE.has(m);
		const neck = shaking ? this.shakeShown * st.neckFlex : 0;
		const cBend = shaking ? -st.bodyBend * this.shakeShown / Math.max(L, .05) : 0;
		this.mesh.flex(neck, st.neckAt - .1, st.neckAt + .1, cBend, st.recoil, this.exert);
		const flow = lure ? 1 : Math.min(1, this.speed / Math.max(L, .05) / 3);
		this.finClock += dt * (1 + .6 * flow);
		const flag = p.finFlag * st.flag * (.6 + .7 * flow);
		this.mesh.flutter(this.finClock, p.finFlutter * st.flutter * (1 + .4 * flow), flag, this.seed % 1);
		const muscle = p.finMove * st.finMove;
		if (dt > 0) {
			const d = lure ? 0 : Math.max(0, (this.prevSpeed - this.speed) / dt) / Math.max(L, .05);
			this.decel += (d - this.decel) * Math.min(1, dt * 6);
			this.prevSpeed = this.speed;
		}
		const plan = this.finPlan(m);
		this.finFold += (plan.fold - this.finFold) * Math.min(1, dt * 3);
		let steer = lure ? 0 : clamp(this.turn * .3, -.35, .35);
		let pect = .6 * (.25 - .15 * this.finFold + Math.min(.3, this.decel * .1));
		let whim = st.finWhim;
		const m1 = Math.min(1, muscle);
		const gainTo = m === "swim" ? SWIM_FIN_GAIN : FIN_GAIN_ONE;
		const g = this.finGain ??= [...gainTo];
		for (let i = 0; i < 4; i++) g[i] += (gainTo[i] - g[i]) * Math.min(1, dt * 2);
		this.mesh.finGain?.(g[0], g[1], g[2], g[3]);
		if (m === "range") {
			const s = .5 - .5 * Math.cos(this.time * Math.PI * .5);
			this.mesh.finMove(this.finClock, .4 * s, 1 - s, 0, 0, -.6 + 1.02 * s, 0);
			this.mesh.gill(GILL_MAX * s);
			this.mesh.mouth(this.mesh.mouthMax * s);
		} else {
			this.mesh.finMove(this.finClock, plan.sway * muscle, this.finFold * m1, steer * muscle, plan.wobble * m1, pect * muscle, whim * m1);
			this.gillPhase += dt * Math.PI * 2 * BREATH_HZ;
			const gill = GILL_MAX * (.5 - .5 * Math.cos(this.gillPhase));
			const mouth = .6 * (this.mesh.mouthMax || .35) * (.5 - .5 * Math.cos(this.gillPhase + 1.4));
			this.mouthOpen += (mouth - this.mouthOpen) * Math.min(1, dt * 12);
			const aloft = m === "air";
			this.mesh.gill(gill * st.gill * (aloft ? st.airGill : 1));
			this.mesh.mouth(this.mouthOpen * st.mouth * (aloft ? st.airMouth : 1));
		}
		this.mesh.lookAtViewer(m === "air" || m === "landed" ? this.gaze.update(dt) : 0);
		let bend = -this.turn / Math.max(this.speed, .15, .5 * L);
		const most = p.maxBend / (.325 * .65 * L);
		bend = clamp(bend, -most, most);
		this.mesh.swim(this.phase, amp, bend, this.time);
		this.roll += (roll - this.roll) * Math.min(1, dt * 4);
		this.mesh.lieOnFloor(m === "landed" ? -Math.sin(this.roll) : 0);
		const bl = Math.max(this.speed, this.intent) / Math.max(L, .05);
		let pitch = lure ? 0 : p.hoverPitch * (1 - smooth(bl, .5, 2));
		if (!lure && p.upright) pitch = Math.max(pitch, p.upright * (1 - smooth(bl, .1, .35)));
		this.pitch += (pitch - this.pitch) * Math.min(1, dt * 1.5);
		const up = m === "air" ? -Math.PI / 2 : 0;
		this.base.slerp(new THREE.Quaternion().setFromAxisAngle(AXIS_X, up), Math.min(1, dt * 6));
		const q = this.body.quaternion;
		q.setFromAxisAngle(AXIS_Y, this.yaw + (shaking ? this.shakeShown : 0)).multiply(this.base);
		q.multiply(new THREE.Quaternion().setFromAxisAngle(AXIS_X, -this.pitch));
		q.multiply(new THREE.Quaternion().setFromAxisAngle(AXIS_Z, this.roll));
		if (this.plush) this.plushPose();
		if (this.pectAuto) this.sharedPect(dt);
	}
	plushPose() {
		const m = this.mesh;
		m.flex(0, .3, .5, 0, 0, 0);
		m.flutter(0, 0, 0, 0);
		m.finMove(0, 0, .4, 0, 0, 0, 0);
		m.mouth(0);
		m.gill(0);
		m.swim(this.phase, 0, 0, this.time);
	}
	sharedPect(dt) {
		const u = this.mesh.uniforms;
		if (!u?.uPectNew) return;
		if (!PECT_FREE.has(this.motion)) {
			u.uPectNew4.value.z = this.pectSt.flat = 0;
			u.uPectNew5.value.z = PECT_MAP.narrow;
			return;
		}
		const st = this.pectSt;
		const v = Math.abs(this.speed / this.length);
		st.ph += dt * (1.1 + 1 * Math.min(1, v));
		const turn = clamp(this.turn * .5, -1, 1);
		const m = this.motion;
		pectTargets(st.P, Math.min(v, 1), v, {
			brake: clamp(this.decel * .25, 0, 1),
			back: 0,
			spread: m === "bite" ? .6 : 0,
			fold: m === "power" ? .5 : 0,
			turn,
			hz: 0
		}, [0, 0]);
		st.P[0].ph = st.P[1].ph = st.ph * Math.PI * 2;
		applyPectPose(u, st.P[0], st.P[1]);
		const flatTo = m === "swim" ? 1 : 0;
		st.flat ??= flatTo;
		st.flat += (flatTo - st.flat) * Math.min(1, dt * 2);
		u.uPectNew4.value.z = SWIM_PECT_FLAT * st.flat;
		u.uPectNew5.value.z *= 1 + -.7 * st.flat;
	}
	finPlan(m) {
		let r;
		if (m === "landed" || m === "air") r = [
			.3,
			.4,
			.6
		];
		else if (m === "tired") r = [
			.55,
			.08,
			.5
		];
		else if (m === "hooked") r = [
			.3,
			.35,
			.6
		];
		else if (m === "bite") r = [
			.35,
			.25,
			.6
		];
		else {
			const fast = smooth(this.speed / Math.max(this.length, .05), 1.5, 4);
			r = [
				.4 + .35 * fast,
				.2 - .14 * fast,
				.6 - .2 * fast
			];
			r[0] -= Math.min(.4, this.decel * .12) + Math.min(.2, Math.abs(this.turn) * .1);
		}
		return {
			fold: clamp(r[0], 0, 1),
			sway: r[1],
			wobble: r[2]
		};
	}
	dispose() {
		this.object.removeFromParent();
		this.object.traverse((o) => {
			const mesh = o;
			if (mesh.isMesh) mesh.material.dispose();
		});
	}
};
// ---- Baked fish (added for this game) -------------------------------------------------------
// loadFish() prepares each mesh in the browser (cuts the lips, adds gill covers, fills the fin
// bases in the texture...), which is slow on small phones. tools/bake.cjs runs that once at
// build time and saves the result; loadBakedFish() then only has to read it.
const TYPED = { Float32Array, Uint32Array, Uint16Array, Int16Array, Uint8Array, Int8Array, Int32Array };
const plain = (v, path) => {
	if (v === null || typeof v !== "object") return v;
	if (Array.isArray(v)) return v.map((x, i) => plain(x, `${path}[${i}]`));
	if (v.isVector3) return { __v3: [v.x, v.y, v.z] };
	if (ArrayBuffer.isView(v)) return { __ta: v.constructor.name, v: Array.from(v) };
	if (Object.getPrototypeOf(v) !== Object.prototype) throw new Error(`cannot bake ${path}`);
	return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x, `${path}.${k}`)]));
};
const revive = (v) => {
	if (v === null || typeof v !== "object") return v;
	if (Array.isArray(v)) return v.map(revive);
	if (v.__v3) return new THREE.Vector3(...v.__v3);
	if (v.__ta) return TYPED[v.__ta].from(v.v);
	return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)]));
};
/** Bake tool only: the prepared data of a loaded fish as { meta, bin, mapCanvas }. */
function bakeFish(id) {
	const a = assets.get(id);
	if (!a) throw new Error(`not loaded: ${id}`);
	const g = a.hi;
	const chunks = [];
	let offset = 0;
	const put = (arr) => {
		const at = offset;
		chunks.push(arr);
		offset += arr.byteLength;
		offset = Math.ceil(offset / 4) * 4;
		if (offset > at + arr.byteLength) chunks.push(new Uint8Array(offset - at - arr.byteLength));
		return at;
	};
	const flat = (attr) => {
		if (!attr.isInterleavedBufferAttribute) return attr.array;
		const out = new attr.array.constructor(attr.count * attr.itemSize);
		for (let i = 0; i < attr.count; i++) for (let k = 0; k < attr.itemSize; k++) out[i * attr.itemSize + k] = attr.getComponent(i, k);
		return out;
	};
	const attrs = {};
	for (const [name, attr] of Object.entries(g.attributes)) {
		const arr = flat(attr);
		attrs[name] = { type: arr.constructor.name, itemSize: attr.itemSize, normalized: attr.normalized, offset: put(arr), length: arr.length };
	}
	const index = g.index ? { type: g.index.array.constructor.name, offset: put(g.index.array), length: g.index.array.length } : null;
	const photoOf = (t) => (!t ? null : t.isDataTexture ? "blank" : decodeURIComponent(t.image.src.split("/").pop()));
	const meta = {
		attrs,
		index,
		groups: g.groups,
		userData: plain(g.userData, "userData"),
		map: { flipY: a.map.flipY, colorSpace: a.map.colorSpace, wrapS: a.map.wrapS, wrapT: a.map.wrapT, anisotropy: a.map.anisotropy },
		photos: a.photos ? Object.fromEntries(Object.entries(a.photos).map(([k, t]) => [k, k === "headless" ? t : photoOf(t)])) : null,
		data: plain({ swim: a.swim, gill: a.gill, mouth: a.mouth, eye: a.eye, headMap: a.headMap, still: a.still, foldMax: a.foldMax, fileTris: a.fileTris, tailFlutter: a.tailFlutter }, id)
	};
	const bin = new Uint8Array(offset);
	let at = 0;
	for (const c of chunks) {
		bin.set(new Uint8Array(c.buffer, c.byteOffset, c.byteLength), at);
		at += c.byteLength;
	}
	const img = a.map.image;
	const canvas = document.createElement("canvas");
	canvas.width = img.width;
	canvas.height = img.height;
	canvas.getContext("2d").drawImage(img, 0, 0);
	return { meta, bin, mapCanvas: canvas };
}
/** Reads fish baked by tools/bake.cjs: <id>.json, <id>.geo (gzip), <id>_map.webp and the head photos. */
async function loadBakedFish(base, ids) {
	const tl = new THREE.TextureLoader();
	const tex = async (file, o) => {
		const t = await tl.loadAsync(base + file);
		t.colorSpace = o.colorSpace ?? THREE.SRGBColorSpace;
		t.flipY = o.flipY ?? false;
		t.anisotropy = o.anisotropy ?? 4;
		if (o.wrapS) t.wrapS = o.wrapS;
		if (o.wrapT) t.wrapT = o.wrapT;
		t.needsUpdate = true;
		return t;
	};
	await Promise.all(ids.map(async (id) => {
		if (assets.has(id)) return;
		const [meta, buf] = await Promise.all([
			fetch(`${base}${id}.json`).then((r) => r.json()),
			fetch(`${base}${id}.geo`).then((r) => new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())
		]);
		const g = new THREE.BufferGeometry();
		for (const [name, a] of Object.entries(meta.attrs)) g.setAttribute(name, new THREE.BufferAttribute(new TYPED[a.type](buf, a.offset, a.length), a.itemSize, a.normalized));
		if (meta.index) g.setIndex(new THREE.BufferAttribute(new TYPED[meta.index.type](buf, meta.index.offset, meta.index.length), 1));
		for (const gr of meta.groups ?? []) g.addGroup(gr.start, gr.count, gr.materialIndex);
		g.userData = revive(meta.userData ?? {});
		const photoTex = (f) => (f === "blank" ? blankTexture() : f ? tex(f, {}) : null);
		const [map, photoEntries] = await Promise.all([
			tex(`${id}_map.webp`, meta.map),
			meta.photos ? Promise.all(Object.entries(meta.photos).map(async ([k, f]) => [k, k === "headless" ? f : await photoTex(f)])) : null
		]);
		const d = revive(meta.data);
		assets.set(id, { hi: g, lo: null, map, photos: photoEntries ? Object.fromEntries(photoEntries) : null, ...d });
	}));
}

/** Frees the GPU and CPU memory of loaded fish that are no longer shown (added for this game). */
function unloadFish(ids) {
	for (const id of ids) {
		const a = assets.get(id);
		if (!a) continue;
		a.hi?.dispose();
		a.lo?.dispose();
		a.map?.dispose();
		for (const t of Object.values(a.photos ?? {})) if (t?.isTexture && t !== blank) t.dispose();
		assets.delete(id);
	}
}
function createFish(id, lengthCm) {
	return new FishActor(id, lengthCm);
}
export { FISH, FishActor, MOTIONS, SOFT_FINS, createFish, fishStats, loadFish, refreshFish, unloadFish, bakeFish, loadBakedFish };
