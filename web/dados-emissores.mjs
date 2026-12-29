// Os arquivos dos emissores dos mapas, que o cliente anterior não tem: BRPC_EMISSORES aponta a pasta `saida`
// das ferramentas (com emissores/ e emissores-recursos/). Sem a variável, o servidor responde 404
// e o jogo segue como antes. Nada é copiado. BRPC_ENTRADA aponta as imagens da entrada
// (saida/entrada/dados), servidas do mesmo jeito. As outras pastas de dados do jogo novo saem
// direto de saida/, se existirem.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SAIDA = fileURLToPath(new URL('../saida/', import.meta.url));
const PASTAS = ['monstros', 'jogadores', 'itens', 'icones', 'geodata', 'pacote'];
const TIPOS = { '.gltf': 'model/gltf+json', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png' };

export function servirEmissores(servidor, pasta = process.env.BRPC_EMISSORES, entrada = process.env.BRPC_ENTRADA) {
  if (pasta) servirPasta(servidor, '/rs/dados/emissores/', pasta, r => (r.startsWith('recursos/') ? `emissores-recursos/${r.slice(9)}` : `emissores/${r}`));
  if (entrada) servirPasta(servidor, '/rs/dados/entrada/', entrada, r => r);
  for (const p of PASTAS) if (fs.existsSync(SAIDA + p)) servirPasta(servidor, `/rs/dados/${p}/`, SAIDA + p, r => r);
}

function servirPasta(servidor, base, pasta, relativoDe) {
  const raiz = path.resolve(pasta);
  const outros = servidor.listeners('request');
  servidor.removeAllListeners('request');
  servidor.on('request', (req, res) => {
    const caminho = req.url.split('?')[0];
    if (!caminho.startsWith(base)) {
      for (const atender of outros) atender.call(servidor, req, res);
      return;
    }
    const relativo = relativoDe(caminho.slice(base.length));
    const arquivo = path.join(raiz, relativo);
    if (!arquivo.startsWith(raiz + path.sep)) return void res.writeHead(404).end();
    fs.readFile(arquivo, (erro, dados) => {
      if (erro) return void res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(arquivo)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(dados);
    });
  });
}
