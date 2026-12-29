// Tabela de seres da página (`app.world.entities`): alimentada pelas mensagens do servidor
// e corrigida pela `Situacao` do motor. Nada é desenhado aqui.
import { Vector3 } from 'three';
import { l2ToThree, l2HeadingToThreeYaw, L2_TO_M } from '../coords.js';

const ALTURA_PADRAO = 0.46;

/** Posição de um ser: a projeção na tela dela vem do motor (tela.js). */
export function posicaoDe(id, alturaM) {
  const p = new Vector3();
  p.seguir = { id, altura: alturaM * 1.1 };
  return p;
}

export function mover(e, x, y, z) {
  l2ToThree(x || 0, y || 0, z || 0, e.group.position);
}

function novoSer(id, kind, msg) {
  const heightM = msg.collisionHeight > 0 ? msg.collisionHeight * 2 * L2_TO_M : ALTURA_PADRAO;
  const ser = {
    id, kind, heightM,
    name: msg.name, level: msg.level ?? null, npcId: msg.npcId, classId: msg.classId, race: msg.race, sex: msg.sex,
    dead: !!msg.dead,
    isAttackable: msg.isAttackable === undefined ? null : !!msg.isAttackable,
    npcType: null,
    collisionRadius: msg.collisionRadius, collisionHeight: msg.collisionHeight,
    ownerId: msg.ownerId, summonerId: msg.summonerId,
    selectedTargetId: null, _losHidden: false, _losNameHidden: false,
    group: { position: posicaoDe(id, heightM), rotation: { x: 0, y: 0, z: 0 }, visible: true, userData: { entityId: id }, traverse() {} },
    setAbnormalStatus() {},
    cancelSkill() {},
  };
  mover(ser, msg.x, msg.y, msg.z);
  ser.group.rotation.y = l2HeadingToThreeYaw(msg.heading || 0);
  return ser;
}

export class Seres {
  constructor() {
    this.entities = new Map();
    this.manifest = [];
    this._npcgrp = null;
  }

  _tipos() {
    this._npcgrp ??= fetch('/gamedata/npcgrp.json').then(r => (r.ok ? r.json() : []))
      .then(linhas => new Map((Array.isArray(linhas) ? linhas : []).map(l => [String(l.npc_id), l.type])))
      .catch(() => new Map());
    return this._npcgrp;
  }

  linkStats() { return {}; }   // saltos e correções são do motor
  getEntity(id) { return this.entities.get(id); }
  has(id) { return this.entities.has(id); }
  all() { return [...this.entities.values()]; }
  clear() { this.entities.clear(); }
  remove(id) { this.entities.delete(id); }

  addPlayer(msg) {
    const antes = this.entities.get(msg.id);
    if (!antes) { this.entities.set(msg.id, novoSer(msg.id, 'player', msg)); return; }
    // como no cliente anterior, um CharInfo repetido não troca quem já está lá
    antes.collisionRadius = msg.collisionRadius;
    antes.collisionHeight = msg.collisionHeight;
    if (msg.dead != null) antes.dead = !!msg.dead;
  }

  addNpc(msg) {
    const antes = this.entities.get(msg.id);
    const ser = novoSer(msg.id, 'npc', msg);
    if (antes?.kind === 'npc' && antes.npcId === msg.npcId) {
      // NpcInfo repetido: um cadáver só revive com Revive
      ser.dead = ser.dead || antes.dead;
      ser.npcType = antes.npcType;
    }
    this.entities.set(msg.id, ser);
    this._tipos().then(tipos => { ser.npcType = tipos.get(String(ser.npcId)) || ser.npcType; });
  }

  addDrop(msg, name) {
    if (this.has(msg.id)) return undefined;
    const ser = novoSer(msg.id, 'drop', { ...msg, name, collisionHeight: 4 });
    ser.itemId = msg.itemId;
    ser.count = msg.count;
    this.entities.set(msg.id, ser);
    return ser;
  }

  setNpcName(id, name) {
    const e = this.getEntity(id);
    if (e?.kind === 'npc' && name) e.name = name;
  }

  _virar(id, rumo) {
    const e = this.getEntity(id);
    if (e && rumo != null) e.group.rotation.y = l2HeadingToThreeYaw(rumo);
  }

  _ir(msg, x = msg.x, y = msg.y, z = msg.z) {
    const e = this.getEntity(msg.id);
    if (e && x != null && y != null) mover(e, x, y, z);
  }

  move(msg) { this._ir(msg); this._virar(msg.id, msg.heading); }
  place(msg) { this._ir(msg); this._virar(msg.id, msg.heading); }
  validate(msg) { this._ir(msg); this._virar(msg.id, msg.heading); }
  stopRemote(msg) { this._ir(msg); this._virar(msg.id, msg.heading); }
  glideTo(id, msg) { this._ir(msg); this._virar(id, msg.heading); }

  die(id) { const e = this.getEntity(id); if (e) e.dead = true; }
  revive(id) { const e = this.getEntity(id); if (e) e.dead = false; }
  setWaitType(id, waitType) { const e = this.getEntity(id); if (e) e.waitType = waitType; }
  setMoveMode(id, running) { const e = this.getEntity(id); if (e) e.running = running; }
  setRide(msg) { const e = this.getEntity(msg.id); if (e) e.riding = !!msg.riding; }

  // Animação e efeito são do motor, que recebe as mesmas mensagens.
  noteSnap() {}
  attackFlash() {}
  hitReaction() {}
  retireNpcWait() {}
  skillFlash() {}
  socialFlash() {}
  cancelCast() {}
  setEffectPlayer() {}
  resetNpcWorldEntry() {}
  beginNpcWorldEntry() { return {}; }
  setNpcWorldScene() {}

  /** Lugares que o motor informou (medidas do L2). */
  situacao(seres) {
    for (const l of seres) {
      const e = this.entities.get(l.id);
      if (!e) continue;
      mover(e, l.x, l.y, l.z);
      e.group.rotation.y = l2HeadingToThreeYaw(l.rumo);
    }
  }
}
