//! Portas e portões de castelo (cliente anterior `door-registry.js`, `doors.js`): a tabela
//! `/gamedata/doors.json`, o estado que o servidor manda e a abertura no tempo. A caixa de cada
//! malha vem do desenho. Como no cliente anterior, a porta só conta para o clique: câmera, nomes, linha de\n//! visão e andar não a enxergam.
use crate::cenario::Toque;
use glam::{Mat4, Quat, Vec3};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::f32::consts::TAU;

pub const GRAUS: i32 = 7;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Registro {
    gltf: String,
    mesh: String,
    position: [f64; 3],
    rotation: [f64; 3],
    base_pos: [f64; 3],
    base_rot: [f64; 3],
    key_pos: [f64; 3],
    key_rot: [f64; 3],
    scale: [f64; 3],
    move_time: f64,
    grades: Vec<String>,
    /// Falso: o servidor não conhece a porta e a assada fica no mapa.
    server: Option<bool>,
}

impl Default for Registro {
    fn default() -> Self {
        Self {
            gltf: String::new(),
            mesh: String::new(),
            position: [0.0; 3],
            rotation: [0.0; 3],
            base_pos: [0.0; 3],
            base_rot: [0.0; 3],
            key_pos: [0.0; 3],
            key_rot: [0.0; 3],
            scale: [1.0; 3],
            move_time: 1.0,
            grades: Vec::new(),
            server: None,
        }
    }
}

/// A ponte de um castelo fica a um mapa de quem a vê de longe.
const RAIO_DAS_PORTAS_L2: f64 = 32768.0;

#[derive(Debug, thiserror::Error)]
pub enum ErroPortas {
    #[error("tabela de portas inválida: {0}")]
    Json(#[from] serde_json::Error),
}

#[derive(Debug, Clone, Copy, Default)]
pub struct EstadoPorta {
    pub obj_id: i32,
    pub fechada: bool,
    pub dano: i32,
    pub atacavel: bool,
    pub hp: i32,
    pub hp_max: i32,
    pub mostrar_hp: bool,
}

/// O que o desenho precisa de uma porta agora. Posição e rotação em L2 (`[pitch, yaw, roll]`).
#[derive(Debug, Clone, PartialEq)]
pub struct Porta<'a> {
    pub door_id: i32,
    pub obj_id: i32,
    /// Nome da malha do grau de dano atual.
    pub malha: &'a str,
    pub posicao: [f64; 3],
    pub rotacao: [f64; 3],
    pub escala: [f64; 3],
    pub fechada: bool,
    /// Vida (atual, máxima) quando o servidor manda mostrar.
    pub vida: Option<(i32, i32)>,
}

impl Porta<'_> {
    /// Do espaço da malha para a cena.
    #[must_use]
    pub fn matriz(&self) -> Mat4 {
        let [x, y, z] = self.posicao.map(|v| v as f32);
        let [sx, sy, sz] = self.escala.map(|v| v as f32);
        Mat4::from_scale_rotation_translation(
            Vec3::new(sx, sz, sy),
            quaternio(self.rotacao),
            contratos::medidas::l2_para_cena(x, y, z),
        )
    }
}

#[derive(Debug, Default)]
pub struct Portas {
    registros: HashMap<i32, Registro>,
    estados: HashMap<i32, EstadoPorta>,
    /// Abertura atual (0 fechada, 1 aberta).
    abertura: HashMap<i32, f64>,
    assadas: HashSet<String>,
    caixas: HashMap<i32, (Vec3, Vec3)>,
}

/// Identidade da porta assada no mapa: malha, posição e rotação.
fn chave(gltf: &str, posicao: [f64; 3], rotacao: [f64; 3]) -> String {
    let p = posicao.map(|v| (v * 100.0).round() / 100.0);
    format!(
        "{gltf}|{},{},{}|{},{},{}",
        p[0], p[1], p[2], rotacao[0], rotacao[1], rotacao[2]
    )
}

fn suave(t: f64) -> f64 {
    let x = t.clamp(0.0, 1.0);
    x * x * (3.0 - 2.0 * x)
}

/// Mesma composição do cliente anterior (`ueQuaternion`): guinada, arfagem e rolagem em 65536 por volta.
fn quaternio(r: [f64; 3]) -> Quat {
    let [p, y, ro] = r.map(|v| v as f32 * TAU / 65536.0);
    Quat::from_rotation_y(y) * Quat::from_rotation_z(p) * Quat::from_rotation_x(-ro)
}

impl Portas {
    pub fn carregar(&mut self, json: &str) -> Result<(), ErroPortas> {
        #[derive(Deserialize)]
        struct Doc {
            #[serde(default)]
            doors: HashMap<String, Registro>,
        }
        let doc: Doc = serde_json::from_str(json)?;
        self.registros = doc
            .doors
            .into_iter()
            .filter_map(|(id, r)| Some((id.parse().ok()?, r)))
            .collect();
        self.assadas = self
            .registros
            .values()
            .filter(|r| r.server != Some(false))
            .map(|r| chave(&r.gltf, r.position, r.rotation))
            .collect();
        Ok(())
    }

    /// Este objeto assado no mapa é uma porta viva e não deve ser desenhado.
    #[must_use]
    pub fn assada(&self, gltf: &str, posicao: [f64; 3], rotacao: [f64; 3]) -> bool {
        self.assadas.contains(&chave(gltf, posicao, rotacao))
    }

    /// Caixa da malha no espaço da porta, em metros (eixos já convertidos).
    pub fn definir_caixa(&mut self, door_id: i32, min: Vec3, max: Vec3) {
        self.caixas.insert(door_id, (min, max));
    }

    /// `doorInfo` (`novo`) ou `doorStatus`: o primeiro aparece já na posição.
    pub fn receber(&mut self, door_id: i32, e: EstadoPorta, novo: bool) {
        let alvo = if e.fechada { 0.0 } else { 1.0 };
        if novo || !self.abertura.contains_key(&door_id) {
            self.abertura.insert(door_id, alvo);
        }
        let mostrar_hp = if novo {
            e.mostrar_hp
        } else {
            self.estados.get(&door_id).is_some_and(|a| a.mostrar_hp)
        };
        self.estados
            .insert(door_id, EstadoPorta { mostrar_hp, ..e });
    }

    pub fn limpar(&mut self) {
        self.estados.clear();
        self.abertura.clear();
    }

    pub fn passo(&mut self, dt: f64) {
        for (id, f) in &mut self.abertura {
            let alvo = f64::from(u8::from(self.estados.get(id).is_some_and(|e| !e.fechada)));
            if *f == alvo {
                continue;
            }
            let tempo = self.registros.get(id).map_or(1.0, |r| r.move_time);
            let passo = dt / tempo.max(0.05);
            *f = if *f < alvo {
                alvo.min(*f + passo)
            } else {
                alvo.max(*f - passo)
            };
        }
    }

    /// Porta pelo `objId` do servidor: (door_id, atacável).
    pub fn por_objeto(&self, obj_id: i32) -> Option<(i32, bool)> {
        self.estados
            .iter()
            .find(|(_, e)| e.obj_id == obj_id)
            .map(|(id, e)| (*id, e.atacavel))
    }

    fn pose(&self, id: i32) -> Option<Porta<'_>> {
        let r = self.registros.get(&id)?;
        let e = self.estados.get(&id).copied().unwrap_or(EstadoPorta {
            fechada: true,
            ..EstadoPorta::default()
        });
        let f = suave(self.abertura.get(&id).copied().unwrap_or(0.0));
        let soma = |a: [f64; 3], b: [f64; 3]| [0, 1, 2].map(|i| a[i] + b[i] * f);
        let grau = e.dano.clamp(0, GRAUS - 1) as usize;
        Some(Porta {
            door_id: id,
            obj_id: e.obj_id,
            malha: r.grades.get(grau).unwrap_or(&r.mesh),
            posicao: soma(r.base_pos, r.key_pos),
            rotacao: soma(r.base_rot, r.key_rot),
            escala: r.scale,
            fechada: e.fechada,
            vida: (e.mostrar_hp && e.hp_max > 0).then_some((e.hp, e.hp_max)),
        })
    }

    /// As portas a desenhar: as anunciadas e, como no cliente anterior (`doors.js`), as do servidor a até
    /// um mapa de `perto` (L2), fechadas, antes de o `doorInfo` chegar.
    pub fn visiveis(&self, perto: Option<[f64; 2]>) -> impl Iterator<Item = Porta<'_>> {
        let esta_perto = move |r: &Registro| {
            r.server != Some(false)
                && perto.is_some_and(|p| {
                    (r.base_pos[0] - p[0]).abs() < RAIO_DAS_PORTAS_L2
                        && (r.base_pos[1] - p[1]).abs() < RAIO_DAS_PORTAS_L2
                })
        };
        self.registros
            .iter()
            .filter(move |(id, r)| self.estados.contains_key(id) || esta_perto(r))
            .filter_map(|(id, _)| self.pose(*id))
    }

    fn matriz(p: &Porta<'_>) -> Mat4 {
        p.matriz()
    }

    /// Primeiro acerto do raio numa porta com caixa; `objId` 0 fica de fora.
    pub fn tracar(&self, origem: Vec3, direcao: Vec3, alcance: f32) -> Option<(Toque, i32)> {
        let mut melhor: Option<(Toque, i32)> = None;
        for (id, (min, max)) in &self.caixas {
            if !self.estados.contains_key(id) {
                continue;
            }
            let Some(p) = self.pose(*id) else { continue };
            let inversa = Self::matriz(&p).inverse();
            let o = inversa.transform_point3(origem);
            // Sem normalizar: o parâmetro continua em metros do mundo.
            let d = inversa.transform_vector3(direcao);
            let Some((t, n)) = raio_na_caixa(o, d, *min, *max) else {
                continue;
            };
            if t <= alcance && melhor.is_none_or(|(m, _)| t < m.distancia) {
                let toque = Toque {
                    distancia: t,
                    ponto: origem + direcao * t,
                    normal: Some((inversa.transpose().transform_vector3(n)).normalize_or_zero()),
                };
                melhor = Some((toque, p.obj_id));
            }
        }
        melhor
    }
}

/// Entrada do raio na caixa (de fora): distância e normal da face.
fn raio_na_caixa(o: Vec3, d: Vec3, min: Vec3, max: Vec3) -> Option<(f32, Vec3)> {
    let (mut entra, mut sai) = (0.0_f32, f32::INFINITY);
    let mut normal = Vec3::ZERO;
    for eixo in 0..3 {
        if d[eixo].abs() < 1e-9 {
            if o[eixo] < min[eixo] || o[eixo] > max[eixo] {
                return None;
            }
            continue;
        }
        let a = (min[eixo] - o[eixo]) / d[eixo];
        let b = (max[eixo] - o[eixo]) / d[eixo];
        let (perto, longe) = (a.min(b), a.max(b));
        if perto > entra {
            entra = perto;
            normal = Vec3::ZERO;
            normal[eixo] = -d[eixo].signum();
        }
        sai = sai.min(longe);
    }
    (entra <= sai && normal != Vec3::ZERO).then_some((entra, normal))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    const TABELA: &str = r#"{"doors":{"7":{"gltf":"props/a.gltf","mesh":"a","position":[0,100,0],
        "rotation":[0,0,0],"basePos":[0,100,0],"baseRot":[0,0,0],"keyPos":[0,0,0],
        "keyRot":[0,16384,0],"scale":[1,1,1],"moveTime":2,"grades":["a","b","c","d","e","f","g"]}}}"#;

    fn portas(fechada: bool) -> Portas {
        let mut p = Portas::default();
        p.carregar(TABELA).unwrap();
        let e = EstadoPorta {
            obj_id: 50,
            fechada,
            atacavel: true,
            ..EstadoPorta::default()
        };
        p.receber(7, e, true);
        p
    }

    #[test]
    fn assada_e_reconhecida() {
        let p = portas(true);
        assert!(p.assada("props/a.gltf", [0.0, 100.001, 0.0], [0.0; 3]));
        assert!(!p.assada("props/a.gltf", [0.0, 200.0, 0.0], [0.0; 3]));
    }

    #[test]
    fn abre_no_tempo_da_malha() {
        let mut p = portas(true);
        let e = EstadoPorta {
            obj_id: 50,
            fechada: false,
            dano: 9,
            ..EstadoPorta::default()
        };
        p.receber(7, e, false);
        p.passo(1.0);
        let meio = p.visiveis(None).next().unwrap();
        assert_eq!((meio.rotacao[1], meio.malha), (8192.0, "g"));
        p.passo(5.0);
        assert_eq!(p.visiveis(None).next().unwrap().rotacao[1], 16384.0);
    }

    #[test]
    fn o_clique_acerta_a_caixa() {
        let mut p = portas(true);
        p.definir_caixa(7, Vec3::new(-1.0, 0.0, -0.1), Vec3::new(1.0, 2.0, 0.1));
        // Porta em L2 (0, 100, 0) = cena (0, 0, -1).
        let (t, obj) = p
            .tracar(Vec3::new(0.0, 1.0, 1.0), Vec3::NEG_Z, 10.0)
            .unwrap();
        assert!((t.distancia - 1.9).abs() < 1e-4, "{}", t.distancia);
        assert_eq!(obj, 50);
        assert!(t.normal.unwrap().z > 0.99);
        assert!(
            p.tracar(Vec3::new(5.0, 1.0, 1.0), Vec3::NEG_Z, 10.0)
                .is_none()
        );
    }
}
