// Liga o que as janelas ganharam no jogo novo. Os trechos trocados nos arquivos do cliente anterior estão
// em ponte/remendos-janelas.mjs.
import { vigiarAltura } from './caber.js';
import { alvoMudou, criarBotaoForcar, forcar, ligarForcar } from './forcar.js';
import { montarBotoes } from './renascer.js';
import { convidarComSaque } from './saque.js';
import { criarPlacarDeDuelo } from './duelo.js';
import { criarAjuda } from './ajuda.js';
import { criarAvisoDeMissao } from './missao.js';
import { activeWheelSlots } from '../ui/wheel-layout.js';
import { aoTrocarPagina, colocarNaBarra, colocarNaRoda, criarSeletorDePagina, irParaPagina, usarArranjo } from './paginas.js';
import { lembrarBarras } from './barras.js';
import { lembrarMacros } from './macros-da-roda.js';
import { lembrarOrdem } from './mochila.js';
import { arrumarInventario } from './inventario.js';
import { ligarAutofarmNoPC } from './autofarm-pc.js';
import { vestirMenu } from './menu-de-baixo.js';
import { ligarConta } from './conta.js';
import { porNaJanela } from './nivel.js';
import { CATEGORIES } from '../ui/options/option-defs.js';
import { criarMenuDoSistema } from './menu-do-sistema.js';
import { destravar } from './destravar.js';
import { criarGanhos, ganhoDaMensagem } from './ganhos.js';
import { itemInfo, itemMeta } from '../gamedata.js';
import { estilo } from './botoes-soltos.js';

// barra de exp: fio fino com marcas de 10%; no celular, 1 px mais fina que a do cliente anterior (2,5 px)
const AJUSTES = `
#l2-shortcutwnd .shortcut-exp-label { display: none; }
#l2-shortcutwnd .shortcut-exp-bar { background: rgba(6, 8, 10, .7); box-shadow: 0 0 0 1px rgba(0, 0, 0, .75), 0 1px 0 1px rgba(217, 194, 144, .16); border-radius: 2px; }
#l2-shortcutwnd .shortcut-exp-fill { background: linear-gradient(180deg, #a5ec8f, #3fae49 55%, #2a8237); box-shadow: 0 0 5px rgba(110, 224, 106, .45); }
#l2-shortcutwnd .shortcut-exp-bar::after { content: ''; position: absolute; inset: 0; background: repeating-linear-gradient(90deg, transparent 0 calc(10% - 1px), rgba(0, 0, 0, .55) calc(10% - 1px) 10%); }
body.mobile-mode #mobile-xp-bar { height: 1.5px; }
`;

export function ligarJanelasNovas(app, { motor }) {
  const net = app.world.net;
  const eu = () => app.session.selfId;

  // 1. janelas que cortavam os botões no celular
  const ui = app.ui;
  vigiarAltura(ui.tradeWnd?.win, () => ui.tradeWnd.okBtn);
  vigiarAltura(ui.storeWnd?.win, () => ui.storeWnd.okBtn, { sobra: 44 });   // o total fica junto dos botões
  vigiarAltura(ui.multiSellWnd?.win, () => ui.multiSellWnd.okBtn);
  vigiarAltura(ui.shopWnd?.win, () => ui.shopWnd.okButton, { sobra: 44 });

  // 4. forçar: o Ctrl vai ao motor (toque no mundo) e às magias (app/combat.js)
  let botao = null;
  ligarForcar({
    aoMudar: ligado => {
      motor.mandar({ tipo: 'tecla', codigo: 'ControlLeft', apertada: ligado });
      botao?.pintar();
    },
  });
  if (app.assets.MOBILE_CLIENT) botao = criarBotaoForcar(document);
  const combate = app.combat.combat;
  for (const nome of ['setTarget', 'clearTarget']) {
    const original = combate[nome].bind(combate);
    combate[nome] = (...args) => { original(...args); alvoMudou(combate.targetId ?? null); botao?.pintar(); };
  }
  // o motor solta as teclas quando a aba some
  document.addEventListener('visibilitychange', () => { if (document.hidden) { forcar(false); botao?.pintar(); } });

  // 6. onde renascer
  const renascer = tipo => { if (app.session.online) app.world.net.send('respawn', { type: tipo }); };
  net.on('die', msg => { if (msg.id === eu()) montarBotoes(document, msg.respawnOptions, renascer); });
  net.on('revive', msg => { if (msg.id === eu()) montarBotoes(document, null, renascer); });

  // 7. regra de saque no convite
  convidarComSaque(net, () => ui.optionWnd?.settings.partyLoot);

  // 8. placar do duelo
  criarPlacarDeDuelo(net, { eu });

  // 9. ajuda, aberta pelo menu do sistema
  let ajuda = null;
  ui.abrirAjuda = () => {
    ajuda ??= criarAjuda([
      ['Heróis', () => ui.heroTowerWnd?.toggle()],
      ['Comunidade', () => ui.boardWnd?.toggle()],
      ['Petição', () => ui.petitionWnd?.toggle()],
      ['Sete Selos', () => ui.sevenSignsWnd?.toggle()],
      ['Chefes e armas', () => ui.raidBossInfoWnd?.toggle()],
    ]);
    ajuda.show();
  };

  // 11. missão: aviso e "Ver no mapa"
  ui.questMark = criarAvisoDeMissao(id => ui.questWnd?.focusQuest(id));
  if (ui.questWnd) ui.questWnd.aoVerNoMapa = () => ui.minimapWnd?.show();

  // 12. as 10 páginas de atalhos no celular, e "Na barra" sempre à vista
  const nome = () => app.session.selfName;
  const roda = app.world.mobileControls;
  if (app.assets.MOBILE_CLIENT && roda) {
    usarArranjo(() => activeWheelSlots(roda.wheelLayout));
    const seletor = criarSeletorDePagina(document);
    const desenhar = roda.syncSkillWheel.bind(roda);
    // fica junto da roda, e some com ela
    const assentar = () => {
      const tela = roda.canvas;
      if (!tela?.parentElement) return;
      if (seletor.parentElement !== tela.parentElement) tela.parentElement.appendChild(seletor);
      const r = tela.getBoundingClientRect();
      seletor.style.cssText = 'position:fixed;display:flex;align-items:center;z-index:41;pointer-events:auto;border-radius:15px;'
        + 'background:rgba(14,16,20,.78);border:1px solid rgba(201,165,90,.45);'
        + `left:${Math.round(r.left - 86)}px;top:${Math.round(r.bottom - 40)}px;`;
    };
    roda.syncSkillWheel = async (...args) => { await desenhar(...args); assentar(); };
    aoTrocarPagina(() => roda.syncSkillWheel());
    roda.syncSkillWheel();
  }
  ui.naBarra = atalho => {
    const barra = ui.shortcutWnd;
    if (!barra?.ready) return false;
    return (app.assets.MOBILE_CLIENT ? colocarNaRoda : colocarNaBarra)(barra, atalho);
  };
  if (ui.shortcutWnd) ui.shortcutWnd.listarMacros = () => app.friends.macros?.() ?? [];

  // 13 e 14. o arranjo das barras (computador) e da mochila, por personagem
  const restaurar = ui.shortcutWnd && !app.assets.MOBILE_CLIENT ? lembrarBarras(ui.shortcutWnd, { nome }) : null;
  const macrosDaRoda = lembrarMacros({ nome });
  net.on('enterWorld', () => { macrosDaRoda(); irParaPagina(0); restaurar?.(); });
  if (ui.inventory) {
    lembrarOrdem(ui.inventory, { nome });
    // 17. os lugares no formato do corpo; não abre por cima de loja, troca ou armazém (IsShowInventoryWndUponEvent)
    arrumarInventario(document, ui.inventory, {
      ficha: itemInfo,
      impedem: () => [ui.shopWnd, ui.tradeWnd, ui.multiSellWnd, ui.warehouseWnd].some(w => w?.visible)
        || (!!ui.storeWnd?.visible && ui.storeWnd.mode === 'manageSell'),
    });
  }

  const pecas = [];

  // 18. o que caiu do monstro, em linhas perto do personagem, no lugar do aviso "Looted" do cliente anterior
  const ganhos = criarGanhos(document, { ficha: id => itemMeta().then(meta => itemInfo(meta, id)), celular: app.assets.MOBILE_CLIENT });
  net.on('sysMsg', msg => { const g = ganhoDaMensagem(msg.id, msg.params); if (g) ganhos.somar(g); });
  for (const op of ['enterWorld', 'close']) net.on(op, () => ganhos.limpar());
  app.combat.lootToast = () => {};
  pecas.push(ganhos);

  // 15. no computador: o círculo do autofarm e o menu de baixo com os relevos da Silent
  if (!app.assets.MOBILE_CLIENT) {
    pecas.push(ligarAutofarmNoPC(app, { nome }));
    if (ui.menuWnd?.buttons) pecas.push(vestirMenu(document, ui.menuWnd));
    if (restaurar) pecas.push({ restaurar() {}, voltar: restaurar.voltar });   // a barra volta sozinha ao entrar
  }

  // 16. lugares das janelas e preferências guardadas na conta
  estilo(document, 'estilo-ajustes', AJUSTES);
  const conta = ligarConta(app, { nome, pecas, celular: app.assets.MOBILE_CLIENT });
  app.nivelPronto?.then(nivel => { if (ui.optionWnd) conta.mostrarNivel = porNaJanela(ui.optionWnd, nivel, CATEGORIES); });

  // 17. destravar, e o menu do losango no lugar da janela antiga do sistema
  const soltar = () => destravar({
    enviar: (op, dados) => { if (app.session.online) net.send(op, dados); },
    avisar: texto => ui.chat?.addSystem(texto),
    disponivel: () => conta.gatewayNovo,
  });
  document.addEventListener('brpc-destravar', soltar);   // do MENU do celular
  if (!app.assets.MOBILE_CLIENT && ui.systemMenuWnd && ui.menuWnd?.buttons) {
    const antiga = ui.systemMenuWnd;
    antiga.root.style.display = 'none';
    const dizer = text => { if (app.session.online) net.send('say', { channel: 0, text }); };
    ui.systemMenuWnd = criarMenuDoSistema(document, [
      { nome: 'loja', rotulo: 'Loja', acao: () => dizer('.vstore tab main') },
      { nome: 'informacoes', rotulo: 'Informações', acao: () => ui.abrirAjuda() },
      { nome: 'pessoal', rotulo: 'Pessoal', acao: () => dizer('.menu') },
      { nome: 'destravar', rotulo: 'Destravar', acao: soltar },
      { nome: 'macros', rotulo: 'Macros', acao: () => ui.macroWnd?.toggle() },
      { nome: 'opcoes', rotulo: 'Opções', acao: () => antiga.onAction('btnOption') },
      null,
      { nome: 'reiniciar', rotulo: 'Reiniciar', acao: () => antiga.onAction('btnRestart') },
      { nome: 'sair', rotulo: 'Sair do jogo', acao: () => antiga.onAction('btnQuit') },
    ], { ancora: () => ui.menuWnd.buttons.BtnSystemMenu });
  }
}
