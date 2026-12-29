//! De partículas para instâncias: a orientação de cada quadrado (`SPRITE_VERT`), as malhas e os raios.
use super::filas::{Chave, ESTILO_LUZ_DO_MAPA, Fila, Modo, Ordem};
use super::texturas::{Banco, Onde};
use crate::animadas::{MalhasAnimadas, quadros_na_idade};
use crate::flecha::Flecha;
use crate::malhas::{MALHA_DA_FLECHA, Malhas};
use crate::neblina::Neblina;
use crate::particulas::{PTCS_SPRAY, PTRS_ATOR, Particula, Particulas, de_ue};
use glam::{Mat4, Quat, Vec3};

const TAU: f32 = std::f32::consts::TAU;

#[repr(C)]
#[derive(Debug, Clone, Copy, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Quadrado {
    pub centro: [f32; 3],
    pub camada: u32,
    pub direita: [f32; 3],
    pub passagem: f32,
    pub cima: [f32; 3],
    pub estilo: u32,
    pub celula: [f32; 4],
    pub proxima: [f32; 2],
    pub cor: [f32; 4],
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Vertice {
    pub pos: [f32; 3],
    pub camada: u32,
    pub uv: [f32; 2],
    pub estilo: u32,
    pub cor: [f32; 4],
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Objeto {
    pub centro: [f32; 3],
    pub camada: u32,
    pub quat: [f32; 4],
    pub escala: [f32; 3],
    pub estilo: u32,
    pub cor: [f32; 4],
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Animado {
    pub objeto: Objeto,
    /// Primeiro vértice dos dois quadros, no armazenamento.
    pub quadros: [u32; 2],
    pub passo: f32,
}

/// O que a coleta precisa da câmera.
#[derive(Debug, Clone, Copy)]
pub struct Visao {
    pub olho: Vec3,
    /// Direita e cima do quadrado, como o cliente anterior as vê antes de espelhar a imagem.
    pub direita: Vec3,
    pub cima: Vec3,
    pub vista_projecao: Mat4,
}

impl Visao {
    #[must_use]
    pub fn de(vp: Mat4, olho: Vec3) -> Self {
        let m = vp.transpose();
        Self {
            olho,
            direita: m.x_axis.truncate().normalize_or_zero(),
            cima: -m.y_axis.truncate().normalize_or_zero(),
            vista_projecao: vp,
        }
    }

    /// Longe da tela com folga de uma tela para cada lado, ou atrás da câmera.
    #[must_use]
    pub fn fora(&self, p: Vec3, raio: f32) -> bool {
        let c = self.vista_projecao * p.extend(1.0);
        c.w < -raio
            || (c.x.abs() - raio * 3.0 > c.w.max(0.0) * 2.0)
            || (c.y.abs() - raio * 3.0 > c.w.max(0.0) * 2.0)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Tipo {
    Objeto,
    Animado,
    Tira,
    Quadrado,
}

#[derive(Default)]
pub struct Filas {
    pub quadrados: Fila<Quadrado>,
    pub tiras: Fila<Vertice>,
    pub objetos: Fila<Objeto>,
    pub animados: Fila<Animado>,
    pub particulas: usize,
    pub limite: usize,
    /// Os trechos das quatro filas na ordem de desenho.
    pub desenhos: Vec<(Chave, Tipo, std::ops::Range<u32>)>,
}

impl Filas {
    pub fn limpar(&mut self, limite: usize) {
        self.quadrados.limpar();
        self.tiras.limpar();
        self.objetos.limpar();
        self.animados.limpar();
        self.particulas = 0;
        self.limite = limite;
    }

    pub fn ordem(&mut self, ordem: Ordem) {
        self.quadrados.ordem = ordem;
        self.tiras.ordem = ordem;
        self.objetos.ordem = ordem;
        self.animados.ordem = ordem;
    }

    /// Junta os trechos já fechados (`Fila::fechar`) das quatro filas.
    pub fn intercalar(&mut self) {
        fn de(
            t: Tipo,
            v: &[(Chave, std::ops::Range<u32>)],
        ) -> impl Iterator<Item = (Chave, Tipo, std::ops::Range<u32>)> {
            v.iter().map(move |(c, r)| (*c, t, r.clone()))
        }
        self.desenhos.clear();
        self.desenhos.extend(
            de(Tipo::Objeto, &self.objetos.trechos)
                .chain(de(Tipo::Animado, &self.animados.trechos))
                .chain(de(Tipo::Tira, &self.tiras.trechos))
                .chain(de(Tipo::Quadrado, &self.quadrados.trechos)),
        );
        self.desenhos.sort_unstable_by_key(|d| (d.0, d.1));
    }
}

/// Onde a partícula está no mundo.
fn no_mundo(s: &Particulas, p: &Particula) -> Vec3 {
    if s.solta() {
        let l = if s.def.cs == Some(PTCS_SPRAY) {
            p.giro_dono * p.pos
        } else {
            p.pos
        };
        p.origem + l
    } else {
        s.dono.pos + s.dono.giro * p.pos
    }
}

/// Um vetor do referencial do emissor para o mundo.
fn girar(s: &Particulas, p: &Particula, v: Vec3) -> Vec3 {
    if !s.solta() {
        s.dono.giro * v
    } else if s.def.cs == Some(PTCS_SPRAY) {
        p.giro_dono * v
    } else {
        v
    }
}

/// Quadro do atlas na idade relativa `t`.
fn quadro(s: &Particulas, p: &Particula, t: f32, total: u32) -> u32 {
    let d = &s.def;
    if p.quadro >= 0 {
        return p.quadro as u32;
    }
    let i = if let Some(ss) = &d.ss {
        ss.iter().position(|&x| t <= x).unwrap_or(ss.len()) as i64
    } else if let Some(s1) = d.s1 {
        let s0 = d.s0.unwrap_or(0.0);
        (t * (s1 - s0).max(1.0) + s0).floor() as i64
    } else {
        (t * total as f32).floor() as i64
    };
    i.clamp(0, i64::from(total) - 1) as u32
}

/// Quadros descem as colunas, o primeiro no alto à esquerda; a UV cresce para cima.
fn celula(i: u32, u: u32, v: u32) -> [f32; 2] {
    [(i / v) as f32 / u as f32, (v - 1 - i % v) as f32 / v as f32]
}

/// Direita e cima (já com o giro) de um sprite, pelo `UseDirectionAs`.
fn base(s: &Particulas, p: &Particula, visao: &Visao, pos: Vec3) -> (Vec3, Vec3) {
    let d = &s.def;
    let modo = d.ud.unwrap_or(0);
    let (mut direita, mut cima) = (visao.direita, visao.cima);
    let mut eixo = direita.cross(cima);
    if (1..=6).contains(&modo) {
        let dir = girar(s, p, (p.pos - p.anterior).normalize_or_zero());
        let mut normal = de_ue(d.pn.unwrap_or([0.0, 0.0, 1.0])).normalize_or_zero();
        if modo == 4 && d.rf == Some(PTRS_ATOR) {
            normal = s.dono.giro * normal;
        } else {
            normal = girar(s, p, normal);
        }
        if modo == 3 || modo == 4 {
            eixo = if modo == 4 { normal } else { dir };
            // FVector::GetNonParallel
            let outro = if eixo.x.abs() > 0.57 {
                Vec3::NEG_Z
            } else if eixo.z.abs() > 0.57 {
                Vec3::Y
            } else {
                Vec3::X
            };
            cima = eixo.cross(outro);
            direita = eixo.cross(cima).normalize_or_zero();
        } else {
            let lado = if modo > 4 {
                dir.cross(normal)
            } else {
                dir.cross(pos - visao.olho).normalize_or_zero()
            };
            let de_pe = modo == 1 || modo == 5;
            cima = if de_pe { dir } else { lado };
            direita = if de_pe { lado } else { dir };
        }
    }
    let giro = d.sp.map_or(0.0, |_| {
        let w = p.giros.x;
        (if w < 0.0 {
            -(p.giro0.x - w * p.idade)
        } else {
            p.giro0.x + w * p.idade
        }) * TAU
    });
    if giro != 0.0 && eixo.length_squared() > 1e-8 {
        let q = Quat::from_axis_angle(eixo.normalize(), giro);
        (direita, cima) = (q * direita, q * cima);
    }
    (direita, cima)
}

/// `estilo` troca o do emissor (fumaça).
pub fn sprites(
    s: &Particulas,
    banco: &mut Banco,
    visao: &Visao,
    filas: &mut Filas,
    estilo_dado: Option<u32>,
    neblina: Option<&Neblina>,
) {
    let Some(Onde { vetor, camada }) = s.def.textura.as_deref().and_then(|n| banco.achar(n)) else {
        return;
    };
    let d = &s.def;
    let estilo = estilo_dado.unwrap_or(d.estilo() as u32);
    let modo = Modo::do_estilo(estilo);
    let sub =
        d.u.filter(|[u, v]| *u > 0.0 && *v > 0.0)
            .map(|[u, v]| (u as u32, v as u32));
    let quadrada = d.ud.unwrap_or(0) == 0;
    let mistura = d.bs.is_some() && d.ru.is_none() && sub.is_some();
    for p in s.p.iter().filter(|p| p.viva) {
        if filas.particulas >= filas.limite {
            return;
        }
        let t = if p.vida > 0.0 {
            (p.idade / p.vida).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let mut cor = s.cor(p, t);
        // StartSize é meia largura.
        let k = s.escala_tamanho(t, p.idade);
        let (largura, altura) = (p.tam.x * k, if quadrada { p.tam.x } else { p.tam.y } * k);
        let pos = no_mundo(s, p);
        let (direita, cima) = base(s, p, visao, pos);
        let (mut uv, mut proxima, mut passagem) = ([0.0, 0.0, 1.0, 1.0], [0.0, 0.0], 0.0);
        if let Some((u, v)) = sub {
            let total = u * v;
            let q = quadro(s, p, t, total);
            let c = celula(q, u, v);
            uv = [c[0], c[1], 1.0 / u as f32, 1.0 / v as f32];
            proxima = c;
            if mistura {
                let vao = match (d.s1, &d.ss) {
                    (Some(s1), None) => (s1 - d.s0.unwrap_or(0.0)).max(1.0) as u32,
                    _ => total,
                };
                let prox = if q + 1 == vao { q } else { (q + 1) % total };
                proxima = celula(prox, u, v);
                passagem = (t * vao as f32).fract();
                // O motor usa o alfa do vértice para a passagem: fade e opacidade não chegam nele.
                if d.estilo().no_alfa() {
                    cor[3] = s.fade;
                }
            }
        }
        // A neblina vai nos bits de cima do estilo; o que soma luz só se apaga.
        let mut marca = 0;
        if let Some(f) = neblina.map(|n| n.quantidade(visao.olho, pos)) {
            if modo == Modo::Alfa && estilo != ESTILO_LUZ_DO_MAPA {
                marca = ((f * 255.0).round() as u32) << 8;
            } else {
                cor = cor.map(|c| c * (1.0 - f));
            }
        }
        filas.particulas += 1;
        filas.quadrados.por(
            Chave {
                modo,
                vetor,
                ..Default::default()
            },
            Quadrado {
                centro: pos.to_array(),
                camada,
                direita: (direita * largura).to_array(),
                passagem,
                cima: (cima * altura).to_array(),
                estilo: estilo | marca,
                celula: uv,
                proxima,
                cor,
            },
        );
    }
}

/// Escala, giro e cor de uma instância de malha (`writeMesh`).
fn objeto(s: &Particulas, p: &Particula, estilo: u32, camada: u32, t: f32) -> Objeto {
    let d = &s.def;
    // O material próprio da malha ignora a cor da partícula sem UseParticleColor.
    let cor = if d.mb.is_some() && d.pc.is_none() {
        [1.0, 1.0, 1.0, s.fade]
    } else {
        s.cor(p, t)
    };
    let k = s.escala_tamanho(t, p.idade);
    let mut q = Quat::IDENTITY;
    if d.sp.is_some() {
        let a = (p.giro0 + p.giros * p.idade) * TAU;
        q = Quat::from_rotation_y(a.x) * Quat::from_rotation_z(a.y) * Quat::from_rotation_x(-a.z);
    }
    if d.cs == Some(PTCS_SPRAY) {
        q = p.giro_dono * q;
    } else if !s.solta() {
        q = s.dono.giro * q;
    }
    Objeto {
        centro: no_mundo(s, p).to_array(),
        camada,
        quat: q.to_array(),
        // Uma escala UE (X, Y, Z) vale (X, Z, Y) na geometria (x, z, -y).
        escala: [p.tam.x * k, p.tam.z * k, p.tam.y * k],
        estilo,
        cor,
    }
}

/// Com o material próprio (`UseMeshBlendMode`) a malha é opaca, ou alfa se a textura tem.
fn estilo_de_malha(s: &Particulas, com_alfa: bool) -> u32 {
    match (s.def.mb.is_some(), com_alfa) {
        (true, true) => 1,
        (true, false) => 0,
        _ => s.def.estilo() as u32,
    }
}

fn idade_relativa(p: &Particula) -> f32 {
    if p.vida > 0.0 {
        (p.idade / p.vida).clamp(0.0, 1.0)
    } else {
        0.0
    }
}

pub fn malhas(s: &Particulas, banco: &mut Banco, malhas: &Malhas, filas: &mut Filas) {
    let Some(nome) = s.def.malha.as_deref() else {
        return;
    };
    for i in malhas.secoes_de(nome) {
        let secao = &malhas.secoes[i];
        let Some(Onde { vetor, camada }) = banco.achar(&secao.textura) else {
            continue;
        };
        let estilo = estilo_de_malha(s, secao.com_alfa);
        let modo = Modo::do_estilo(estilo);
        for p in s.p.iter().filter(|p| p.viva) {
            if filas.particulas >= filas.limite {
                return;
            }
            let o = objeto(s, p, estilo, camada, idade_relativa(p));
            filas.particulas += 1;
            filas.objetos.por(
                Chave {
                    modo,
                    vetor,
                    malha: i as u32 + 1,
                    duas_faces: s.def.ts.is_some(),
                    ..Default::default()
                },
                o,
            );
        }
    }
}

/// VertMeshEmitter: como a malha, com o par de quadros da idade (duas faces por padrão).
pub fn animadas(s: &Particulas, banco: &mut Banco, malhas: &MalhasAnimadas, filas: &mut Filas) {
    let Some(m) = s.def.vm.as_deref().and_then(|n| malhas.malha(n)) else {
        return;
    };
    let taxa = s.def.ar.unwrap_or(1.0);
    for i in m.secoes.clone() {
        let secao = &malhas.secoes[i];
        let Some(Onde { vetor, camada }) = banco.achar(&secao.textura) else {
            continue;
        };
        let estilo = estilo_de_malha(s, secao.com_alfa);
        let modo = Modo::do_estilo(estilo);
        for p in s.p.iter().filter(|p| p.viva) {
            if filas.particulas >= filas.limite {
                return;
            }
            let o = objeto(s, p, estilo, camada, idade_relativa(p));
            let (a, b, passo) = quadros_na_idade(p.idade, taxa, m.sequencia);
            let em = |q: u32| m.base + q * m.vertices_por_quadro;
            filas.particulas += 1;
            filas.animados.por(
                Chave {
                    modo,
                    vetor,
                    malha: i as u32 + 1,
                    duas_faces: true,
                    ..Default::default()
                },
                Animado {
                    objeto: o,
                    quadros: [em(a), em(b)],
                    passo,
                },
            );
        }
    }
}

/// `NArrow`: material próprio da arma, opaco e de duas faces.
pub fn flecha(f: &Flecha, banco: &mut Banco, malhas: &Malhas, filas: &mut Filas) {
    for i in malhas.secoes_de(MALHA_DA_FLECHA) {
        let Some(Onde { vetor, camada }) = banco.achar(&malhas.secoes[i].textura) else {
            continue;
        };
        filas.objetos.por(
            Chave {
                modo: Modo::Opaco,
                vetor,
                malha: i as u32 + 1,
                duas_faces: true,
                ..Default::default()
            },
            Objeto {
                centro: f.pos.to_array(),
                camada,
                quat: f.giro.to_array(),
                escala: [f.escala; 3],
                estilo: 0,
                cor: [1.0; 4],
            },
        );
    }
}

/// Cada partícula é um feixe: fita de frente para a câmera em volta de cada trecho.
pub fn raios(s: &Particulas, banco: &mut Banco, visao: &Visao, filas: &mut Filas) {
    let Some(Onde { vetor, camada }) = s.def.textura.as_deref().and_then(|n| banco.achar(n)) else {
        return;
    };
    let d = &s.def;
    let estilo = d.estilo() as u32;
    let chave = Chave {
        modo: Modo::do_estilo(estilo),
        vetor,
        ..Default::default()
    };
    // `us`/`vs` de textura não vêm no registro: a fita usa a textura uma vez.
    for (i, p) in
        s.p.iter()
            .enumerate()
            .filter(|(_, p)| p.viva && p.tem_feixe)
    {
        let t = if p.vida > 0.0 {
            (p.idade / p.vida).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let cor = s.cor(p, t);
        let meia = p.tam.x * s.escala_tamanho(t, p.idade);
        let Some(f) = s.feixes.get(i) else { continue };
        let n = f.pontos.len();
        if n < 2 {
            continue;
        }
        let ponto = |j: usize| s.dono.pos + s.dono.giro * f.pontos[j];
        let canto = |j: usize, sinal: f32| {
            let q = ponto(j);
            let tangente =
                (ponto((j + 1).min(n - 1)) - ponto(j.saturating_sub(1))).normalize_or_zero();
            let lado = (q - visao.olho)
                .cross(tangente)
                .try_normalize()
                .unwrap_or(Vec3::Y);
            Vertice {
                pos: (q + lado * (sinal * meia)).to_array(),
                camada,
                uv: [
                    j as f32 / (n - 1) as f32,
                    if sinal > 0.0 { 0.0 } else { 1.0 },
                ],
                estilo,
                cor,
            }
        };
        for j in 0..n - 1 {
            let (a, b, c, e) = (
                canto(j, 1.0),
                canto(j, -1.0),
                canto(j + 1, 1.0),
                canto(j + 1, -1.0),
            );
            for v in [a, b, c, b, e, c] {
                filas.tiras.por(chave, v);
            }
        }
        filas.particulas += 1;
    }
}
