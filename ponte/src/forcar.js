// Golpe e magia forçados (o Ctrl do computador). No celular, um botão liga e desliga; ele se
// desliga sozinho quando o alvo muda, para ninguém virar PK sem querer. Desligado, tudo como antes.
import { currentModifiers } from '../actions.js';

let ligado = false;
let alvo = null;
let avisar = () => {};

export const forcado = () => ligado;

/** O que vai junto do `useSkill`: só as teclas que valem, nada quando nenhuma. */
export function modificadoresDaMagia(evento) {
  const m = currentModifiers(evento);
  return { ...((ligado || m.ctrl) && { ctrl: true }), ...(m.shift && { shift: true }) };
}

export function forcar(valor) {
  if (ligado === !!valor) return;
  ligado = !!valor;
  avisar(ligado);
}

/** Chamado a cada mudança de alvo. */
export function alvoMudou(id) {
  if (ligado && alvo != null && id !== alvo) forcar(false);
  alvo = id;
}

/** `aoMudar(ligado)` leva o Ctrl ao motor, que é quem lê o toque no mundo. */
export function ligarForcar({ aoMudar }) {
  avisar = aoMudar;
}

/** O botão do celular: aparece com um alvo escolhido (ou enquanto estiver ligado). */
export function criarBotaoForcar(doc, pai = doc.body) {
  const botao = doc.createElement('button');
  botao.type = 'button';
  botao.id = 'ponte-forcar';
  const pintar = () => {
    botao.textContent = ligado ? 'Forçar: ligado' : 'Forçar';
    botao.setAttribute('aria-pressed', String(ligado));
    botao.style.cssText = 'position:fixed;right:calc(8px + env(safe-area-inset-right,0px));top:118px;z-index:40;'
      + 'min-height:30px;padding:0 11px;border-radius:3px;cursor:pointer;touch-action:manipulation;'
      + 'font:600 11px/1 -apple-system,"Segoe UI",Inter,sans-serif;'
      + (ligado ? 'background:#b3261e;border:2px solid #ffb4a8;color:#fff;box-shadow:0 0 10px rgba(255,80,60,.8);'
        : 'background:rgba(14,16,20,.72);border:1px solid rgba(201,165,90,.45);color:#cfc6b2;');
    botao.style.display = alvo != null || ligado ? 'block' : 'none';
  };
  botao.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); });
  botao.addEventListener('click', e => { e.stopPropagation(); forcar(!ligado); pintar(); });
  pai.appendChild(botao);
  pintar();
  return { botao, pintar };
}
