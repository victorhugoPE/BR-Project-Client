// O motor é um Worker: a página manda `ParaMotor` e recebe `DoMotor` (crates/contratos/src/pagina.rs).
// A primeira mensagem entrega a tela, como em web/trabalho.js: { tela, largura, altura }.
import { avisarUmaVez } from './aviso.js';
import { trocarTela } from './tela-nova.js';

export function ligarMotor({ tela, url, tamanho }) {
  const ouvintes = new Map();
  // Na página montada a tarefa já nasceu (ponte/partida.js).
  const adiantado = window.brpcMotorAdiantado;
  const worker = adiantado?.worker ?? new Worker(url, { type: 'module' });
  // Últimos recados enviados, só para os testes (`window.__ponteTeste`), e nunca com segredo.
  const registro = [];
  const anotar = recado => {
    if (!window.__ponteTeste || recado.tipo === 'conectar') return;
    if (recado.tipo === 'enviar' && /"op":"(login|resume)"/.test(recado.texto)) return;
    registro.push(recado);
    if (registro.length > 5000) registro.shift();
  };

  const emitir = recado => {
    const lista = ouvintes.get(recado.tipo);
    if (!lista) { avisarUmaVez(`recado do motor sem destino: ${recado.tipo}`); return; }
    for (const f of lista) {
      try { f(recado); } catch (e) { console.error(`[ponte] ${recado.tipo}:`, e); }
    }
  };
  worker.onmessage = ({ data }) => emitir(JSON.parse(data));
  worker.onerror = e => emitir({ tipo: 'erro', mensagem: `O jogo não pôde iniciar: [${e.message || 'worker'}]` });
  for (const [ouvinte, e] of adiantado?.antes.splice(0) ?? []) {
    // no próximo passo: quem ouve se registra depois desta função
    queueMicrotask(() => worker[ouvinte](e));
  }

  const fora = tela.transferControlToOffscreen();
  worker.postMessage({ tela: fora, ...tamanho() }, [fora]);

  // A placa caiu: o motor vai montar de novo e precisa de uma tela viva para o mundo.
  let substituta = null;
  ouvintes.set('placaCaiu', [() => {
    substituta = trocarTela(tela, substituta);
    const nova = substituta.transferControlToOffscreen();
    worker.postMessage({ recado: '{"tipo":"telaDoJogo"}', canvas: nova }, [nova]);
  }]);

  return {
    registro,
    conectouComChave: false,
    fingir(recado) { if (window.__ponteTeste) emitir(recado); },   // só a prova usa
    mandar(recado) {
      if (recado.tipo === 'conectar') this.conectouComChave = !!recado.retomada;
      anotar(recado);
      worker.postMessage(JSON.stringify(recado));
    },
    /** `canvas`: a tela que vai junto de `telaNova`, fora do JSON. */
    mandarSaguao(recado, canvas) {
      const mensagem = { tipo: 'saguao', recado };
      if (!canvas) { this.mandar(mensagem); return; }
      anotar(mensagem);
      worker.postMessage({ recado: JSON.stringify(mensagem), canvas }, [canvas]);
    },
    ouvir(tipo, f) {
      if (!ouvintes.has(tipo)) ouvintes.set(tipo, []);
      ouvintes.get(tipo).push(f);
    },
  };
}
