use super::*;
use crate::voo::Voo;

fn efeito(nome: &str, lugar: Lugar) -> Efeito {
    Efeito::novo(nome.to_owned(), &[], 0, lugar)
}

#[test]
fn limite_poupa_projetil_marca_e_auras() {
    let mut m = Motor::default();
    m.nivel = Nivel::Baixo;
    let voo = Voo::novo(Vec3::ZERO, 2, Vec3::X, None, None, 1.0);
    let mut tiro = efeito("tiro", Lugar::Voo(voo));
    tiro.lancamento = Some(1);
    m.por(tiro);
    let mut aura = efeito("aura", Lugar::Fixo);
    aura.um_tiro = false;
    m.por(aura);
    for i in 0..100 {
        m.por(efeito(&format!("solto{i}"), Lugar::Fixo));
    }
    assert_eq!(m.efeitos.len(), Nivel::Baixo.max_efeitos());
    assert!(m.efeitos.iter().any(|e| e.nome == "tiro"));
    assert!(m.efeitos.iter().any(|e| e.nome == "aura"));
    assert!(m.efeitos.iter().any(|e| e.nome == "solto99"));
    assert!(!m.efeitos.iter().any(|e| e.nome == "solto0"));
}

struct UmSer;
impl Cena for UmSer {
    fn corpo(&self, _: i32) -> Option<Corpo> {
        Some(Corpo {
            pes: Vec3::ZERO,
            giro: 0.0,
            raio: 0.09,
            altura: 0.23,
            morto: false,
            npc: true,
            arma: 0,
            escudo: false,
        })
    }
}

#[test]
fn veneno_soa_na_hora_e_a_cada_tres_segundos_sem_desenho() {
    let mut m = Motor::default();
    m.estado(1, 0x2, false);
    let soam = |m: &mut Motor| {
        m.marcos
            .drain(..)
            .filter(|k| matches!(k, Marco::Som { .. }))
            .count()
    };
    m.avancar(0.1, &UmSer);
    assert_eq!(soam(&mut m), 1);
    for _ in 0..28 {
        m.avancar(0.1, &UmSer);
    }
    assert_eq!(soam(&mut m), 0);
    m.avancar(0.2, &UmSer);
    assert_eq!(soam(&mut m), 1);
    assert!(m.efeitos.is_empty());
}

/// `APawn::AttackedNotify`: efeito comum sempre; o tiro de alma vence o crítico; o escudo tira o do crítico.
#[test]
fn o_efeito_do_golpe_segue_o_original() {
    let g = |critico, soulshot, grau, escudo| {
        super::classes_do_golpe(&Golpe {
            atacante: 1,
            alvo: 2,
            dano: 10,
            atraso: 0.0,
            errou: false,
            critico,
            soulshot,
            grau,
            escudo,
        })
    };
    let comum = Some("p_u002_a");
    assert_eq!(g(false, false, 0, false), [comum, None]);
    assert_eq!(g(true, false, 0, false), [comum, Some("p_u004_a")]);
    assert_eq!(g(true, false, 0, true), [comum, None]);
    assert_eq!(g(false, true, 0, false), [comum, Some("e_u505_c")]);
    assert_eq!(g(true, true, 5, false), [comum, Some("e_u510_e")]);
    assert_eq!(g(false, true, 9, false), [comum, None]);
}

fn golpe_de(atacante: i32, alvo: i32) -> Evento {
    Evento::Golpe(Golpe {
        atacante,
        alvo,
        dano: 10,
        atraso: 1.0,
        errou: false,
        critico: false,
        soulshot: false,
        grau: 0,
        escudo: false,
    })
}

/// O servidor cancela o golpe de quem morre ou some antes do contato.
#[test]
fn golpe_de_quem_morreu_antes_do_contato_nao_aparece() {
    for fim in [Evento::Morte { id: 2 }, Evento::Saiu { id: 2 }] {
        let mut m = Motor::default();
        m.eu = 1;
        m.receber(&golpe_de(2, 1), &UmSer);
        m.avancar(0.5, &UmSer);
        m.receber(&fim, &UmSer);
        assert!(m.pendentes.is_empty(), "nem faísca: {:?}", m.pendentes);
        m.avancar(0.6, &UmSer);
        assert!(m.numeros.vivos.is_empty());
        // Se o dano aconteceu mesmo assim, a mensagem 36 ainda o desenha, uma vez.
        let dano = Evento::Sistema {
            msg: 36,
            numeros: vec![None, Some(10.0)],
        };
        m.receber(&dano, &UmSer);
        assert_eq!(m.numeros.vivos.len(), 1);
    }
}

#[test]
fn morte_depois_do_contato_ou_da_vitima_nao_apaga_o_dano() {
    let mut m = Motor::default();
    m.eu = 1;
    m.receber(&golpe_de(2, 1), &UmSer);
    m.avancar(1.1, &UmSer);
    m.receber(&Evento::Morte { id: 2 }, &UmSer);
    assert_eq!(m.numeros.vivos.len(), 1);
    // O meu golpe que mata o monstro continua mostrando o dano.
    m.numeros.vivos.clear();
    m.receber(&golpe_de(1, 3), &UmSer);
    m.receber(&Evento::Morte { id: 3 }, &UmSer);
    m.avancar(1.1, &UmSer);
    assert_eq!(m.numeros.vivos.len(), 1);
}

/// A mensagem 36 chegou antes da morte: o dano aconteceu, o número fica (e não dobra).
#[test]
fn dano_ja_confirmado_pelo_servidor_fica() {
    let mut m = Motor::default();
    m.eu = 1;
    m.receber(&golpe_de(2, 1), &UmSer);
    m.avancar(0.98, &UmSer);
    let dano = Evento::Sistema {
        msg: 36,
        numeros: vec![None, Some(10.0)],
    };
    m.receber(&dano, &UmSer);
    m.receber(&Evento::Morte { id: 2 }, &UmSer);
    m.avancar(0.1, &UmSer);
    assert_eq!(m.numeros.vivos.len(), 1);
}
