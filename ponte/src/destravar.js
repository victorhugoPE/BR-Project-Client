// Destravar: leva à cidade quem ficou preso ou caiu do mapa. É o /unstuck do Interlude (comando 52);
// a espera e as proibições (cerco, olimpíada, chefe) são do servidor.
import { confirmDialog } from '../ui/confirm-dialog.js';
import { COMANDOS_DO_SERVIDOR } from './comandos.js';

export async function destravar({ enviar, avisar, disponivel, confirmar = confirmDialog }) {
  if (!disponivel()) { avisar('Destravar ainda não funciona neste servidor: falta a atualização do gateway.'); return; }
  const sim = await confirmar({ title: 'Destravar', confirmLabel: 'Destravar',
    text: 'Use se o personagem ficou preso ou caiu do mapa. Ele vai para a cidade depois de 5 minutos parado; andar ou levar um golpe cancela.' });
  if (sim) enviar('userCommand', { id: COMANDOS_DO_SERVIDOR['/unstuck'] });
}
