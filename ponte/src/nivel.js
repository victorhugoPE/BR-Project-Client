// O nível gráfico: Lite, Médio ou Avançado. Abre no que o aparelho aguenta, a medida do
// próprio jogo corrige, e o jogador troca quando quiser, para cima ou para baixo (dono, 28/12).
// Fica guardado neste aparelho, nunca na conta: a escolha feita num celular forte não pode abrir
// num fraco.
import { gravar, ler } from './botoes-soltos.js';

export const CHAVE = 'brpc.nivel';
const MEDIDO = 'brpc.nivel.medido';
const NIVEIS = ['lite', 'medio', 'avancado'];
export const NOMES = { auto: 'Automático', lite: 'Lite', medio: 'Médio', avancado: 'Avançado' };
/** Celular: pontos de tela por ponto da página; o motor desenha nessa medida. No computador não muda. */
export const NITIDEZ = { lite: 1.4, medio: 1.4, avancado: 2 };

// Aparelhos de entrada que a memória não denuncia: moto g04 a g35 e Galaxy A de 0x a 1x.
const DE_ENTRADA = [/\bmoto g(0\d|1\d|2\d|3[0-5])\b/i, /\bSM-A[01]\d{2}/i];
const PLACA_FRACA = /adreno-[345]xx|bifrost|midgard|powervr|img/;
const PLACA_FORTE = /adreno-[789]xx|adreno-x/;

const LENTO_FPS = 32, FOLGA_FPS = 57, FOLGA_GPU_MS = 9, PROVA_MS = 25_000;

// Computador: as placas que vêm dentro do processador, e as avulsas de dez anos ou mais.
const PC_FRACO = /^gen-([4-9]|11)\b/;
const PC_MEDIO = /^(gen-12|gcn-|kepler|maxwell|fermi|terascale)/;

export function classificar({ computador = false, modelo = '', fabricante = '', arquitetura = '', memoria = 0, iphone = false }) {
  if (computador) {
    if (PC_FRACO.test(arquitetura) || (memoria > 0 && memoria <= 4)) return 'lite';
    return PC_MEDIO.test(arquitetura) ? 'medio' : 'avancado';   // o desconhecido fica como sempre foi: a medida desce
  }
  if (DE_ENTRADA.some(r => r.test(modelo)) || PLACA_FRACA.test(arquitetura)) return 'lite';
  if (iphone || fabricante === 'apple') return 'medio';   // o iPhone não diz qual é: a medida sobe
  if (memoria > 0 && memoria <= 4) return 'lite';
  return PLACA_FORTE.test(arquitetura) && memoria >= 8 ? 'avancado' : 'medio';
}

export async function lerSinais(computador = false, nav = navigator) {
  const [ficha, placa] = await Promise.all([
    nav.userAgentData?.getHighEntropyValues?.(['model']).catch(() => null),
    nav.gpu?.requestAdapter?.().catch(() => null),
  ]);
  return {
    computador, modelo: ficha?.model ?? '', fabricante: placa?.info?.vendor ?? '', arquitetura: placa?.info?.architecture ?? '',
    memoria: nav.deviceMemory ?? 0, nucleos: nav.hardwareConcurrency ?? 0, iphone: /iPhone|iPad/.test(nav.userAgent ?? ''),
  };
}

export function criarNivel({ sinais, aplicar, confirmar, guarda = localStorage, endereco = location.search }) {
  const valido = v => (NIVEIS.includes(v) ? v : null);
  const doEndereco = valido(new URLSearchParams(endereco).get('nivel'));
  const doAparelho = classificar(sinais);
  let medido = valido(ler(guarda, MEDIDO));
  let escolha = valido(ler(guarda, CHAVE)) ?? 'auto';
  let mandado = null, lento = 0, folgado = 0;

  const recomendado = () => medido ?? doAparelho;
  const atual = () => doEndereco ?? (escolha === 'auto' ? recomendado() : escolha);
  function mandar() {
    if (atual() === mandado) return;
    mandado = atual();
    lento = folgado = 0;
    aplicar(mandado);
  }
  mandar();

  const nivel = {
    get escolha() { return escolha; },
    get atual() { return atual(); },
    get recomendado() { return recomendado(); },
    /** Verdadeiro se trocou; falso se o jogador desistiu no aviso. */
    async escolher(novo) {
      if (novo !== 'auto' && !valido(novo)) return false;
      if (novo !== 'auto' && NIVEIS.indexOf(novo) > NIVEIS.indexOf(recomendado())) {
        const sim = await confirmar({
          title: `Mudar para ${NOMES[novo]}?`, confirmLabel: 'Mudar mesmo assim',
          text: `O recomendado para este aparelho é o ${NOMES[recomendado()]}. No ${NOMES[novo]} o jogo fica mais bonito, mas pode ficar mais lento, esquentar e gastar mais bateria. Você pode voltar quando quiser.`,
        });
        if (!sim) return false;
      }
      escolha = novo;
      gravar(guarda, CHAVE, novo);
      mandar();
      return true;
    },
    /** Uma janela de quadros com o mundo na tela. Só o automático se corrige; quem desceu não sobe sozinho. */
    medida({ ms, fps, gpu }) {
      if (escolha !== 'auto' || doEndereco) return;
      lento = fps < LENTO_FPS ? lento + ms : 0;
      folgado = fps >= FOLGA_FPS && (gpu == null || gpu < FOLGA_GPU_MS) ? folgado + ms : 0;   // o iPhone não mede a placa
      const i = NIVEIS.indexOf(atual());
      if (lento >= PROVA_MS && i > 0) medido = NIVEIS[i - 1];
      else if (folgado >= PROVA_MS && i < 2 && medido === null) medido = NIVEIS[i + 1];
      else return;
      gravar(guarda, MEDIDO, medido);
      mandar();
    },
  };
  return nivel;
}

/** A linha na janela de opções; `ow` é a OptionWnd. */
export function porNaJanela(ow, nivel, categorias) {
  const tela = categorias.find(c => c.id === 'graphics');   // a página em que a janela abre
  if (!tela.sections.some(s => s.rows.some(r => r.key === 'nivelGrafico'))) {
    tela.sections.unshift({ title: 'Qualidade', rows: [{
      type: 'choice', key: 'nivelGrafico', label: 'Nível gráfico',
      desc: s => (s.nivelGrafico === 'auto' ? `Automático: ${NOMES[nivel.atual]} neste aparelho.` : `Recomendado para este aparelho: ${NOMES[nivel.recomendado]}.`),
      options: Object.entries(NOMES).map(([value, label]) => ({ label, value })),
    }] });
  }
  ow.defaults.nivelGrafico = 'auto';
  const mostrar = () => { ow.settings.nivelGrafico = nivel.escolha; if (ow.win.visible) ow._render(); };
  const antes = ow._set.bind(ow);
  ow._set = (chave, valor) => {
    if (chave !== 'nivelGrafico') return antes(chave, valor);
    return nivel.escolher(valor).then(mostrar);
  };
  ow.settings.nivelGrafico = nivel.escolha;
  return mostrar;
}
