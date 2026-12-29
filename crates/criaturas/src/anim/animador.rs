//! Qual clipe toca, em que instante, e a mistura com o anterior (regras do cliente anterior).
//! Golpe, morte, sentar e conjurar saem de `tempo_gesto`, então pular quadros não muda o resultado.
use super::conjuracao::Horario;
use super::escolha::{ClipesDoNpc, Postura, clipe_do_ataque, clipe_na_postura};
use super::golpe::PlanoDeGolpe;
use super::pose::{Clipe, Trs};
use crate::tabelas::peao::TabelaDoPeao;
use contratos::cena::Gesto;

/// O que o animador precisa saber do ser.
pub struct Contexto<'a> {
    pub nomes: &'a [String],
    pub clipes: &'a [Clipe],
    /// `Some` para NPC; `None` para jogador.
    pub npc: Option<ClipesDoNpc>,
    pub modelo: &'a str,
    pub postura: Postura,
    pub tabela: Option<&'a TabelaDoPeao>,
    pub golpe: Option<PlanoDeGolpe>,
    /// Qual dos três golpes o sorteio deu.
    pub ataque: u8,
    pub horario: Option<&'a Horario>,
    /// Sequência da magia de um NPC, no lugar do clipe de ataque.
    pub sequencia: Option<usize>,
    /// Montado: o cavaleiro fica nesta pose, faça a montaria o que fizer.
    pub montado: Option<usize>,
    /// Gesto tocado uma vez (emote, pegar item): `(clipe, segundos)`.
    pub unico: Option<(usize, f32)>,
    pub nadando: bool,
    /// Velocidade de andar sobre a de correr, para o NPC sem clipe de andar.
    pub andar_sobre_correr: Option<f32>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Alvo {
    clipe: usize,
    /// Instante fixado pelo gesto; `None` é laço com relógio próprio.
    tempo: Option<f32>,
    periodo: Option<f32>,
    mistura: f32,
    ritmo: f32,
}

#[derive(Debug, Clone, Copy)]
struct Faixa {
    clipe: usize,
    tempo: f32,
    fixo: bool,
    periodo: Option<f32>,
    ritmo: f32,
}

#[derive(Debug, Default)]
pub struct Animador {
    atual: Option<Faixa>,
    anterior: Option<Faixa>,
    mistura_s: f32,
    decorrido_s: f32,
    gesto: Option<Gesto>,
    levantando: bool,
    /// Apareceu morto: fica no último quadro, sem cair de novo.
    nasceu_morto: bool,
}

impl Animador {
    /// Índice do clipe em curso.
    #[must_use]
    pub fn clipe(&self) -> Option<usize> {
        self.atual.map(|f| f.clipe)
    }

    #[must_use]
    pub fn tempo(&self) -> f32 {
        self.atual.map_or(0.0, |f| f.tempo)
    }

    /// Quem já estava deitado e morreu não cai outra vez.
    pub fn manter_no_chao(&mut self) {
        self.gesto = Some(Gesto::Morto);
        self.nasceu_morto = true;
    }

    /// Avança `dt` segundos e escolhe o clipe do gesto.
    pub fn avancar(
        &mut self,
        c: &Contexto<'_>,
        gesto: Gesto,
        tempo_gesto: f32,
        ritmo: f32,
        dt: f32,
    ) {
        let primeiro = self.gesto.is_none();
        if self.gesto != Some(gesto) {
            self.levantando = self.gesto == Some(Gesto::Sentado) && gesto != Gesto::Morto;
            self.nasceu_morto = primeiro && gesto == Gesto::Morto;
            self.gesto = Some(gesto);
        }
        let ritmo = if ritmo.is_finite() && ritmo > 0.0 {
            ritmo
        } else {
            1.0
        };
        let Some(alvo) = self.alvo(c, gesto, tempo_gesto, ritmo) else {
            return;
        };
        for faixa in [&mut self.atual, &mut self.anterior].into_iter().flatten() {
            if !faixa.fixo {
                faixa.tempo += dt * faixa.ritmo;
            }
        }
        self.decorrido_s += dt;
        // Num laço o tempo volta a zero sem ser um golpe novo.
        let recomecou = |f: &Faixa| {
            alvo.periodo.is_none()
                && f.clipe == alvo.clipe
                && alvo.tempo.is_some_and(|t| f.fixo && t + 0.05 < f.tempo)
        };
        let trocou = self
            .atual
            .as_ref()
            .is_none_or(|f| f.clipe != alvo.clipe || recomecou(f));
        if trocou {
            self.anterior = self.atual.take();
            self.mistura_s = if primeiro { 0.0 } else { alvo.mistura };
            self.decorrido_s = 0.0;
        }
        let tempo = alvo
            .tempo
            .unwrap_or_else(|| self.atual.map_or(0.0, |f| f.tempo));
        self.atual = Some(Faixa {
            clipe: alvo.clipe,
            tempo,
            fixo: alvo.tempo.is_some(),
            periodo: alvo.periodo,
            ritmo: alvo.ritmo,
        });
        if self.decorrido_s >= self.mistura_s {
            self.anterior = None;
        }
    }

    fn alvo(&self, c: &Contexto<'_>, gesto: Gesto, t: f32, ritmo: f32) -> Option<Alvo> {
        if let Some(clipe) = c.montado {
            return Some(Alvo {
                clipe,
                tempo: None,
                periodo: None,
                mistura: 0.1,
                ritmo: 1.0,
            });
        }
        let parado = matches!(
            gesto,
            Gesto::Parado | Gesto::ParadoEmCombate | Gesto::Sentado
        );
        if let Some((clipe, tempo)) = c.unico.filter(|_| parado) {
            return Some(Alvo {
                clipe,
                tempo: Some(tempo),
                periodo: None,
                mistura: 0.15,
                ritmo: 1.0,
            });
        }
        match c.npc {
            Some(npc) => self.alvo_npc(c, npc, gesto, t, ritmo),
            None => self.alvo_jogador(c, gesto, t, ritmo),
        }
    }

    fn alvo_npc(
        &self,
        c: &Contexto<'_>,
        npc: ClipesDoNpc,
        gesto: Gesto,
        t: f32,
        ritmo: f32,
    ) -> Option<Alvo> {
        let laco = |clipe: Option<usize>, ritmo, mistura| {
            Some(Alvo {
                clipe: clipe?,
                tempo: None,
                periodo: None,
                mistura,
                ritmo,
            })
        };
        let fixo = |clipe: usize, tempo, mistura| {
            Some(Alvo {
                clipe,
                tempo: Some(tempo),
                periodo: None,
                mistura,
                ritmo: 1.0,
            })
        };
        let dur = |i: usize| c.clipes.get(i).map_or(0.0, |c| c.duracao);
        match gesto {
            Gesto::Andando => {
                // Sem clipe de andar toca o de correr, no ritmo da corrida (`_moveAnimRate`).
                let razao = c.andar_sobre_correr.filter(|_| npc.andar == npc.correr);
                let ritmo = razao.map_or(ritmo, |r| (ritmo * r).clamp(0.1, 4.0));
                laco(npc.andar, ritmo, 0.2)
            }
            Gesto::Correndo => laco(npc.correr, ritmo, 0.2),
            Gesto::Morto => {
                let i = npc.morrer?;
                let tempo = if self.nasceu_morto {
                    dur(i)
                } else {
                    (t * ritmo).min(dur(i))
                };
                fixo(i, tempo, 0.15)
            }
            Gesto::Atacando | Gesto::Conjurando => {
                let i = c
                    .sequencia
                    .filter(|_| gesto == Gesto::Conjurando)
                    .or(npc.atacar)?;
                let (tempo, fim) = golpe_em(c.golpe, t, ritmo, dur(i));
                if t > fim {
                    laco(npc.guarda.or(npc.parado), 1.0, 0.2)
                } else {
                    fixo(i, tempo, 0.1)
                }
            }
            Gesto::ParadoEmCombate => laco(npc.guarda.or(npc.parado), 1.0, 0.2),
            Gesto::Parado | Gesto::Sentado => laco(npc.parado, 1.0, 0.2),
        }
    }

    fn alvo_jogador(&self, c: &Contexto<'_>, gesto: Gesto, t: f32, ritmo: f32) -> Option<Alvo> {
        let na_postura = |logico: &str| clipe_na_postura(c.nomes, logico, c.postura);
        let exato = |nome: &str| c.nomes.iter().position(|n| n == nome);
        let dur = |i: usize| c.clipes.get(i).map_or(0.0, |c| c.duracao);
        let laco = |clipe: Option<usize>, ritmo, mistura| {
            Some(Alvo {
                clipe: clipe?,
                tempo: None,
                periodo: None,
                mistura,
                ritmo,
            })
        };
        let fixo = |clipe: usize, tempo, mistura| {
            Some(Alvo {
                clipe,
                tempo: Some(tempo),
                periodo: None,
                mistura,
                ritmo: 1.0,
            })
        };
        let guarda = || {
            c.tabela
                .and_then(|tb| tb.clipe(c.modelo, "atkWait", c.postura))
                .and_then(exato)
        };
        let parado = |em_combate: bool, mistura| {
            let base = em_combate
                .then(guarda)
                .flatten()
                .or_else(|| na_postura("idle"));
            laco(base, 1.0, mistura)
        };
        let (sentar, levantar) = c
            .tabela
            .map_or((1.0, 1.0), |tb| tb.ritmos_de_sentar(c.modelo));
        if self.levantando && matches!(gesto, Gesto::Parado | Gesto::ParadoEmCombate) {
            let levanta = exato("standUp").filter(|&i| t * levantar < dur(i));
            if let Some(i) = levanta {
                return fixo(i, t * levantar, 0.1);
            }
        }
        // Sem o clipe (arquivo opcional), corre no fundo como antes.
        let nado = |n: &str| exato(n).filter(|_| c.nadando);
        match gesto {
            Gesto::Parado | Gesto::ParadoEmCombate if nado("swimWait").is_some() => {
                laco(nado("swimWait"), 1.0, 0.3)
            }
            Gesto::Andando | Gesto::Correndo if nado("swim").is_some() => {
                laco(nado("swim"), ritmo, 0.3)
            }
            Gesto::Parado => parado(false, 0.2),
            Gesto::ParadoEmCombate => parado(true, 0.2),
            Gesto::Andando => laco(na_postura("walk"), ritmo, 0.25),
            Gesto::Correndo => laco(na_postura("run"), ritmo, 0.25),
            Gesto::Atacando => {
                let i = clipe_do_ataque(c.nomes, c.ataque, c.postura)?;
                let (tempo, fim) = golpe_em(c.golpe, t, ritmo, dur(i));
                if t > fim {
                    parado(true, 0.2)
                } else {
                    fixo(i, tempo, 0.1)
                }
            }
            Gesto::Conjurando => {
                // Sem horário original o corpo não anima.
                let amostra = c.horario.and_then(|h| h.amostra(t));
                match amostra.and_then(|a| Some((exato(a.clipe)?, a))) {
                    Some((i, a)) => Some(Alvo {
                        clipe: i,
                        tempo: Some(a.tempo),
                        periodo: a.periodo,
                        mistura: c.horario.map_or(0.0, |h| h.transicao),
                        ritmo: 1.0,
                    }),
                    None => parado(false, 0.2),
                }
            }
            Gesto::Sentado => match exato("sitDown").filter(|&i| t * sentar < dur(i)) {
                Some(i) => fixo(i, t * sentar, 0.1),
                None => laco(exato("sit"), 1.0, 0.25),
            },
            Gesto::Morto => {
                let i = exato("die")?;
                let tempo = if self.nasceu_morto {
                    dur(i)
                } else {
                    t.min(dur(i))
                };
                fixo(i, tempo, 0.15)
            }
        }
    }

    /// Escreve a pose em `locais` (parte do repouso); `aux` guarda o clipe que sai.
    pub fn pose(
        &self,
        clipes: &[Clipe],
        repouso: &[Trs],
        locais: &mut Vec<Trs>,
        aux: &mut Vec<Trs>,
    ) {
        locais.clear();
        locais.extend_from_slice(repouso);
        let amostrar = |f: &Faixa, destino: &mut [Trs]| {
            let Some(clipe) = clipes.get(f.clipe) else {
                return;
            };
            let periodo = f.periodo.unwrap_or(clipe.duracao);
            let t = if f.fixo || periodo <= 0.0 {
                f.tempo
            } else {
                f.tempo.rem_euclid(periodo)
            };
            clipe.amostrar(t, destino);
        };
        let Some(atual) = &self.atual else {
            return;
        };
        amostrar(atual, locais);
        if let Some(anterior) = &self.anterior {
            aux.clear();
            aux.extend_from_slice(repouso);
            amostrar(anterior, aux);
            let peso = (self.decorrido_s / self.mistura_s.max(1e-4)).clamp(0.0, 1.0);
            for (novo, velho) in locais.iter_mut().zip(aux.iter()) {
                *novo = velho.misturar(novo, peso);
            }
        }
    }
}

/// `(instante do clipe, fim do golpe em segundos)`.
fn golpe_em(plano: Option<PlanoDeGolpe>, t: f32, ritmo: f32, duracao: f32) -> (f32, f32) {
    match plano {
        Some(p) => (p.tempo_do_clipe(t).min(duracao), p.fim_ms / 1000.0),
        None => ((t * ritmo).min(duracao), duracao / ritmo),
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    fn nomes() -> Vec<String> {
        [
            "idle",
            "walk",
            "run",
            "attack",
            "die",
            "sit",
            "sitDown",
            "standUp",
            "atk01_1hs",
        ]
        .map(str::to_owned)
        .to_vec()
    }

    fn clipes() -> Vec<Clipe> {
        vec![
            Clipe {
                duracao: 1.0,
                trilhas: Vec::new()
            };
            9
        ]
    }

    fn contexto<'a>(n: &'a [String], c: &'a [Clipe], postura: Postura) -> Contexto<'a> {
        Contexto {
            nomes: n,
            clipes: c,
            npc: None,
            modelo: "m",
            postura,
            tabela: None,
            golpe: None,
            ataque: 0,
            horario: None,
            sequencia: None,
            montado: None,
            unico: None,
            andar_sobre_correr: None,
            nadando: false,
        }
    }

    #[test]
    fn sentar_levantar_e_golpe() {
        let (n, c) = (nomes(), clipes());
        let cx = contexto(&n, &c, Postura::UmaMao);
        let mut a = Animador::default();
        let mut ir = |g, t| {
            a.avancar(&cx, g, t, 1.0, 0.1);
            n[a.clipe().unwrap_or(0)].clone()
        };
        assert_eq!(ir(Gesto::Sentado, 0.0), "sitDown");
        assert_eq!(ir(Gesto::Sentado, 1.2), "sit");
        assert_eq!(ir(Gesto::Parado, 0.0), "standUp");
        assert_eq!(ir(Gesto::Parado, 1.1), "idle");
        assert_eq!(ir(Gesto::Atacando, 0.0), "atk01_1hs");
        assert_eq!(ir(Gesto::Atacando, 1.5), "idle");
    }

    #[test]
    fn morto_ao_nascer_fica_no_fim_e_morte_vista_cai() {
        let (n, c) = (nomes(), clipes());
        let cx = contexto(&n, &c, Postura::Mao);
        let mut a = Animador::default();
        a.avancar(&cx, Gesto::Morto, 0.0, 1.0, 0.0);
        assert_eq!(a.tempo(), 1.0);
        let mut b = Animador::default();
        b.avancar(&cx, Gesto::Parado, 0.0, 1.0, 0.0);
        b.avancar(&cx, Gesto::Morto, 0.25, 1.0, 0.0);
        assert_eq!(b.tempo(), 0.25);
    }

    #[test]
    fn volta_do_laco_de_conjuracao_nao_mistura_de_novo() {
        use crate::anim::conjuracao::FasePlanejada;
        let n: Vec<String> = ["idle", "castMid"].map(String::from).to_vec();
        let c = clipes();
        let h = Horario {
            fases: vec![FasePlanejada {
                clipe: "castMid".into(),
                quadros: 30,
                taxa: 30.0,
                em_laco: true,
                fim_s: 5.0,
            }],
            ritmo: 1.0,
            transicao: 0.2,
        };
        let cx = Contexto {
            horario: Some(&h),
            ..contexto(&n, &c, Postura::Mao)
        };
        let mut a = Animador::default();
        a.avancar(&cx, Gesto::Parado, 0.0, 1.0, 0.0);
        let mut misturas = 0;
        for k in 0..240 {
            a.avancar(&cx, Gesto::Conjurando, k as f32 / 60.0, 1.0, 1.0 / 60.0);
            misturas += u32::from(a.anterior.is_some() && a.decorrido_s == 0.0);
        }
        assert_eq!(misturas, 1);
    }

    #[test]
    fn quem_so_tem_clipe_de_correr_anda_mais_devagar_nele() {
        let (n, c) = (nomes(), clipes());
        let npc = ClipesDoNpc {
            andar: Some(2),
            correr: Some(2),
            ..ClipesDoNpc::default()
        };
        let cx = Contexto {
            npc: Some(npc),
            andar_sobre_correr: Some(0.5),
            ..contexto(&n, &c, Postura::Mao)
        };
        let mut a = Animador::default();
        a.avancar(&cx, Gesto::Andando, 0.0, 1.4, 0.0);
        a.avancar(&cx, Gesto::Andando, 0.1, 1.4, 0.5);
        assert!((a.tempo() - 0.35).abs() < 1e-5);
    }

    #[test]
    fn laco_anda_no_ritmo() {
        let (n, c) = (nomes(), clipes());
        let cx = contexto(&n, &c, Postura::Mao);
        let mut a = Animador::default();
        a.avancar(&cx, Gesto::Correndo, 0.0, 2.0, 0.1);
        a.avancar(&cx, Gesto::Correndo, 0.1, 2.0, 0.1);
        assert!((a.tempo() - 0.2).abs() < 1e-6);
    }
}
