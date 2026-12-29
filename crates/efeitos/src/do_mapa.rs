//! Os `Emitter` colocados nos mapas (a fumaça das chaminés, `smoke.json`, e os demais, no mesmo
//! registro): só anda e desenha o que está perto, na tela, com a condição ligada e dentro do teto
//! do aparelho.
mod condicoes;

use crate::animadas::MalhasAnimadas;
use crate::emissor::Emissor;
use crate::empacotar::empacotar;
use crate::erro::ErroEfeitos;
use crate::fumaca::ALCANCE_PC_M;
use crate::malhas::Malhas;
use crate::particulas::{MAXIMO_POR_EMISSOR, Particulas, UU};
use condicoes::{Condicoes, DE_FABRICA};
use contratos::medidas::{L2_PARA_M, l2_para_cena};
use glam::{Mat4, Quat, Vec3, Vec4};
use serde_json::Value;
use std::sync::Arc;

/// Emissores simulados ao mesmo tempo e partículas que eles podem ter vivas.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Teto {
    pub emissores: usize,
    pub particulas: usize,
}

/// O nível médio desenha 2000 partículas; sobram 500 para magias e fumaça.
pub const TETO_PC: Teto = Teto {
    emissores: 96,
    particulas: 1500,
};
/// O nível baixo desenha 800 e o limite da placa é o preenchimento.
pub const TETO_CELULAR: Teto = Teto {
    emissores: 32,
    particulas: 500,
};

/// O nível 1 da opção de clima do cliente: metade das partículas.
pub const PARTE_DO_CLIMA_PC: f32 = 0.5;
pub const PARTE_DO_CLIMA_CELULAR: f32 = 0.25;

/// Segundos para aparecer ou sumir.
pub const TRANSICAO_S: f32 = 0.6;
/// Quem está ligado conta como estando a esta fração da distância.
const APEGO: f32 = 0.8;
/// Unidades de `Rotator` em uma volta.
const VOLTA: f32 = 65536.0;
/// Metros: até aqui quem não tem marca escolhe o lugar no teto primeiro, para as luminárias, o
/// clima e as armadilhas não apagarem o que já se via perto.
const PERTO_M: f32 = 30.0;
/// E só larga o lugar além deste múltiplo do alcance.
const FOLGA_DO_ALCANCE: f32 = 1.1;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Regra {
    pub teto: Teto,
    /// Zero: aparece e some de uma vez.
    pub transicao_s: f32,
    folga: f32,
}

impl Regra {
    #[must_use]
    pub fn com_teto(teto: Teto) -> Self {
        Self {
            teto,
            transicao_s: TRANSICAO_S,
            folga: FOLGA_DO_ALCANCE,
        }
    }
}

/// Como a fumaça do cliente anterior: sem teto e sem transição.
impl Default for Regra {
    fn default() -> Self {
        Self {
            teto: Teto {
                emissores: usize::MAX,
                particulas: usize::MAX,
            },
            transicao_s: 0.0,
            folga: 1.0,
        }
    }
}

/// Um ator do mapa.
pub struct Ator {
    pub mapa: String,
    pub pos: Vec3,
    pub giro: Quat,
    pub particulas: Option<Particulas>,
    /// Andou e deve ser desenhado neste quadro.
    pub visivel: bool,
    def: Arc<Emissor>,
    cond: Condicoes,
    habilitado: bool,
    /// Arfagem, guinada e rolagem, e quanto cada uma anda por segundo (`rotPerSecond`).
    rot: [f32; 3],
    rot_por_s: [f32; 3],
    /// Já é tocado pelo `smoke.json`.
    repetido: bool,
    /// `visibleLimit`: distâncias, em metros, entre as quais o ator desenha.
    limite: Option<[f32; 2]>,
    /// Alcance das partículas, sem e com o tamanho da malha.
    raio_base: f32,
    raio: f32,
    /// Escolhido pelo teto neste quadro.
    ligado: bool,
    na_tela: bool,
    peso: f32,
}

pub struct DoMapa {
    pub atores: Vec<Ator>,
    pub alcance: f32,
    pub regra: Regra,
    /// Há atores cujo tamanho de malha ainda não foi medido.
    pub(crate) por_medir: bool,
    /// Hora do jogo, para quem só aparece num horário.
    pub hora: f32,
    /// Fração das partículas dos emissores de clima; vale para o mapa carregado depois.
    pub parte_do_clima: f32,
    ativas: Vec<String>,
    /// Ids de `EventTrigger` acesos pelo servidor.
    eventos: Vec<i32>,
    /// (fica para depois, distância pesada, índice) dos candidatos do quadro.
    fila: Vec<(bool, f32, usize)>,
}

impl Default for DoMapa {
    fn default() -> Self {
        Self::novo(Regra::default(), ALCANCE_PC_M)
    }
}

/// `Rotator` do Unreal (arfagem, guinada, rolagem; 65536 por volta) nos eixos da cena, como o
/// `ueQuaternion` do cliente anterior.
#[must_use]
pub fn giro_do_ator(rot: [i32; 3]) -> Quat {
    giro_de(rot.map(|v| v.rem_euclid(VOLTA as i32) as f32))
}

fn giro_de(rot: [f32; 3]) -> Quat {
    let [p, y, r] = rot.map(|v| v * std::f32::consts::TAU / VOLTA);
    Quat::from_rotation_y(y) * Quat::from_rotation_z(p) * Quat::from_rotation_x(-r)
}

/// Metros que as partículas alcançam numa vida, a partir do ator.
fn alcance(d: &Emissor) -> f32 {
    let longe = |f: Option<[[f32; 2]; 3]>| {
        f.map_or(0.0, |f| {
            Vec3::from_array(f.map(|r| r[0].abs().max(r[1].abs()))).length()
        })
    };
    let vida = d.vida()[1];
    let z = d.z.unwrap_or([100.0, 100.0]);
    let zy = d.zy.unwrap_or([0.0, 0.0]);
    // Em malhas o tamanho é escala, medido à parte com a malha.
    let tamanho = if matches!(d.k, Some(1 | 2)) {
        0.0
    } else {
        2.0 * crescimento(d) * z[0].max(z[1]).max(zy[0]).max(zy[1])
    };
    let acel = d.a.map_or(0.0, |a| Vec3::from_array(a).length());
    let so = d.so.map_or(0.0, |a| Vec3::from_array(a).length());
    let polar = d.pl.map_or(0.0, |p| p[2][0].abs().max(p[2][1].abs()));
    let feixe = d.bm.as_ref().map_or(0.0, |b| {
        let ponta = b
            .eps
            .iter()
            .flatten()
            .map(|p| longe(p.o))
            .fold(0.0, f32::max);
        ponta.max(b.dist.map_or(0.0, |r| r[1].abs()))
    });
    (so + longe(d.sl)
        + d.sr.map_or(0.0, |s| s[1])
        + polar
        + longe(d.v) * vida
        + 0.5 * acel * vida * vida
        + feixe
        + tamanho)
        * UU
}

fn crescimento(d: &Emissor) -> f32 {
    d.zs.iter().flatten().map(|s| s[1]).fold(1.0, f32::max)
}

/// Maior escala que uma partícula de malha pode ter.
fn escala_maxima(d: &Emissor) -> f32 {
    [d.z, d.zy, d.zz]
        .iter()
        .flatten()
        .flat_map(|f| f.map(f32::abs))
        .reduce(f32::max)
        .unwrap_or(1.0)
        * crescimento(d)
}

/// Esfera contra os cinco planos úteis da projeção (o longe é infinito).
fn na_tela(vp: &Mat4, c: Vec3, raio: f32) -> bool {
    let m = vp.transpose();
    let w = m.w_axis;
    [
        w + m.x_axis,
        w - m.x_axis,
        w + m.y_axis,
        w - m.y_axis,
        w - m.z_axis,
    ]
    .into_iter()
    .all(|p: Vec4| p.truncate().dot(c) + p.w >= -raio * p.truncate().length())
}

impl Ator {
    fn custo(&self, teto: Teto) -> usize {
        (self.def.maximo().min(MAXIMO_POR_EMISSOR) as usize).min(teto.particulas)
    }
}

/// Lugares já tomados no teto.
#[derive(Default, Clone, Copy)]
struct Uso {
    emissores: usize,
    particulas: usize,
}

impl Uso {
    fn cabe(self, custo: usize, teto: Teto) -> bool {
        self.emissores < teto.emissores && self.particulas.saturating_add(custo) <= teto.particulas
    }

    fn somar(&mut self, custo: usize) {
        self.emissores += 1;
        self.particulas = self.particulas.saturating_add(custo);
    }
}

impl DoMapa {
    #[must_use]
    pub fn novo(regra: Regra, alcance: f32) -> Self {
        Self {
            atores: Vec::new(),
            alcance,
            regra,
            por_medir: false,
            hora: 12.0,
            parte_do_clima: PARTE_DO_CLIMA_PC,
            ativas: DE_FABRICA.map(str::to_owned).to_vec(),
            eventos: Vec::new(),
            fila: Vec::new(),
        }
    }

    /// `{"emitters": [...]}` ou o `smoke.json` (`{"smoke": [...]}`); substitui o que o mapa tinha.
    pub fn carregar(&mut self, mapa: &str, json: &[u8]) -> Result<(), ErroEfeitos> {
        let v: Value =
            serde_json::from_slice(json).map_err(|e| ErroEfeitos::Json("emissores do mapa", e))?;
        self.descarregar(mapa);
        let linhas = v.get("emitters").unwrap_or(&v["smoke"]);
        for linha in linhas.as_array().into_iter().flatten() {
            let Some(mut def) = empacotar(&linha["emitter"], 1.0) else {
                continue;
            };
            let cond = Condicoes::ler(linha);
            if cond.de_clima() {
                // Acima do reservatório a parte é do que de fato apareceria.
                let maximo = def.maximo().min(MAXIMO_POR_EMISSOR) as f32;
                def.n = Some(((maximo * self.parte_do_clima).ceil() as u32).max(1));
                def.pps = def.pps.map(|p| p * self.parte_do_clima);
            }
            let n = |campo: &str, i: usize| linha[campo][i].as_f64().unwrap_or(0.0);
            let p = |i| n("pos", i) as f32;
            let raio = alcance(&def);
            // O arquivo acumula voltas: reduz no inteiro, antes de perder precisão no f32.
            let rot = [0, 1, 2].map(|i| (n("rot", i) as i64).rem_euclid(VOLTA as i64) as f32);
            let limite = linha["visibleLimit"]
                .is_array()
                .then(|| [0, 1].map(|i| n("visibleLimit", i) as f32 * L2_PARA_M));
            self.atores.push(Ator {
                mapa: mapa.to_owned(),
                pos: l2_para_cena(p(0), p(1), p(2)),
                giro: giro_de(rot),
                rot,
                rot_por_s: [0, 1, 2].map(|i| n("rotPerSecond", i) as f32),
                limite,
                repetido: false,
                particulas: None,
                visivel: false,
                habilitado: cond.valem(&self.ativas, &self.eventos),
                cond,
                def: Arc::new(def),
                raio_base: raio,
                raio,
                ligado: false,
                na_tela: false,
                peso: 0.0,
            });
        }
        self.fila.clear();
        self.fila.reserve(self.atores.len());
        self.por_medir = true;
        Ok(())
    }

    pub fn descarregar(&mut self, mapa: &str) {
        self.atores.retain(|a| a.mapa != mapa);
    }

    /// Liga ou desliga uma condição inteira (`clima`, `evento`, `movimento`); o ator com várias
    /// precisa de todas. Vale também para os mapas carregados depois.
    pub fn ligar(&mut self, cond: &str, ligada: bool) {
        self.ativas.retain(|c| c != cond);
        if ligada {
            self.ativas.push(cond.to_owned());
        }
        self.reavaliar();
    }

    /// Os ids de `EventTrigger` acesos agora; pode ser chamado a cada quadro.
    pub fn eventos(&mut self, acesos: &[i32]) {
        if self.eventos != acesos {
            self.eventos.clear();
            self.eventos.extend_from_slice(acesos);
            self.reavaliar();
        }
    }

    fn reavaliar(&mut self) {
        for a in &mut self.atores {
            a.habilitado = a.cond.valem(&self.ativas, &self.eventos);
        }
    }

    /// Os emissores dos mapas também trazem as chaminés: a que a fumaça já toca fica calada.
    pub(crate) fn calar_repetidos(&mut self, fumaca: &DoMapa) {
        for a in &mut self.atores {
            a.repetido = fumaca.atores.iter().any(|f| {
                f.mapa == a.mapa
                    && f.def.textura == a.def.textura
                    && f.pos.distance_squared(a.pos) < 1e-4
            });
        }
    }

    /// Soma ao alcance de cada ator de malha o tamanho dela, para o corte pela tela.
    pub(crate) fn medir(&mut self, malhas: &Malhas, animadas: &MalhasAnimadas) {
        for a in &mut self.atores {
            let raio = match (&a.def.malha, &a.def.vm) {
                (Some(nome), _) => malhas.raio(nome),
                (None, Some(nome)) => animadas.raio(nome),
                _ => 0.0,
            };
            a.raio = a.raio_base + raio * escala_maxima(&a.def);
        }
        self.por_medir = false;
    }

    /// Escolhe quem cabe no teto, faz nascer no máximo um (se `pode_nascer`) e anda os visíveis.
    /// Verdadeiro se um nasceu.
    pub fn atualizar(
        &mut self,
        dt: f32,
        jogador: Vec3,
        vista_projecao: &Mat4,
        pode_nascer: bool,
    ) -> bool {
        self.escolher(jogador, vista_projecao);
        let nasceu = self.admitir(pode_nascer);
        self.andar(dt);
        nasceu
    }

    fn escolher(&mut self, jogador: Vec3, vista_projecao: &Mat4) {
        self.fila.clear();
        for (i, a) in self.atores.iter_mut().enumerate() {
            let para_o_ator = a.pos - jogador;
            let d = Vec3::new(para_o_ator.x, 0.0, para_o_ator.z).length_squared();
            let (folga, apego) = if a.ligado {
                (self.regra.folga, APEGO)
            } else {
                (1.0, 1.0)
            };
            let alcance = self.alcance * folga;
            a.ligado = false;
            a.na_tela = na_tela(vista_projecao, a.pos, a.raio);
            // cliente anterior ignora o `visibleLimit`; aqui a distância é a do jogador, com a mesma folga.
            let no_limite = a.limite.is_none_or(|[min, max]| {
                let d = para_o_ator.length();
                d >= min / folga && d <= max * folga
            });
            let existe = a.habilitado && !a.repetido && a.cond.no_horario(self.hora);
            if existe && a.na_tela && no_limite && d <= alcance * alcance {
                let peso = d * apego * apego;
                let depois = !a.cond.sem_marca() || peso > PERTO_M * PERTO_M;
                self.fila.push((depois, peso, i));
            }
        }
        self.fila
            .sort_unstable_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)).then(a.2.cmp(&b.2)));
        let mut uso = Uso::default();
        for &(_, _, i) in &self.fila {
            let Some(a) = self.atores.get_mut(i) else {
                continue;
            };
            let custo = a.custo(self.regra.teto);
            if uso.cabe(custo, self.regra.teto) {
                uso.somar(custo);
                a.ligado = true;
            }
        }
    }

    /// Quem estava desenhado segue (até sumir); os escolhidos novos só entram no que sobra, para o
    /// teto valer também durante a troca.
    fn admitir(&mut self, pode_nascer: bool) -> bool {
        let teto = self.regra.teto;
        let mut uso = Uso::default();
        for a in &mut self.atores {
            a.visivel = a.visivel && a.na_tela;
            if a.visivel {
                uso.somar(a.custo(teto));
            } else if !a.ligado {
                a.peso = 0.0;
            }
        }
        let mut nasceu = false;
        for &(_, _, i) in &self.fila {
            let Some(a) = self.atores.get_mut(i) else {
                continue;
            };
            if !a.ligado || a.visivel {
                continue;
            }
            let custo = a.custo(teto);
            if !uso.cabe(custo, teto) {
                a.peso = 0.0;
                continue;
            }
            if a.particulas.is_none() {
                if nasceu || !pode_nascer {
                    continue;
                }
                a.particulas = Some(Particulas::nova(a.def.clone(), i as u32 + 1));
                nasceu = true;
            }
            uso.somar(custo);
            a.visivel = true;
        }
        nasceu
    }

    fn andar(&mut self, dt: f32) {
        let dt = dt.min(0.1);
        let passo = if self.regra.transicao_s > 0.0 {
            dt / self.regra.transicao_s
        } else {
            1.0
        };
        for a in self.atores.iter_mut().filter(|a| a.visivel) {
            let alvo = if a.ligado { 1.0 } else { 0.0 };
            a.peso += (alvo - a.peso).clamp(-passo, passo);
            a.visivel = a.ligado || a.peso > 0.0;
            if a.visivel
                && let Some(p) = &mut a.particulas
            {
                if a.rot_por_s != [0.0; 3] {
                    for (r, v) in a.rot.iter_mut().zip(a.rot_por_s) {
                        *r = (*r + v * dt).rem_euclid(VOLTA);
                    }
                    a.giro = giro_de(a.rot);
                }
                p.fade = a.peso;
                p.mover_dono(a.pos, a.giro, dt);
                p.atualizar(dt);
            }
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes;
