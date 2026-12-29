import json
import tempfile
import unittest
from pathlib import Path

from gerar_itens_extra import gerar

XML = '''<list>
 <item id="15017" type="EtcItem" name="Box Standard"><set name="icon" val="icon.caixa"/><set name="is_stackable" val="true"/></item>
 <item id="15000" type="Armor" name="Brinco"><set name="icon" val="icon.do_referencia"/><set name="crystal_type" val="S"/><set name="crystal_count" val="5"/></item>
 <item id="9302" type="EtcItem" name="Medalha"><set name="icon" val="x.sumido"/></item>
 <item id="57" type="EtcItem" name="Outro nome"/>
</list>'''


class Gerador(unittest.TestCase):
    def test_ficha_no_formato_do_referencia_sem_trocar_as_que_existem(self):
        with tempfile.TemporaryDirectory() as raiz:
            r = Path(raiz)
            for pasta in ['brp/game/data/xml/items', 'brp/site/img/icons', 'do_jogo/assets/gamedata/icons']:
                (r / pasta).mkdir(parents=True)
            (r / 'brp/game/data/xml/items/a.xml').write_text(XML)
            (r / 'brp/site/img/icons/caixa.png').write_bytes(b'png')
            (r / 'do_jogo/assets/gamedata/icons/do_referencia.png').write_bytes(b'png')
            (r / 'do_jogo/assets/gamedata/itemmeta.json').write_text(json.dumps({'57': {'name': 'Adena'}}))
            extra, sem_icone, sem_xml = gerar(r / 'brp', r / 'do_jogo', r / 'saida', ids=[15017, 15000, 9302, 57, 99])
            self.assertEqual(sorted(extra), ['15000', '15017', '9302'])
            self.assertEqual(extra['15017'], {'consumeType': 2, 'crystallizable': 0, 'grade': 'NG', 'isRecipe': False,
                                              'name': 'Box Standard', 'popMsgNum': -1, 'type': 'etc',
                                              'icon': '/rs/dados/itens/icons/caixa.png'})
            self.assertEqual((extra['15000']['icon'], extra['15000']['grade'], extra['15000']['crystallizable']),
                             ('icons/do_referencia.png', 'S', 1))
            self.assertNotIn('icon', extra['9302'])
            self.assertEqual((sem_icone, sem_xml), ([9302], [99]))
            self.assertTrue((r / 'saida/icons/caixa.png').is_file())
            self.assertEqual(json.loads((r / 'saida/extra.json').read_text()), extra)


if __name__ == '__main__':
    unittest.main()
