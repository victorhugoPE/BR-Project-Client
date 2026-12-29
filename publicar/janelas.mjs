// As janelas montadas (ponte/montar.mjs) viram uma versão: os arquivos pedem
// uns aos outros por nome, muitos em tempo de execução, então não se renomeia um por um: tudo
// vai para uma pasta a/<versão>/ e só a página e poucos caminhos mudam. Imagens, fontes, sons
// e tabelas (/ui, /audio, /gamedata) são os que o servidor de arquivos entrega na raiz.
import { sha } from './pacote.mjs';

// `vendor/` fica: o mapa do mundo acha o transcodificador pelo endereço do próprio módulo.
const FORA = /^ui\/|^(motor-de-mentira\.js|janelas\.json|sw-cache\.js|favicon\.ico|index\.html)$/;

/**
 * `ui/` e `audio/` relativos à página passam a ser da raiz do servidor. No CSS também `../ui/`,
 * relativo à folha; nos módulos `../ui/x.js` é import de js/ui e fica como está.
 */
const MARCA = '@VERSAO@';   // onde a página final leva o id que ainda vai ser calculado

export const daRaiz = (texto, css = false) => texto.replace(
  css ? /(url\(\s*["']?)(?:\.\.\/)?(ui|audio)\//g : /(["'(])(ui|audio)\//g, '$1/$2/');

export function paginaDasJanelas(html, pasta) {
  return daRaiz(html)
    .replace(/\b(href|src)="(?=(css|js|motor)\/|worldmap\.css)/g, `$1="${pasta}/`)
    .replace('"./js/ponte/', `"./${pasta}/js/ponte/`)
    .replace('src="./versao.js"', `src="${pasta}/versao.js"`)
    .replace(/(<meta name="brpc-motor" content=")(?=motor\/)/, `$1${pasta}/`);
}

/** `paginar(html, pasta)`: a transformação da página; o id é calculado sobre o que ela devolve. */
export function pacoteDasJanelas(arquivos, html, paginar = paginaDasJanelas) {
  const entram = [...arquivos].filter(([rel]) => !FORA.test(rel)).sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([origem, corpo]) => [origem, /\.(css|js)$/.test(origem) && !/^(motor|vendor)\//.test(origem)
      ? Buffer.from(daRaiz(corpo.toString('utf8'), origem.endsWith('.css'))) : corpo]);
  const pagina = paginar(html, `a/${MARCA}`);
  const versao = sha([pagina, ...entram.map(([rel, corpo]) => `${rel}\0${sha(corpo)}`)].join('\n')).slice(0, 16);
  const pasta = `a/${versao}`;
  return {
    versao,
    arquivos: entram.map(([origem, corpo]) => ({ origem, saida: `${pasta}/${origem}`, corpo })),
    html: pagina.replaceAll(MARCA, versao),
  };
}
