# BR Project Client | Full Mobile | Interlude

Cliente de Lineage II Interlude que roda no navegador, no celular e no computador. O motor é em Rust (WebAssembly) e
desenha só com WebGPU, numa tarefa separada da página. As janelas são HTML e JavaScript.

**Este repositório não traz nenhum arquivo do jogo.** Mapas, texturas, modelos, sons e tabelas saem de um cliente que
você já tenha e ficam numa pasta à parte: veja [docs/DADOS.md](docs/DADOS.md).

## Como as peças se ligam

```text
Navegador ── HTTP ──> servidor/   entrega o jogo e os dados
          └─ WS ────> gateway/    traduz para o protocolo do servidor Interlude (login 2106, jogo 7777)
```

| Pasta | O que tem |
|---|---|
| `crates/` | O motor em Rust: mundo, criaturas, efeitos, som, regras, rede e o aplicativo (`app`) |
| `janelas/` | As janelas do jogo: inventário, loja, chat, mapa, opções |
| `ponte/` | Liga as janelas ao motor e monta a página |
| `gateway/` | WebSocket <-> servidor Interlude |
| `servidor/` | Servidor de arquivos, e um gateway de mentira para testes |
| `publicar/` | Monta, confere, publica e volta versões |
| `verificacao/` | A barreira (regras e testes) e provas no navegador |
| `ferramentas/` | Preparo dos dados |

## O que é preciso

- Rust (a versão está em `rust-toolchain.toml`) com o alvo `wasm32-unknown-unknown`
- `wasm-bindgen-cli` 0.2.131
- Node 24 ou mais novo
- Navegador com WebGPU
- Os dados do jogo em `dados-do-jogo/` (ou a variável `DADOS_DO_JOGO` com outra pasta)

## Rodar

```bash
npm ci --prefix verificacao
npm ci --prefix gateway
bash web/montar.sh
node ponte/montar.mjs --motor-real saida/web
node web/ver.mjs
```

O último comando abre o jogo com um gateway de mentira, sem servidor, e mostra o endereço. Para ligar a um servidor
Interlude de verdade, rode o gateway (`npm start --prefix gateway`) e veja as variáveis em
[docs/PUBLICAR.md](docs/PUBLICAR.md).

## Testar

```bash
node verificacao/barreira.mjs
node --test 'ponte/testes/*.test.mjs' 'publicar/testes/*.test.mjs'
npm test --prefix gateway
```

Os testes que precisam dos dados do jogo são pulados ou marcados com `ignore`.

## Licença

GPL v3: veja [LICENSE](LICENSE). Os trechos de outros autores estão em [CREDITOS.md](CREDITOS.md).

Lineage II é marca da NCSOFT. Este projeto não tem ligação com ela.
