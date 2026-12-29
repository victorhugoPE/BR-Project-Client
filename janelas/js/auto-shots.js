// Auto shots: liga sozinho o soulshot e o spiritshot do grade da arma
// equipada sempre que houver um na bolsa (desktop e mobile usam o mesmo
// main.js, então a rotina vale para os dois).
//
// Regras do servidor (servidor handler/items/SoulShots.java, SpiritShot.java,
// BlessedSpiritShot.java): o shot só carrega se o grade bater com o
// crystal grade da arma; com grade errado o automático fica ligado mas não
// dispara. Arma sem soulshot_count o servidor desliga o automático sozinho
// (ExAutoSoulShot false) — isso vira "recusado" para aquela arma, senão a
// rotina religaria a cada mudança de inventário.
//
// Decisões do dono (2026-12-13): pelo grade da arma; soulshot e spiritshot
// (Blessed primeiro); se o jogador desligar na mão, religa no próximo
// gatilho (inventário mudou ou troca de arma).

const KINDS = ['soulshot', 'spiritshot'];
const RESEND_MS = 3000;   // não repete o mesmo pedido enquanto o servidor não responde

/** itemmeta grade ('NG','D'..'S') → shots.json grade (null = sem grade). */
export function shotGradeOf(weaponGrade) {
  if (weaponGrade === 'NG' || weaponGrade == null) return null;
  return weaponGrade;
}

/**
 * Decide o que ligar e desligar. Puro: não envia nada.
 * @param {object} p
 * @param {string|null|undefined} p.weaponGrade grade da arma ('NG','D'..), undefined = sem arma
 * @param {Array<{itemId:number,count:number}>} p.items inventário
 * @param {Set<number>} p.active shots com automático ligado (verdade do servidor)
 * @param {object} p.shots shots.json {itemId: {kind, blessed, grade}}
 * @param {Set<number>} [p.refused] shots que o servidor recusou para esta arma
 * @returns {{enable:number[], disable:number[]}}
 */
export function planAutoShots({ weaponGrade, items, active, shots, refused = new Set() }) {
  const plan = { enable: [], disable: [] };
  if (weaponGrade === undefined || !shots) return plan;
  const grade = shotGradeOf(weaponGrade);
  const owned = new Map();
  for (const it of items) {
    if (shots[it.itemId] && it.count > 0) owned.set(it.itemId, (owned.get(it.itemId) || 0) + it.count);
  }
  for (const kind of KINDS) {
    const ofKind = id => shots[id]?.kind === kind;
    // Shot ligado de outro grade não dispara com esta arma: desliga.
    for (const id of active) {
      if (ofKind(id) && shots[id].grade !== grade) plan.disable.push(id);
    }
    const matching = [...owned.keys()].filter(id => ofKind(id) && shots[id].grade === grade);
    if (matching.some(id => active.has(id))) continue;
    const pick = matching
      .filter(id => !refused.has(id))
      .sort((a, b) => (shots[b].blessed ? 1 : 0) - (shots[a].blessed ? 1 : 0)
        || owned.get(b) - owned.get(a) || a - b)[0];
    if (pick != null) plan.enable.push(pick);
  }
  return plan;
}

export class AutoShots {
  /**
   * @param {object} deps
   * @param {(itemId:number, enable:boolean)=>void} deps.send RequestAutoSoulShot
   * @param {()=>Set<number>} deps.getActive shots ligados segundo o servidor
   * @param {()=>Array<{itemId:number,count:number}>} deps.getItems inventário
   * @param {()=>Promise<object>} deps.loadShots shots.json
   * @param {()=>Promise<object>} deps.loadItemMeta itemmeta.json
   * @param {()=>number} [deps.now]
   */
  constructor({ send, getActive, getItems, loadShots, loadItemMeta, now = () => Date.now() }) {
    Object.assign(this, { send, getActive, getItems, loadShots, loadItemMeta, now });
    this.reset();
  }

  reset() {
    this.weaponId = null;        // itemId da mão direita; 0/null = sem arma
    this.refused = new Set();    // recusados pelo servidor para esta arma
    this.requested = new Map();  // itemId → {enable, at} pedidos nossos ou do jogador
    this.generation = (this.generation || 0) + 1;
  }

  setWeapon(itemId) {
    const id = itemId || 0;
    if (id === this.weaponId) return;
    this.weaponId = id;
    this.refused.clear();
    this.evaluate();
  }

  /** O jogador clicou no shot: o "desligado" que vier não é recusa do servidor. */
  noteManual(itemId, enable) {
    this.requested.set(itemId, { enable, at: this.now() });
  }

  /** ExAutoSoulShot. Desligado sem pedido nosso/do jogador = servidor recusou. */
  onServerState(itemId, enabled) {
    const req = this.requested.get(itemId);
    this.requested.delete(itemId);
    if (!enabled && !(req && req.enable === false)) this.refused.add(itemId);
  }

  async evaluate() {
    const generation = this.generation;
    if (!this.weaponId) return;
    const [shots, meta] = await Promise.all([this.loadShots(), this.loadItemMeta()]);
    if (generation !== this.generation || !shots || !meta || !this.weaponId) return;
    const weaponGrade = meta[this.weaponId]?.grade;
    if (weaponGrade === undefined) return;
    const plan = planAutoShots({ weaponGrade, items: this.getItems(), active: this.getActive(),
      shots, refused: this.refused });
    for (const id of plan.disable) this._request(id, false);
    for (const id of plan.enable) this._request(id, true);
  }

  _request(itemId, enable) {
    const prev = this.requested.get(itemId), t = this.now();
    if (prev && prev.enable === enable && t - prev.at < RESEND_MS) return;
    this.requested.set(itemId, { enable, at: t });
    this.send(itemId, enable);
  }
}
