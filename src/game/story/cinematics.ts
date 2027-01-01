// CinematicDirector — controls camera, fades, and sequences using existing Three.js world.
// Supports skip, cleanup, and restoration of player camera.

import * as THREE from "three";
import type { DialogueLine } from "./data";

type G = any;

interface CamShot {
  duration: number;
  pos: THREE.Vector3;
  look: THREE.Vector3;
  fov?: number;
}

export class CinematicDirector {
  g: G;
  active = false;
  shots: CamShot[] = [];
  shotIdx = 0;
  shotT = 0;
  onComplete: (() => void) | null = null;
  skipAvailable = false;
  skipT = 0;
  savedCamPos = new THREE.Vector3();
  savedCamQuat = new THREE.Quaternion();
  originalFov = 68;

  constructor(g: G) { this.g = g; }

  start(shots: CamShot[], onComplete?: () => void) {
    if (this.active) this.stop(false);
    this.active = true;
    this.shots = shots;
    this.shotIdx = 0;
    this.shotT = 0;
    this.skipT = 0;
    this.skipAvailable = false;
    this.onComplete = onComplete || null;
    this.savedCamPos.copy(this.g.camera.position);
    this.savedCamQuat.copy(this.g.camera.quaternion);
    this.originalFov = this.g.camera.fov;
    // Disable player control during cinematic
    this.g.noLock = true;
    // Do not set paused=true so the update loop continues for cinematic progression
    this.g.cinematicActive = true;
  }

  update(dt: number) {
    if (!this.active) return;
    this.skipT += dt;
    if (this.skipT > 2.5) this.skipAvailable = true;

    if (this.shotIdx >= this.shots.length) {
      this.stop(true);
      return;
    }

    const shot = this.shots[this.shotIdx];
    this.shotT += dt;
    const t = Math.min(1, this.shotT / shot.duration);

    // Smooth interpolation (ease)
    const ease = t * t * (3 - 2 * t);
    const prev = this.shotIdx > 0 ? this.shots[this.shotIdx - 1] : shot;
    const pos = new THREE.Vector3().lerpVectors(prev.pos, shot.pos, ease);
    const look = new THREE.Vector3().lerpVectors(prev.look, shot.look, ease);

    this.g.camera.position.copy(pos);
    this.g.camera.lookAt(look);
    if (shot.fov) this.g.camera.fov = shot.fov;
    this.g.camera.updateProjectionMatrix();

    if (this.shotT >= shot.duration) {
      this.shotIdx++;
      this.shotT = 0;
    }
  }

  skip() {
    if (!this.active || !this.skipAvailable) return;
    this.stop(true);
  }

  stop(complete = true) {
    if (!this.active) return;
    this.active = false;
    this.g.camera.position.copy(this.savedCamPos);
    this.g.camera.quaternion.copy(this.savedCamQuat);
    this.g.camera.fov = this.originalFov;
    this.g.camera.updateProjectionMatrix();
    this.g.noLock = false;
    this.g.cinematicActive = false;
    this.shots = [];
    if (complete) {
      const cb = this.onComplete;
      this.onComplete = null;
      cb?.();
    }
  }

  isActive() { return this.active; }
  canSkip() { return this.active && this.skipAvailable; }

  // Helper to build simple shots around a character position
  static around(pos: THREE.Vector3, dist = 6, height = 2, yaw = 0, dur = 4): CamShot {
    const p = pos.clone().add(new THREE.Vector3(Math.sin(yaw) * dist, height, Math.cos(yaw) * dist));
    return { duration: dur, pos: p, look: pos.clone().add(new THREE.Vector3(0, 1.5, 0)), fov: 50 };
  }
}
