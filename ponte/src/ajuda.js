// Ajuda: atalhos e comandos, e a entrada das janelas que no computador só tinham atalho.
import { L2Window } from '../ui/window.js';
import { WndMgr } from '../ui/wndmgr.js';
import { Skin } from '../ui/skin.js';

export const ATALHOS = [
  ['Alt+T', 'Personagem'], ['Alt+V ou Tab', 'Inventário'], ['Alt+C', 'Ações'], ['Alt+K', 'Skills'], ['Alt+U', 'Missões'],
  ['Alt+N', 'Clã'], ['Alt+M', 'Mapa'], ['Alt+R', 'Macros'], ['Alt+P', 'Mascote'], ['Alt+B', 'Comunidade'],
  ['Alt+H', 'Petição'], ['Alt+S', 'Sete Selos'], ['Alt+Y', 'Heróis'], ['Alt+J', 'Chefes e armas'], ['Alt+L', 'Salas de grupo'],
  ['Alt+X', 'Menu do sistema'], ['F1 a F12', 'Barra de atalhos'], ['Enter', 'Conversar'], ['Esc', 'Fechar janela, tirar alvo, parar conjuração'],
  ['F', 'Recolher do corpo'], ['Ctrl', 'Forçar golpe ou magia'],
];

export const COMANDOS = [
  ['/unstuck', 'Sair de um lugar preso'], ['/loc', 'Sua posição'], ['/time', 'Hora do jogo'], ['/sit, /stand', 'Sentar e levantar'],
  ['/walk, /run', 'Andar e correr'], ['/mount, /dismount', 'Montar e desmontar'], ['/partyinfo', 'Dados do grupo'],
  ['/attacklist, /underattacklist, /warlist', 'Guerras do clã'], ['/clanpenalty', 'Penalidade do clã'],
  ['/siegestatus', 'Situação do cerco'], ['/olympiadstat', 'Pontos na olimpíada'], ['/graduatelist', 'Formados da academia'],
  ['/socialhello, /socialdance…', 'Gestos'], ['/trade', 'Trocar com o alvo'], ['! # @ $ + %', 'Grito, grupo, clã, aliança, comércio, herói'],
  ['"Nome texto', 'Mensagem privada'],
];

export function criarAjuda(botoes = [], doc = document) {
  const janela = new L2Window({ title: 'Informações', width: 320, height: 380, closable: true });
  janela.root.id = 'ponte-ajuda';
  const miolo = doc.createElement('div');
  miolo.style.cssText = 'position:absolute;inset:6px 8px;overflow-y:auto;color:#d9d2c0;'
    + 'font:400 11.5px/1.45 -apple-system,"Segoe UI",Inter,sans-serif;';
  const linha = doc.createElement('div');
  linha.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;';
  for (const [nome, abrir] of botoes) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'ar-stadium-btn';
    b.textContent = nome;
    b.addEventListener('click', abrir);
    linha.appendChild(b);
  }
  miolo.appendChild(linha);
  for (const [titulo, lista] of [['Atalhos', ATALHOS], ['Comandos do chat', COMANDOS]]) {
    const h = doc.createElement('div');
    h.textContent = titulo;
    h.style.cssText = 'color:#e3c47e;font-weight:600;margin:6px 0 3px;';
    miolo.appendChild(h);
    for (const [tecla, oque] of lista) {
      const l = doc.createElement('div');
      l.style.cssText = 'display:flex;gap:8px;';
      const a = doc.createElement('b');
      a.textContent = tecla;
      a.style.cssText = 'flex:0 0 112px;';
      const d = doc.createElement('span');
      d.textContent = oque;
      l.append(a, d);
      miolo.appendChild(l);
    }
  }
  janela.body.appendChild(miolo);
  doc.body.appendChild(janela.root);
  janela.place({ left: Math.max(4, (window.innerWidth - Skin.px(320)) / 2), top: Math.max(4, (window.innerHeight - Skin.px(400)) / 2) });
  WndMgr.register('PonteAjudaWnd', janela, { handle: janela.bar });
  return janela;
}
