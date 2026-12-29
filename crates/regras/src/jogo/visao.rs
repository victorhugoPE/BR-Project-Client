//! Revezamento da linha de visão (cliente anterior `createLosScheduler`): no máximo 8 traçados por quadro,
//! cada ser a cada 0,2 s; esconde após 5 bloqueios seguidos e só se a cena também o cobre.
use super::Jogo;
use crate::cenario::Cenario;
use crate::corpo::{Corpo, M, Vista, para_l2};
use crate::geodata::DESLOCAMENTO_Z;
use crate::visao as v;
use contratos::cena::Tipo;
use glam::{DVec3, Vec3};

/// Chão do ser na referência da geodata (L2). Parado vale o Z do servidor; andando, o
/// `server_z` é o destino, então vale a altura desenhada.
fn piso_l2(c: &Corpo) -> DVec3 {
    let [x, y, z] = para_l2(c.pos);
    let z = match c.server_z {
        Some(s) if !c.em_movimento() => (s / M).round() - DESLOCAMENTO_Z,
        _ => f64::from(z) + 32.0,
    };
    DVec3::new(f64::from(x), f64::from(y), z)
}

impl Jogo {
    pub(super) fn olhar(&mut self, cena: &dyn Cenario) {
        let Some((meu, minha_altura, minha_pos)) =
            self.meu_corpo().map(|c| (piso_l2(c), c.meia_altura, c.pos))
        else {
            return;
        };
        let meu_id = self.eu.id;
        let alcance_do_nome = if self.celular {
            v::DISTANCIA_NOME_CELULAR
        } else {
            v::DISTANCIA_NOME
        };
        for c in &mut self.seres.lista {
            let escondivel = Some(c.id) != self.alvo
                && match c.tipo {
                    Tipo::Jogador => true,
                    Tipo::Npc => c.atacavel == Some(true),
                    Tipo::Eu => false,
                };
            let p = piso_l2(c);
            let d = meu.distance(p);
            let alcance = if c.escondido {
                v::DISTANCIA_ESCONDER * v::FOLGA_VOLTAR
            } else {
                v::DISTANCIA_ESCONDER
            };
            // Perseguindo, atacando ou vindo para mim: nunca some.
            let engajado = c.perseguindo == meu_id
                || c.engajado_ate > self.agora
                || c.destino.is_some_and(|t| {
                    (t.x - minha_pos.x).hypot(t.z - minha_pos.z) <= v::DESTINO_PERSEGUICAO * M
                });
            // Longe, até o nome de quem nunca some (morador) segue a regra.
            let so_nome = d > alcance;
            let entra = if so_nome {
                d <= alcance_do_nome && c.tipo != Tipo::Eu && Some(c.id) != self.alvo
            } else {
                escondivel
            };
            let candidato = entra && d >= v::NUNCA_ESCONDER && !engajado;
            if !candidato {
                c.vista = Vista::default();
                if std::mem::take(&mut c.escondido) {
                    c.reapareceu_em = self.agora;
                    self.sumicos.mostrou(c.id, self.agora);
                }
            } else if !c.vista.candidato || c.vista.so_nome != so_nome {
                // Cruzou o alcance: a contagem recomeça.
                c.vista = Vista {
                    candidato,
                    so_nome,
                    ..Vista::default()
                };
                c.escondido &= !so_nome;
            }
        }
        let n = self.seres.lista.len();
        let camera_olho = v::olho(meu, minha_altura);
        let inicio = self.cursor_visao % n.max(1);
        let (mut testes, mut cenas, mut nomes) = (0, 0, 0);
        for k in 0..n {
            if testes >= v::TESTES_POR_QUADRO {
                break;
            }
            let i = (inicio + k) % n;
            let c = &self.seres.lista[i];
            let intervalo = if c.vista.so_nome {
                v::INTERVALO_NOME_S
            } else {
                v::INTERVALO_S
            };
            if !c.vista.candidato
                || (c.vista.so_nome && nomes >= v::NOMES_POR_QUADRO)
                || c.vista.ultimo.is_some_and(|t| self.agora - t < intervalo)
            {
                continue;
            }
            testes += 1;
            self.cursor_visao = i + 1;
            if c.vista.so_nome {
                nomes += 1;
                let olho = self.camera.camera().olho;
                let cabeca = (c.visto() + DVec3::Y * (c.meia_altura * 2.0 * M)).as_vec3();
                let ate = cabeca - olho;
                let tapado = ate
                    .try_normalize()
                    .is_some_and(|d| cena.tracar(olho, d, ate.length()).is_some());
                let c = &mut self.seres.lista[i];
                c.vista.ultimo = Some(self.agora);
                c.vista.nome_escondido = tapado;
                continue;
            }
            let livre = v::linha_livre(&self.chao, camera_olho, v::olho(piso_l2(c), c.meia_altura));
            let mut vista = c.vista;
            vista.ultimo = Some(self.agora);
            let mut escondido = c.escondido;
            if livre {
                vista.bloqueios = 0;
                escondido = false;
            } else {
                vista.bloqueios = vista.bloqueios.saturating_add(1);
                let recente = vista
                    .ultima_cena
                    .is_some_and(|t| self.agora - t < v::INTERVALO_CENA_S);
                if vista.bloqueios >= v::ESCONDER_APOS && !recente {
                    if cenas >= v::CENAS_POR_QUADRO {
                        vista.ultimo = None;
                    } else {
                        cenas += 1;
                        vista.ultima_cena = Some(self.agora);
                        let olho =
                            (minha_pos + DVec3::Y * ((minha_altura + v::OLHO_EXTRA) * M)).as_vec3();
                        let pontos: [Vec3; 3] = v::pontos_do_corpo(
                            olho,
                            c.visto().as_vec3(),
                            (c.meia_altura * 2.0 * M) as f32,
                            (c.raio * M) as f32,
                        );
                        escondido = cena.encoberto(olho, &pontos)
                            && (c.escondido || self.agora - c.reapareceu_em >= v::NAO_PISCAR_S);
                    }
                }
            }
            let c = &mut self.seres.lista[i];
            c.vista = vista;
            if std::mem::replace(&mut c.escondido, escondido) != escondido {
                let (id, d) = (c.id, c.pos.distance(minha_pos) / M);
                if escondido {
                    self.sumicos.escondeu(id, d, self.agora);
                } else {
                    c.reapareceu_em = self.agora;
                    self.sumicos.mostrou(id, self.agora);
                }
            }
        }
    }
}
