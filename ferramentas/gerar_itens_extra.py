#!/usr/bin/env python3
"""Ficha dos itens que o BrProject tem e o `itemmeta.json` do cliente anterior não: sem ela a mochila mostra
"Item #15021". Gera `saida/itens/extra.json` (mesmo formato) e os ícones que só o BrProject tem.
Nome e tipo vêm dos XML do servidor (eles não trazem descrição). Só lê o BrProject e o cliente anterior.

    python3 ferramentas/gerar_itens_extra.py [--brp pasta] [--dados pasta] [--saida pasta]
"""
import argparse
import json
import shutil
import xml.etree.ElementTree as ET
from pathlib import Path

PROJETO = Path(__file__).resolve().parent.parent
BRP = PROJETO.parent / 'brproject-proposta'
DADOS = Path(__file__).resolve().parent.parent / 'dados-do-jogo'
BASE_DOS_ICONES = '/rs/dados/itens/icons/'
IDS = [*range(15017, 15026), *range(9301, 9304), *range(9262, 9277), *range(9575, 9582),
       *range(12370, 12394), *range(15000, 15016), 9304, 9500, 9501]
TIPOS = {'Weapon': 'weapon', 'Armor': 'armor', 'EtcItem': 'etc'}


def ler_itens(pasta):
    itens = {}
    for arquivo in sorted(Path(pasta).glob('*.xml')):
        for no in ET.parse(arquivo).getroot().iter('item'):
            campos = {s.get('name'): s.get('val') for s in no.findall('set')}
            itens[int(no.get('id'))] = (no.get('type'), no.get('name'), campos)
    return itens


def ficha(tipo, nome, campos, icone):
    cristal = campos.get('crystal_type', 'NONE')
    dados = {
        'consumeType': 2 if campos.get('is_stackable') == 'true' else 0,
        'crystallizable': int(cristal != 'NONE' and int(campos.get('crystal_count', 0)) > 0),
        'grade': 'NG' if cristal == 'NONE' else cristal,
        'isRecipe': False,
        'name': nome,
        'popMsgNum': -1,
        'type': TIPOS[tipo],
    }
    if icone:
        dados['icon'] = icone
    return dados


def gerar(brp, do_jogo, saida, ids=IDS):
    itens = ler_itens(Path(brp) / 'game/data/xml/items')
    ja = json.loads((Path(do_jogo) / 'assets/gamedata/itemmeta.json').read_text())
    destino = Path(saida) / 'icons'
    destino.mkdir(parents=True, exist_ok=True)
    extra, sem_icone, sem_xml = {}, [], []
    for i in ids:
        if str(i) in ja:
            continue
        if i not in itens:
            sem_xml.append(i)
            continue
        tipo, nome, campos = itens[i]
        arquivo = campos.get('icon', '').split('.', 1)[-1] + '.png'
        icone = None
        if (Path(do_jogo) / 'assets/gamedata/icons' / arquivo).is_file():
            icone = f'icons/{arquivo}'
        elif (Path(brp) / 'site/img/icons' / arquivo).is_file():
            shutil.copyfile(Path(brp) / 'site/img/icons' / arquivo, destino / arquivo)
            icone = BASE_DOS_ICONES + arquivo
        else:
            sem_icone.append(i)
        extra[str(i)] = ficha(tipo, nome, campos, icone)
    (Path(saida) / 'extra.json').write_text(json.dumps(extra, ensure_ascii=False, indent=1) + '\n')
    return extra, sem_icone, sem_xml


def main():
    a = argparse.ArgumentParser(description=__doc__)
    a.add_argument('--brp', default=BRP)
    a.add_argument('--dados', default=DADOS)
    a.add_argument('--saida', default=PROJETO / 'saida/itens')
    o = a.parse_args()
    extra, sem_icone, sem_xml = gerar(o.brp, o.dados, o.saida)
    print(f'{len(extra)} fichas em {o.saida}; sem ícone: {sem_icone}; sem XML: {sem_xml}')


if __name__ == '__main__':
    main()
