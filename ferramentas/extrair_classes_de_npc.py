#!/usr/bin/env python3
"""A classe de cada NPC que tem efeito em `npceffects.json` (auras de chefe, estouro na morte,
marcas de chão). O `/gamedata/npcgrp.json` do servidor de arquivos vem resumido, sem a classe.

Só lê o DADOS; escreve `classes.json` (npc_id -> classe), que fica fora do git e é servido em
`/rs/dados/monstros/`.

  python3 ferramentas/extrair_classes_de_npc.py <pasta de saída>
"""
import json
import os
import sys
from pathlib import Path

DADOS = Path(os.environ.get("DADOS_DO_JOGO", "dados-do-jogo"))


def tabela(npcs: list[dict], efeitos: dict) -> dict[str, str]:
    classes = {c.lower() for c in efeitos["classes"]}
    achados = sorted((n["npc_id"], n.get("class_name", "")) for n in npcs)
    return {str(i): c for i, c in achados if c.lower() in classes}


def main() -> None:
    destino = Path(sys.argv[1])
    ler = lambda nome: json.loads((DADOS / "assets/gamedata" / nome).read_text())
    linhas = tabela(ler("npcgrp.json"), ler("npceffects.json"))
    destino.mkdir(parents=True, exist_ok=True)
    (destino / "classes.json").write_text(json.dumps(linhas, separators=(",", ":")))
    print(len(linhas), "NPCs;", len(set(linhas.values())), "classes")


if __name__ == "__main__":
    main()
