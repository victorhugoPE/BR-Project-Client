# Publicar

`node publicar/publicar.mjs --local <pasta>` compila, monta, passa pela barreira, abre o resultado no Chrome e instala na
pasta. `--listar` mostra as versões e `--voltar [id]` volta.

Para outro computador, copie `publicar/remoto.config.exemplo.json` para `publicar/remoto.config.json` (fica fora do git) e
use `--remoto`. A pasta é a `rs` dentro da raiz web do servidor de arquivos.

`BRPC_CABECALHO=<arquivo.html>` põe um trecho só da sua instalação no começo da página; `{versao}` vira o id da versão.

## Gateway

| Variável | Para quê |
|---|---|
| `GATEWAY_HOST`, `GATEWAY_PORT` | Onde ouvir (padrão `0.0.0.0:8090`) |
| `L2_LOGIN_HOST`, `L2_LOGIN_PORT`, `L2_SERVER_ID` | Servidor de login e número do servidor |
| `GATEWAY_ALLOWED_ORIGINS` | Endereços do site que podem se ligar |
| `L2_NPC_XML_DIR`, `L2_ITEM_XML_DIR`, `L2_QUEST_SRC_DIR` | Tabelas do servidor: nomes de NPC, tipos de arma e missões |
| `GATEWAY_PREFS_DIR` | Pasta das preferências dos jogadores |
| `BRPC_DB_KIND`, `_HOST`, `_PORT`, `_NAME`, `_SCHEMA`, `_USER`, `_PASSWORD` | Banco usado na criação de contas pelo site |
| `BRPC_CREDENTIALS_PREFIX`, `BRPC_PREFERENCES_PREFIX` | Prefixos usados nas contas por aparelho e no nome das preferências. Depois de haver jogadores, não mude |

## Servidor de arquivos

`node servidor/src/world/server.js`, com `ASSET_HOST`, `ASSET_PORT`, `BRPC_PUBLIC_HOST` (endereço que passa de HTTP para
HTTPS) e `DADOS_DO_JOGO`. Use sempre HTTPS: WebGPU e os pacotes cifrados só funcionam em página segura.
