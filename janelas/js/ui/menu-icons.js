// Ícones da barra de menu (MenuWnd) — medalhões vetoriais cliente.
//
// Linha do modelo do dono: aro dourado FINO e sóbrio com contorno escuro,
// disco cinza-azulado escuro (sem brilho forte) e símbolo GRANDE em tom de
// osso/marfim envelhecido, sombreado de cima para baixo e com sombra
// projetada. O botão de menu usa o disco vermelho.
// Os símbolos são desenhados num quadro 24x24 (fill-rule evenodd: os recortes
// internos — visor do elmo, cruz do escudo, linhas do pergaminho — são furos).

export const MENU_GLYPHS = {
  // elmo de cavaleiro com visor em T
  character: 'M12 2.2c-4.6 0-7.4 3.3-7.4 7.8v4.6c0 1.3.6 2.5 1.6 3.3l1.5 1.2v2.7h8.6v-2.7l1.5-1.2'
    + 'c1-.8 1.6-2 1.6-3.3V10c0-4.5-2.8-7.8-7.4-7.8zM7.6 9.4h8.8v1.9H7.6zm3.5 1.9h1.8v5.6h-1.8z',
  // bolsa amarrada com emblema redondo
  inventory: 'M8.6 2.6h6.8l-1.5 2.6c3.6 1.4 6 5 6 8.9 0 4.4-3.3 7.7-7.9 7.7s-7.9-3.3-7.9-7.7'
    + 'c0-3.9 2.4-7.5 6-8.9zM9.4 6.3h5.2v1.3H9.4zM12 10.5a3.1 3.1 0 1 0 0 6.2 3.1 3.1 0 0 0 0-6.2z'
    + 'm0 1.6a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z',
  // punho fechado
  actions: 'M7.2 8.6c0-1 .8-1.8 1.8-1.8s1.8.8 1.8 1.8V7c0-1 .8-1.8 1.8-1.8s1.8.8 1.8 1.8v.6'
    + 'c.1-.9.9-1.6 1.8-1.6 1 0 1.8.8 1.8 1.8v1c.2-.8.9-1.4 1.7-1.4 1 0 1.8.8 1.8 1.8v4.6'
    + 'c0 4.4-3.1 7.4-7.3 7.4h-.6c-3.6 0-6.4-2.7-6.4-6.4v-1.5L5.6 11c-.4-.8 0-1.8.9-2.1'
    + '.6-.2 1.1-.1 1.5.2zM10.4 8.4h.8v3.8h-.8zm3.6-.6h.8v4.4H14zm3.6.6h.8v3.8h-.8z',
  // grimório aberto
  skills: 'M2.8 5.2c3-1.3 6.6-1.1 8.6.6v14c-2-1.4-5.6-1.6-8.6-.4zM12.6 5.8c2-1.7 5.6-1.9 8.6-.6v14.2'
    + 'c-3-1.2-6.6-1-8.6.4zM4.6 8.4c1.6-.5 3.4-.4 4.9.3v1c-1.5-.7-3.3-.8-4.9-.3zm0 3c1.6-.5 3.4-.4 4.9.3v1'
    + 'c-1.5-.7-3.3-.8-4.9-.3zm9.9-2.7c1.5-.7 3.3-.8 4.9-.3v1c-1.6-.5-3.4-.4-4.9.3zm0 3c1.5-.7 3.3-.8 4.9-.3v1'
    + 'c-1.6-.5-3.4-.4-4.9.3z',
  // pergaminho de missão
  quest: 'M7.5 3.5h11c1.4 0 2.5 1.1 2.5 2.5v1.5h-3v11c0 1.7-1.3 3-3 3H5.5C4.1 21.5 3 20.4 3 19v-1.5h3'
    + 'V5c0-.8.7-1.5 1.5-1.5zM9 8h6.5v1.4H9zm0 3.3h6.5v1.4H9zm0 3.3h4.5v1.4H9z',
  // escudo heráldico com cruz
  clan: 'M12 2.4l7.6 2.8v6c0 5-3.2 9-7.6 10.6C7.6 20.2 4.4 16.2 4.4 11.2v-6zM11.1 6.2h1.8v11h-1.8z'
    + 'M7.6 9.6h8.8v1.8H7.6z',
  // mapa dobrado em três
  map: 'M2.8 6.2l5.8-2.3 6.8 2.4 5.8-2.3v14l-5.8 2.3-6.8-2.4-5.8 2.3zM8.2 4.4h.9v14.2h-.9z'
    + 'M15 6.4h.9v14.2H15z',
  // balão de conversa com reticências (chat)
  chat: 'M4 4.5h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8.5L6.5 21v-3.5H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z'
    + 'M7.2 9.4a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2zm4.8 0a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z'
    + 'm4.8 0a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z',
  // estrela radiante (buffs)
  buffs: 'M12 1.5l1.9 6.2 5.9-2.9-2.9 5.9 6.1 1.8-6.1 1.9 2.9 5.9-5.9-2.9L12 22.5l-1.9-6.1-5.9 2.9'
    + ' 2.9-5.9L1 11.5l6.1-1.8-2.9-5.9 5.9 2.9zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  friends: 'M8.5 11a3.6 3.6 0 1 0 0-7.2 3.6 3.6 0 0 0 0 7.2zM2 19.6c0-3.6 2.9-6.1 6.5-6.1s6.5 2.5 6.5 6.1v.6H2zM16.6 11.2a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM16.4 13c3.200 0 5.600 2.200 5.600 5.400v.600h-5.400c0-2.200-.900-4.200-2.500-5.500.700-.300 1.500-.500 2.300-.500z',
  // raio (macros / automação)
  macro: 'M13.6 2L5.2 13.4h5.6L9.6 22l9.2-12.4h-5.9z',
  // menu (três barras)
  menu: 'M5 6.4h14v2.5H5zm0 4.3h14v2.5H5zm0 4.3h14v2.5H5z',
  // market (ticket com losango vazado)
  market: 'M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4zM12 8.6l3.4 3.4-3.4 3.4-3.4-3.4z',
  // desligar (sair do jogo)
  quit: 'M16.88 6.04A8.5 8.5 0 1 1 7.12 6.04L8.27 7.68A6.5 6.5 0 1 0 15.73 7.68zM11 2.5h2v9.5h-2z',
};

let _uid = 0;
// prefixo aleatório: ids de gradiente nunca colidem entre instâncias do módulo
const ID_PREFIX = `brpcmi${Math.random().toString(36).slice(2, 7)}`;

/** O mesmo medalhão como URL de imagem (para desenhar num canvas). */
export function medallionDataUrl(glyph, opts) {
  // como imagem o SVG precisa de tamanho intrínseco (100% daria naturalWidth 0)
  const svg = medallionSVG(glyph, opts).replace('width="100%" height="100%"', 'width="96" height="96"');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** SVG completo de um medalhão. `danger` = disco vermelho (botão de menu). */
export function medallionSVG(glyph, { danger = false } = {}) {
  const id = `${ID_PREFIX}${++_uid}`;
  const disc = danger
    ? ['#c9452f', '#7e1b10', '#360503']
    : ['#3c464b', '#1d2225', '#0a0c0d'];
  const ink = danger
    ? ['#fff7ea', '#f1dcc4', '#cdb093']
    : ['#f8efd8', '#d9c8a3', '#8d7d60'];
  const inkStops = ink.map((c, i) => `<stop offset="${i / (ink.length - 1)}" stop-color="${c}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="100%" height="100%" aria-hidden="true">
<defs>
<linearGradient id="${id}r" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#ecd38c"/><stop offset=".4" stop-color="#b38a3e"/>
<stop offset=".75" stop-color="#5e4317"/><stop offset="1" stop-color="#c9a45a"/>
</linearGradient>
<radialGradient id="${id}d" cx=".5" cy=".42" r=".62">
<stop offset="0" stop-color="${disc[0]}"/><stop offset=".65" stop-color="${disc[1]}"/>
<stop offset="1" stop-color="${disc[2]}"/>
</radialGradient>
<radialGradient id="${id}v" cx=".5" cy=".5" r=".5">
<stop offset=".78" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/>
</radialGradient>
<linearGradient id="${id}i" x1="0" y1="0" x2="0" y2="1">${inkStops}</linearGradient>
<filter id="${id}s" x="-30%" y="-30%" width="160%" height="160%">
<feDropShadow dx="0" dy="1" stdDeviation="0.7" flood-color="#000" flood-opacity="0.9"/>
</filter>
</defs>
<circle cx="20" cy="20" r="19.7" fill="#0c0803"/>
<circle cx="20" cy="20" r="19" fill="url(#${id}r)"/>
<circle cx="20" cy="20" r="16.9" fill="#100b04"/>
<circle cx="20" cy="20" r="16.4" fill="url(#${id}d)"/>
<circle cx="20" cy="20" r="16.4" fill="url(#${id}v)"/>
<circle cx="20" cy="20" r="16.4" fill="none" stroke="#e8cf8a" stroke-opacity=".14" stroke-width=".5"/>
<g transform="translate(6.6 6.6) scale(1.12)" filter="url(#${id}s)">
<path d="${glyph}" fill="url(#${id}i)" fill-rule="evenodd" stroke="#1b1307" stroke-width=".45" stroke-linejoin="round"/>
</g>
</svg>`;
}
