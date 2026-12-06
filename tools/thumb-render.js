// Dev-only: renders a side view of each fish (used by tools/make-thumbs.cjs).
// The pictures are saved to public/thumbs/ so the game never renders them at run time.
import * as THREE from "three";
import { createFish } from "/src/vendor/fish-kit.js";
import { createSquidRacer } from "/src/squid.js";
import { isSquid } from "/src/fishdata.js";

let renderer = null;
let scene = null;
let camera = null;
const cache = new Map();

function setup() {
  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(320, 160, false);
  renderer.setClearColor(0, 0);
  scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xd6f4ff, 0x56614a, 1.3));
  const sun = new THREE.DirectionalLight(0xfff6dc, 1.8);
  sun.position.set(-1, 3, 4);
  scene.add(sun);
  camera = new THREE.OrthographicCamera(-1, 1, 0.5, -0.5, 0.01, 10);
  camera.position.set(0, 0, 3);
}

export function thumbOf(id) {
  if (cache.has(id)) return cache.get(id);
  if (!renderer) setup();
  const fish = isSquid(id) ? createSquidRacer(id) : createFish(id);
  fish.object.rotation.y = -Math.PI / 2; // face left
  fish.setMotion("hover");
  for (let i = 0; i < (isSquid(id) ? 60 : 3); i++) fish.update(1 / 30); // let the squid settle into its pose
  scene.add(fish.object);
  fish.object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(fish.bodyObject ?? fish.object, true); // precise: the squid rewrites its vertices every frame
  const c = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const half = Math.max(size.x * 0.55, size.y * 1.1);
  camera.left = -half;
  camera.right = half;
  camera.top = half / 2;
  camera.bottom = -half / 2;
  camera.position.set(c.x, c.y, 3);
  camera.lookAt(c.x, c.y, 0);
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL("image/webp", 0.9);
  fish.dispose();
  cache.set(id, url);
  return url;
}
