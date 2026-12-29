#!/usr/bin/env python3
"""As classes do golpe do cúbico que o `effectclasses.json` do cliente anterior não traz (o clarão no cúbico
e o do cúbico de ódio). Gera `saida/efeitos/cubo.json`, no mesmo formato, a partir do
`lineageeffect.json`. Só lê o cliente anterior.

    python3 ferramentas/gerar_classes_do_cubo.py [--dados pasta] [--saida pasta]
"""
import argparse
import json
from pathlib import Path

PROJETO = Path(__file__).resolve().parent.parent
DADOS = Path(__file__).resolve().parent.parent / 'dados-do-jogo'
CLASSES = ('s_u013_x', 'ph_hate_ta')


def gerar(do_jogo, saida):
    todas = json.loads((Path(do_jogo) / 'assets/gamedata/lineageeffect.json').read_text())
    pasta = Path(saida) / 'efeitos'
    pasta.mkdir(parents=True, exist_ok=True)
    escolhidas = {c: todas[c] for c in CLASSES}
    (pasta / 'cubo.json').write_text(json.dumps(escolhidas, separators=(',', ':'), sort_keys=True))
    return escolhidas


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--dados', default=DADOS)
    p.add_argument('--saida', default=PROJETO / 'saida')
    a = p.parse_args()
    print(f'{len(gerar(a.dados, a.saida))} classes em {Path(a.saida) / "efeitos/cubo.json"}')


if __name__ == '__main__':
    main()
