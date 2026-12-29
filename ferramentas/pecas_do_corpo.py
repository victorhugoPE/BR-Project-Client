#!/usr/bin/env python3
"""Gera `saida/itens/pecas.json`: a figura que a peça mostra nos outros lugares que ocupa (armadura
inteira, traje, par de armas), dos `icon[1..4]` de armorgrp e weapongrp. Fica fora do repositório.

    python3 ferramentas/pecas_do_corpo.py
"""
import json
from pathlib import Path

DADOS = Path('dados-do-jogo/assets/gamedata')
SAIDA = Path(__file__).resolve().parent.parent / 'saida' / 'itens' / 'pecas.json'


def figura(nome: str) -> str | None:
    return f"icons/{nome.split('.')[-1].lower()}.png" if nome else None


def main() -> None:
    linhas = [r for f in ('armorgrp', 'weapongrp') for r in json.loads((DADOS / f'{f}.json').read_text())]
    pecas = {r.get('object_id', r.get('id')): [figura(n) for n in r['icon'][1:5]] for r in linhas if any(r['icon'][1:5])}
    faltam = sorted({f for p in pecas.values() for f in p if f and not (DADOS / f).exists()})
    if faltam:
        raise SystemExit(f'figuras que não existem: {faltam[:5]}')
    SAIDA.write_text(json.dumps(pecas, separators=(',', ':')))
    print(f'{len(pecas)} peças em {SAIDA}')


if __name__ == '__main__':
    main()
