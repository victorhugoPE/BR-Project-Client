//! Simulação UE2 (`UParticleEmitter`) sem desenho: porta de `fx-particles.js`.
//! Estado em metros da cena; os campos do registro vêm em unidades e eixos UE.
use crate::aleatorio::Sorteio;
use crate::emissor::{Emissor, Estilo, Raio};
use crate::raios::{self, Feixe};
use glam::{Quat, Vec3};
use std::sync::Arc;

/// Unidade UE em metros.
pub const UU: f32 = 0.01;
const TAU: f32 = std::f32::consts::TAU;
const PTCS_RELATIVA: u8 = 1;
pub const PTCS_SPRAY: u8 = 4;
pub const PTRS_ATOR: u8 = 1;
/// Teto de um reservatório; nenhuma classe do jogo passa de 150.
pub(crate) const MAXIMO_POR_EMISSOR: u32 = 200;
const TELEPORTE_M: f32 = 20.0;
const MAX_RENASCIMENTOS: u8 = 4;

/// Eixos UE (x, y, z) para a cena (x, z, -y), sem escala.
#[must_use]
pub fn de_ue(v: [f32; 3]) -> Vec3 {
    Vec3::new(v[0], v[2], -v[1])
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Particula {
    pub viva: bool,
    nova: bool,
    pub idade: f32,
    pub vida: f32,
    pub pos: Vec3,
    pub anterior: Vec3,
    vel: Vec3,
    pub origem: Vec3,
    pub giro_dono: Quat,
    pub tam: Vec3,
    pub quadro: i32,
    cor: [f32; 3],
    mult: Vec3,
    centro: Vec3,
    rev: Vec3,
    rev_mult: Vec3,
    pub giro0: Vec3,
    pub giros: Vec3,
    pub tem_feixe: bool,
}

/// Onde o emissor está neste quadro.
#[derive(Debug, Clone, Copy)]
pub struct Dono {
    pub pos: Vec3,
    pub giro: Quat,
    vel: Vec3,
    conhecido: bool,
}

impl Default for Dono {
    fn default() -> Self {
        Self {
            pos: Vec3::ZERO,
            giro: Quat::IDENTITY,
            vel: Vec3::ZERO,
            conhecido: false,
        }
    }
}

/// Primeira parada que cobre `u`; além do fim vale o neutro (ordem do arquivo, como o motor).
fn parada<T>(t: &[T], u: f32, tempo: impl Fn(&T) -> f32) -> Option<usize> {
    t.iter().position(|x| tempo(x) >= u)
}

fn entre<T>(t: &[T], i: usize, u: f32, tempo: impl Fn(&T) -> f32) -> f32 {
    let t1 = tempo(&t[i]);
    if t1 == 0.0 {
        return 1.0;
    }
    let t0 = if i > 0 { tempo(&t[i - 1]) } else { 0.0 };
    if t1 == t0 { 1.0 } else { (u - t0) / (t1 - t0) }
}

fn mistura(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

#[derive(Debug, Clone)]
pub struct Particulas {
    pub def: Arc<Emissor>,
    pub p: Vec<Particula>,
    pub feixes: Vec<Feixe>,
    pub vida: [f32; 2],
    inicio_fade: Option<f32>,
    n: u32,
    pub mult_tamanho: f32,
    /// Opacidade dada pelo dono (`SetOpacityRatio`).
    pub fade: f32,
    pub parado: bool,
    atraso: f32,
    aquecido: bool,
    nascidas: u32,
    fracao: f32,
    pub dono: Dono,
    /// Ator da outra ponta de um raio, em UE e no referencial do efeito.
    pub ator_fim: Option<[f32; 3]>,
    sorteio: Sorteio,
}

impl Particulas {
    #[must_use]
    pub fn nova(def: Arc<Emissor>, semente: u32) -> Self {
        let mut sorteio = Sorteio::novo(semente);
        let vida = def.vida();
        let atraso = def.dl.map_or(0.0, |d| sorteio.faixa(d));
        let n = def.maximo();
        let mut s = Self {
            inicio_fade: def.fo,
            n,
            vida,
            p: Vec::new(),
            feixes: Vec::new(),
            mult_tamanho: 1.0,
            fade: 1.0,
            parado: false,
            atraso,
            aquecido: def.wu.is_none(),
            nascidas: 0,
            fracao: 0.0,
            dono: Dono::default(),
            ator_fim: None,
            sorteio,
            def,
        };
        let capacidade = s.capacidade();
        s.p = vec![Particula::default(); capacidade];
        if s.def.bm.is_some() {
            s.feixes = vec![Feixe::default(); capacidade];
        }
        s
    }

    /// Quantas podem estar vivas ao mesmo tempo.
    fn capacidade(&self) -> usize {
        let n = self.n.min(MAXIMO_POR_EMISSOR);
        if self.def.rs != Some(0) || self.def.fl.is_some() {
            return n as usize;
        }
        let cabem = (self.taxa() * self.vida[1]).ceil() as u32 + 2;
        n.min(cabem).max(1) as usize
    }

    /// Emite do referencial do mundo (Independent e Spray), não do dono.
    #[must_use]
    pub fn solta(&self) -> bool {
        self.def.cs.unwrap_or(PTCS_RELATIVA) != PTCS_RELATIVA
    }

    fn renasce(&self) -> bool {
        self.def.rs != Some(0)
    }

    fn taxa(&self) -> f32 {
        if self.def.au == Some(0) {
            return self.def.pps.unwrap_or(0.0);
        }
        let meio = (self.vida[0] + self.vida[1]) / 2.0;
        if meio > 0.0 {
            self.n as f32 / meio
        } else {
            0.0
        }
    }

    /// `ForcedMaxParticles` (`forcedPool`): o reservatório cobre a vida forçada no ritmo do emissor.
    pub fn forcar_reservatorio(&mut self, segundos: f32) {
        if self.def.fm.is_none() {
            return;
        }
        let media = self.def.l.map_or(4.0, |l| (l[0] + l[1]) / 2.0);
        let ritmo = self.def.pps.unwrap_or(0.0).trunc();
        self.n = (((segundos - media) * ritmo).trunc().max(1.0)) as u32;
        let capacidade = self.capacidade();
        self.p = vec![Particula::default(); capacidade];
        if self.def.bm.is_some() {
            self.feixes = vec![Feixe::default(); capacidade];
        }
    }

    /// `ForcedLifeTime` / `ForcedFade`: soma `segundos` à vida e ao começo do fade.
    pub fn ajustar_vida(&mut self, segundos: f32) {
        if self.def.fl.is_none() || segundos == 0.0 {
            return;
        }
        self.vida = [self.vida[0] + segundos, self.vida[1] + segundos];
        if self.def.ff.is_some()
            && let Some(f) = &mut self.inicio_fade
        {
            *f += segundos;
        }
    }

    pub fn mover_dono(&mut self, pos: Vec3, giro: Quat, dt: f32) {
        let d = &mut self.dono;
        let anda = d.conhecido && dt > 0.0 && pos.distance(d.pos) < TELEPORTE_M;
        d.vel = if anda { (pos - d.pos) / dt } else { Vec3::ZERO };
        d.pos = pos;
        d.giro = giro;
        d.conhecido = true;
    }

    fn emitir(&mut self, i: usize, tempo: f32, fundo: u8) {
        let mut p = self.p[i];
        p.viva = true;
        p.vida = self.sorteio.faixa(self.vida);
        p.idade = tempo + self.def.it.map_or(0.0, |r| self.sorteio.faixa(r));
        self.movimento_inicial(&mut p, tempo);
        self.aspecto_inicial(&mut p);
        self.p[i] = p;
        let def = self.def.clone();
        if let Some(bm) = &def.bm {
            self.nascer_feixe(i, bm);
        }
        if p.idade > p.vida && p.vida > 0.0 && fundo < MAX_RENASCIMENTOS {
            self.emitir(i, p.idade % p.vida, fundo + 1);
        }
    }

    fn nascer_feixe(&mut self, i: usize, bm: &Raio) {
        let p = self.p[i];
        let ue = |v: Vec3| [v.x / UU, -v.z / UU, v.y / UU];
        let ctx = raios::Contexto {
            vel: ue(p.vel),
            vida: p.vida,
            ruido: self.mult_tamanho,
            inicio: ue(p.pos),
            ator: self.ator_fim,
        };
        let feixe = &mut self.feixes[i];
        self.p[i].tem_feixe = raios::construir(bm, &mut self.sorteio, &ctx, feixe);
        for q in &mut feixe.pontos {
            *q = p.pos + de_ue(q.to_array()) * UU;
        }
    }

    fn faixas3(&mut self, f: [[f32; 2]; 3]) -> [f32; 3] {
        f.map(|r| self.sorteio.faixa(r))
    }

    fn movimento_inicial(&mut self, p: &mut Particula, tempo: f32) {
        let d = self.def.clone();
        let k = self.mult_tamanho;
        // Eixos UE. StartLocationOffset é o único comprimento que SetSizeScale não toca.
        let mut l = Vec3::from_array(d.so.unwrap_or([0.0; 3]));
        let forma = d.sh.unwrap_or(0);
        if (forma == 3 || forma == 0)
            && let Some(sl) = d.sl
        {
            l += Vec3::from_array(self.faixas3(sl)) * k;
        }
        if (forma == 3 || forma == 1)
            && let Some(sr) = d.sr
        {
            let r = self.sorteio.faixa(sr) * k;
            let th = self.sorteio.um() * TAU;
            let c = 2.0 * self.sorteio.um() - 1.0;
            let s = (1.0 - c * c).sqrt();
            l += Vec3::new(s * th.cos(), s * th.sin(), c) * r;
        }
        if (forma == 3 || forma == 2)
            && let Some(pl) = d.pl
        {
            // X azimute, Y inclinação, Z raio, em graus; SetSizeScale multiplica as três faixas.
            let [az, inc, r] = self.faixas3(pl);
            let (az, inc, r) = ((az * k).to_radians(), (inc * k).to_radians(), r * k);
            l += Vec3::new(
                r * az.cos() * inc.sin(),
                r * az.sin() * inc.sin(),
                r * inc.cos(),
            );
        }
        p.pos = de_ue(l.to_array()) * UU;
        p.vel = d.v.map_or(Vec3::ZERO, |v| de_ue(self.faixas3(v)) * UU * k);
        if let Some(a) = d.a {
            p.vel += de_ue(a) * (tempo * UU * k);
        }
        if d.rf == Some(PTRS_ATOR) {
            p.pos = self.dono.giro * p.pos;
            p.vel = self.dono.giro * p.vel;
        }
        if let Some(vd) = d.vd.filter(|&v| v == 1 || v == 2) {
            self.direcao_radial(p, vd);
        }
        if let Some(rv) = &d.rv {
            p.centro = rv.c.map_or(Vec3::ZERO, |c| de_ue(self.faixas3(c)) * UU);
            p.rev =
                rv.r.map_or(Vec3::ZERO, |r| Vec3::from_array(self.faixas3(r)));
            p.rev_mult = Vec3::ONE;
        }
        if self.solta() {
            p.origem = self.dono.pos + self.dono.vel * tempo;
            p.giro_dono = self.dono.giro;
        }
        p.anterior = p.pos;
        p.pos += p.vel * tempo;
        p.mult = Vec3::ONE;
    }

    fn direcao_radial(&self, p: &mut Particula, vd: u8) {
        let l = p.pos.length();
        let mut s = if l > 1e-6 { 1.0 / l } else { 0.0 };
        if self.solta() && self.def.cs != Some(PTCS_SPRAY) {
            s = -s;
        }
        if vd == 1 {
            s = -s;
        }
        p.vel *= Vec3::new(p.pos.x, p.pos.y, -p.pos.z) * s;
    }

    fn aspecto_inicial(&mut self, p: &mut Particula) {
        let d = self.def.clone();
        let sprite = matches!(d.k, None | Some(0 | 3));
        let (unidade, padrao) = if sprite { (UU, 100.0) } else { (1.0, 1.0) };
        let k = unidade * self.mult_tamanho;
        let sx = d.z.map_or(padrao, |z| self.sorteio.faixa(z));
        let sy = d.zy.map_or(sx, |z| self.sorteio.faixa(z));
        let sz = d.zz.map_or(sx, |z| self.sorteio.faixa(z));
        p.tam = Vec3::new(sx, sy, sz) * k;
        let gira = d.sp.is_some();
        for a in 0..3 {
            p.giro0[a] = match d.q0 {
                Some(q) if gira => self.sorteio.faixa(q[a]),
                _ => 0.0,
            };
            let w = match d.qs {
                Some(q) if gira => self.sorteio.faixa(q[a]),
                _ => 0.0,
            };
            let inverte = self.sorteio.um() < d.qw.map_or(0.5, |q| q[a]);
            p.giros[a] = if inverte { -w } else { w };
        }
        p.cor = match (d.mr, d.m) {
            (Some(mr), _) => self.faixas3(mr),
            (None, Some(m)) => m,
            _ => [1.0; 3],
        };
        p.quadro = -1;
        if let Some([u, v]) = d.u.filter(|[u, v]| *u > 0.0 && *v > 0.0)
            && d.ru.is_some()
        {
            p.quadro = match d.s1 {
                Some(s1) => {
                    let s0 = d.s0.unwrap_or(0.0);
                    ((s1 - s0) * self.sorteio.um() + s0).floor() as i32
                }
                None => self.sorteio.inteiro((u * v) as u32) as i32,
            };
        }
    }

    fn nascer(&mut self, dt: f32) {
        if self.parado || self.nascidas >= self.n || self.vida[1] <= 0.0 {
            return;
        }
        let taxa = self.taxa();
        if taxa <= 0.0 {
            return;
        }
        let total = self.fracao + dt * taxa;
        let inteiras = total.floor();
        let primeira = dt + (self.fracao - 1.0) / taxa;
        self.fracao = total - inteiras;
        let quantas = (inteiras as u32).min(self.n - self.nascidas);
        let mut vaga = 0;
        for i in 0..quantas {
            while vaga < self.p.len() && self.p[vaga].viva {
                vaga += 1;
            }
            self.nascidas += 1;
            if vaga >= self.p.len() {
                continue;
            }
            self.emitir(vaga, primeira - i as f32 / taxa, 0);
            self.p[vaga].nova = true;
        }
    }

    fn passo(&mut self, dt: f32) -> usize {
        self.nascer(dt);
        let d = self.def.clone();
        let acel =
            d.a.map_or(Vec3::ZERO, |a| de_ue(a) * (self.mult_tamanho * UU * dt));
        let mut vivas = 0;
        for i in 0..self.p.len() {
            if !self.p[i].viva {
                continue;
            }
            if self.p[i].nova {
                self.p[i].nova = false;
            } else {
                self.p[i].idade += dt;
                let p = self.p[i];
                if p.idade > p.vida {
                    if !self.renasce() || self.parado || self.vida[1] <= 0.0 {
                        self.p[i].viva = false;
                        continue;
                    }
                    let extra = d.it.map_or(0.0, |r| self.sorteio.faixa(r));
                    let tempo = if p.vida > 0.0 {
                        (p.idade - p.vida + extra) % p.vida
                    } else {
                        0.0
                    };
                    self.emitir(i, tempo, 0);
                } else {
                    let p = &mut self.p[i];
                    p.vel += acel;
                    p.anterior = p.pos;
                    p.pos += p.vel * p.mult * dt;
                    if d.rv.is_some() {
                        revolver(p, dt);
                    }
                }
            }
            vivas += 1;
            let mut p = self.p[i];
            let rel = if p.vida > 0.0 {
                (p.idade / p.vida).clamp(0.0, 1.0)
            } else {
                0.0
            };
            if let Some(vs) = &d.vs {
                let u = (rel * (d.vr.unwrap_or(0.0) + 1.0)).fract();
                if let Some(j) = parada(vs, u, |k| k[0]) {
                    let f = entre(vs, j, u, |k| k[0]);
                    let a = if j > 0 {
                        vs[j - 1]
                    } else {
                        [0.0, 1.0, 1.0, 1.0]
                    };
                    let b = vs[j];
                    p.mult = Vec3::new(
                        mistura(a[1], b[1], f),
                        mistura(a[3], b[3], f),
                        mistura(a[2], b[2], f),
                    );
                }
            }
            if let Some(rv) = &d.rv
                && let Some(t) = &rv.s
            {
                let u = (rel * (rv.sr.unwrap_or(0.0) + 1.0)).fract();
                if let Some(j) = parada(t, u, |k| k[0]) {
                    let f = entre(t, j, u, |k| k[0]);
                    let a = if j > 0 {
                        t[j - 1]
                    } else {
                        [0.0, 1.0, 1.0, 1.0]
                    };
                    let b = t[j];
                    p.rev_mult = Vec3::new(
                        mistura(a[1], b[1], f),
                        mistura(a[2], b[2], f),
                        mistura(a[3], b[3], f),
                    );
                }
            }
            if let Some(vl) = d.vl {
                let r = self.faixas3(vl);
                p.vel -= p.vel * Vec3::new(r[0], r[2], r[1]) * dt;
            }
            self.p[i] = p;
        }
        vivas
    }

    /// Avança `dt` segundos. Falso quando nada vive e nada mais pode nascer.
    pub fn atualizar(&mut self, dt: f32) -> bool {
        let mut vivas = self.p.iter().filter(|p| p.viva).count();
        if dt > 0.0 {
            if self.atraso > 0.0 {
                self.atraso -= dt;
                if self.atraso > 0.0 {
                    return !self.parado;
                }
                self.atraso = 0.0;
            }
            if !self.aquecido
                && let Some([segundos, quadros]) = self.def.wu
            {
                self.aquecido = true;
                for _ in 0..(quadros * segundos).floor() as u32 {
                    self.passo(1.0 / quadros);
                }
            }
            vivas = self.passo(dt);
        }
        if vivas > 0 {
            return true;
        }
        if self.parado || self.vida[1] <= 0.0 || self.taxa() <= 0.0 {
            return false;
        }
        self.renasce() || self.nascidas < self.n
    }

    /// Fator de tamanho na idade relativa `t`.
    #[must_use]
    pub fn escala_tamanho(&self, t: f32, idade: f32) -> f32 {
        let d = &self.def;
        if d.zg.is_some() {
            return 1.0 / (1.0 + idade);
        }
        let Some(zs) = &d.zs else { return 1.0 };
        let u = (t * (d.zr.unwrap_or(0.0) + 1.0)).fract();
        parada(zs, u, |k| k[0]).map_or(1.0, |i| {
            let antes = if i > 0 { zs[i - 1][1] } else { 1.0 };
            mistura(antes, zs[i][1], entre(zs, i, u, |k| k[0]))
        })
    }

    /// `Particle.Color`: escala de cor vezes multiplicador, menos o fade, vezes a opacidade.
    /// Em valores de tela (sRGB), como o cliente anterior; os tempos de fade são em segundos.
    #[must_use]
    pub fn cor(&self, p: &Particula, t: f32) -> [f32; 4] {
        let d = &self.def;
        let estilo = d.estilo();
        let mut c = [1.0f32; 4];
        if let Some(r) = &d.r {
            let u = (t * (d.rr.unwrap_or(0.0) + 1.0)).fract();
            if let Some(i) = parada(r, u, |k| k.0) {
                let f = entre(r, i, u, |k| k.0);
                let (c1, a1) = (r[i].1, r[i].2);
                let (c0, a0) = if i > 0 {
                    (r[i - 1].1, r[i - 1].2)
                } else {
                    (0xff_ffff, 255.0)
                };
                for (n, desloca) in [16, 8, 0].into_iter().enumerate() {
                    c[n] = mistura(
                        (c0 >> desloca & 255) as f32,
                        (c1 >> desloca & 255) as f32,
                        f,
                    ) / 255.0;
                }
                if estilo == Estilo::Alfa {
                    c[3] = mistura(a0, a1, f) / 255.0;
                }
            }
        }
        for (v, m) in c.iter_mut().zip(p.cor) {
            *v *= m;
        }
        let mut f = 0.0;
        let mut peso = None;
        match self.inicio_fade {
            Some(ini) if p.idade > ini && p.vida != ini => {
                f = (p.idade - ini) / (p.vida - ini);
                peso = d.foc;
            }
            _ => {
                if let Some(fi) = d.fi.filter(|&fi| fi > 0.0 && p.idade < fi) {
                    f = (fi - p.idade) / fi;
                    peso = d.fic;
                }
            }
        }
        if f > 0.0 {
            let w = peso.unwrap_or([1.0; 4]);
            match estilo {
                Estilo::Modulado => c = [0.5, 0.5, 0.5, 1.0 - f * w[3]],
                Estilo::Alfa => c[3] -= f * w[3],
                _ => {
                    for n in 0..4 {
                        c[n] -= f * w[n];
                    }
                }
            }
        }
        let o = if estilo == Estilo::Opaco {
            1.0
        } else {
            d.o.filter(|&o| o < 1.0).unwrap_or(1.0) * self.fade
        };
        let k = if estilo.no_alfa() { 1.0 } else { o };
        let alfa = if estilo.no_alfa() {
            c[3].clamp(0.0, 1.0) * o
        } else {
            1.0
        };
        [
            c[0].clamp(0.0, 1.0) * k,
            c[1].clamp(0.0, 1.0) * k,
            c[2].clamp(0.0, 1.0) * k,
            alfa,
        ]
    }
}

/// `UseRevolution`: gira em volta do centro em X, Y e Z do UE.
fn revolver(p: &mut Particula, dt: f32) {
    let mut v = p.pos - p.centro;
    let a = p.rev * p.rev_mult * (dt * TAU);
    if a.x != 0.0 {
        v = Quat::from_rotation_x(a.x) * v;
    }
    if a.y != 0.0 {
        // +Y do UE é -Z da cena.
        v = Quat::from_rotation_z(-a.y) * v;
    }
    if a.z != 0.0 {
        v = Quat::from_rotation_y(-a.z) * v;
    }
    p.pos = v + p.centro;
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes;
