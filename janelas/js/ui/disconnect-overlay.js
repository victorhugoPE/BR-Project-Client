// Tela de desconexão: escurece o jogo inteiro e diz por que o personagem saiu.
// Motivos: 'duplicate' (outra sessão entrou na conta — systemmsg 421),
// 'closed' (ServerClose), 'server' (o servidor caiu sem avisar) e 'lost' (a conexão com o
// gateway caiu ou ficou muda). "Reconectar" recarrega a página: o F5 usa a
// chave de sessão da aba e volta ao mesmo personagem enquanto ela valer.

export const DISCONNECT_TEXT = Object.freeze({
  duplicate: {
    title: 'Personagem desconectado',
    body: 'Outra sessão entrou nesta conta.',
  },
  closed: {
    title: 'Servidor fechando',
    body: 'O servidor encerrou a sua sessão (desligamento, reinício ou expulsão). Tente de novo em instantes.',
  },
  server: {
    title: 'Servidor indisponível',
    body: 'O servidor do jogo encerrou a conexão.',
  },
  lost: {
    title: 'Conexão perdida',
    body: 'O personagem perdeu a conexão com o servidor.',
  },
});

/** Motivo da tela a partir do aviso do gateway (se houve) e do fechamento. */
export function disconnectReason(gatewayReason) {
  return DISCONNECT_TEXT[gatewayReason] ? gatewayReason : 'lost';
}

/**
 * @param {'duplicate'|'closed'|'server'|'lost'} reason
 * @param {{ canReconnect: boolean, onReconnect: () => void, onLogin: () => void }} actions
 */
export function showDisconnectOverlay(reason, { canReconnect, onReconnect, onLogin }) {
  const text = DISCONNECT_TEXT[reason] || DISCONNECT_TEXT.lost;
  document.getElementById('brpc-disconnect')?.remove();
  const root = document.createElement('div');
  root.id = 'brpc-disconnect';
  root.setAttribute('role', 'alertdialog');
  root.setAttribute('aria-modal', 'true');
  root.innerHTML = `
    <div class="dc-panel">
      <div class="dc-title">◆ ${text.title} ◆</div>
      <div class="dc-body">${text.body}</div>
      <div class="dc-actions">
        ${canReconnect ? '<button type="button" class="dc-btn dc-primary" data-act="reconnect">Reconectar</button>' : ''}
        <button type="button" class="dc-btn" data-act="login">Ir para o login</button>
      </div>
    </div>`;
  root.querySelector('[data-act="login"]').addEventListener('click', onLogin);
  root.querySelector('[data-act="reconnect"]')?.addEventListener('click', onReconnect);
  // nada atrás da tela recebe toque, clique ou tecla
  for (const type of ['pointerdown', 'touchstart', 'wheel', 'contextmenu']) {
    root.addEventListener(type, (e) => e.stopPropagation(), { passive: type !== 'contextmenu' });
  }
  document.body.appendChild(root);
  root.querySelector('.dc-btn')?.focus();
  return root;
}
