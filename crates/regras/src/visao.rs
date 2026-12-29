//! Linha de visão (cliente anterior `line-of-sight.js`, regra de 25/12/2026): a geodata só aponta os
//! suspeitos; o ser some quando a cena desenhada também o cobre. Aqui ficam o traçado e os
//! limites; o revezamento entre os seres está em `jogo/visao.rs`.
use crate::geodata::Chao;
use glam::{DVec3, Vec3};

pub const DISTANCIA_ESCONDER: f64 = 1000.0;
/// Daí até aqui só o nome some atrás da cena (cliente anterior `NAME_DIST_L2`).
pub const DISTANCIA_NOME: f64 = 3500.0;
pub const DISTANCIA_NOME_CELULAR: f64 = 2000.0;
pub const NOMES_POR_QUADRO: usize = 1;
pub const INTERVALO_NOME_S: f64 = 0.4;
pub const OLHO_SEM_ALTURA: f64 = 64.0;
const PASSO: f64 = 8.0;
const FOLGA_MORRO: f64 = 8.0;
pub const TESTES_POR_QUADRO: usize = 8;
pub const INTERVALO_S: f64 = 0.2;
pub const CENAS_POR_QUADRO: usize = 1;
pub const INTERVALO_CENA_S: f64 = 0.4;
/// Quem acabou de reaparecer não some de novo antes disto: no limite entre ver e não ver, piscava.
pub const NAO_PISCAR_S: f64 = 3.0;
/// Bloqueios seguidos até esconder (~1 s).
pub const ESCONDER_APOS: u8 = 5;
pub const FOLGA_VOLTAR: f64 = 1.1;
pub const OLHO_EXTRA: f64 = 64.0;
/// Nunca esconder tão perto.
pub const NUNCA_ESCONDER: f64 = 300.0;
/// Destino a esta distância do jogador: está vindo para cima dele.
pub const DESTINO_PERSEGUICAO: f64 = 300.0;
const DEGRAU: f64 = 64.0;

/// Ponto do olho (referência da geodata) de quem está no chão `piso`.
#[must_use]
pub fn olho(piso: DVec3, meia_altura: f64) -> DVec3 {
    let h = if meia_altura > 0.0 {
        meia_altura
    } else {
        OLHO_SEM_ALTURA
    };
    DVec3::new(piso.x, piso.y, piso.z + h + OLHO_EXTRA)
}

/// A linha entre dois olhos passa? Sem geodata, passa (não se esconde o que não se testa).
#[must_use]
pub fn linha_livre(chao: &Chao, de: DVec3, ate: DVec3) -> bool {
    let d = ate - de;
    let vao = d.x.abs().max(d.y.abs());
    if vao == 0.0 {
        return true;
    }
    let passos = (vao / PASSO).ceil() as u32;
    let mut anterior: Option<(DVec3, (i64, i64))> = None;
    for i in 0..=passos {
        let p = de + d * (f64::from(i) / f64::from(passos));
        let Some(geo) = chao.em(p.x, p.y) else {
            return true;
        };
        let Some(baixo) = geo.mais_baixa(p.x, p.y) else {
            return true;
        };
        if baixo > p.z + FOLGA_MORRO {
            return false;
        }
        let celula = ((p.x / 16.0).floor() as i64, (p.y / 16.0).floor() as i64);
        if let Some((a, c)) = anterior
            && c != celula
            && let Some(ga) = chao.em(a.x, a.y)
            && !ga.passavel((a.x, a.y), (p.x, p.y), Some(a.z))
        {
            // Saída fechada é parede, a não ser que o chão tenha degrau (encosta).
            let degrau = geo.mais_proxima(p.x, p.y, p.z).unwrap_or(0.0)
                - ga.mais_proxima(a.x, a.y, a.z).unwrap_or(0.0);
            if !(degrau > -DEGRAU && degrau != 0.0) {
                return false;
            }
        }
        anterior = Some((p, celula));
    }
    true
}

/// Cabeça e os dois lados do corpo, atravessados na linha de quem olha. Cena, Y para cima.
#[must_use]
pub fn pontos_do_corpo(de: Vec3, pes: Vec3, altura: f32, raio: f32) -> [Vec3; 3] {
    let (dx, dz) = (pes.x - de.x, pes.z - de.z);
    let d = dx.hypot(dz).max(1e-6);
    let lado = Vec3::new(-dz / d, 0.0, dx / d) * raio;
    let meio = pes + Vec3::Y * (altura / 2.0);
    [pes + Vec3::Y * altura, meio + lado, meio - lado]
}

#[cfg(test)]
mod testes {
    use super::*;
    use crate::geodata::testes::fixo;

    fn chao(celulas: impl Fn(i32, i32) -> Vec<(i32, u8)>) -> Chao {
        let mut c = Chao::default();
        c.colocar(fixo([0.0, 0.0], 4, celulas));
        c
    }

    fn entre(c: &Chao) -> bool {
        let pe = |x| DVec3::new(x, 40.0, 0.0);
        linha_livre(c, olho(pe(40.0), 0.0), olho(pe(440.0), 0.0))
    }

    #[test]
    fn parede_tapa_linha_aberta_nao() {
        assert!(entre(&chao(|_, _| vec![(0, 15)])));
        // Parede sem degrau: saída leste fechada na coluna 10.
        assert!(!entre(&chao(|x, _| vec![(
            0,
            if x == 10 { 14 } else { 15 }
        )])));
    }

    #[test]
    fn morro_tapa() {
        assert!(!entre(&chao(|x, _| vec![(
            if (10..14).contains(&x) { 400 } else { 0 },
            15
        )])));
    }

    #[test]
    fn saida_fechada_com_degrau_e_encosta() {
        assert!(entre(&chao(|x, _| vec![(
            if x > 10 { -32 } else { 0 },
            if x == 10 { 14 } else { 15 }
        )])));
    }

    #[test]
    fn sem_geodata_e_visivel() {
        assert!(entre(&Chao::default()));
    }

    #[test]
    fn corpo_de_lado() {
        let p = pontos_do_corpo(Vec3::ZERO, Vec3::new(0.0, 0.0, 10.0), 2.0, 0.5);
        assert_eq!(p[0], Vec3::new(0.0, 2.0, 10.0));
        assert_eq!(p[1], Vec3::new(-0.5, 1.0, 10.0));
        assert_eq!(p[2], Vec3::new(0.5, 1.0, 10.0));
    }
}
