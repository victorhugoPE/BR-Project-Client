// StaticObject (0x99): the server binds an objId to a static map object id
// (thrones, siege-arena plates, castle control panels). The object itself is a map
// actor; this table is the objId -> staticId mapping an Action on it needs.
const byObjId = new Map();

export const StaticObjects = {
  set(objId, staticId) { byObjId.set(objId, staticId); },
  staticIdOf(objId) { return byObjId.get(objId) ?? null; },
  has(objId) { return byObjId.has(objId); },
  get size() { return byObjId.size; },
  clear() { byObjId.clear(); },
};
