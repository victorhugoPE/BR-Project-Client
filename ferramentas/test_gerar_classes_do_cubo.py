import json
import tempfile
import unittest
from pathlib import Path

from gerar_classes_do_cubo import gerar


class ClassesDoCubo(unittest.TestCase):
    def test_so_as_duas_que_faltam_como_o_referencia_as_tem(self):
        with tempfile.TemporaryDirectory() as d:
            gamedata = Path(d) / 'assets/gamedata'
            gamedata.mkdir(parents=True)
            todas = {'s_u013_x': {'emitters': [1]}, 'ph_hate_ta': {'emitters': [2]}, 'outra': {}}
            (gamedata / 'lineageeffect.json').write_text(json.dumps(todas))
            gerar(d, Path(d) / 'saida')
            feito = json.loads((Path(d) / 'saida/efeitos/cubo.json').read_text())
        self.assertEqual(feito, {c: todas[c] for c in ('s_u013_x', 'ph_hate_ta')})


if __name__ == '__main__':
    unittest.main()
