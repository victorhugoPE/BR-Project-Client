// Os arquivos do jogo (mapas, texturas, sons, tabelas) não estão no repositório: ver docs/DADOS.md.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DADOS = process.env.DADOS_DO_JOGO
  || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dados-do-jogo');
