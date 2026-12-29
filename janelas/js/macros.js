// macros.js — the server's macros: limits, line encoding, list assembly and execution.
// Pure logic (no DOM): the window is ui/macrownd.js, the wiring app/friends.js.

export const MAX_MACROS = 24;      // MacroListWnd.uc MACRO_MAX_COUNT
export const MAX_LINES = 12;       // MacroEditWnd.uc MACROCOMMAND_MAX_COUNT
export const MAX_NAME = 12, MAX_DESC = 32, MAX_ACRONYM = 4;
export const MAX_STORED = 255;     // server column: "type,d1,d2,cmd;" per line
export const ICON_COUNT = 7;       // wire values 0..6 = L2UI.MacroWnd.Macro_Icon1..7
const MAX_DELAY_S = 300;
const SKILL = 1, ACTION = 3, SHORTCUT = 4;
const ACTION_COMMANDS = { '/attack': 2, '/nexttarget': 4, '/pickup': 5, '/assist': 6 };

const unquote = s => s.trim().replace(/^"(.*)"$/, '$1').trim();
const skillName = line => /^\/(?:useskill|skill|uses)\s+(.+)$/i.exec(line)?.[1];
const shortcutRef = line => /^\/useshortcut\s+(\d+)\s+(\d+)/i.exec(line);

/** A typed line as the server stores it. `skills`: [{id, name}] the player knows. */
export function encodeLine(line, skills = []) {
  const cmd = line.trim();
  const wanted = skillName(cmd);
  if (wanted) {
    const name = unquote(wanted).toLowerCase();
    const skill = skills.find(s => s.name.toLowerCase() === name);
    if (skill) return { type: SKILL, d1: skill.id, d2: 0, cmd };
  }
  const ref = shortcutRef(cmd);
  if (ref) return { type: SHORTCUT, d1: Number(ref[1]), d2: Math.min(255, Number(ref[2])), cmd };
  return { type: ACTION, d1: 0, d2: 0, cmd };   // text command, as the server's starter macros
}

export const storedLength = commands => commands
  .reduce((n, c) => n + `${c.type},${c.d1},${c.d2}${c.cmd ? ',' : ''}${c.cmd};`.length, 0);

/** Why the server would refuse or corrupt this macro, or null. */
export function macroError({ name, desc = '', acronym = '', commands = [] }, others = []) {
  if (!name) return 'Dê um nome à macro.';
  if (name.length > MAX_NAME) return `O nome tem no máximo ${MAX_NAME} letras.`;
  if (desc.length > MAX_DESC) return `A descrição tem no máximo ${MAX_DESC} letras.`;
  if (acronym.length > MAX_ACRONYM) return `A sigla tem no máximo ${MAX_ACRONYM} letras.`;
  if (others.some(m => m.name.toLowerCase() === name.toLowerCase())) return 'Já existe uma macro com esse nome.';
  if (commands.length > MAX_LINES) return `No máximo ${MAX_LINES} linhas.`;
  if (commands.some(c => /[,;]/.test(c.cmd))) return 'As linhas não podem ter vírgula nem ponto e vírgula.';
  if (storedLength(commands) > MAX_STORED) return 'Comandos longos demais: encurte ou tire linhas.';
  return null;
}

/** SendMacroList sends one packet per macro; a revision is complete at `count`. */
export class MacroList {
  constructor() { this.reset(); }
  reset() { this.macros = []; this._revision = null; this._batch = new Map(); }
  /** @returns {boolean} true when `macros` changed */
  apply({ revision, count, macro }) {
    if (revision !== this._revision) { this._revision = revision; this._batch = new Map(); }
    if (macro) this._batch.set(macro.id, macro);
    if (this._batch.size < count) return false;
    this.macros = [...this._batch.values()].sort((a, b) => a.id - b.id);
    return true;
  }
  get(id) { return this.macros.find(m => m.id === id) || null; }
}

/** What one stored line does. */
export function planLine({ type, d1 = 0, d2 = 0, cmd = '' }) {
  const line = String(cmd).trim();
  const delay = /^\/delay\s+(\d+)/i.exec(line);
  if (delay) return { kind: 'delay', seconds: Math.min(MAX_DELAY_S, Number(delay[1])) };
  if (type === SKILL && d1 > 0) return { kind: 'skill', id: d1 };
  if (type === ACTION && d1 > 0) return { kind: 'action', id: d1 };
  const ref = shortcutRef(line);
  if (ref) return { kind: 'shortcut', page: Number(ref[1]), slot: Number(ref[2]) };
  if (type === SHORTCUT && !line) return { kind: 'shortcut', page: d1, slot: d2 };
  const skill = skillName(line);
  if (skill) return { kind: 'skillName', name: unquote(skill) };
  const target = /^\/target\s+(.+)$/i.exec(line);
  if (target) return { kind: 'target', name: unquote(target[1]) };
  const action = ACTION_COMMANDS[line.toLowerCase()];
  if (action != null) return { kind: 'action', id: action };
  return line ? { kind: 'text', text: line } : null;
}

/** Runs one macro at a time; a new one replaces it, and so does death (cancel). */
export class MacroRunner {
  constructor(exec, timers = globalThis) {
    this.exec = exec;
    this.timers = timers;
    this._timer = null;
    this._inStep = false;
  }
  run(macro) {
    if (this._inStep) return;   // a line that fires a macro: no recursion
    this.cancel();
    this._next(macro.commands.map(planLine).filter(Boolean), 0);
  }
  cancel() {
    if (this._timer != null) this.timers.clearTimeout(this._timer);
    this._timer = null;
    this._cancelled = true;
  }
  _next(steps, i) {
    this._timer = null;
    this._cancelled = false;
    for (; i < steps.length && !this._cancelled; i++) {
      const step = steps[i];
      if (step.kind === 'delay') {
        this._timer = this.timers.setTimeout(() => this._next(steps, i + 1), step.seconds * 1000);
        return;
      }
      this._inStep = true;
      try { this.exec(step); } finally { this._inStep = false; }
    }
  }
}

// Macros the player wrote before the server kept them (only in this browser).
const LEGACY_ICONS = ['normal', 'sword', 'dagger', 'bow', 'shield', 'heal', 'buff', 'magic', 'potion', 'scroll', 'star', 'skull'];
function localIcon(icon) {
  const original = /Macro_Icon(\d)/.exec(String(icon || ''))?.[1];
  if (original) return Math.min(ICON_COUNT, Math.max(1, Number(original))) - 1;
  const legacy = LEGACY_ICONS.indexOf(/macro_([a-z]+)\.png$/.exec(String(icon || ''))?.[1]);
  return legacy < 0 ? 0 : legacy % ICON_COUNT;
}

export function fromLocal(local, skills = []) {
  return {
    id: 0, name: String(local.name || '').slice(0, MAX_NAME), desc: String(local.desc || '').slice(0, MAX_DESC),
    acronym: '', icon: localIcon(local.icon),
    commands: (local.lines || []).filter(l => String(l).trim()).map(l => encodeLine(String(l), skills)),
  };
}

export const LOCAL_KEY = 'brpc_macros';
export const SENT_KEY = 'brpc_macros_enviadas';

/** Local macros the server does not have yet; those it has move to SENT_KEY (nothing is lost). */
export function pendingLocal(storage, serverMacros) {
  const read = key => { try { const v = JSON.parse(storage.getItem(key) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  const names = new Set(serverMacros.map(m => m.name.toLowerCase()));
  const local = read(LOCAL_KEY);
  const sent = local.filter(m => m?.sent && names.has(fromLocal(m).name.toLowerCase()));
  if (sent.length) {
    storage.setItem(SENT_KEY, JSON.stringify([...read(SENT_KEY), ...sent]));
    storage.setItem(LOCAL_KEY, JSON.stringify(local.filter(m => !sent.includes(m))));
  }
  return local.filter(m => m && !sent.includes(m) && !names.has(fromLocal(m).name.toLowerCase()));
}

/** Marks what is being sent, so it leaves the local list once the server lists it. */
export function markSent(storage, names) {
  try {
    const local = JSON.parse(storage.getItem(LOCAL_KEY) || '[]');
    storage.setItem(LOCAL_KEY, JSON.stringify(local.map(m => (names.includes(m?.name) ? { ...m, sent: true } : m))));
  } catch { /* storage unavailable: the offer just stays */ }
}
