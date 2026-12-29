//! Os monstros na tela: abrem em leque em volta do alvo e saem do caminho de quem joga. O servidor
//! os deixa no mesmo ponto; quem cede é sempre o monstro, nunca o jogador.
use super::desvio::{PARADO_M_POR_S, Um, contornar, encostar};
use glam::DVec2;
use std::f64::consts::TAU;

/// Entre monstros os braços podem se cruzar: parte da soma das larguras.
const APERTO: f64 = 0.8;
/// Até onde um monstro conta como em volta de alguém (m).
const RODA_M: f64 = 1.6;
/// Volta ao ponto do servidor quando há lugar (m/s).
const VOLTA_M_POR_S: f64 = 0.6;
/// Afasta-se dos outros monstros (m/s).
const ABRE_M_POR_S: f64 = 1.0;
/// Sobra que não vale um passo.
const TOLERANCIA_M: f64 = 1e-3;
/// Roda cheia: quem está mais longe do alvo vai para trás, nesta parte do aperto.
const PARA_TRAS: f64 = 0.35;
/// Quem anda cede mais do que quem já tem lugar.
const PESO_ANDANDO: f64 = 4.0;
/// Torção do empurrão (rad): dois que vêm de frente não ficam se empurrando.
const TORCE: f64 = 0.35;
/// A curva de `contornar` anda de lado até isto da velocidade de quem passa.
const CURVA: f64 = 0.7;
/// Roda ocupada além disto está cheia: a corda entre dois é mais curta que o arco.
const CHEIA: f64 = 0.9;
const VOLTAS: usize = 4;

/// Um monstro neste quadro, no plano (x, z).
#[derive(Debug, Clone, Copy)]
pub(super) struct Bicho {
    pub um: Um,
    /// Onde estava na tela, já levado pelo passo do servidor, e onde vai ficar.
    inicio: DVec2,
    pub p: DVec2,
    /// Um passo na direção do ponto do servidor, se couber.
    casa: Option<DVec2>,
    /// Em volta de quem ele está: o ponto e o lugar em `gente`.
    centro: Option<(DVec2, usize)>,
    limite: f64,
    /// Soma e número dos empurrões desta volta: a média não balança quem está no meio.
    empurrao: (DVec2, u32),
}

#[derive(Debug, Default)]
pub(super) struct Leque {
    pub bichos: Vec<Bicho>,
    pares: Vec<(u32, u32)>,
    /// Quanto de roda os monstros em volta de cada pessoa ocupam (m).
    ocupado: Vec<f64>,
}

impl Bicho {
    pub fn novo(um: Um) -> Self {
        Self {
            um,
            inicio: um.visto,
            p: um.visto,
            casa: None,
            centro: None,
            limite: 0.0,
            empurrao: (DVec2::ZERO, 0),
        }
    }

    /// O alvo dito pelo servidor; sem ele, quem está mais perto.
    fn achar_centro(&self, gente: &[Um]) -> Option<(DVec2, usize)> {
        let perto = |g: &Um| g.visto.distance_squared(self.p);
        gente
            .iter()
            .enumerate()
            .filter(|(_, g)| perto(g) < RODA_M * RODA_M)
            .min_by(|(_, a), (_, b)| {
                let chave = |g: &Um| (self.um.mira != Some(g.id), perto(g));
                let (a, b) = (chave(a), chave(b));
                a.0.cmp(&b.0).then(a.1.total_cmp(&b.1))
            })
            .map(|(i, g)| (g.visto, i))
    }

    fn peso(&self) -> f64 {
        let anda = if self.um.anda { PESO_ANDANDO } else { 1.0 };
        anda / (self.um.largura * self.um.largura)
    }

    fn empurrar(&mut self, para: DVec2) {
        self.empurrao.0 += para - self.p;
        self.empurrao.1 += 1;
    }

    /// Vai para `p` se estiver a menos do limite do quadro.
    fn aproximar(&mut self) {
        self.p = self.inicio + (self.p - self.inicio).clamp_length_max(self.limite);
    }
}

/// Quanto o monstro em `p` tem de sair do caminho desta pessoa.
fn ceder(b: &Um, p: DVec2, g: &Um) -> DVec2 {
    let juntos = g.juntos_de_verdade(b);
    let d = p - g.visto;
    if d.length_squared() >= (juntos * super::desvio::RAMPA).powi(2) || !b.mesma_altura(g) {
        return DVec2::ZERO;
    }
    // Só de quem ainda vem: quem já passou não empurra mais.
    let lado = if g.passa_por(b, juntos) && d.dot(g.vel) > 0.0 {
        contornar(d, d, g.vel.normalize(), juntos)
    } else if b.passa_por(g, juntos) && d.dot(b.vel) < 0.0 {
        contornar(d, d, b.vel.normalize(), juntos)
    } else {
        DVec2::ZERO
    };
    lado + encostar(d + lado, d + lado, juntos, b.id)
}

fn espaco(a: &Bicho, b: &Bicho) -> f64 {
    (a.um.largura + b.um.largura) * APERTO
}

impl Leque {
    /// Decide onde cada monstro aparece neste quadro.
    pub fn abrir(&mut self, gente: &[Um], dt: f64) {
        // A lista dos seres muda de ordem quando alguém sai; o resultado não pode mudar junto.
        self.bichos.sort_unstable_by_key(|b| b.um.id);
        self.ocupado.clear();
        self.ocupado.resize(gente.len(), 0.0);
        for b in &mut self.bichos {
            let u = b.um;
            b.centro = b.achar_centro(gente);
            let mut pressa = 0.0;
            if let Some((_, g)) = b.centro {
                self.ocupado[g] += u.largura * 2.0 * APERTO;
                pressa = gente[g].vel.length().max(u.vel.length() * CURVA);
            }
            b.limite = (ABRE_M_POR_S + pressa) * dt;
            let q = b.p - (b.p - u.pos).clamp_length_max(VOLTA_M_POR_S * dt);
            b.casa =
                (q != b.p && gente.iter().all(|g| ceder(&u, q, g).length() < 1e-9)).then_some(q);
        }
        self.parear();
        self.voltar();
        for _ in 0..VOLTAS {
            let mut mexeu = false;
            for &(i, j) in &self.pares {
                mexeu |= separar(&mut self.bichos, &self.ocupado, i as usize, j as usize);
            }
            for b in &mut self.bichos {
                let (soma, n) = std::mem::take(&mut b.empurrao);
                b.p += soma / f64::from(n.max(1));
                for g in gente {
                    b.p += ceder(&b.um, b.p, g);
                }
            }
            if !mexeu {
                break;
            }
        }
        for b in &mut self.bichos {
            b.aproximar();
        }
    }

    /// Só os pares que podem se tocar neste quadro.
    fn parear(&mut self) {
        self.pares.clear();
        for (j, b) in self.bichos.iter().enumerate() {
            for (i, a) in self.bichos[..j].iter().enumerate() {
                let alcance = espaco(a, b) + a.limite + b.limite;
                if a.p.distance_squared(b.p) < alcance * alcance && a.um.mesma_altura(&b.um) {
                    self.pares.push((i as u32, j as u32));
                }
            }
        }
    }

    /// O passo de volta só vale se não encosta em ninguém: assim quem achou lugar fica quieto.
    fn voltar(&mut self) {
        for &(i, j) in &self.pares {
            let (a, b) = (self.bichos[i as usize], self.bichos[j as usize]);
            let cabe = |p: DVec2, q: DVec2| p.distance(q) >= espaco(&a, &b);
            let livre = |q: DVec2, o: &Bicho| cabe(q, o.p) && o.casa.is_none_or(|c| cabe(q, c));
            if b.casa.is_some_and(|q| !livre(q, &a)) {
                self.bichos[j as usize].casa = None;
            }
            if a.casa.is_some_and(|q| !livre(q, &b)) {
                self.bichos[i as usize].casa = None;
            }
        }
        for b in &mut self.bichos {
            b.p = b.casa.unwrap_or(b.p);
        }
    }
}

/// Afasta dois monstros encostados demais; `false` se já cabem.
fn separar(bichos: &mut [Bicho], ocupado: &[f64], i: usize, j: usize) -> bool {
    let (a, b) = (bichos[i], bichos[j]);
    let d = a.p - b.p;
    let falta = espaco(&a, &b) - d.length();
    if falta <= TOLERANCIA_M {
        return false;
    }
    let parte = a.peso() / (a.peso() + b.peso());
    let (meu, dele) = (falta * parte, falta * (1.0 - parte));
    // Em cima do alvo não há roda ainda: só se separam.
    if let (Some((ca, g)), Some((_, outro))) = (a.centro, b.centro)
        && g == outro
        && a.p.distance(ca).min(b.p.distance(ca)) > a.um.largura.min(b.um.largura)
    {
        let (ra, rb) = (a.p - ca, b.p - ca);
        // `a` tem o menor id: no empate é ele que vai para um lado e o outro para o outro.
        let lado = if rb.perp_dot(ra) >= 0.0 { 1.0 } else { -1.0 };
        let cheia = ocupado[g] > TAU * CHEIA * ra.length().min(rb.length());
        let recuo = if cheia { PARA_TRAS } else { 0.0 };
        let a_atras = ra.length() > rb.length() + TOLERANCIA_M;
        bichos[i].empurrar(ca + rodar(ra, lado * meu, if a_atras { meu * recuo } else { 0.0 }));
        bichos[j].empurrar(ca + rodar(rb, -lado * dele, if a_atras { 0.0 } else { dele * recuo }));
        return true;
    }
    let rumo = d
        .try_normalize()
        .unwrap_or_else(|| DVec2::from_angle(f64::from(a.um.id)))
        .rotate(DVec2::from_angle(TORCE));
    bichos[i].empurrar(a.p + rumo * meu);
    bichos[j].empurrar(b.p - rumo * dele);
    true
}

/// Anda `passo` na roda de raio `r`, recuando um pouco.
fn rodar(r: DVec2, passo: f64, recuo: f64) -> DVec2 {
    let fora = r.normalize_or(DVec2::X);
    let raio = r.length();
    (r + fora.perp() * passo).normalize_or(fora) * (raio + recuo)
}

impl Um {
    /// Está de passagem, não vindo para parar no outro.
    fn passa_por(&self, o: &Um, juntos: f64) -> bool {
        self.anda
            && self.vel.length() > PARADO_M_POR_S
            && self.segue != Some(o.id)
            && match self.destino {
                Some(d) => (d - o.visto).dot(self.vel.normalize_or_zero()) >= juntos * 0.5,
                // Pelo manche não há destino; o NPC sem destino acabou de chegar.
                None => !self.npc,
            }
    }
}
