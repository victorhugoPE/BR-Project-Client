// Presentation order of a SystemMessage, as in the original client
// (nwindow/00012.c:28919-28960): group 4 (popup) opens a popup and does
// nothing else; every other group adds the chat line, then plays the message
// `sound` (2D interface sound), then its `voice` (2D voice). A message with a
// screen window (WindowType != 0) also shows the on-screen message
// (OnScreenMessageWnd.uc:398-452; text OnScrMsg, LifeTime seconds).
// Pure: the caller supplies the effects. Empty sound/voice are no-ops.
export const SYSMSG_KIND_POPUP = 4;

export function planSysMsg(entry) {
  if (entry?.kind === SYSMSG_KIND_POPUP) return [{ step: 'popup' }];
  const steps = [{ step: 'chat' }];
  if (entry?.sound) steps.push({ step: 'sound', ref: entry.sound });
  if (entry?.voice) steps.push({ step: 'voice', name: entry.voice });
  if (entry?.screen?.window) {
    const { text, lifetime, font, animation, background, window } = entry.screen;
    steps.push({ step: 'screen', window, font, animation, background,
      text: text || '', timeMs: (lifetime || 0) * 1000 });
  }
  return steps;
}

/** Runs the plan in order; `io` = { chat, popup, sound, voice, screen }. */
export function presentSysMsg(entry, io) {
  for (const s of planSysMsg(entry)) {
    if (s.step === 'popup') io.popup?.();
    else if (s.step === 'chat') io.chat?.();
    else if (s.step === 'sound') io.sound?.(s.ref);
    else if (s.step === 'voice') io.voice?.(s.name);
    else io.screen?.(s);
  }
}
