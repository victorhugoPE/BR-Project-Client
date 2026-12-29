//! O que do jogo vira som, e as opções de áudio da janela (chaves do cliente anterior, `optionwnd.js`).
use contratos::medidas::{L2_PARA_M, l2_para_cena};
use glam::Vec3;
use rede::mensagem::Servidor;
use regras::queda::{ALTURA_DA_QUEDA_L2, duracao_do_arremesso};
use regras::{Aparencia, Jogo};
use som::banco::{Banco, tipo_de_voz};
use som::magias::Magias;
use som::objetos::{Portas, Quedas};
use som::passos::Passos;
use som::{Batida, Marcado, Opcoes, Sons};

/// `SocialAction` de subir de nível: o único gesto com som no cliente anterior.
const SUBIU_DE_NIVEL: i32 = 15;
/// `entityHeadPos`: a cabeça fica 1,1 alturas acima dos pés.
const ALTURA_DA_CABECA: f64 = 2.2;

/// Até onde se procura telhado sobre o jogador (m).
const TETO_M: f32 = 25.0;

/// O som do tempo onde o jogador está; em masmorra não se ouve.
pub fn chove(pos: glam::Vec3, cena: &dyn regras::Cenario) -> Option<som::Chove> {
    let garoa = crate::opcoes::garoa().filter(|_| !cena.interior())?;
    let cabeca = pos + glam::Vec3::Y * 0.6;
    Some(som::Chove {
        garoa,
        coberto: cena.tracar(cabeca, glam::Vec3::Y, TETO_M).is_some(),
    })
}

/// Chaves da janela que são do som.
pub fn e_de_som(chave: &str) -> bool {
    chave.starts_with("audio") || chave == "atmoNightSounds"
}

/// `audioMaster`, `audioSfxMute`, `atmoNightSounds`... Falso: a chave não é de áudio.
pub fn opcao(o: &mut Opcoes, chave: &str, valor: &serde_json::Value) -> bool {
    if chave == "atmoNightSounds" {
        o.sons_de_noite = valor.as_bool().unwrap_or(true);
        return true;
    }
    let Some(resto) = chave.strip_prefix("audio") else {
        return false;
    };
    let (canal, mudo) = resto
        .strip_suffix("Mute")
        .map_or((resto, false), |c| (c, true));
    let n = &mut o.niveis;
    let (nivel, indice) = match canal {
        "Master" => (&mut n.master, None),
        "Music" => (&mut n.music, Some(0)),
        "Sfx" => (&mut n.sfx, Some(1)),
        "Ambient" => (&mut n.ambient, Some(2)),
        "Ui" => (&mut n.ui, Some(3)),
        "Voice" => (&mut n.voice, Some(4)),
        _ => return false,
    };
    if mudo {
        let sim = valor.as_bool().unwrap_or(false);
        match indice {
            Some(i) => o.mudos[i] = sim,
            None => o.mudo_geral = sim,
        }
    } else if let Some(v) = valor.as_f64() {
        *nivel = v as f32;
    }
    true
}

pub fn carregar_bancos(sons: &mut Sons, banco: &[u8], passos: &[u8]) {
    match Banco::carregar(banco) {
        Ok(b) => sons.banco = b,
        Err(e) => log::warn!("bindings.json: {e}"),
    }
    match Passos::carregar(passos) {
        Ok(p) => sons.passos = p,
        Err(e) => log::warn!("stepnotify.json: {e}"),
    }
}

/// Tabelas que chegam junto das de efeitos: tiro de alma e magia sem gesto.
pub fn carregar_magias(sons: &mut Sons, tiros: &[u8], anim: &[u8]) {
    match Magias::carregar(tiros, anim) {
        Ok(m) => sons.magias = m,
        Err(e) => log::warn!("{e}"),
    }
}

/// `doors.json` e `dropmesh.json`: os sons das portas e dos itens caindo.
pub fn carregar_coisas(sons: &mut Sons, portas: &[u8], quedas: &[u8]) {
    match Portas::carregar(portas) {
        Ok(p) => sons.portas = p,
        Err(e) => log::warn!("{e}"),
    }
    match Quedas::carregar(quedas) {
        Ok(q) => sons.quedas = q,
        Err(e) => log::warn!("{e}"),
    }
}

/// Ponto a `alturas` meias alturas acima dos pés de um ser.
fn acima(jogo: &Jogo, id: i32, alturas: f64) -> Option<Vec3> {
    let c = jogo.corpo(id)?;
    let y = c.meia_altura * f64::from(L2_PARA_M) * alturas;
    Some(c.pos.as_vec3() + Vec3::Y * y as f32)
}

/// Tipo de malha da voz; só jogadores têm.
fn voz(jogo: &Jogo, id: i32) -> Option<u8> {
    let (raca, classe, sexo) = match jogo.aparencia(id)? {
        Aparencia::Eu(p) => (&p.race, p.class_id, p.sex),
        Aparencia::Jogador(p) => (&p.race, p.class_id, p.sex),
        Aparencia::Npc(_) => return None,
    };
    let modelo =
        arquivos::seres::id_do_modelo(crate::povo::raca(raca), classe, u8::from(sexo == 1))?;
    tipo_de_voz(&modelo)
}

fn minha_arma(jogo: &Jogo) -> Option<u32> {
    let Some(Aparencia::Eu(p)) = jogo.aparencia(jogo.meu_id()?) else {
        return None;
    };
    let item = p.paperdoll.as_ref()?.get("rhand");
    let id = item.and_then(serde_json::Value::as_i64).unwrap_or(0);
    u32::try_from(id).ok()
}

/// Item na mão de um jogador; vazia ou desconhecida: nenhum.
fn na_mao(jogo: &Jogo, id: i32, mao: &str) -> Option<u32> {
    let p = match jogo.aparencia(id)? {
        Aparencia::Eu(p) => p.paperdoll.as_ref(),
        Aparencia::Jogador(p) => p.paperdoll.as_ref(),
        Aparencia::Npc(_) => None,
    }?;
    let item = p.get(mao)?.as_i64()?;
    u32::try_from(item).ok().filter(|i| *i > 0)
}

/// O disparo marcado pelo relógio dos efeitos, com a voz e o nível de quem lançou.
pub fn tiro(sons: &mut Sons, jogo: &Jogo, quem: i32, id: u32, nivel: u32) {
    if let Some(p) = acima(jogo, quem, ALTURA_DA_CABECA) {
        sons.tiro_de(quem, id, nivel, p);
    }
}

/// Grunhido, golpe no ar, corda do arco e passos do gesto das magias.
pub fn gestos(
    sons: &mut Sons,
    criaturas: &mut criaturas::Criaturas,
    pes: impl Fn(i32) -> Option<Vec3>,
) {
    for (id, lista) in criaturas.sons_do_gesto() {
        let marcados = lista.into_iter().map(|s| Marcado {
            em_s: s.em_s,
            som: s.som,
            volume: s.volume,
            raio: s.raio,
            chance: s.chance,
        });
        sons.gesto(id, marcados, pes(id).unwrap_or(Vec3::ZERO));
    }
    sons.gestos_devidos(|id| pes(id).filter(|_| criaturas.no_gesto_da_magia(id)));
}

/// Item arremessado: sai do centro de quem largou (ou de 30 acima) e bate no chão. De onde, até
/// onde e em quantos segundos.
pub(crate) fn voo_da_queda(jogo: &Jogo, q: &rede::mensagem::Queda) -> (Vec3, Vec3, f32) {
    let ate = l2_para_cena(q.x as f32, q.y as f32, q.z as f32);
    let de = q
        .dropper_id
        .and_then(|id| acima(jogo, id, 1.0))
        .unwrap_or(ate + Vec3::Y * ALTURA_DA_QUEDA_L2 as f32 * L2_PARA_M);
    let dist = f64::from(de.distance(ate) / L2_PARA_M);
    (de, ate, duracao_do_arremesso(dist) as f32)
}

fn queda(sons: &mut Sons, jogo: &Jogo, q: &rede::mensagem::Queda) {
    let (de, ate, duracao) = voo_da_queda(jogo, q);
    sons.queda(q.id, q.item_id, de, ate, duracao);
}

/// Uma mensagem do servidor já aplicada às regras.
pub fn mensagem(sons: &mut Sons, jogo: &Jogo, m: &Servidor) {
    if let Servidor::EntrarNoMundo(_) = m {
        sons.nova_sessao();
    }
    sons.eu = jogo.meu_id().unwrap_or_default();
    sons.equipamento(minha_arma(jogo));
    let cabeca = |id: i32| acima(jogo, id, ALTURA_DA_CABECA);
    match m {
        Servidor::Npc(n) => {
            if let Some(npc) = n.npc_id.and_then(|i| u32::try_from(i).ok()) {
                sons.seguir_npc(n.id, npc);
            }
        }
        Servidor::Remover(r) => sons.esquecer(r.id),
        // Cada golpe do pacote soa, inclusive o segundo de arma dupla.
        Servidor::Ataque(a) if !a.miss => {
            if let Some(p) = cabeca(a.target_id) {
                let atraso = a.hit_delay.unwrap_or(0.0) as f32 / 1000.0;
                let batida = Batida {
                    critico: a.critical,
                    soulshot: a.soulshot,
                    escudo: na_mao(jogo, a.target_id, "lhand").filter(|_| a.shield),
                    arma: na_mao(jogo, a.id, "rhand"),
                };
                sons.ataque(a.id, a.target_id, batida, atraso, p);
            }
        }
        Servidor::Morreu(d) => sons.morte(d.id, cabeca(d.id).unwrap_or(Vec3::ZERO)),
        Servidor::Conjurar(c) => {
            if let Some(p) = cabeca(c.caster_id) {
                let id = c.skill_id.unsigned_abs();
                let nivel = c.level.max(1).unsigned_abs();
                sons.magia_do_servidor(c.caster_id, id, nivel, voz(jogo, c.caster_id), p);
            }
        }
        Servidor::SkillCancelada(c) => sons.parar_conjuracao(c.caster_id),
        Servidor::Social(g) if g.action_id == SUBIU_DE_NIVEL => {
            if let Some(p) = acima(jogo, g.id, 1.0) {
                sons.social(g.action_id, p);
            }
        }
        Servidor::Queda(q) if q.thrown => queda(sons, jogo, q),
        Servidor::PortaInfo(p) => sons.porta(p.door_id, p.closed, p.damage, false),
        Servidor::PortaEstado(p) => sons.porta(p.door_id, p.closed, p.damage, true),
        _ => {}
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes_do_jogo;

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    #[test]
    fn opcoes_do_referencia() {
        let mut o = Opcoes::default();
        assert!(o.mudo_geral);
        assert!(opcao(&mut o, "audioMasterMute", &json!(false)));
        assert!(opcao(&mut o, "audioSfx", &json!(0.5)));
        assert!(opcao(&mut o, "audioMusicMute", &json!(true)));
        assert!(!opcao(&mut o, "shadows", &json!(true)));
        let v = o.volumes();
        assert!((v.sfx - 0.5).abs() < 1e-6);
        assert!(v.music.abs() < 1e-6 && v.master > 0.0);
    }
}

#[cfg(test)]
mod testes_das_opcoes {
    use super::*;
    use serde_json::json;

    /// As 12 chaves da janela, cada uma no seu lugar.
    #[test]
    fn cada_chave_de_audio_muda_so_o_seu_valor() {
        let volumes = [
            "audioMaster",
            "audioMusic",
            "audioSfx",
            "audioAmbient",
            "audioUi",
            "audioVoice",
        ];
        let mudos = [
            "audioMasterMute",
            "audioMusicMute",
            "audioSfxMute",
            "audioAmbientMute",
            "audioUiMute",
            "audioVoiceMute",
        ];
        for (i, chave) in volumes.iter().enumerate() {
            let mut o = Opcoes::default();
            assert!(opcao(&mut o, chave, &json!(0.123)), "{chave}");
            let n = &o.niveis;
            let todos = [n.master, n.music, n.sfx, n.ambient, n.ui, n.voice];
            for (j, v) in todos.iter().enumerate() {
                assert_eq!((v - 0.123).abs() < 1e-6, i == j, "{chave}");
            }
        }
        for (i, chave) in mudos.iter().enumerate() {
            let mut o = Opcoes {
                mudo_geral: false,
                ..Opcoes::default()
            };
            assert!(opcao(&mut o, chave, &json!(true)), "{chave}");
            assert_eq!(o.mudo_geral, i == 0, "{chave}");
            for (j, m) in o.mudos.iter().enumerate() {
                assert_eq!(*m, i == j + 1, "{chave}");
            }
        }
    }
}
