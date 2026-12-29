//! Um quadro: entrada, corpos, chão, avisos ao servidor, câmera, visão e a lista para desenhar.
use super::Jogo;
use crate::camera::fazenda::Quadro;
use crate::cenario::Cenario;
use crate::corpo::{M, Piso, SNAP_M};
use crate::toque::projetar;
use contratos::cena::{Anormal, Ser, Tipo};
use glam::DVec3;

const SUBPASSO_S: f64 = 0.1;
/// Quadro muito atrasado (aba escondida): no máximo isto de viagem.
const ATRASO_MAXIMO_S: f64 = 10.0;
/// A volta da aba escondida anda em passos maiores: cada passo consulta a altura de cada ser.
const SUBPASSOS_MAXIMOS: f64 = 20.0;

impl Jogo {
    /// `agora` em segundos, o mesmo relógio de `receber` e `entrada`.
    pub fn passo(&mut self, dt_quadro: f32, agora: f64, cena: &dyn Cenario) {
        self.agora = agora;
        let total = f64::from(dt_quadro).clamp(0.0, ATRASO_MAXIMO_S);
        let dt = total.min(SUBPASSO_S);
        let direcao = self.direcao(dt);
        let direcao = self.passear(direcao, dt);
        self.conduzir(direcao, cena);

        let subpasso = SUBPASSO_S.max(total / SUBPASSOS_MAXIMOS);
        let mut resta = total;
        while resta > 1e-9 {
            let h = resta.min(subpasso);
            resta -= h;
            self.mover(h, agora - resta, cena);
        }
        self.passo_dos_barcos(total);
        self.passo_dos_estados(agora);
        self.passo_da_prova(agora);
        self.assentar(cena);
        self.passo_dos_tronos();
        self.desviar(total, cena);
        self.informar();
        self.tremor.passo(dt);
        self.filmar(dt, cena);
        self.conferir_a_borda();
        self.olhar(cena);
        self.montar_desenho(agora);
        self.portas.passo(f64::from(dt_quadro).max(0.0));
    }

    fn mover(&mut self, dt: f64, agora: f64, cena: &dyn Cenario) {
        let piso = Piso {
            chao: &self.chao,
            cena,
        };
        for i in 0..self.seres.lista.len() {
            let c = &self.seres.lista[i];
            let peao = c
                .perseguindo
                .or(c.encarando)
                .and_then(|id| self.seres.ver(id))
                .map(|p| (p.pos, p.morto));
            // Monstro no golpe ou na magia segue o alvo como os dois aparecem na tela.
            let olhar = (c.tipo == Tipo::Npc && c.acao.is_some() && !c.em_movimento())
                .then(|| self.seres.ver(c.encarando?))
                .flatten()
                .filter(|p| !p.morto)
                .map(|p| p.visto() - c.visto())
                .filter(|d| d.x != 0.0 || d.z != 0.0)
                .map(|d| d.x.atan2(d.z));
            // Sem consciência ou de pedra ninguém se vira.
            let preso = c.tipo == Tipo::Npc && {
                let a = self.estado(c.id).anormal;
                a.congelado() || a.tem(Anormal::ATORDOADO | Anormal::DORMINDO)
            };
            let c = &mut self.seres.lista[i];
            // Só o tempo desde a própria ordem conta.
            let proprio = dt.min(agora - c.ordem_em);
            if proprio > 0.0 {
                c.giro_desejado = olhar.or(c.giro_desejado);
                let giro = c.giro;
                c.passo(proprio, agora, peao, &piso);
                if preso {
                    c.giro = giro;
                    c.giro_desejado = None;
                }
            }
        }
    }

    /// Quem está parado fica no chão desenhado; só se olha de novo quando algo muda.
    fn assentar(&mut self, cena: &dyn Cenario) {
        let piso = Piso {
            chao: &self.chao,
            cena,
        };
        let revisao = cena.revisao();
        let meu_assentar = std::mem::take(&mut self.eu.assentar);
        for c in &mut self.seres.lista {
            let fora = c.voando || c.embarcado || c.voo.is_some() || c.antes_da_cadeira.is_some();
            if c.morto || c.em_movimento() || fora {
                continue;
            }
            if c.tipo == Tipo::Eu && !meu_assentar {
                continue;
            }
            if c.chao_visto == Some((c.pos.x, c.pos.z, revisao)) {
                continue;
            }
            // O meu, parado onde o servidor me pôs, escolhe o andar pelo z dele: a altura em que
            // estou pode ter vindo de um mapa ainda pela metade.
            let meu_z = c
                .afirmado
                .filter(|a| (a.x - c.pos.x).hypot(a.z - c.pos.z) < SNAP_M);
            let altura = match c.server_z.or(meu_z.map(|a| a.y)) {
                Some(dica) => piso.altura(c.pos.x, c.pos.z, dica),
                None => c.chao_em(&piso, c.pos.x, c.pos.z),
            };
            if let Some(y) = altura {
                c.pos.y = y;
                c.chao_visto = Some((c.pos.x, c.pos.z, revisao));
            }
        }
    }

    fn filmar(&mut self, dt: f64, cena: &dyn Cenario) {
        let Some((pos, meia_altura, morto, goal)) = self.meu_corpo().map(|c| {
            let alvo = c
                .perseguindo
                .and_then(|id| self.seres.ver(id))
                .map(|p| p.pos)
                .or(c.destino);
            let pes = c.pos + DVec3::Y * c.boia;
            (pes, c.meia_altura, c.morto, alvo)
        }) else {
            return;
        };
        self.camera.definir_altura(meia_altura);
        let ligado = self.autofarm() && !morto;
        let chao = |p: DVec3| (p.x, p.z);
        // Sem destino, vira para o alvo só se ele está fora do quadro.
        let inimigo = self
            .alvo
            .filter(|_| ligado && goal.is_none())
            .and_then(|id| self.seres.ver(id))
            .filter(|p| !p.morto)
            .filter(|p| {
                let tela = self.controles.tela;
                projetar(&self.camera.camera(), tela, p.pos.as_vec3())
                    .is_none_or(|q| q.x < 0.0 || q.y < 0.0 || q.x > tela.x || q.y > tela.y)
            })
            .map(|p| chao(p.pos));
        let vira = self.fazenda.passo(&Quadro {
            dt,
            giro: self.camera.giro(),
            tocando: self.camera.girou_na_mao || self.controles.gesticulando(),
            ligado,
            de: chao(pos),
            destino: goal.map(chao),
            inimigo,
        });
        if vira != 0.0 {
            self.camera.girar(vira);
        }
        let foco = self.foco(pos, cena);
        self.camera.atualizar(foco.as_vec3(), cena);
        self.forcar_camera();
    }

    fn montar_desenho(&mut self, agora: f64) {
        self.desenho.clear();
        self.desenho.extend(self.seres.lista.iter().map(|c| Ser {
            id: c.id,
            tipo: c.tipo,
            pes: c.visto().as_vec3(),
            giro: c.giro_visto() as f32,
            gesto: c.gesto,
            tempo_gesto: (agora - c.gesto_desde).max(0.0) as f32,
            ritmo: c.ritmo as f32,
            escondido: c.escondido || (c.tipo == Tipo::Eu && self.cameras.corpo_oculto()),
        }));
    }

    /// Altura da cabeça acima dos pés, em metros (nomes, números de dano).
    pub fn altura_da_cabeca(&self, id: i32) -> Option<f32> {
        self.seres
            .ver(id)
            .map(|c| (c.meia_altura * 2.0 * M * 1.1) as f32)
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    use std::cell::Cell;

    #[derive(Default)]
    struct Conta(Cell<usize>);

    impl Cenario for Conta {
        fn altura_desenhada(&self, _: f64, _: f64, _: f64) -> Option<f64> {
            self.0.set(self.0.get() + 1);
            Some(0.0)
        }
    }

    /// Dez segundos de atraso não viram cem consultas de altura por ser num quadro só.
    #[test]
    fn a_volta_da_aba_escondida_nao_vira_rajada_de_consultas() {
        let mut j = Jogo::novo();
        for t in [
            r#"{"op":"addNpc","id":2,"npcId":1,"x":0,"y":0,"z":0,"runSpeed":120}"#,
            r#"{"op":"move","id":2,"x":0,"y":0,"z":0,"tx":3000,"ty":0,"tz":0}"#,
        ] {
            j.receber_recebida(&rede::interpretar(t), 0.0);
        }
        let cena = Conta::default();
        j.passo(10.0, 10.0, &cena);
        assert!(cena.0.get() <= 30, "{} consultas", cena.0.get());
        let x = j.corpo(2).map(|c| c.pos.x);
        assert!(x.is_some_and(|x| x > 5.0), "andou só até {x:?}");
    }
}
