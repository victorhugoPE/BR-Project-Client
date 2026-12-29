// Pure state of the own pet / servitor (the server owns the truth). No DOM.

export const PET = 2;       // summonType: Pet.getSummonType
export const SERVITOR = 1;

/** Order ids of RequestActionUse for each summon type. */
export function orderIds(summonType) {
  return summonType === PET
    ? { attack: 16, stop: 17, follow: 15, pickup: 18, move: 54, dismiss: 19 }
    : { attack: 22, stop: 23, follow: 21, pickup: null, move: 53, dismiss: 52 };
}

/** actionname.json rows this summon can use: the generic ones (-2) and those of its npc. */
export function petActions(list, pet) {
  const category = pet.summonType === PET ? 4 : 5;
  return list.filter(a => a.category === category
    && (a.category2 || []).some(n => n === -2 || n === pet.npcId));
}

/** Food of a pet, or remaining lifetime (ms) of a servitor. */
export function fedLabel(pet) {
  if (!pet.maxFed) return '';
  if (pet.summonType === PET) return `Comida ${Math.round((pet.fed / pet.maxFed) * 100)}%`;
  const s = Math.max(0, Math.round(pet.fed / 1000));
  return `Tempo ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function expFraction(pet) {
  const span = pet.expNextLevel - pet.expThisLevel;
  return span > 0 ? Math.max(0, Math.min(1, (pet.exp - pet.expThisLevel) / span)) : 0;
}

export function createPetModel() {
  const state = { pet: null, items: new Map(), buffs: [] };
  // PartySpelled of the summon can arrive before its PetInfo
  let early = null;
  const mine = (id) => state.pet && state.pet.id === id;

  return {
    state,
    reset() { state.pet = null; state.items = new Map(); state.buffs = []; early = null; },
    info(msg) {
      const { op, ...data } = msg;
      if (state.pet && !mine(data.id)) this.reset();
      state.pet = { ...state.pet, ...data };
      if (early?.id === data.id) { state.buffs = early.effects; early = null; }
    },
    status(msg) {
      if (!mine(msg.id)) return false;
      const { op, ...data } = msg;
      state.pet = { ...state.pet, ...data };
      return true;
    },
    time({ maxTime, remaining }) {
      if (!state.pet || state.pet.summonType !== SERVITOR) return false;
      state.pet = { ...state.pet, fed: remaining, maxFed: maxTime };
      return true;
    },
    remove(id) {
      if (!mine(id)) return false;
      this.reset();
      return true;
    },
    /** @returns {boolean} true when these are the summon's effects */
    spelled({ id, effects }) {
      if (mine(id)) { state.buffs = effects; return true; }
      if (!state.pet) early = { id, effects };
      return false;
    },
    setItems(items) { state.items = new Map(items.map(i => [i.objectId, i])); },
    updateItems(changes) {
      const items = new Map(state.items);
      for (const { state: change, ...item } of changes) {
        if (change === 3) items.delete(item.objectId);   // ItemState.REMOVED
        else items.set(item.objectId, item);
      }
      state.items = items;
    },
  };
}
