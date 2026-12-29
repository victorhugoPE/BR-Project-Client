//! O que o piso novo sabe de cada camada: o tamanho do ladrilho no mapa original (`UScale` e
//! `VScale` do `.unr`, que o `scene.json` do cliente anterior não traz) e se o desenho dela pode ser
//! embaralhado.
use super::escalas_dos_mapas::diferentes;

/// Como a textura pode ser embaralhada para esconder a repetição.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Jeito {
    /// Terra, grama, rocha: desloca e gira.
    Girar = 0,
    /// Ondas de areia, neve soprada, riscos, calçada de pedra irregular: desloca sem girar.
    Deslocar = 1,
    /// Tijolo, estrada, encosta em faixas, desenho do mapa inteiro: fica como é.
    Fixo = 2,
    /// Encosta com a textura de lado: desloca só ao longo da parede, as faixas seguem na altura.
    Faixas = 3,
}

/// Uma camada do piso como no mapa original.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Original {
    pub escala: [f32; 2],
    /// 0: textura de cima; 1 e 2: de lado, com a altura na largura da textura.
    pub eixo: u32,
    pub jeito: Jeito,
    /// Gramado do estádio: a borda pintada é reta e assim fica.
    pub reta: bool,
}

impl Original {
    /// Como o `piso.wgsl` lê: 2 bits do jeito, 2 do eixo, 1 da borda reta, 1 da mistura suave.
    pub fn empacotar(self, suave: bool) -> u32 {
        self.jeito as u32 | self.eixo << 2 | u32::from(self.reta) << 4 | u32::from(suave) << 5
    }
}

const ESTADIOS: &[(i32, i32)] = &[(16, 11), (17, 10), (17, 11)];

/// Vistas uma a uma nas 366 texturas de piso do jogo (25/12).
const FIXAS: &[&str] = &[
    "21_24_TOP",
    "22_21_map",
    "23_21_map",
    "24_21_map",
    "AC01",
    "AC03",
    "ADC_R",
    "AR_M_01",
    "AR_N_01",
    "AT_001",
    "GUC07",
    "GOG_6",
    "GOST004",
    "InST101",
    "Rune_ST201",
];
/// As de pedra solta e irregular entram aqui, calçada também: girar mudaria a luz pintada nelas.
const COM_DIRECAO: &[&str] = &[
    "ADC_S",
    "AR_A_01",
    "G_floor01",
    "GI_S",
    "GI_S1",
    "GUR02",
    "INNR_02",
    "Rune_R201",
    "sgt_r01",
    "GOS_104",
    "GOS_3",
    "INNR_01",
    "RUS_1",
    "RUS_03",
    "SR01",
    "GOSW_01",
    "GOS_06",
    "OS_04",
    "PR_ST01",
    "RUC_side",
    "RUS_3",
    "SsL03",
    "Sst001",
    "Sst01",
];

/// `textures/OC_03.png` -> `OC_03`.
fn nome(difusa: &str) -> &str {
    let n = difusa.rsplit('/').next().unwrap_or(difusa);
    n.split('.').next().unwrap_or(n)
}

pub(crate) fn jeito(difusa: &str) -> Jeito {
    let n = nome(difusa);
    let em = |lista: &[&str]| lista.iter().any(|x| x.eq_ignore_ascii_case(n));
    if em(FIXAS) {
        Jeito::Fixo
    } else if em(COM_DIRECAO) {
        Jeito::Deslocar
    } else {
        Jeito::Girar
    }
}

/// Mapa pela origem do terreno em unidades do L2.
fn mapa_de(origem: [f32; 2]) -> (i32, i32) {
    let [x, y] = origem.map(|v| (v / 32768.0).round() as i32);
    (x + 20, y + 18)
}

/// Cada camada como é no mapa original.
pub(crate) fn originais(origem: [f32; 2], difusas: &[&str]) -> Vec<Original> {
    let mapa = mapa_de(origem);
    let lista = diferentes(mapa);
    difusas
        .iter()
        .enumerate()
        .map(|(i, d)| {
            let igual = |o: &str| o.eq_ignore_ascii_case(nome(d));
            // A mesma textura pode aparecer em duas camadas, cada uma com o seu tamanho e eixo.
            let antes = difusas[..i].iter().filter(|o| igual(nome(o))).count();
            let dela: Vec<_> = lista.iter().filter(|(n, ..)| igual(n)).collect();
            let (escala, eixo) = dela
                .get(antes)
                .or(dela.first())
                .map_or(([1.0, 1.0], 0), |(_, escala, eixo)| (*escala, *eixo));
            Original {
                escala,
                eixo,
                // Blocos de pedra não podem deslizar.
                jeito: if eixo != 0 && !igual("GOST004") {
                    Jeito::Faixas
                } else {
                    jeito(d)
                },
                reta: ESTADIOS.contains(&mapa),
            }
        })
        .collect()
}

#[cfg(test)]
mod testes {
    use super::*;

    const ELFOS: [f32; 2] = [32768.0, 32768.0];

    fn escalas(origem: [f32; 2], difusas: &[&str]) -> Vec<[f32; 2]> {
        originais(origem, difusas)
            .iter()
            .map(|o| o.escala)
            .collect()
    }

    #[test]
    fn tamanhos_do_mapa_original() {
        let e = escalas(ELFOS, &["textures/OC_03.png", "textures/OG_45.png"]);
        assert_eq!(e, [[3.0, 3.0], [1.0, 1.0]]);
        // Giran (22_22) não tem a camada: fica no padrão.
        assert_eq!(escalas([65536.0, 131_072.0], &["OC_03"]), [[1.0, 1.0]]);
    }

    #[test]
    fn textura_em_duas_camadas_guarda_os_dois_tamanhos() {
        // 18_19: OC_03 com 1 e depois com 3.
        let e = escalas([-65536.0, 32768.0], &["OC_03", "outra", "OC_03"]);
        assert_eq!(e, [[1.0, 1.0], [1.0, 1.0], [3.0, 3.0]]);
    }

    #[test]
    fn encosta_tem_a_textura_de_lado_nas_duas_direcoes() {
        // 22_21: a rocha entra duas vezes, uma por direção da parede.
        let o = originais([65536.0, 98304.0], &["GIC", "GIC"]);
        assert_eq!(o.iter().map(|o| o.eixo).collect::<Vec<_>>(), [1, 2]);
        assert!(
            o.iter()
                .all(|o| o.escala == [6.0, 4.0] && o.jeito == Jeito::Faixas)
        );
        assert_eq!(o[1].empacotar(true), 3 | 2 << 2 | 1 << 5);
    }

    #[test]
    fn tijolo_nao_embaralha_e_pedra_solta_nao_gira() {
        assert_eq!(jeito("textures/ADC_R.png"), Jeito::Fixo);
        assert_eq!(jeito("textures/GI_S1.png"), Jeito::Deslocar);
        assert_eq!(jeito("RUS_3"), Jeito::Deslocar);
        assert_eq!(jeito("OG_45"), Jeito::Girar);
    }
}
