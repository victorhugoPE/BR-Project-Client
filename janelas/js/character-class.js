// Class and model of a playable character, without loading any model.

export function isMysticClass(classId) {
  return (
    (classId >= 10 && classId <= 17) ||
    (classId >= 25 && classId <= 30) ||
    (classId >= 38 && classId <= 43) ||
    (classId >= 49 && classId <= 52) ||
    (classId >= 94 && classId <= 98) ||
    (classId >= 103 && classId <= 105) ||
    (classId >= 110 && classId <= 112) ||
    (classId >= 115 && classId <= 116)
  );
}

export function getModelIdForChar(race, sex, classId) {
  const isMystic = isMysticClass(classId);
  const s = sex === 1 ? 'f' : 'm';
  switch (race) {
    case 0: return isMystic ? `human_mystic_${s}` : `human_fighter_${s}`;
    case 1: return `elf_${s}`;
    case 2: return `darkelf_${s}`;
    case 3: return isMystic ? `orc_mystic_${s}` : `orc_fighter_${s}`;
    case 4: return `dwarf_${s}`;
    default: return `human_fighter_${s}`;
  }
}
