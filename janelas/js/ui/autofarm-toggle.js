// Mobile AUTOFARM toggle (server `.farmmobile on|off` voiced command, added
// 2026-12-16 for this button: no HTML window, skills taken from the mobile
// skill wheel, classified by type on the server).
//
// The server is authoritative: it sets the player's TEAM to 2 (red) while the
// autofarm runs and back to 0 when it stops (command, death, time end...).
// The button therefore lights up ONLY from the UserInfo team value; a tap just
// sends the command. Pure controller (injectable clock/timers) so it can be
// unit-tested without a DOM; main.js wires it to the button and the net.

export const AUTOFARM_START = '.farmmobile on';
export const AUTOFARM_STOP = '.farmmobile off';
export const TEAM_RED = 2;
export const TAP_DEBOUNCE_MS = 800;   // ignore taps while waiting for the server
export const START_TIMEOUT_MS = 3000; // no team=2 after a start -> back to off
export const HTML_SUPPRESS_MS = 3000; // safety net: .farmmobile sends no page, swallow one if it ever does

// Bypass links that only the server autofarm page carries
// (game/data/html-en/command/autofarm/*.htm). Normal NPC/command pages never
// use these.
const AUTOFARM_HTML_RE = /user_changeSkillType|user_editSummonSkills|user_buyfarmTime|user_autofarm|\.autofarm|\.farmstart|\.farmstop|user_acp/i;

export function isAutofarmHtml(html) {
  return AUTOFARM_HTML_RE.test(html || '');
}

/**
 * @param {{ send: (text: string) => boolean, onChange?: (state: {on: boolean, pending: boolean}) => void,
 *   now?: () => number, setTimer?: Function, clearTimer?: Function }} deps
 */
export function createAutofarmToggle({
  send,
  onChange = () => {},
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (t) => clearTimeout(t),
}) {
  let on = false;
  let pending = false;
  let lastTap = -Infinity;
  let suppressUntil = 0;
  let timer = null;

  const emit = () => onChange({ on, pending });
  const clearPending = () => {
    if (timer !== null) { clearTimer(timer); timer = null; }
    pending = false;
  };

  return {
    get on() { return on; },
    get pending() { return pending; },
    /** One tap: off -> `.farmmobile on`, on -> `.farmmobile off`. Returns the command sent or null. */
    tap() {
      const t = now();
      if (pending || t - lastTap < TAP_DEBOUNCE_MS) return null;
      const cmd = on ? AUTOFARM_STOP : AUTOFARM_START;
      if (!send(cmd)) return null;
      lastTap = t;
      suppressUntil = t + HTML_SUPPRESS_MS;
      if (cmd === AUTOFARM_START) {
        pending = true;
        timer = setTimer(() => { timer = null; pending = false; emit(); }, START_TIMEOUT_MS);
        emit();
      }
      return cmd;
    },
    /** UserInfo team value (0 none, 1 blue, 2 red). */
    setTeam(team) {
      const next = team === TEAM_RED;
      if (next) clearPending();
      if (next === on && !next) return;
      on = next;
      emit();
    },
    /** True (once) when this NpcHtmlMessage is the autofarm page answering a button tap. */
    consumeHtml(html) {
      if (now() > suppressUntil || !isAutofarmHtml(html)) return false;
      suppressUntil = 0;
      return true;
    },
  };
}
