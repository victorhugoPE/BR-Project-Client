// Small non-blocking "new version" notice (Silent Dark look). Top centre, above
// every HUD layer (dono, 2026-12-13: no canto inferior esquerdo o celular o
// escondia sob a área do joystick); the page keeps running. Reloads only when
// the player clicks the button.

export function showUpdateNotice({ onReload, parent = document.body, doc = document } = {}) {
  if (doc.getElementById('l2-update-notice')) return null;
  const box = doc.createElement('div');
  box.id = 'l2-update-notice';
  box.setAttribute('role', 'status');
  box.style.cssText = 'position:fixed;left:50%;top:max(8px, env(safe-area-inset-top));transform:translateX(-50%);' +
    'z-index:10060;display:flex;align-items:center;gap:8px;white-space:nowrap;' +
    'padding:6px 10px;border-radius:6px;background:rgba(8,11,16,0.88);border:1px solid rgba(250,204,21,0.3);' +
    'color:#e5e7eb;font:12px -apple-system,"Segoe UI",sans-serif;box-shadow:0 2px 10px rgba(0,0,0,0.5);';
  const text = doc.createElement('span');
  text.textContent = 'Nova versão disponível';
  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = 'Recarregar';
  button.style.cssText = 'cursor:pointer;padding:3px 10px;border-radius:4px;border:1px solid rgba(250,204,21,0.5);' +
    'background:rgba(250,204,21,0.12);color:#fde047;font:inherit;font-weight:600;';
  button.addEventListener('click', () => onReload?.());
  box.append(text, button);
  parent.appendChild(box);
  return box;
}
