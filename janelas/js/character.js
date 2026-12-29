// Ponte: o personagem da página não tem modelo. Guarda o que as janelas leem (lugar,
// morto, velocidades); o corpo é desenhado pelo motor.
import { Vector3 } from 'three';

export class Character {
  constructor() {
    this.group = {
      position: new Vector3(), rotation: { x: 0, y: 0, z: 0 }, visible: true, userData: {},
      add() {}, remove() {}, getObjectByName() { return null; }, traverse() {},
    };
    this.group.userData.personagem = this;   // o palco das telas lê o que ela vestiu
    this.vestes = {};
    this.rosto = null;
    this.heightM = 0.46;
    this.collisionHeight = 23;
    this.collisionRadius = 9;
    this.modelId = null;
    this.dead = false;
    this.target = null;
    this.targetPawn = null;
    this.approachDistance = 0;
    this.moveAnim = 'run';
    this.runSpeed = 1.2;
    this.walkSpeed = 0.8;
    this.desiredYaw = null;
    this.nativeCast = null;
    this.nativeWait = null;
    this.sweepable = null;
    this.sweepableRaw = null;
    this.selfNameplate = null;
    this.mixer = null;
    this.abnormalVFX = { setHero() {} };
  }

  load(url) {
    this.modelId = /([^/]+)\.gltf/.exec(url || '')?.[1] ?? this.modelId;
    return Promise.resolve();
  }
  setTarget(p) { this.target = p; }
  clearTarget() { this.target = null; this.targetPawn = null; }
  setWaitType() {}
  setSpeeds() {}
  setWeapon(id) { this.vestes.rhand = id; }
  setOffhand(id) { this.vestes.lhand = id; }
  setArmor(a) { Object.assign(this.vestes, a); return Promise.resolve(); }
  setAppearance(a) { if (a?.face != null) this.rosto = a.face; return Promise.resolve(); }
  cancelAppearance() {}
  setAbnormalStatus() {}
  cancelCast() {}
  attackSwing() {}
  faceTarget() {}
  socialEmote() {}
  oneShot() {}
  update() {}
}
Character.noPawnLight = true;
