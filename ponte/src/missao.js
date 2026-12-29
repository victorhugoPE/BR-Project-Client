// Aviso de missão (QuestBtnWnd). O `gamedata/questmark.json` do cliente anterior nunca foi gerado; o que ele
// traria está em `interface.json` (desenhos) e em (lugar e rótulo).
import { QuestMark } from '../ui/questmark.js';

export async function dadosDoAviso(buscar = fetch) {
  const ler = async url => {
    const r = await buscar(url);
    if (!r.ok) throw new Error(`aviso de missão: ${url} ${r.status}`);
    return r.json();
  };
  const [interfaces, strings] = await Promise.all([ler('/gamedata/interface.json'), ler('/gamedata/sysstring.json')]);
  const botao = interfaces.windows?.find(w => w.name === 'QuestBtnWnd')?.children?.find(c => c.name === 'btnQuest');
  if (botao?.textures?.length !== 5) throw new Error('aviso de missão: QuestBtnWnd sem os 5 desenhos');
  return {
    strings,
    layout: {
      format: 'l2-questmark-v1',
      source: { status: 'verified' },
      behavior: { labelId: 118, effectClock: 'nwindow-effectbutton-v1' },
      button: {
        effectType: 1, width: 32, height: 32, texture: botao.textures[0], sourceTextures: botao.textures,
        position: { selfAnchor: 7, targetAnchor: 1, target: 'ChatWnd', offsetX: 42, offsetY: -5 },
      },
    },
  };
}

/** O aviso fica em cima do chat; com o chat fechado (celular), à direita, abaixo do radar e ao lado do botão Forçar. */
export function criarAvisoDeMissao(abrir, doc = document) {
  const reserva = doc.createElement('div');
  // o QuestMark põe o desenho 42 à direita e 37 acima do canto da âncora
  reserva.style.cssText = 'position:fixed;left:calc(100% - 206px);top:155px;width:1px;height:1px;pointer-events:none;';
  doc.body.appendChild(reserva);
  const ancora = () => {
    const chat = doc.getElementById('chat');
    return chat?.getBoundingClientRect().height ? chat : reserva;
  };
  return new QuestMark(doc.body, { getAnchor: ancora, onOpen: abrir, loadMetadata: () => dadosDoAviso() });
}
