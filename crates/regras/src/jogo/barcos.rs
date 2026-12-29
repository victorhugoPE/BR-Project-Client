//! Barcos e passageiros (cliente anterior `vehicles.js`, `vehicle-passenger.js`). O convés vem de
//! `ship_l01_deck.json`; o passeio a bordo é local, o resto o servidor manda.
use super::Jogo;
use crate::corpo::{M, giro_do_rumo, l2, para_l2};
use crate::veiculo::{Barco, Conves, ERGUE_PASSAGEIRO, dar_a_volta, diferenca, guinada};
use contratos::cena::Gesto;
use glam::{DVec3, Vec3};
use rede::Pedido;
use rede::mensagem::{Passageiro, Servidor, Veiculo};
use std::collections::BTreeMap;
use std::f64::consts::TAU;

const PASSO_NO_CONVES: f64 = 126.0;
const VALIDAR_A_CADA_S: f64 = 1.0;
const SEM_REEMBARCAR_S: f64 = 2.5;
const CHEGOU: f64 = 4.0;
const SALTO: f64 = 300.0;
const MISTURA: f64 = 0.25;
const SALTO_DE_RUMO: f64 = 2000.0;
const FOLGA_DO_CONVES: f64 = 50.0;
const SUBIDA_NO_CONVES: f64 = 40.0;

#[derive(Debug, Clone, Copy)]
struct Bordo {
    barco: i32,
    rel: [f64; 3],
    rumo: f64,
    destino: Option<[f64; 3]>,
}

#[derive(Debug, Default)]
pub(super) struct Barcos {
    barcos: BTreeMap<i32, Barco>,
    bordo: BTreeMap<i32, Bordo>,
    conves: Conves,
    ultimo_validar: f64,
    sem_embarcar_ate: f64,
}

fn para_cena(p: [f64; 3]) -> DVec3 {
    DVec3::new(p[0], p[2], -p[1]) * M
}

fn inteiros(v: [f64; 3]) -> [i32; 3] {
    v.map(|v| v.round() as i32)
}

impl Barcos {
    pub fn limpar(&mut self) {
        let conves = std::mem::take(&mut self.conves);
        *self = Self {
            conves,
            ..Self::default()
        };
    }

    pub fn a_bordo(&self, id: i32) -> bool {
        self.bordo.contains_key(&id)
    }

    pub fn soltar(&mut self, id: i32) {
        self.bordo.remove(&id);
    }

    /// O servidor apagou o barco: quem estava a bordo fica onde está.
    pub fn remover(&mut self, id: i32) -> Vec<i32> {
        if self.barcos.remove(&id).is_none() {
            return Vec::new();
        }
        let soltos = self.bordo.iter().filter(|(_, b)| b.barco == id);
        let soltos = soltos.map(|(p, _)| *p).collect();
        self.bordo.retain(|_, b| b.barco != id);
        soltos
    }
}

impl Jogo {
    /// Triângulos do convés no espaço do barco (L2).
    pub fn definir_conves(&mut self, tris: Vec<f64>) {
        self.barcos.conves = Conves::novo(tris);
    }

    /// Barcos para desenhar: id, posição (com o balanço) e guinada na cena.
    pub fn barcos(&self) -> impl Iterator<Item = (i32, Vec3, f32)> {
        self.barcos.barcos.iter().map(|(id, b)| {
            let p = [b.x, b.y, b.z + b.balanco(self.agora)];
            let giro = guinada(b.rumo) * TAU / 65536.0;
            (*id, para_cena(p).as_vec3(), giro as f32)
        })
    }

    pub(super) fn veiculo(&mut self, m: &Servidor, v: &Veiculo) {
        let id = v.boat_id;
        let [x, y, z, rumo] = [v.x, v.y, v.z, v.heading].map(f64::from);
        let novo = Barco {
            x,
            y,
            z,
            rumo,
            ..Barco::default()
        };
        match m {
            Servidor::VeiculoInfo(_) => {
                let b = self.barcos.barcos.entry(id).or_insert(novo);
                (b.x, b.y, b.z, b.rumo, b.destino) = (x, y, z, rumo, None);
            }
            Servidor::VeiculoParte(_) => {
                if let Some(b) = self.barcos.barcos.get_mut(&id) {
                    b.velocidade = f64::from(v.move_speed);
                    b.giro_por_s = f64::from(v.rot_speed);
                    b.destino = Some((x, y));
                }
            }
            Servidor::VeiculoConfere(_) => {
                let Some(b) = self.barcos.barcos.get_mut(&id) else {
                    self.barcos.barcos.insert(id, novo);
                    return;
                };
                let longe = (x - b.x).hypot(y - b.y) > SALTO;
                let k = if longe { 1.0 } else { MISTURA };
                let d = diferenca(b.rumo, rumo);
                b.x += (x - b.x) * k;
                b.y += (y - b.y) * k;
                b.z = z;
                b.rumo = if d.abs() > SALTO_DE_RUMO {
                    rumo
                } else {
                    dar_a_volta(b.rumo + d * k)
                };
            }
            // `vehicleStart` só liga o motor (som).
            _ => {}
        }
    }

    pub(super) fn passageiro(&mut self, m: &Servidor, p: &Passageiro) {
        let rel = [p.x, p.y, p.z].map(f64::from);
        let meu = Some(p.id) == self.eu.id;
        let mut bordo = Bordo {
            barco: p.boat_id,
            rel,
            rumo: 0.0,
            destino: None,
        };
        match m {
            Servidor::Embarcou(_) => {
                self.barcos.bordo.insert(p.id, bordo);
                if meu {
                    self.parar_de_andar();
                }
            }
            Servidor::Desembarcou(_) => {
                if self.barcos.bordo.remove(&p.id).is_none() {
                    return;
                }
                if meu {
                    self.barcos.sem_embarcar_ate = self.agora + SEM_REEMBARCAR_S;
                }
                self.desembarcar(p.id, l2(p.x, p.y, p.z));
            }
            // O meu passeio é local; o eco não acrescenta nada.
            _ if meu => {}
            Servidor::AndarNoBarco(_) => {
                bordo.rumo = self.barcos.bordo.get(&p.id).map_or(0.0, |b| b.rumo);
                bordo.destino = Some([p.tx, p.ty, p.tz].map(f64::from));
                self.barcos.bordo.insert(p.id, bordo);
            }
            Servidor::PararNoBarco(_) => {
                bordo.rumo = f64::from(p.heading);
                self.barcos.bordo.insert(p.id, bordo);
            }
            _ => {
                if let Some(b) = self.barcos.bordo.get_mut(&p.id)
                    && b.destino.is_none()
                {
                    (b.barco, b.rel, b.rumo) = (p.boat_id, rel, f64::from(p.heading));
                }
            }
        }
    }

    fn desembarcar(&mut self, id: i32, onde: DVec3) {
        if let Some(c) = self.seres.mudar(id) {
            c.pos = onde;
            c.embarcado = false;
            c.parar_ordens();
            c.chao_visto = None;
        }
    }

    /// Embarque automático, passeio no convés e cada passageiro posto no lugar.
    pub(super) fn passo_dos_barcos(&mut self, dt: f64) {
        if self.barcos.barcos.is_empty() {
            return;
        }
        for b in self.barcos.barcos.values_mut() {
            b.passo(dt);
        }
        self.embarcar_sozinho();
        let meu = self.eu.id;
        for (id, r) in &mut self.barcos.bordo {
            let Some(destino) = r.destino else { continue };
            let (dx, dy) = (destino[0] - r.rel[0], destino[1] - r.rel[1]);
            let dist = dx.hypot(dy);
            let passo = PASSO_NO_CONVES * dt;
            if dist > 0.5 {
                r.rumo = dar_a_volta(dy.atan2(dx) / TAU * 65536.0);
            }
            let chegou = dist <= passo.max(CHEGOU);
            let (x, y) = if chegou {
                (destino[0], destino[1])
            } else {
                (r.rel[0] + dx / dist * passo, r.rel[1] + dy / dist * passo)
            };
            let z = self.barcos.conves.altura(x, y, r.rel[2], SUBIDA_NO_CONVES);
            r.rel = [x, y, z.unwrap_or(r.rel[2])];
            if chegou {
                r.destino = None;
                if Some(*id) == meu {
                    let [x, y, z] = inteiros(r.rel);
                    self.saidas.push(Pedido::StopInVehicle {
                        boat_id: r.barco,
                        x,
                        y,
                        z,
                        heading: r.rumo.round() as i32,
                    });
                }
            }
        }
        self.validar_a_bordo();
        self.assentar_passageiros();
    }

    fn embarcar_sozinho(&mut self) {
        let Some((id, pos, morto)) = self.meu_corpo().map(|c| (c.id, c.pos, c.morto)) else {
            return;
        };
        if morto || self.barcos.a_bordo(id) || self.agora < self.barcos.sem_embarcar_ate {
            return;
        }
        let p = para_l2(pos).map(f64::from);
        let achado = self.barcos.barcos.iter().find_map(|(barco, b)| {
            if b.destino.is_some() {
                return None;
            }
            let mut rel = b.para_o_barco(p, b.balanco(self.agora));
            rel[2] += ERGUE_PASSAGEIRO;
            let conves = &self.barcos.conves;
            let z = conves.altura(rel[0], rel[1], rel[2], FOLGA_DO_CONVES)?;
            ((z - rel[2]).abs() <= FOLGA_DO_CONVES).then_some((*barco, [rel[0], rel[1], z]))
        });
        let Some((barco, rel)) = achado else { return };
        let [x, y, z] = inteiros(rel);
        self.saidas.push(Pedido::BoardVehicle {
            boat_id: barco,
            x,
            y,
            z,
        });
        let b = Bordo {
            barco,
            rel: rel.map(f64::round),
            rumo: 0.0,
            destino: None,
        };
        self.barcos.bordo.insert(id, b);
        self.parar_de_andar();
    }

    fn validar_a_bordo(&mut self) {
        let Some(r) = self.eu.id.and_then(|id| self.barcos.bordo.get(&id)) else {
            return;
        };
        if self.agora - self.barcos.ultimo_validar < VALIDAR_A_CADA_S {
            return;
        }
        self.barcos.ultimo_validar = self.agora;
        let [x, y, z] = inteiros(r.rel);
        self.saidas.push(Pedido::ValidateOnVehicle {
            boat_id: r.barco,
            x,
            y,
            z,
            heading: r.rumo.round() as i32,
        });
    }

    fn assentar_passageiros(&mut self) {
        for (id, r) in &self.barcos.bordo {
            let (Some(b), Some(c)) = (self.barcos.barcos.get(&r.barco), self.seres.mudar(*id))
            else {
                continue;
            };
            let mut w = b.para_o_mundo(r.rel, b.balanco(self.agora));
            w[2] -= ERGUE_PASSAGEIRO;
            c.pos = para_cena(w);
            c.giro = giro_do_rumo(dar_a_volta(r.rumo + b.rumo + 16384.0).round() as i32);
            c.embarcado = true;
            c.parar_ordens();
            if !c.morto && c.acao.is_none() {
                let gesto = if r.destino.is_some() {
                    Gesto::Correndo
                } else if c.sentado {
                    Gesto::Sentado
                } else {
                    Gesto::Parado
                };
                c.mostrar(gesto, 1.0, self.agora);
            }
        }
    }

    /// Clique de quem está a bordo: anda no convés ou desce. `false`: não está a bordo.
    pub(super) fn clique_no_barco(&mut self, olho: Vec3, dir: Vec3, mundo: Option<Vec3>) -> bool {
        let Some(id) = self.eu.id else { return false };
        let Some(&r) = self.barcos.bordo.get(&id) else {
            return false;
        };
        let Some(&b) = self.barcos.barcos.get(&r.barco) else {
            return false;
        };
        let limite = mundo.map_or(f32::INFINITY, |p| p.distance(olho) + 0.05);
        if let Some((t, rel)) = self.tocar_conves(&b, olho, dir)
            && t <= limite
        {
            // Como o cliente anterior: o piso do ponto clicado, até um degrau acima do passageiro.
            let z = self
                .barcos
                .conves
                .altura(rel[0], rel[1], r.rel[2], SUBIDA_NO_CONVES);
            let dest = [rel[0], rel[1], z.unwrap_or(rel[2])].map(f64::round);
            let [x, y, z] = inteiros(dest);
            let [ox, oy, oz] = inteiros(r.rel);
            self.saidas.push(Pedido::MoveInVehicle {
                boat_id: r.barco,
                x,
                y,
                z,
                ox,
                oy,
                oz,
            });
            if let Some(m) = self.barcos.bordo.get_mut(&id) {
                m.destino = Some(dest);
            }
        } else if let Some(p) = mundo
            && b.destino.is_none()
        {
            let [x, y, z] = para_l2(p.as_dvec3());
            self.saidas.push(Pedido::LeaveVehicle {
                boat_id: r.barco,
                x,
                y,
                z,
            });
            self.barcos.bordo.remove(&id);
            self.barcos.sem_embarcar_ate = self.agora + SEM_REEMBARCAR_S;
            self.desembarcar(id, p.as_dvec3());
        }
        // A bordo não há passeio no chão.
        true
    }

    /// Acerto do raio no convés: distância (m) e ponto no espaço do barco.
    fn tocar_conves(&self, b: &Barco, olho: Vec3, dir: Vec3) -> Option<(f32, [f64; 3])> {
        let balanco = b.balanco(self.agora);
        let no_barco = |p: DVec3| {
            let mut r = b.para_o_barco([p.x / M, -p.z / M, p.y / M], balanco);
            r[2] += ERGUE_PASSAGEIRO;
            DVec3::from(r)
        };
        let o = no_barco(olho.as_dvec3());
        // Sem normalizar: o parâmetro do raio continua em metros.
        let d = no_barco(olho.as_dvec3() + dir.as_dvec3()) - o;
        let (t, p) = self.barcos.conves.raio(o.to_array(), d.to_array())?;
        Some((t as f32, p))
    }
}
