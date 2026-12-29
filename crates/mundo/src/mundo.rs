//! O mundo: guarda os mapas, envia aos poucos e responde perguntas sobre o que está desenhado.
use crate::agua::{AguaNaPlaca, DesenhoDaAgua};
use crate::ambiente::chuva::Chuva;
use crate::ambiente::lampadas::Lampiao;
use crate::ambiente::neblina::Modo;
use crate::ambiente::rampas::Ambientes;
use crate::ceu::CeuNaPlaca;
use crate::chao::{
    ChaoEmEnvio, ChaoNaPlaca, ChaoPreparado, DesenhoDoChao, preparar, preparar_vizinho,
};
use crate::chuva::Pingos;
use crate::clima::Clima;
use crate::consultas::Grade;
use crate::corte::Caixa;
use crate::entrada::{
    Agua, Anel, Ceu, Chao, Grama, Lampada, LuzDoMapa, LuzGravada, Objetos, Predios, Terreno,
    Texturas,
};
use crate::globais::Comum;
use crate::grama::{DesenhoDaGrama, GramaNaPlaca, gera};
use crate::halos::Halos;
use crate::luz::{LuzDaCena, LuzesLocais};
use crate::objetos::preparo::{Classe, ParteDoModelo};
use crate::objetos::{Carga, DesenhoDeObjetos};
use crate::postes::Postes;
use crate::predios::{DesenhoDePredios, PrediosNaPlaca};
use crate::quadro_de_luzes::LuzesDoQuadro;
use crate::raios::{Copa, Raios};
use crate::sombra::DesenhoDaSombra;
use crate::tempo::Tempo;
use crate::tracar::Malha;
use crate::vagalumes::Vagalumes;
use glam::{Mat4, Vec3};
use placa::Placa;
use std::collections::{BTreeMap, VecDeque};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Nivel {
    /// Como o cliente anterior no celular: sem passada final, grama rala, neblina fecha a 200 m.
    Celular,
    /// Como o cliente anterior no computador: brilho, grama inteira, vizinhos, neblina a 480 m.
    Computador,
}

/// O nível gráfico (`ponte/src/nivel.js`). O jogo de sempre é o Médio no celular e o Avançado no
/// computador: [`Nivel::de_sempre`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Detalhe {
    /// Moto g34 e parecidos.
    Lite,
    Medio,
    Avancado,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Contadores {
    pub desenhos: u32,
    pub triangulos: u64,
    pub bytes_textura: usize,
    pub bytes_geometria: usize,
    pub tufos_de_grama: usize,
}

pub(crate) struct ObjetosDoMapa {
    pub carga: Carga,
    /// Triângulos de cada modelo, para o raio.
    pub malhas: Vec<Vec<Malha>>,
    /// (caixa no mundo, modelo, matriz).
    pub colocacoes: Vec<(Caixa, usize, Mat4)>,
    /// Que colocações o raio precisa testar.
    pub grade: Grade,
    /// Copas grandes, de onde saem os raios de sol.
    pub copas: Vec<Copa>,
}

#[derive(Default)]
pub(crate) struct Mapa {
    pub terreno: Option<Terreno>,
    pub chao: Option<ChaoNaPlaca>,
    pub predios: Option<PrediosNaPlaca>,
    pub malha_dos_predios: Vec<Malha>,
    pub grade_dos_predios: Grade,
    /// Uma entrada por leva recebida (perto primeiro, depois o resto).
    pub objetos: Vec<ObjetosDoMapa>,
    pub agua: Option<AguaNaPlaca>,
    pub grama: Option<GramaNaPlaca>,
    pub lampioes: Vec<Lampiao>,
    pub postes: Postes,
    pub fogos: Vec<Vec3>,
    /// Chamas fora das masmorras (`lampadas::chamas`).
    pub chamas: Vec<Vec3>,
}

enum Tarefa {
    Chao(Box<ChaoPreparado>),
    EnvioDoChao(Box<ChaoEmEnvio>, Option<Box<Terreno>>),
    Predios(Box<Predios>),
    Grama(Box<Grama>),
}

/// O que a medida `?perf=1` tira do desenho; tudo falso no jogo.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Ocultar {
    pub objetos: bool,
    pub chao: bool,
    pub ceu: bool,
    pub luzes: bool,
    pub agua: bool,
    /// `Some`: só este mapa (o do centro).
    pub vizinhos_de: Option<String>,
}

pub struct Mundo {
    pub ocultar: Ocultar,
    pub(crate) nivel: Nivel,
    /// Muda com o jogo aberto.
    pub detalhe: Detalhe,
    pub(crate) comum: Comum,
    pub(crate) mapas: BTreeMap<String, Mapa>,
    fila: VecDeque<(String, Tarefa)>,
    /// Bytes que podem subir à placa por quadro.
    pub orcamento: usize,
    pub(crate) desenho_do_chao: DesenhoDoChao,
    pub(crate) desenho_de_objetos: DesenhoDeObjetos,
    pub(crate) desenho_de_predios: DesenhoDePredios,
    pub(crate) desenho_da_sombra: DesenhoDaSombra,
    pub(crate) desenho_da_agua: DesenhoDaAgua,
    desenho_da_grama: DesenhoDaGrama,
    pub(crate) ambientes: Option<Ambientes>,
    pub(crate) ceu: Option<CeuNaPlaca>,
    pub(crate) raios: Raios,
    pub(crate) halos: Halos,
    pub(crate) vagalumes: Vagalumes,
    pub(crate) com_halos: bool,
    pub(crate) hora: f32,
    pub(crate) chuva: Chuva,
    pub(crate) pingos: Pingos,
    pub(crate) clima: Clima,
    /// Para onde a neblina e as nuvens já andaram (mudam aos poucos).
    pub(crate) modo_atual: Option<Modo>,
    pub(crate) cobertura_atual: Option<f32>,
    pub(crate) chuva_atual: f32,
    pub(crate) tempo: Tempo,
    pub(crate) vermelho_atual: f32,
    pub(crate) cidade: bool,
    pub(crate) masmorra: bool,
    pub(crate) luz_do_mapa: LuzDoMapa,
    pub(crate) cidade_atual: f32,
    pub(crate) foco: Option<Vec3>,
    pub(crate) tempo_anterior: Option<f32>,
    pub(crate) relogio_do_cenario: Option<f32>,
    pub(crate) amostras: bool,
    pub(crate) dia_de_jogo: f64,
    pub(crate) luz: LuzDaCena,
    pub(crate) luzes: LuzesDoQuadro,
    pub(crate) locais: LuzesLocais,
}

fn copas(objetos: &Objetos, modelos: &[Vec<ParteDoModelo>]) -> Vec<Copa> {
    let caixa = |partes: &[ParteDoModelo], so_folhas: bool| {
        let mut c = Caixa::VAZIA;
        let vale = |p: &&ParteDoModelo| !so_folhas || p.classe == Classe::Folhagem;
        for p in partes.iter().filter(vale).flat_map(|p| &p.posicoes) {
            c.crescer(*p);
        }
        c
    };
    let mut copas = Vec::new();
    for (lote, partes) in objetos.lotes.iter().zip(modelos) {
        if !partes.iter().any(|p| p.classe == Classe::Folhagem) {
            continue;
        }
        let (folhas, tudo) = (caixa(partes, true), caixa(partes, false));
        copas.extend(lote.instancias.iter().filter_map(|i| {
            let m = Mat4::from_scale_rotation_translation(i.escala, i.giro, i.posicao);
            Copa::nova(&folhas.levada(&m), &tudo.levada(&m))
        }));
    }
    copas
}

impl Mundo {
    #[must_use]
    pub fn novo(placa: &Placa, nivel: Nivel) -> Self {
        Self {
            nivel,
            detalhe: nivel.de_sempre(),
            comum: Comum::novo(&placa.device, &placa.queue),
            mapas: BTreeMap::new(),
            fila: VecDeque::new(),
            orcamento: match nivel {
                Nivel::Celular => 1 << 20,
                Nivel::Computador => 4 << 20,
            },
            desenho_do_chao: DesenhoDoChao::default(),
            desenho_de_objetos: DesenhoDeObjetos::default(),
            desenho_de_predios: DesenhoDePredios::default(),
            desenho_da_sombra: DesenhoDaSombra::default(),
            desenho_da_agua: DesenhoDaAgua::default(),
            desenho_da_grama: DesenhoDaGrama::default(),
            ambientes: None,
            ceu: None,
            raios: Raios::default(),
            halos: Halos::default(),
            vagalumes: Vagalumes::default(),
            com_halos: false,
            hora: 12.0,
            chuva: Chuva::default(),
            pingos: Pingos::default(),
            clima: Clima::default(),
            modo_atual: None,
            cobertura_atual: None,
            chuva_atual: 0.0,
            tempo: Tempo::default(),
            vermelho_atual: 0.0,
            cidade: false,
            masmorra: false,
            luz_do_mapa: LuzDoMapa::default(),
            dia_de_jogo: 0.0,
            cidade_atual: 0.0,
            foco: None,
            tempo_anterior: None,
            relogio_do_cenario: None,
            amostras: false,
            luz: LuzDaCena::default(),
            luzes: LuzesDoQuadro::default(),
            locais: LuzesLocais::default(),
            ocultar: Ocultar::default(),
        }
    }

    /// Luz e neblina do último quadro, para quem desenha criaturas e efeitos.
    #[must_use]
    pub fn luz(&self) -> LuzDaCena {
        self.luz
    }

    /// Luzes pontuais e ambiente do último quadro, para quem desenha os seres.
    #[must_use]
    pub fn luzes_locais(&self) -> LuzesLocais {
        self.locais
    }

    /// `timeenv.json`.
    pub fn ambiente(&mut self, json: &[u8]) -> Result<(), serde_json::Error> {
        self.ambientes = Some(Ambientes::ler(json)?);
        Ok(())
    }

    pub fn ceu(&mut self, placa: &Placa, imagens: &Ceu) {
        self.ceu = Some(CeuNaPlaca::novo(placa, &self.comum.layout, imagens));
    }

    /// Os quadros da cachoeira do original, que o cliente anterior não tem (`ferramentas/quadros_da_cachoeira.py`).
    pub fn cachoeira(&mut self, placa: &Placa, folha: &crate::entrada::Imagem) {
        self.desenho_de_objetos.cachoeira(placa, folha);
    }

    /// Os quadros da água do original (`ferramentas/quadros_da_agua.py`), só o brilho.
    pub fn agua_animada(&mut self, placa: &Placa, folha: &crate::entrada::Imagem) {
        self.desenho_da_agua
            .animar(placa, &self.comum.layout, folha);
    }

    pub fn hora(&mut self, hora: f32) {
        self.hora = hora.rem_euclid(24.0);
    }

    /// Cidade (zona de paz): neblina quase some.
    pub fn cidade(&mut self, dentro: bool) {
        self.cidade = dentro;
    }

    /// `light.json` do mapa em que o jogador está: luz ambiente, cor da neblina (entra na do
    /// horizonte) e, na masmorra, o alcance dela.
    pub fn luz_do_mapa(&mut self, luz: LuzDoMapa) {
        self.luz_do_mapa = luz;
    }

    /// Dias de jogo desde 1970 (um dia de jogo = 4 h reais), para a fase da lua:
    /// `Date.now() / 14_400_000`.
    pub fn dia_de_jogo(&mut self, dias: f64) {
        self.dia_de_jogo = dias;
    }

    /// Interior (`scene.json` `interior`): sem céu nem sol, neblina curta, tocha no jogador e
    /// braseiros. Quem usa não envia chão, grama nem água desse mapa.
    pub fn masmorra(&mut self, dentro: bool) {
        if self.mapas.is_empty() {
            self.chuva.chegar();
        }
        self.masmorra = dentro;
    }

    /// Luzes dos braseiros (`ambiente::lampadas::fogos`).
    pub fn adicionar_fogos(&mut self, mapa: &str, fogos: &[Vec3]) {
        self.mapas.entry(mapa.into()).or_default().fogos = fogos.to_vec();
    }

    /// Variantes de luz gravada (mapa, hora / 3) que a hora atual usa e ainda não chegaram:
    /// pedir a `arquivos` e entregar em [`Self::luz_gravada`].
    #[must_use]
    pub fn luz_faltando(&self) -> Vec<(String, u8)> {
        let (atual, proxima, _) = crate::ambiente::rampas::luz_gravada(self.hora);
        let mut falta = Vec::new();
        for (nome, m) in &self.mapas {
            let Some(p) = &m.predios else { continue };
            for v in [atual, proxima] {
                if p.variantes() & (1 << v) == 0 && !falta.iter().any(|(n, x)| n == nome && *x == v)
                {
                    falta.push((nome.clone(), v));
                }
            }
        }
        falta
    }

    /// Pés do jogador: a base da neblina, o sumiço da grama e a ordem de carga partem daqui.
    pub fn foco(&mut self, pes: Vec3) {
        self.foco = Some(pes);
    }

    /// Fixa os segundos do vento e da correnteza (fotos repetíveis); `None` segue `Camera::tempo`.
    pub fn relogio_do_cenario(&mut self, segundos: Option<f32>) {
        self.relogio_do_cenario = segundos;
    }

    /// O chão passa a mostrar quantas leituras de textura cada ponto faz (medição).
    pub fn mostrar_amostras(&mut self, ligado: bool) {
        self.amostras = ligado;
    }

    /// Faz o preparo pesado aqui mesmo; no jogo, prepare no segundo Worker
    /// ([`crate::chao::preparar`]) e use [`Self::adicionar_chao_preparado`].
    pub fn adicionar_chao(&mut self, mapa: &str, chao: Chao) {
        self.adicionar_chao_preparado(mapa, preparar(chao));
    }

    /// Vizinho visto de longe.
    pub fn adicionar_vizinho(&mut self, mapa: &str, anel: Anel) {
        self.adicionar_chao_preparado(mapa, preparar_vizinho(&anel));
    }

    pub fn adicionar_chao_preparado(&mut self, mapa: &str, chao: ChaoPreparado) {
        self.fila
            .push_back((mapa.into(), Tarefa::Chao(Box::new(chao))));
    }

    /// Como o chão esconde a repetição; pode mudar a qualquer hora.
    pub fn piso(&mut self, piso: crate::chao::Piso) {
        self.desenho_do_chao.piso = piso;
    }

    /// Peso da luz gravada dos prédios; chame antes de enviar o primeiro mapa.
    pub fn clarear_predios(&mut self, clarear: crate::predios::Clareamento) {
        self.desenho_de_predios.clarear = clarear;
    }

    pub fn adicionar_predios(&mut self, mapa: &str, predios: Predios) {
        self.fila
            .push_back((mapa.into(), Tarefa::Predios(Box::new(predios))));
    }

    /// Precisa vir depois do chão do mesmo mapa.
    pub fn adicionar_grama(&mut self, mapa: &str, grama: Grama) {
        self.fila
            .push_back((mapa.into(), Tarefa::Grama(Box::new(grama))));
    }

    /// Pode ser chamado em levas (perto primeiro, depois o resto): cada leva soma às anteriores.
    pub fn adicionar_objetos(&mut self, placa: &Placa, mapa: &str, objetos: &Objetos) {
        self.desenho_de_objetos.garantir(placa, &self.comum.layout);
        let carga = Carga::nova(
            placa,
            &mut self.desenho_de_objetos,
            objetos,
            self.foco.unwrap_or_default(),
        );
        let copas = copas(objetos, &carga.modelos);
        let postes = &mut self.mapas.entry(mapa.into()).or_default().postes;
        postes.somar(objetos);
        let malhas: Vec<Vec<Malha>> = carga
            .modelos
            .iter()
            .map(|partes| {
                partes
                    .iter()
                    .filter(|p| p.bloqueia)
                    .map(|p| {
                        Malha::nova(
                            p.indices
                                .as_chunks::<3>()
                                .0
                                .iter()
                                .map(|t| [0, 1, 2].map(|k| p.posicoes[t[k] as usize]))
                                .collect(),
                        )
                    })
                    .collect()
            })
            .collect();
        let colocacoes = carga
            .colocacoes
            .iter()
            .map(|&(modelo, m)| {
                let mut caixa = Caixa::VAZIA;
                for malha in &malhas[modelo] {
                    for canto in 0..8 {
                        let c = &malha.caixa;
                        caixa.crescer(m.transform_point3(Vec3::new(
                            if canto & 1 == 0 { c.min.x } else { c.max.x },
                            if canto & 2 == 0 { c.min.y } else { c.max.y },
                            if canto & 4 == 0 { c.min.z } else { c.max.z },
                        )));
                    }
                }
                (caixa, modelo, m)
            })
            .collect::<Vec<_>>();
        let grade = Grade::nova(colocacoes.iter().map(|c| c.0));
        let leva = ObjetosDoMapa {
            carga,
            malhas,
            colocacoes,
            grade,
            copas,
        };
        self.mapas
            .entry(mapa.into())
            .or_default()
            .objetos
            .push(leva);
    }

    pub fn adicionar_agua(
        &mut self,
        placa: &Placa,
        mapa: &str,
        aguas: &[Agua],
        texturas: &Texturas,
    ) {
        let agua = (!aguas.is_empty()).then(|| {
            AguaNaPlaca::nova(
                placa,
                &mut self.desenho_da_agua,
                &self.comum.layout,
                aguas,
                texturas,
            )
        });
        self.mapas.entry(mapa.into()).or_default().agua = agua;
    }

    /// Halo sobre cada lâmpada acesa, como o cliente anterior. Desligado: no original essas luzes não têm
    /// `bCorona` (o que brilha é o vidro do lampião), e dentro das casas o halo vira uma bola
    /// de névoa no ar.
    pub fn halos(&mut self, ligados: bool) {
        self.com_halos = ligados;
    }

    /// Fogos de um mapa ao ar livre, que tremulam na lista de luzes.
    pub fn adicionar_chamas(&mut self, mapa: &str, chamas: Vec<Vec3>) {
        self.mapas.entry(mapa.into()).or_default().chamas = chamas;
    }

    pub fn adicionar_lampadas(&mut self, mapa: &str, lampadas: &[Lampada]) {
        self.mapas.entry(mapa.into()).or_default().lampioes =
            lampadas.iter().map(Lampiao::de).collect();
    }

    /// Variante de luz gravada que chegou depois (a hora andou).
    pub fn luz_gravada(&mut self, placa: &Placa, mapa: &str, luz: &LuzGravada) {
        if let Some(p) = self.mapas.get_mut(mapa).and_then(|m| m.predios.as_mut()) {
            p.luz(placa, luz);
        }
    }

    pub fn remover(&mut self, mapa: &str) {
        self.mapas.remove(mapa);
        self.fila.retain(|(m, _)| m != mapa);
    }

    /// O mapa volta a ser só chão: prédios, objetos, água, grama e luzes saem.
    pub fn so_o_chao(&mut self, mapa: &str) {
        self.fila
            .retain(|(m, t)| m != mapa || matches!(t, Tarefa::Chao(_) | Tarefa::EnvioDoChao(..)));
        if let Some(m) = self.mapas.get_mut(mapa) {
            *m = Mapa {
                terreno: m.terreno.take(),
                chao: m.chao.take(),
                ..Mapa::default()
            };
        }
    }

    /// Falta subir alguma coisa?
    #[must_use]
    pub fn pendente(&self) -> bool {
        !self.fila.is_empty()
            || self
                .mapas
                .values()
                .flat_map(|m| &m.objetos)
                .any(|o| !o.carga.pendentes.is_empty())
    }

    /// Um envio; devolve os bytes, ou `None` se não há nada na fila.
    fn avancar(&mut self, placa: &Placa) -> Option<usize> {
        if let Some((nome, tarefa)) = self.fila.pop_front() {
            return Some(self.executar(placa, nome, tarefa));
        }
        self.mapas
            .values_mut()
            .flat_map(|m| &mut m.objetos)
            .find_map(|o| o.carga.avancar(placa))
    }

    pub(crate) fn enviar_do_quadro(&mut self, placa: &Placa) {
        let mut enviados = 0;
        while enviados < self.orcamento {
            let Some(n) = self.avancar(placa) else { break };
            enviados += n;
        }
    }

    /// Um passo da fila de envio; `false` se não havia nada.
    pub fn enviar_passo(&mut self, placa: &Placa) -> bool {
        self.avancar(placa).is_some()
    }

    pub fn enviar_tudo(&mut self, placa: &Placa) {
        while self.avancar(placa).is_some() {}
    }

    fn executar(&mut self, placa: &Placa, nome: String, tarefa: Tarefa) -> usize {
        let nome_do_mapa = nome.clone();
        let mapa = self.mapas.entry(nome).or_default();
        match tarefa {
            Tarefa::Chao(mut c) => {
                let terreno = c.terreno.take().map(Box::new);
                let envio = ChaoEmEnvio::novo(placa, &mut self.desenho_do_chao, *c);
                self.fila
                    .push_front((nome_do_mapa, Tarefa::EnvioDoChao(Box::new(envio), terreno)));
                0
            }
            Tarefa::EnvioDoChao(mut envio, terreno) => {
                let bytes = envio
                    .avancar(placa, &mut self.desenho_do_chao, &self.comum.layout)
                    .unwrap_or(0);
                if envio.acabou() {
                    mapa.chao = Some(envio.terminar());
                    mapa.terreno = terreno.map(|t| *t);
                } else {
                    self.fila
                        .push_front((nome_do_mapa, Tarefa::EnvioDoChao(envio, terreno)));
                }
                bytes
            }
            Tarefa::Predios(p) => {
                mapa.predios = PrediosNaPlaca::novo(
                    placa,
                    &mut self.desenho_de_predios,
                    &self.comum.layout,
                    &p,
                );
                let Some(n) = &mapa.predios else { return 0 };
                mapa.malha_dos_predios = n
                    .triangulos
                    .chunks(64)
                    .map(|c| Malha::nova(c.to_vec()))
                    .collect();
                mapa.grade_dos_predios =
                    Grade::nova(mapa.malha_dos_predios.iter().map(|m| m.caixa));
                n.bytes_textura + n.bytes_geometria
            }
            Tarefa::Grama(g) => {
                let (Some(t), Some(c)) = (&mapa.terreno, &mapa.chao) else {
                    log::warn!("grama antes do chão: ignorada");
                    return 0;
                };
                let perfil = match self.nivel {
                    Nivel::Celular => gera::CELULAR,
                    Nivel::Computador => gera::COMPUTADOR,
                };
                mapa.grama = GramaNaPlaca::nova(
                    placa,
                    &mut self.desenho_da_grama,
                    &self.comum.layout,
                    &g,
                    t,
                    &c.superficie,
                    perfil,
                );
                mapa.grama
                    .as_ref()
                    .map_or(0, |g| g.bytes_textura + g.bytes_geometria)
            }
        }
    }

    pub(crate) fn desenho_de_predios(&self) -> &DesenhoDePredios {
        &self.desenho_de_predios
    }
}
