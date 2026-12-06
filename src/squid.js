// アオリイカ as a racer. The squid kit (src/vendor/squid-kit.js) moves its squid
// around its own home point; here it is held in place so the game can drive it
// exactly like a fish: same object / update / setMotion / drive / length.
import * as THREE from "three";
import { createSquid, loadSquids } from "./vendor/squid-kit.js";

// only the squid files are shipped; the fishing lure (egi) is not used, and a
// data: URL makes the kit skip it without a network request
const NO_EGI = "data:text/plain,none";
export const loadSquid = (base, id) => loadSquids((f) => (f.startsWith("squid/") ? base + f : NO_EGI), [id]);

// fish motions -> squid motions. Like a real squid it travels mantle first: the
// pointed "head" leads toward the goal and the camera behind sees the arms trail.
const MOTION = { swim: "backward", power: "backward", hover: "hover", range: "hover", air: "hover" };

class SquidRacer {
  object = new THREE.Group();
  drive = null; // the game sets it like a fish's; the squid's own motion gives the speed look
  constructor(id) {
    this.actor = createSquid(id, { home: new THREE.Vector3(0, 0, 0), floorY: -100 });
    this.object.add(this.actor.object);
    // body length for labels and effects: mantle plus a little of the arms
    this.length = this.actor.mantleLength * 1.6;
    this.motion = "";
    this.jetIn = 0;
    this.setMotion("hover");
  }

  setMotion(m) {
    if (m === this.motion) return;
    this.motion = m;
    const sm = MOTION[m] ?? "hover";
    if (this.actor.motion !== sm) this.actor.setMotion(sm);
  }

  update(dt) {
    const a = this.actor;
    a.update(dt);
    const b = a.brain;
    // stay on the game's spot: the game moves this.object instead
    b.vel.set(0, 0, 0);
    // sprinting: squeeze the mantle in short jet pulses
    if (this.motion === "power" && (this.jetIn -= dt) <= 0) {
      this.jetIn = 1.1;
      b.jet(0.45);
    }
    // always mantle tip forward (+Z of this.object), arms back
    b.yaw = Math.PI;
    b.pitch = b.roll = 0;
    const root = a.squid.root;
    // centre the mantle-and-head on the game's point
    root.position.set(0, 0, -a.mantleLength * 0.2);
    root.rotation.set(0, Math.PI, 0, "YXZ");
  }

  /** Just the squid's body (the kit's object also holds ink, lure and line). */
  get bodyObject() {
    return this.actor.squid.root;
  }

  dispose() {
    this.object.removeFromParent();
    this.actor.dispose();
  }
}

export const createSquidRacer = (id) => new SquidRacer(id);
