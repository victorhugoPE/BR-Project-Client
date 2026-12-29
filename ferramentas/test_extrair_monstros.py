import unittest

from extrair_monstros import compactar, ler_classes, linha_do_npc

TEXTO = b"[orc_m00]\r\nWaitAnimName[0]=wait\r\nAtkWaitAnimName[0]=AtkWait\r\nRunAnimRate[0]=1.25\r\nNpcSocialAnimName[0]=Social01\r\nNpcSocialAnimName[1]=None\r\n"


class Teste(unittest.TestCase):
    def setUp(self) -> None:
        self.c = ler_classes("LineageMonster", bytes(28) + bytes(b ^ 0xAC for b in TEXTO))

    def test_classe_e_ritmo(self) -> None:
        linha = linha_do_npc({"npc_speed": 2.0}, self.c["lineagemonster.orc_m00"], 3.0)
        self.assertEqual(linha, {"escala": 3.0, "correr": 2.5, "andar": 2.0, "guarda": "atkwait", "gestos": ["social01", None, None]})

    def test_sem_classe_e_sem_ritmo_nao_diz_nada(self) -> None:
        self.assertEqual(linha_do_npc({"npc_speed": 0}, None, 1.0), {})

    def test_compacto(self) -> None:
        r = compactar({"1": {"escala": 3.0, "guarda": "b", "gestos": ["a", None, "b"]}, "2": {"correr": 2.0}})
        self.assertEqual(r["nomes"], ["a", "b"])
        self.assertEqual(r["npcs"], {"1": [3.0, 1, 1, 1, 0, -1, 1], "2": [1, 2.0, 1]})


if __name__ == "__main__":
    unittest.main()
