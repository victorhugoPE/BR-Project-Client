// Junta as preferências da conta, os lugares das janelas e os botões de voltar ao padrão.
import { criarLugares } from './lugares.js';
import { ligarPreferencias } from './preferencias.js';
import { WndMgr } from '../ui/wndmgr.js';
import { loadWheelLayout } from '../ui/wheel-layout.js';
import { ler } from './botoes-soltos.js';
import { botaoComConfirmacao, videoAoPadrao } from './opcoes-padrao.js';

const MAPA_DE_FABRICA = 192;   // DESKTOP_MAP do radarwnd.js

export function ligarConta(app, { nome, pecas = [], celular }) {
  const ui = app.ui;
  const lugares = celular ? null : criarLugares(ui);
  const conta = { gatewayNovo: false };   // só o gateway novo responde às preferências

  function porNaTela(tudo) {
    if (tudo) {
      const ow = ui.optionWnd;
      if (ow) {
        ow.settings = ow._loadSettings();
        ow.settings.atmoMode = 'server';     // como na criação da janela (montar.mjs)
        conta.mostrarNivel?.();              // o nível é do aparelho, não da conta
        ow._applyAll();
        for (const [chave, valor] of Object.entries(ow.settings)) window.__ponte.opcao(chave, valor);
        window.__ponte.horaDoEndereco?.();
        if (ow.win.visible) ow._render();
      }
      const roda = app.world.mobileControls;
      if (celular) {
        roda?.applyWheelLayout(loadWheelLayout());
        if (roda) roda.invertCamera = ler(localStorage, 'brpc.camInvert') === '1';
      } else {
        ui.chat?.setKeyMode?.(ler(localStorage, 'brpc.chatKeyMode') === 'chat' ? 'chat' : 'wasd');
        ui.radarWnd?.setMapSize?.(ui.radarWnd._savedSize());
      }
    }
    if (celular) return;
    for (const p of pecas) p.restaurar();
    lugares.aplicar(tudo);
  }
  ligarPreferencias(app.world.net, {
    perfil: celular ? 'celular' : 'pc', nome, aplicar: porNaTela,
    aoLigar: () => { conta.gatewayNovo = true; const nota = ui.optionWnd?.root.querySelector('.ow-side-note'); if (nota) nota.textContent = 'As mudanças valem na hora e ficam na sua conta, em qualquer navegador.'; },
  });

  const pe = ui.optionWnd?.root.querySelector('.ow-foot-btns');
  if (!pe) return conta;
  const antes = pe.children[0];
  const video = botaoComConfirmacao(document, pe, 'Vídeo no padrão', () => videoAoPadrao(ui.optionWnd));
  pe.insertBefore(video, antes);
  if (celular) return conta;
  const voltar = () => lugares.voltarAoPadrao([
    () => ui.chat?.tamanhoDeFabrica?.(),
    () => ui.radarWnd?.setMapSize?.(MAPA_DE_FABRICA),
    ...pecas.map(p => () => p.voltar()),
  ]);
  WndMgr.resetAll = voltar;      // o Alt+Enter do cliente anterior faz o mesmo que o botão
  const janelas = botaoComConfirmacao(document, pe, 'Janelas no padrão', voltar);
  pe.insertBefore(janelas, video);
  return conta;
}
