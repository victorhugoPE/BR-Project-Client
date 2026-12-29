import unittest

from extrair_classes_de_npc import tabela


class Teste(unittest.TestCase):
    def test_so_os_ids_com_efeito_e_sem_ligar_para_maiusculas(self) -> None:
        npcs = [
            {"npc_id": 29019, "class_name": "LineageMonster.antaras"},
            {"npc_id": 13018, "class_name": "lineagenpc2.SKILL_DUMMY_00_A"},
            {"npc_id": 20001, "class_name": "LineageMonster.gremlin"},
            {"npc_id": 1},
        ]
        efeitos = {"classes": {"LineageMonster.antaras": [{"fx": "a"}], "LineageNPC2.skill_dummy_00_a": [{"fx": "b"}]}}
        self.assertEqual(tabela(npcs, efeitos), {"13018": "lineagenpc2.SKILL_DUMMY_00_A", "29019": "LineageMonster.antaras"})


if __name__ == "__main__":
    unittest.main()
