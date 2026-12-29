// O 3D das telas de fora do mundo (seleção, criação, vitrine do inventário e retrato) é
// desenhado pelo motor (`contratos/src/saguao.rs`). A tela viaja como OffscreenCanvas junto de
// `telaNova`. Ligado só com <meta name="brpc-saguao">; sem isso ficam os marcadores.

import { trocarTela } from './tela-nova.js';

let ativo = null;

export function ligarSaguao(motor) {
  const telas = new Map();   // id -> ouvintes
  const refazer = new Map();   // id -> como entregar outra tela no lugar da que morreu com a placa
  motor.ouvir('placaCaiu', () => { for (const f of refazer.values()) f(); });
  let serie = 0;
  motor.ouvir('saguao', ({ recado: r }) => telas.get(r.tela)?.[r.tipo]?.(r));

  ativo = {
    /** O mapa do personagem marcado na seleção já começa a descer. */
    adiantar(x, y) { motor.mandar({ tipo: 'adiantar', x, y }); },
    novaTela(canvas, uso, ouvintes = {}) {
      const id = ++serie;
      telas.set(id, ouvintes);
      const medida = () => ({
        largura: canvas.clientWidth || canvas.width, altura: canvas.clientHeight || canvas.height,
        dpr: Math.min(window.devicePixelRatio || 1, 2),
      });
      const mandar = (recado, tela) => motor.mandarSaguao({ ...recado, tela: id }, tela);
      const inicial = medida();
      const fora = canvas.transferControlToOffscreen();
      mandar({ tipo: 'telaNova', uso, ...inicial }, fora);
      let visivel = canvas, ultimoCenario, ultimaFicha;
      refazer.set(id, () => {
        visivel = trocarTela(canvas, visivel);
        mandar({ tipo: 'telaNova', uso, ...medida() }, visivel.transferControlToOffscreen());
        if (ultimoCenario !== undefined) mandar({ tipo: 'cenario', cenario: ultimoCenario });
        if (ultimaFicha !== undefined) mandar({ tipo: 'mostrar', ficha: ultimaFicha });
      });

      const ponto = e => {
        const r = canvas.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
      };
      const dedos = new Set();
      const fim = new AbortController(), opcoes = { signal: fim.signal };
      const toque = fase => e => {
        if (fase === 'baixou') {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          dedos.add(e.pointerId);
          try { canvas.setPointerCapture(e.pointerId); } catch { /* ponteiro já solto */ }
        } else if (!dedos.has(e.pointerId)) return;
        if (fase === 'soltou' || fase === 'cancelou') dedos.delete(e.pointerId);
        e.preventDefault();
        mandar({ tipo: 'toque', fase, dedo: e.pointerId, ...ponto(e) });
      };
      for (const [evento, fase] of [['pointerdown', 'baixou'], ['pointermove', 'moveu'], ['pointerup', 'soltou'], ['pointercancel', 'cancelou']]) {
        canvas.addEventListener(evento, toque(fase), opcoes);
      }
      canvas.addEventListener('wheel', e => { e.preventDefault(); mandar({ tipo: 'roda', delta: e.deltaY }); }, { ...opcoes, passive: false });
      // Ao entrar em tela cheia o tamanho muda várias vezes seguidas; cada um refaz as imagens da placa. Vale o último.
      let assentar = 0;
      const olho = new ResizeObserver(() => { clearTimeout(assentar); assentar = setTimeout(() => { if (canvas.clientWidth) mandar({ tipo: 'telaTamanho', ...medida() }); }, 80); });
      olho.observe(canvas);

      let ultima;
      return {
        mostrar(ficha) {
          const chave = JSON.stringify(ficha);
          if (chave === ultima) return;
          ultima = chave; ultimaFicha = ficha;
          mandar({ tipo: 'mostrar', ficha });
        },
        /** Sem nada pronto para mostrar, a tela some. */
        mostrarTela(sim) { visivel.style.visibility = sim ? '' : 'hidden'; },
        ativa(sim) { mandar({ tipo: 'ativa', ativa: sim }); },
        cenario(cenario) { ultimoCenario = cenario; mandar({ tipo: 'cenario', cenario }); },
        fechar() {
          fim.abort();
          olho.disconnect(); clearTimeout(assentar);
          telas.delete(id); refazer.delete(id); if (visivel !== canvas) visivel.remove();
          mandar({ tipo: 'telaFechada' });
        },
      };
    },
  };
}

export const saguao = () => ativo;

// O nome do modelo que o cliente anterior escolheu diz raça, sexo e se é mago.
const MODELO = /^(human|elf|darkelf|orc|dwarf)_(?:(fighter|mystic)_)?([mf])$/;
const RACAS = ['human', 'elf', 'darkelf', 'orc', 'dwarf'];
const CLASSES = { fighter: [0, 18, 31, 44, 53], mystic: [10, 25, 38, 49, 53] };

/** `Ficha` do saguão a partir do modelo e do que a tela vestiu nele. */
export function fichaDe(modelId, vestes = {}, rosto = null) {
  const m = MODELO.exec(modelId || '');
  if (!m) return null;
  const race = RACAS.indexOf(m[1]);
  const paperdoll = {};
  for (const [k, v] of Object.entries(vestes)) if (v > 0) paperdoll[k] = v;
  return { race, classId: CLASSES[m[2] || 'fighter'][race], sex: m[3] === 'f' ? 1 : 0, face: rosto, paperdoll };
}
