//! As tochas e fogueiras de acampamento que o original deixou sem fogo (dono, 26/12 e 28/12). A
//! mesma tocha, em outros acampamentos, tem a chama `Default_Flame01` pousada no cesto: aqui as que
//! faltam ganham a delas, no mesmo encaixe, e com ela a luz que tremula (`mundo`,
//! `lampadas::chamas`). As fogueiras ganham a mesma chama, no tamanho de cada uma.
use crate::leitores::cena::{Cena, Instancia, Objeto};
use glam::Vec3;

const CHAMA: &str = "default_flame01";
/// Chama a menos disto (unidades L2) é da própria tocha ou do lugar dela.
const JA_TEM: f32 = 400.0;
/// A de uma fogueira só conta se está nela: há braseiro vizinho a 3 m.
const JA_TEM_NA_FOGUEIRA: f32 = 150.0;
/// Inclinada mais que isto (65536 = uma volta), a tocha está caída no chão.
const CAIDA: f32 = 4096.0;

/// (malha, altura do fogo a partir da origem, em unidades L2, tamanho da chama). As duas primeiras
/// alturas são as do original; a da terceira é a boca do cesto dela.
const TOCHAS: [(&str, f32, f32); 3] = [
    ("army_torch01", 12.0, 0.45),
    ("dn_par_torchlight01", 27.0, 0.3),
    ("dn_par_torchlight02", 73.0, 0.3),
];

/// (malha, centro do fogo a partir da origem no chão do glTF [x, z] em metros, altura em unidades
/// L2, tamanho da chama). As `sill_campfire0N` são panelas, não fogueiras.
const FOGUEIRAS: [(&str, [f32; 2], f32, f32); 7] = [
    ("dn_par_campfire01", [0.0, 0.0], 12.0, 0.6),
    // Tem panela por cima: fogo baixo.
    ("dn_par_campfire02", [0.0, 0.0], 7.0, 0.35),
    ("orc_obj_campfire", [0.0, 0.0], 16.0, 1.2),
    // Armação com tigelas: a lenha fica meio metro abaixo da origem.
    ("orc_obj_campfire_01", [0.0, 0.0], -45.0, 0.45),
    ("sill_campfire", [0.0, 0.0], 12.0, 0.6),
    // Tripé: o fogo fica na taça de cima.
    ("swamp_camp_fire", [1.8, -0.14], 46.0, 0.25),
    ("qst_campfire", [-3.6, -1.07], -84.0, 0.5),
];

/// Fogueiras que o mapa já acende por `Emitter` (21_14 e 23_13), em x e y L2.
const ACESAS_POR_EMISSOR: [[f32; 2]; 4] = [
    [48172.0, -104060.0],
    [109044.0, -139326.0],
    [127683.0, -161336.0],
    [127966.0, -159989.0],
];

/// Onde e de que tamanho vai o fogo deste objeto, se ele é uma tocha ou fogueira apagada.
fn apagada(o: &Objeto, acesas: &[[f32; 3]]) -> Option<([f32; 3], f32)> {
    let nome = malha(o);
    let [x, y, z] = o.position?;
    let longe = |raio: f32| {
        acesas
            .iter()
            .all(|q| (q[0] - x).powi(2) + (q[1] - y).powi(2) + (q[2] - z).powi(2) > raio * raio)
    };
    if let Some(&(_, altura, tamanho)) = TOCHAS.iter().find(|t| nome.eq_ignore_ascii_case(t.0)) {
        let [pitch, _, roll] = o.rotation.unwrap_or_default();
        let de_pe = pitch.abs().max(roll.abs()) <= CAIDA;
        return (de_pe && longe(JA_TEM)).then_some(([x, y, z + altura], tamanho));
    }
    let &(_, [dx, dz], altura, tamanho) =
        FOGUEIRAS.iter().find(|f| nome.eq_ignore_ascii_case(f.0))?;
    let por_emissor = ACESAS_POR_EMISSOR
        .iter()
        .any(|[ex, ey]| (ex - x).hypot(ey - y) < 100.0);
    if por_emissor || !longe(JA_TEM_NA_FOGUEIRA) {
        return None;
    }
    // O centro do fogo gira com o objeto; da cena de volta para L2.
    let i = Instancia::de(o)?;
    let d = i.giro * (Vec3::new(dx, 0.0, dz) * i.escala);
    Some(([x + d.x * 100.0, y - d.z * 100.0, z + altura], tamanho))
}

fn malha(o: &Objeto) -> &str {
    let nome = o.mesh.as_deref().unwrap_or_default();
    nome.rsplit('.').next().unwrap_or(nome)
}

/// Põe as chamas que faltam. O mapa que não tem a malha da chama no pacote fica como está.
pub(super) fn acender(cena: &mut Cena) {
    let e_chama = |o: &&Objeto| malha(o).eq_ignore_ascii_case(CHAMA);
    let Some(modelo) = cena.props.iter().find(e_chama).cloned() else {
        return;
    };
    let acesas: Vec<[f32; 3]> = cena
        .props
        .iter()
        .filter(e_chama)
        .filter_map(|o| o.position)
        .collect();
    let mut novas = Vec::new();
    for o in &cena.props {
        let Some((lugar, tamanho)) = apagada(o, &acesas) else {
            continue;
        };
        let [_, yaw, _] = o.rotation.unwrap_or_default();
        // A chama é uma lâmina: duas cruzadas, para se ver fogo de qualquer lado.
        novas.extend([0.0, 16384.0].map(|giro| Objeto {
            position: Some(lugar),
            rotation: Some([0.0, yaw + giro, 0.0]),
            scale: Some([tamanho; 3]),
            ..modelo.clone()
        }));
    }
    cena.props.append(&mut novas);
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    fn cena(props: &str) -> Cena {
        let texto = format!(r#"{{"tile":"21_21","props":[{props}]}}"#);
        let mut c = Cena::ler("prova", texto.as_bytes()).unwrap();
        acender(&mut c);
        c
    }
    const CHAMA_LONGE: &str = r#"{"mesh":"FX_E_S.Default_Flame01","gltf":"props/f.gltf","position":[9000,0,0],"scale":[1,1,1]}"#;

    #[test]
    fn a_tocha_apagada_ganha_a_chama_no_cesto() {
        let c = cena(&format!(
            r#"{CHAMA_LONGE},{{"mesh":"Dion_Partisan_S.Dn_Par_torchlight01","position":[10,20,30],"rotation":[0,100,0]}}"#
        ));
        let novas = &c.props[2..];
        assert_eq!(novas.len(), 2);
        assert_eq!(novas[0].position, Some([10.0, 20.0, 57.0]));
        assert_eq!(novas[0].gltf.as_deref(), Some("props/f.gltf"));
        assert_eq!(novas[1].rotation, Some([0.0, 16484.0, 0.0]));
    }

    fn fogueira(mesh: &str, posicao: [i32; 3], giro: [i32; 3]) -> String {
        format!(r#"{{"mesh":"{mesh}","position":{posicao:?},"rotation":{giro:?}}}"#)
    }

    /// As chamas novas (duas por fogo).
    fn novas(props: &[String]) -> Vec<Objeto> {
        let c = cena(&format!("{CHAMA_LONGE},{}", props.join(",")));
        c.props[1 + props.len()..].to_vec()
    }

    #[test]
    fn a_fogueira_apagada_ganha_fogo_do_tamanho_dela() {
        let com = |mesh: &str| novas(&[fogueira(mesh, [10, 20, 30], [0; 3])]);
        let grande = com("V_Obj_Orc_S.Orc_Obj_campfire");
        let comum = com("Dion_Partisan_S.Dn_Par_Campfire01");
        let panela = com("Dion_Partisan_S.Dn_Par_Campfire02");
        assert_eq!((grande.len(), comum.len(), panela.len()), (2, 2, 2));
        assert_eq!(comum[0].position, Some([10.0, 20.0, 42.0]));
        let tamanho = |c: &[Objeto]| c[0].scale.unwrap()[0];
        assert!(tamanho(&grande) > tamanho(&comum) && tamanho(&comum) > tamanho(&panela));
        // Na armação com as tigelas, o fogo é a lenha de baixo, não o meio da malha.
        assert!(com("V_Obj_Orc_S.Orc_Obj_campfire_01")[0].position.unwrap()[2] < 0.0);
        for mesh in [
            "Godad_posting_S.sill.sill_campfire",
            "Godard_SPA_Azit_S.spa_Quest.qst_campfire",
            "Rune_swamp_S.BM_Quest_S.swamp_camp_fire",
        ] {
            assert_eq!(com(mesh).len(), 2, "{mesh}");
        }
    }

    #[test]
    fn a_panela_nao_e_fogueira() {
        // `Orc_Obj_fire` é um graveto encostado num balde.
        assert!(novas(&[fogueira("V_Obj_Orc_S.Orc_Obj_fire", [0; 3], [0; 3])]).is_empty());
        for n in 1..=5 {
            let mesh = format!("Godad_posting_S.sill_campfire0{n}");
            assert!(novas(&[fogueira(&mesh, [0; 3], [0; 3])]).is_empty());
        }
    }

    #[test]
    fn a_fogueira_ja_acesa_nao_ganha_fogo_dobrado() {
        let campfire = "Dion_Partisan_S.Dn_Par_Campfire01";
        // Chama em cima dela conta; a de outro braseiro a 3 m, não.
        let junto = fogueira(campfire, [9000, 100, 0], [0; 3]);
        assert!(novas(&[junto]).is_empty());
        let ao_lado = fogueira(campfire, [9000, 309, 0], [0; 3]);
        assert_eq!(novas(&[ao_lado]).len(), 2);
        // As que o mapa acende por emissor (21_14 e 23_13).
        for p in [
            [48172, -104060, -1759],
            [109044, -139326, -2985],
            [127683, -161336, -1188],
            [127966, -159989, -1258],
        ] {
            assert!(novas(&[fogueira(campfire, p, [0; 3])]).is_empty(), "{p:?}");
        }
    }

    #[test]
    fn o_fogo_segue_o_giro_quando_a_malha_nao_esta_na_origem() {
        let pantano = |yaw: i32| {
            let m = "Rune_swamp_S.BM_Quest_S.swamp_camp_fire";
            novas(&[fogueira(m, [0; 3], [0, yaw, 0])])[0]
                .position
                .unwrap()
        };
        let perto = |a: [f32; 3], x: f32, y: f32| (a[0] - x).abs() < 1.0 && (a[1] - y).abs() < 1.0;
        assert!(perto(pantano(0), 180.0, 14.0), "{:?}", pantano(0));
        assert!(perto(pantano(16384), -14.0, 180.0), "{:?}", pantano(16384));
    }

    #[test]
    fn a_acesa_a_caida_e_o_mapa_sem_chama_ficam_como_estao() {
        let tocha = |z: i32, pitch: i32| {
            format!(
                r#"{{"mesh":"Old_War_s.Army_Torch01","position":[9000,0,{z}],"rotation":[{pitch},0,0]}}"#
            )
        };
        assert_eq!(
            cena(&format!("{CHAMA_LONGE},{}", tocha(-12, 0)))
                .props
                .len(),
            2
        );
        assert_eq!(
            cena(&format!("{CHAMA_LONGE},{}", tocha(-9000, -11264)))
                .props
                .len(),
            2
        );
        assert_eq!(cena(&tocha(0, 0)).props.len(), 1);
        assert_eq!(
            cena(&format!("{CHAMA_LONGE},{}", tocha(-9000, 0)))
                .props
                .len(),
            4
        );
    }
}
