# Dados do jogo

O repositório não traz arquivos do jogo, e pedidos que os incluam não são aceitos. O programa os procura em
`dados-do-jogo/`, na raiz do projeto, ou na pasta indicada por `DADOS_DO_JOGO`.

```text
dados-do-jogo/
├─ assets/
│  ├─ world/<X_Y>/        um mapa por pasta: relevo, prédios, objetos, luz e texturas
│  ├─ world/scene-index.<bc7|astc>.json
│  ├─ gamedata/           tabelas em JSON e ícones
│  ├─ audio/              música, efeitos e vozes
│  ├─ library-ktx2/       rostos e peças da interface
│  └─ rebuild/full/       pacotes de texturas: bc7 (computador), astc (celular), efeitos e mapa-múndi
├─ editor/
│  ├─ characters/         personagens, monstros, armaduras, armas, portas e itens no chão
│  └─ world/ui/           imagens, fontes e cursores das janelas
└─ servidor/              opcional: `npcs/` e `items/` (XML do servidor) e `quests/`, lidos pelo gateway
```

Os arquivos que o jogo pede em `/rs/dados/` (geodata, partículas, animações, tela de entrada e a camada comprimida) ficam
ao lado da versão publicada, em `rs/dados/`. `ferramentas/comprimir-pacote.mjs` e `ferramentas/juntar-mapas.mjs` geram a
camada comprimida a partir dos pacotes.

A conversão do cliente original para esses formatos ainda não está neste repositório.

Alguns formatos levam um rótulo que começa com `elbera-` (por exemplo `elbera-ktx2-fx-manifest`). O rótulo faz parte dos
arquivos já gerados, e nos pacotes cifrados entra na conferência: trocá-lo exige gerar todos de novo.
