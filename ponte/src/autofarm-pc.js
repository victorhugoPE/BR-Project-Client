// Computador: liga o autofarm e o círculo dele ao resto do jogo.
import { criarAutofarm } from './autofarm.js';
import { criarCirculo } from './circulo-do-autofarm.js';

const PERGUNTA_MS = 4000;   // deixa a entrada no mundo terminar

export function ligarAutofarmNoPC(app, { nome }) {
  const ui = app.ui;
  const net = app.world.net;
  const enviar = command => { if (app.session.online) net.send('bypass', { command }); return app.session.online; };
  let circulo = null;
  const farm = criarAutofarm({
    enviar,
    mostrarPagina: html => ui.npcDialog?.showHtml(html),
    avisar: texto => ui.chat?.addSystem(texto),
    aoMudar: () => circulo?.pintar(),
  });
  // os mesmos nomes do botão do celular: a ficha, as páginas e o sair do jogo já falam com ele
  ui.autofarmToggle = {
    get on() { return farm.ligado; },
    get pending() { return farm.esperando; },
    tap: farm.alternar, setTeam: farm.time, consumeHtml: farm.consumir,
  };
  circulo = criarCirculo(document, farm, { abrir: farm.abrir, nome });

  let pergunta = null;
  net.on('enterWorld', () => {
    farm.zerar();
    circulo.restaurar();
    clearTimeout(pergunta);
    // quem voltou com o farm ligado encontra o círculo aceso
    pergunta = setTimeout(() => { if (farm.raio === null) farm.perguntarRaio(); if (!farm.ligado) farm.perguntarEstado(); }, PERGUNTA_MS);
  });
  net.on('charSheet', msg => farm.aoVerTitulo(msg.title));
  return circulo;
}
