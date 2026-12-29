#!/usr/bin/env python3
"""Tamanho, ritmo do passo, pose de guarda e gestos de cada NPC, do cliente original.

Só lê o cliente anterior e o cliente; escreve `monstros.json`, que fica fora do git e é servido em
`/rs/dados/monstros/`. `npcs[id]` = [escala, correr, andar, guarda, gesto 1, 2, 3]; guarda e gestos
são posições em `nomes` (-1: nenhum). Sem classe conhecida a linha acaba no `andar`.

  python3 ferramentas/extrair_monstros.py <system do cliente> <pasta de saída>
"""
import json
import os
import re
import sys
from pathlib import Path

DADOS = Path(os.environ.get("DADOS_DO_JOGO", "dados-do-jogo"))
CLASSES = ("LineageMonster.int", "lineagemonster2.int", "LineageMonster3.int", "LineageNpc.int", "lineagenpc2.int")


def ler_classes(pacote: str, dados: bytes) -> dict[str, dict[str, str]]:
    """Classes de um `.int` do Interlude: 28 bytes de cabeçalho e o texto em XOR 0xAC."""
    saida: dict[str, dict[str, str]] = {}
    atual = None
    for linha in bytes(b ^ 0xAC for b in dados[28:]).decode("latin-1").splitlines():
        linha = linha.strip()
        if linha.startswith("["):
            nome = f"{pacote}.{linha[1:linha.find(']')]}".lower()
            atual = saida.setdefault(nome, {})
        elif "=" in linha and atual is not None:
            chave, valor = linha.split("=", 1)
            atual[chave.strip().lower()] = valor.strip()
    return saida


def nome(classe: dict[str, str], campo: str) -> str | None:
    # O fim do `.int` tem sobra depois do último valor.
    achado = re.match(r"[a-z0-9_]+", classe.get(campo, "").strip("'\"").lower())
    return achado[0] if achado and achado[0] != "none" else None


def numero(classe: dict[str, str], campo: str) -> float:
    try:
        return float(classe.get(campo, "")) or 1.0
    except ValueError:
        return 1.0


def linha_do_npc(grp: dict, classe: dict[str, str] | None, escala: float | None) -> dict:
    """GetRunAnimRate e GetWalkAnimRate do original: taxa da classe x `npc_speed`."""
    passo = grp.get("npc_speed") or 1.0
    c = classe or {}
    correr, andar = (round(passo * numero(c, f"{k}animrate[0]"), 4) for k in ("run", "walk"))
    guarda = nome(c, "atkwaitanimname[0]")
    saida: dict = {}
    if escala and escala != 1.0:
        saida["escala"] = round(escala, 4)
    if correr != 1.0:
        saida["correr"] = correr
    if andar != 1.0:
        saida["andar"] = andar
    if guarda and guarda != nome(c, "waitanimname[0]"):
        saida["guarda"] = guarda
    if classe is not None:
        saida["gestos"] = [nome(c, f"npcsocialanimname[{i}]") for i in range(3)]
    return saida


def compactar(npcs: dict[str, dict]) -> dict:
    """Nomes repetidos viram posições: o arquivo cai para um quarto."""
    nomes = sorted({n for v in npcs.values() for n in [v.get("guarda"), *v.get("gestos", [])] if n})
    posicao = {n: i for i, n in enumerate(nomes)} | {None: -1}
    linhas = {}
    for i, v in npcs.items():
        linha = [v.get("escala", 1), v.get("correr", 1), v.get("andar", 1)]
        if "gestos" in v:
            linha += [posicao[v.get("guarda")], *(posicao[g] for g in v["gestos"])]
        linhas[i] = linha
    return {"versao": 1, "nomes": nomes, "npcs": linhas}


def main() -> None:
    sistema, destino = Path(sys.argv[1]), Path(sys.argv[2])
    classes: dict[str, dict[str, str]] = {}
    for arquivo in CLASSES:
        classes |= ler_classes(arquivo[:-4], (sistema / arquivo).read_bytes())
    escalas = json.loads((DADOS / "editor/characters/monsters/npc-scale.json").read_text())["scales"]
    npcs = {}
    for g in json.loads((DADOS / "assets/gamedata/npcgrp.json").read_text()):
        i = str(g["npc_id"])
        linha = linha_do_npc(g, classes.get(g["class_name"].lower()), escalas.get(i, {}).get("drawScale"))
        if linha:
            npcs[i] = linha
    destino.mkdir(parents=True, exist_ok=True)
    (destino / "monstros.json").write_text(json.dumps(compactar(npcs), separators=(",", ":")))
    conta = {k: sum(k in v for v in npcs.values()) for k in ("escala", "correr", "andar", "guarda", "gestos")}
    print(len(classes), "classes;", len(npcs), "NPCs;", conta)


if __name__ == "__main__":
    main()
