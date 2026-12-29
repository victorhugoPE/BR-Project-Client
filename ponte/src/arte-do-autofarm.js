// Desenhos do círculo do autofarm e do menu de baixo, em vetor: nítidos em qualquer tela e sem
// arquivo do jogo. São nossos; só o acabamento segue as imagens que o dono mandou.
const g = (id, cores, [x1, y1, x2, y2] = [0, 0, 0, 1]) => `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${paradas(cores)}</linearGradient>`;
const r = (id, cores, [cx, cy, raio] = [0.5, 0.5, 0.5]) => `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${raio}">${paradas(cores)}</radialGradient>`;
const paradas = cores => cores.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('');
const SOMBRA = '<filter id="s" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="1" stdDeviation=".9" flood-color="#000" flood-opacity=".9"/></filter>';
const svg = (lado, defs, corpo) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${lado} ${lado}" width="${lado * 2}" height="${lado * 2}"><defs>${SOMBRA}${defs}</defs>${corpo}</svg>`;
const polar = (raio, graus) => [Math.cos(graus * Math.PI / 180) * raio, Math.sin(graus * Math.PI / 180) * raio].map(v => v.toFixed(2)).join(' ');

function engrenagem(cx, cy, fora, dentro, furo, dentes = 8) {
  const p = [];
  for (let i = 0; i < dentes; i++) {
    const a = i * 360 / dentes, m = 360 / dentes;
    p.push([dentro, a - m * 0.3], [fora, a - m * 0.18], [fora, a + m * 0.18], [dentro, a + m * 0.3]);
  }
  return `<path fill-rule="evenodd" transform="translate(${cx} ${cy})" d="M${p.map(([ra, an]) => polar(ra, an)).join('L')}ZM${furo} 0A${furo} ${furo} 0 1 0 ${-furo} 0A${furo} ${furo} 0 1 0 ${furo} 0Z"/>`;
}

// ---- traço claro, para os satélites (32 x 32)
const MARFIM = [[0, '#fdf8ea'], [0.5, '#ddd2b6'], [1, '#a4967a']];
const OURO = [[0, '#fff0a8'], [0.5, '#f0c33c'], [1, '#b17c12']];
const TRACOS = {
  configurar: engrenagem(16, 16, 11.5, 8.4, 3.8),
  tempo: '<path d="M8 4h16v3H8zM8 25h16v3H8z"/><path fill-rule="evenodd" d="M9.6 8h12.8c0 4.200-2 6.200-4.600 8 2.600 1.800 4.600 3.800 4.600 8H9.600c0-4.200 2-6.200 4.600-8-2.600-1.800-4.600-3.800-4.600-8zm2.200 1.600c.4 2.600 2 4 4.200 5.400 2.200-1.400 3.800-2.800 4.200-5.400z"/><path d="M11.600 23c.6-2.600 2.200-3.600 4.400-4.600 2.200 1 3.800 2 4.400 4.600z" opacity=".95"/>',
  alvos: '<path fill="none" stroke="url(#c)" stroke-width="1.7" d="M16 5.200a10.800 10.800 0 1 0 0 21.600a10.800 10.800 0 1 0 0-21.600z"/><path d="M15.100 1.800h1.800v5h-1.800zM15.100 25.200h1.800v5h-1.800zM1.800 15.100h5v1.800h-5zM25.200 15.100h5v1.800h-5z"/><path fill-rule="evenodd" d="M9.600 9.400c1 2.200 2.200 2.800 3.800 2.900a7 7 0 0 1 5.200 0c1.600-.1 2.800-.7 3.800-2.900.8 3.200.1 5-1.300 6.200.2 2.400-1 3.900-2.600 4.800l-.4 2.200h-4.200l-.4-2.200c-1.600-.9-2.800-2.400-2.600-4.800-1.400-1.200-2.100-3-1.300-6.200zm3.200 6.300l.6 2 2 .3zm6.400 0l-2.600 2.300 2-.3z"/>',
  habilidades: '<path d="M15.300 9.200C12.600 7 8.800 6.500 4.300 7.400L2 22.600c5-.9 9.500-.2 13.300 2.200zM16.700 9.200c2.700-2.200 6.500-2.700 11-1.800L30 22.600c-5-.9-9.500-.2-13.300 2.200z"/><path d="M2.300 24.200c5-.9 9.600-.2 13.700 2.400 4.100-2.600 8.700-3.300 13.700-2.400l.1 1.300c-5-.8-9.500 0-13.800 2.700-4.300-2.700-8.800-3.500-13.800-2.700z" opacity=".75"/><path fill="none" stroke="#5d523f" stroke-width=".9" opacity=".7" d="M6.300 11c2.600-.3 4.700 0 6.700 1M5.800 14.300c2.700-.3 5 0 7.200 1M5.300 17.600c2.900-.3 5.400 0 7.700 1M25.700 11c-2.600-.3-4.700 0-6.700 1M26.200 14.300c-2.700-.3-5 0-7.200 1M26.700 17.600c-2.900-.3-5.400 0-7.700 1"/>',
  area: '<path fill-rule="evenodd" d="M16 2.500c-4.600 0-8 3.400-8 7.700 0 5.200 5 8.900 8 14.300 3-5.400 8-9.100 8-14.300 0-4.300-3.400-7.700-8-7.700zm0 4a3.900 3.900 0 1 1 0 7.800 3.900 3.900 0 0 1 0-7.800z"/><path d="M8.800 20.500h4l1.200 2.400h4l1.200-2.400h4l3.600 8.300H5.200z" opacity=".85"/>',
};
const traco = (nome, cor) => svg(32, g('c', cor), `<g fill="url(#c)" filter="url(#s)">${TRACOS[nome]}</g>`);

// ---- o centro: disco, aro de cobre e espada saindo do aro (100 x 100)
const ESPADA = `<g transform="translate(50 50) rotate(45)" filter="url(#s)" stroke-linejoin="round">
<path fill="url(#couro)" stroke="#1c1310" stroke-width=".8" d="M-9.500-1h19v31l-9.500 5-9.500-5z"/>
<path fill="#c9ab98" opacity=".5" d="M-9.500 7L0 14.500 9.500 7v4L0 18.500-9.500 11z"/><path fill="#2a1b17" opacity=".55" d="M-9.500 19L0 26.500 9.500 19v3.500L0 30-9.500 22.500z"/>
<path fill="#fff" opacity=".12" d="M-9.500-1h5v33.300l-5-2.600z"/>
<path fill="url(#aco)" stroke="#17181a" stroke-width=".9" d="M0-13c3 0 5 1.700 6 4.200 6 .4 12.500-1.200 19.500-6.400-.6 6.200-3.500 10-8 11.600C11.500-1.500 6.800-.6 4.600 2L0 7l-4.600-5c-2.200-2.600-6.900-3.500-12.900-5.600-4.500-1.600-7.400-5.400-8-11.600 7 5.200 13.500 6.800 19.500 6.400 1-2.500 3-4.200 6-4.200z"/>
<path fill="none" stroke="#fff" stroke-width="1" opacity=".8" d="M-22.500-11.600c5.500 3.600 11 4.800 17.300 4.400M22.500-11.600C17-8 11.500-6.800 5.200-7.200"/>
<path fill="url(#aco)" stroke="#17181a" stroke-width=".9" d="M-3.200-31h6.400l1.200 6-1.200 2.500 1.500 3.500L3.600-11h-7.200l-1.100-8 1.500-3.500-1.200-2.500z"/>
<path fill="none" stroke="#1d1e20" stroke-width="1" opacity=".7" d="M-3.700-25.500h7.400M-3.400-22.500h6.800M-4-18h8M-3.800-14.500h7.600"/>
<circle cy="-3.500" r="3.600" fill="url(#pedra)" stroke="#17181a" stroke-width=".8"/>
<circle cy="-36" r="6" fill="url(#pomo)" stroke="#17181a" stroke-width=".9"/><ellipse cx="-1.800" cy="-38.200" rx="2" ry="1.300" fill="#fff" opacity=".9"/></g>`;
const disco = () => svg(100, r('fundo', [[0, '#3a2412'], [0.55, '#21140b'], [1, '#0d0806']], [0.5, 0.78, 0.75]) + g('cobre', [[0, '#6b3c22'], [0.5, '#8d5230'], [1, '#e08a4a']]),
  `<circle cx="50" cy="50" r="37" fill="url(#fundo)"/><circle cx="50" cy="50" r="37" fill="none" stroke="#000" stroke-opacity=".6" stroke-width="4"/>
<circle cx="50" cy="50" r="37" fill="none" stroke="url(#cobre)" stroke-width="1.800"/>`);
const espada = () => svg(100, [
  g('couro', [[0, '#5a433b'], [0.5, '#8b6d61'], [1, '#4a3530']], [0, 0, 1, 0]),
  g('aco', [[0, '#6d7075'], [0.28, '#f5f7fa'], [0.5, '#8b8f95'], [0.74, '#e6e9ec'], [1, '#55585d']], [0, 0, 1, 0.35]),
  r('pomo', [[0, '#ffffff'], [0.45, '#aeb2b8'], [1, '#3c3f43']], [0.38, 0.34, 0.7]),
  r('pedra', [[0, '#8f949b'], [1, '#1c1e21']], [0.4, 0.35, 0.7]),
].join(''), ESPADA);

// ---- os fios dourados em volta (220 x 220, centro em 110,110)
const fio = (id, raio, de, ate, cores, largura = 1.1) => {
  const [x1, y1] = polar(raio, de).split(' ').map(v => +v + 110), [x2, y2] = polar(raio, ate).split(' ').map(v => +v + 110);
  const arco = `M${x1} ${y1}A${raio} ${raio} 0 ${ate - de > 180 ? 1 : 0} 1 ${x2} ${y2}`;
  const degrade = (nome, tons) => `<linearGradient id="${nome}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${paradas(tons)}</linearGradient>`;
  // a sombra some junto com o fio, senão sobra um toco escuro na ponta
  return [degrade(id, cores) + degrade(`${id}s`, cores.map(([o, , a = 1]) => [o, '#000', a * 0.4])),
    `<path d="${arco}" fill="none" stroke="url(#${id}s)" stroke-width="${largura + 1.6}"/><path d="${arco}" fill="none" stroke="url(#${id})" stroke-width="${largura}"/>`];
};
const SOME = [[0, '#e9d9a6', 0], [0.2, '#e9d9a6', 0.95], [0.5, '#b89b66', 0.75], [0.8, '#d9c48e', 0.8], [1, '#d9c48e', 0]];
function fios() {
  const partes = [fio('f1', 47, -100, 62, SOME), fio('f2', 84, -62, 58, SOME, 1.3), fio('f3', 56, 95, 164, [[0, '#e9d9a6', 0], [0.6, '#cdb67c', 0.8], [1, '#f3e6b4', 0.95]])];
  const faixa = `<path d="M${polar(84, -62).split(' ').map(v => +v + 110).join(' ')}A84 84 0 0 1 ${polar(84, 58).split(' ').map(v => +v + 110).join(' ')}L${polar(47, 58).split(' ').map(v => +v + 110).join(' ')}A47 47 0 0 0 ${polar(47, -62).split(' ').map(v => +v + 110).join(' ')}Z" fill="url(#faixa)"/>`;
  return svg(220, partes.map(p => p[0]).join('') + g('faixa', [[0, '#0b0a08', 0], [0.25, '#0b0a08', 0.3], [0.75, '#0b0a08', 0.3], [1, '#0b0a08', 0]]), faixa + partes.map(p => p[1]).join(''));
}
/** Aro de fora do centro: claro em cima, escuro embaixo. */
const aro = largura => () => svg(100, g('a', [[0, '#f6e9b8'], [0.45, '#a98a4e'], [0.7, '#7a5f34'], [1, '#c9ab6b']]),
  `<circle cx="50" cy="50" r="48" fill="none" stroke="#000" stroke-opacity=".45" stroke-width="${largura * 1.9}"/><circle cx="50" cy="50" r="48" fill="none" stroke="url(#a)" stroke-width="${largura}"/>`);

// ---- losango verde
const losango = desenho => () => svg(32, g('v', [[0, '#2f5a17'], [0.5, '#173c0a'], [1, '#0a2204']]) + g('b', [[0, '#e8d9a4'], [1, '#8d7440']]) + g('c', MARFIM),
  `<g filter="url(#s)"><path d="M16 2.500L29.500 16 16 29.500 2.500 16z" fill="url(#v)" stroke="url(#b)" stroke-width="1.300"/><path d="M16 5.200L26.800 16H5.200z" fill="#fff" opacity=".07"/>${desenho}</g>`);
const LOSANGOS = {
  menos: losango('<path fill="url(#c)" d="M10 14.600h12v2.800H10z"/>'),
  mais: losango('<path fill="url(#c)" d="M10 14.600h4.600V10h2.800v4.600H22v2.800h-4.600V22h-2.800v-4.600H10z"/>'),
};

// ---- sinais do raio (24 x 24), sem caixa
const sinal = desenho => () => svg(24, g('c', MARFIM), `<path fill="url(#c)" filter="url(#s)" d="${desenho}"/>`);

const estrela = (n, fora, dentro) => `M${Array.from({ length: n * 2 }, (_, i) => polar(i % 2 ? dentro : fora, -90 + i * 180 / n)).join('L')}Z`;

// ---- relevos em bronze do menu de baixo que a Silent não tem (40 x 40)
const BRONZE = [[0, '#ddd2bd'], [0.35, '#ab9b80'], [0.7, '#75624a'], [1, '#453424']];
const relevo = corpo => () => svg(40, g('z', BRONZE) + g('y', [[0, '#a8977b'], [1, '#33261a']]), `<g filter="url(#s)" stroke="#15100a" stroke-width="1.500" stroke-linejoin="round" stroke-linecap="round">${corpo}</g>`);
const RELEVOS = {
  amigos: relevo(`<path fill="url(#y)" d="M25.500 6.500c3.300 0 5.500 2.500 5.500 6 0 2.600-1 4.700-2.500 5.900.3 2 1.200 2.600 4 3.500 3 1 4 2.800 4 6.600H22V8c.9-1 2.200-1.500 3.500-1.500z"/>
    <path fill="url(#z)" d="M15.500 5c4 0 6.700 3 6.700 7.200 0 3.100-1.200 5.700-3.100 7.200.3 2.500 1.500 3.300 4.900 4.400 3.700 1.200 5 3.400 5 8.700-4 1.700-8.500 2.500-13.500 2.500S6 34.200 2 32.500c0-5.300 1.300-7.500 5-8.700 3.400-1.100 4.600-1.900 4.900-4.400-1.900-1.500-3.100-4.100-3.100-7.200C8.800 8 11.500 5 15.500 5z"/>
    <path fill="none" stroke="#fffaf0" stroke-width="1" opacity=".75" d="M10.300 11.500c.3-3 2.200-5 5-5M4 30.500c.3-3 1.300-4.300 3.800-5.200"/><path fill="none" stroke="#3a2a1a" opacity=".8" d="M11.500 24.500l4 4 4-4"/>`),
  macros: relevo(`<path fill="url(#z)" d="M7 5.500h17.500l5 5V34H7z"/><path fill="url(#y)" d="M24.500 5.500v5h5z"/><path fill="none" stroke="#4a3826" stroke-width="1.300" d="M10.500 13h9M10.500 17.500h12M10.500 22h8M10.500 26.500h5.500"/><path fill="none" stroke="#fffaf0" stroke-width="1" opacity=".7" d="M8.200 32.500V6.700h15"/>
    <path fill="url(#y)" d="M17 34.500l11.500-13 2.800 2.500-11.500 13z"/><path fill="url(#z)" d="${estrela(5, 7.5, 3.2)}" transform="translate(31 20.500) rotate(12)"/>`),
  mercado: relevo(`<path fill="url(#y)" d="M18.700 8h2.600v23h-2.600z"/><path fill="url(#z)" d="M12 34.500c.5-2.500 3-4 8-4s7.500 1.500 8 4z"/><path fill="url(#z)" d="M4 11.200c5 .6 9.500-.3 13-2.700h6c3.500 2.400 8 3.300 13 2.700v-2.400c-5 .5-9-.6-12.300-3.300h-7.400C13 8.200 9 9.300 4 8.800z"/><circle cx="20" cy="5.800" r="2.800" fill="url(#z)"/>
    <path fill="none" stroke-width="1.200" stroke="#c9b797" d="M8.500 11.500L4 23M8.500 11.500L13 23M31.500 11.500L27 23M31.500 11.500L36 23"/><path fill="url(#z)" d="M2 23h13c-.5 3.600-3 5.300-6.500 5.300S2.500 26.600 2 23zM25 23h13c-.5 3.600-3 5.300-6.500 5.300S25.500 26.600 25 23z"/><path fill="none" stroke="#fffaf0" stroke-width=".9" opacity=".7" d="M3.500 24.200h10M26.500 24.200h10"/>`),
};

const DESENHOS = {
  disco, espada, fios, aro: aro(1.8), aro_fino: aro(2.6), ...LOSANGOS,
  raio_menos: sinal('M6 10.800h12v2.400H6z'), raio_mais: sinal('M6 10.800h4.800V6h2.400v4.800H18v2.400h-4.800V18h-2.400v-4.800H6z'),
  ...Object.fromEntries(Object.keys(TRACOS).flatMap(n => [[n, () => traco(n, n === 'configurar' ? OURO : MARFIM)], [`${n}_aceso`, () => traco(n, n === 'configurar' ? MARFIM : OURO)]])),
  ...RELEVOS,
};
const prontos = new Map();

/** Endereço da imagem, pronto para `img.src` ou `url()`. */
export function arte(nome) {
  if (!prontos.has(nome)) prontos.set(nome, `data:image/svg+xml,${encodeURIComponent(DESENHOS[nome]())}`);
  return prontos.get(nome);
}
