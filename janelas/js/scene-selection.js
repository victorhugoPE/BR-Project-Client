export function chooseInitialScene(scenes) {
  if (!Array.isArray(scenes) || scenes.length === 0) return null;
  if (scenes.includes('20_22')) return '20_22';
  return scenes[0];
}
