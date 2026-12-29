//! Os seres do jogo, em CPU: quem aparece, que pose tem, onde estão os ossos e o que desenhar.
mod combate;
mod mancha;
mod posar;
mod regras;
mod vivo;

use crate::anim::animador::Animador;
use crate::anim::lod;
use crate::anim::pose::{IDENTIDADE, Osso, Trs, linhas};
use crate::arena::Arena;
use crate::corpo::{Acervo, Modo};
use crate::cubicos::Cubico;
use crate::entrada::{Aparencia, Rotulo};
use crate::objetos::{ALTURA_DO_NOME_DE_ITEM_M, Objeto};
use crate::tabelas::peao::{SomDoGesto, TabelaDoPeao};
use crate::visao::Visao;
use contratos::cena::{Estado, Gesto, Ser, Tipo};
use glam::{Affine3A, Mat4, Vec3};
use posar::distancia2_no_chao;
use regras::ALCANCE_DOS_NOMES_M;
pub use regras::{Conjuracao, NomesVisiveis, Regras};
use std::collections::{HashMap, VecDeque};
pub use vivo::{Montado, Vivo};

/// O que a placa lê por instância.
#[repr(C)]
#[derive(Debug, Clone, Copy, Default, PartialEq, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Instancia {
    pub linhas: Osso,
    /// Inverso do quadrado da escala, para as normais.
    pub inverso_da_escala2: [f32; 3],
    /// Primeiro osso no buffer compartilhado.
    pub ossos: u32,
    /// Multiplicador linear da cor e opacidade (`Visual`).
    pub tinta: [u8; 4],
    /// 1: sob o mouse (`actor-highlight.js`).
    pub destaque: u32,
}

impl Instancia {
    #[must_use]
    pub fn nova(matriz: &Affine3A, ossos: u32, tinta: [u8; 4]) -> Self {
        let m = matriz.matrix3;
        let inverso = |c: glam::Vec3A| c.length_squared().max(1e-12).recip();
        Self {
            linhas: linhas(matriz),
            inverso_da_escala2: [inverso(m.x_axis), inverso(m.y_axis), inverso(m.z_axis)],
            ossos,
            tinta,
            destaque: 0,
        }
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Sombra {
    pub centro: [f32; 3],
    pub tamanho: f32,
    /// Quanto o chão sobe por metro em x e em z.
    pub declive: [f32; 2],
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Capsula {
    pub id: i32,
    /// Centro do cilindro de colisão (metros da cena).
    pub centro: Vec3,
    pub raio: f32,
    pub meia_altura: f32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Contadores {
    pub seres: u32,
    /// Seres desenhados neste quadro.
    pub visiveis: u32,
    pub desenhos: u32,
    pub instancias: u32,
    pub poses: u32,
    /// Ossos calculados neste quadro.
    pub ossos: u32,
    /// Triângulos mandados à placa (corpos e objetos).
    pub triangulos: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum DonoDoNome {
    Ser(i32),
    Item(u64),
}

/// Nome a escrever neste quadro.
#[derive(Debug, Clone, Copy)]
pub struct NomeVisivel {
    pub de: DonoDoNome,
    pub ancora: Vec3,
    /// Quem tem mais é escrito depois, por cima: 2 o meu, 1 o do alvo.
    pub prioridade: u8,
}

/// Onde um efeito se prende num ser.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ancora {
    Cabeca,
    Centro,
    Pes,
}

#[derive(Default)]
struct Rascunho {
    locais: Vec<Trs>,
    aux: Vec<Trs>,
    perto: Vec<(f32, i32)>,
}

/// Vértices preparados por quadro (um corpo novo inteiro sempre entra).
const PREPARO_PADRAO: usize = 4_000;
const VARRER_A_CADA_S: f32 = 1.0;
/// Trechos acumulados sem subir viram um só.
const SUJOS_DEMAIS: usize = 4_096;

pub struct Elenco {
    pub acervo: Acervo,
    pub objetos: HashMap<u64, Objeto>,
    /// Aparências esperando a vez de serem preparadas.
    pendentes: VecDeque<(i32, Aparencia)>,
    pub orcamento_de_preparo: usize,
    desde_a_varredura: f32,
    pub tabela: Option<TabelaDoPeao>,
    pub regras: Regras,
    pub nomes_visiveis: NomesVisiveis,
    pub alvo: Option<i32>,
    /// Quem está sob o mouse.
    pub destaque: Option<i32>,
    seres: HashMap<i32, Vivo>,
    arena: Arena,
    /// Cópia em CPU do buffer de ossos; o zero é a identidade.
    pub ossos: Vec<Osso>,
    /// Trechos a subir à placa: `(início, quantos)`. Quem sobe esvazia; um quadro que não
    /// chega à tela não pode perder a pose de quem não se mexe mais.
    pub sujos: Vec<(u32, u32)>,
    /// Instâncias do quadro, por lote, com a distância ao olho ao quadrado.
    pub instancias: Vec<Vec<(f32, Instancia)>>,
    pub sombras: Vec<Sombra>,
    pub nomes: Vec<NomeVisivel>,
    pub contadores: Contadores,
    /// Onde estou, no último quadro.
    foco: Vec3,
    rascunho: Rascunho,
    /// Estado do sorteio dos golpes.
    sorteio: u32,
    /// Sons das magias que começaram, de quem; quem toca esvazia.
    pub sons_do_gesto: Vec<(i32, Vec<SomDoGesto>)>,
}

impl Default for Elenco {
    fn default() -> Self {
        Self {
            acervo: Acervo::default(),
            objetos: HashMap::new(),
            pendentes: VecDeque::new(),
            orcamento_de_preparo: PREPARO_PADRAO,
            desde_a_varredura: 0.0,
            tabela: None,
            regras: Regras::DESKTOP,
            nomes_visiveis: NomesVisiveis::default(),
            alvo: None,
            destaque: None,
            seres: HashMap::new(),
            sorteio: 1,
            sons_do_gesto: Vec::new(),
            arena: Arena::nova(1),
            ossos: vec![IDENTIDADE],
            sujos: Vec::new(),
            instancias: Vec::new(),
            sombras: Vec::new(),
            nomes: Vec::new(),
            contadores: Contadores::default(),
            foco: Vec3::ZERO,
            rascunho: Rascunho::default(),
        }
    }
}

fn fora_de_cena() -> Ser {
    Ser {
        id: 0,
        tipo: Tipo::Npc,
        pes: Vec3::ZERO,
        giro: 0.0,
        gesto: Gesto::Parado,
        tempo_gesto: 0.0,
        ritmo: 1.0,
        escondido: true,
    }
}

impl Elenco {
    fn vivo(&mut self, id: i32) -> &mut Vivo {
        self.seres.entry(id).or_insert_with(|| {
            Vivo::novo(Ser {
                id,
                ..fora_de_cena()
            })
        })
    }

    pub fn definir_rotulo(&mut self, id: i32, rotulo: Rotulo) {
        self.vivo(id).rotulo = rotulo;
    }

    pub fn definir_aparencia(&mut self, id: i32, aparencia: Aparencia) {
        self.vivo(id);
        match self.pendentes.iter_mut().find(|(i, _)| *i == id) {
            Some(p) => p.1 = aparencia,
            None => self.pendentes.push_back((id, aparencia)),
        }
    }

    /// Prepara as aparências da fila até gastar o orçamento do quadro (ao menos uma).
    fn preparar_pendentes(&mut self) {
        let mut gasto = 0usize;
        while let Some((_, a)) = self.pendentes.front() {
            let modelos = std::iter::once(&a.corpo)
                .chain(&a.pecas)
                .chain(a.presos.iter().map(|p| &p.modelo));
            gasto = gasto.saturating_add(self.acervo.custo_de_preparo(modelos));
            if let Some((id, a)) = self.pendentes.pop_front() {
                self.vestir(id, a);
            }
            if gasto >= self.orcamento_de_preparo {
                break;
            }
        }
    }

    /// Aparências ainda na fila.
    #[must_use]
    pub fn esperando_preparo(&self) -> usize {
        self.pendentes.len()
    }

    fn vestir(&mut self, id: i32, aparencia: Aparencia) {
        let corpo = self.acervo.montar(&aparencia);
        let quantos = self.acervo.modelos[corpo.base].juntas.len() as u32;
        let Some(vivo) = self.seres.get_mut(&id) else {
            return;
        };
        let antigos = vivo.ossos.take();
        // Só o modelo do corpo trocado reinicia a animação (trocar de arma não).
        if vivo.corpo.as_ref().is_none_or(|c| c.base != corpo.base) {
            vivo.animador = Animador::default();
        }
        vivo.aparencia = Some(aparencia);
        vivo.corpo = Some(corpo);
        vivo.globais.clear();
        // Os ossos novos só existem depois da próxima pose.
        vivo.intervalo = None;
        if let Some((i, n)) = antigos {
            self.arena.devolver(i, n);
        }
        let vaga = self.pedir_ossos(quantos);
        if let Some(v) = self.seres.get_mut(&id) {
            v.ossos = Some(vaga);
        }
    }

    fn pedir_ossos(&mut self, quantos: u32) -> (u32, u32) {
        let inicio = self.arena.pedir(quantos);
        self.ossos.resize(
            self.arena.tamanho().max(self.ossos.len() as u32) as usize,
            IDENTIDADE,
        );
        (inicio, quantos)
    }

    /// Aparência da montaria e a pose do cavaleiro; `None` desmonta.
    pub fn definir_montaria(&mut self, id: i32, montaria: Option<(Aparencia, String)>) {
        let Some(vivo) = self.seres.get_mut(&id) else {
            return;
        };
        if let Some(m) = vivo.montado.take() {
            self.arena.devolver(m.ossos.0, m.ossos.1);
        }
        vivo.animador = Animador::default();
        vivo.intervalo = None;
        vivo.globais.clear();
        let Some((aparencia, clipe_do_cavaleiro)) = montaria else {
            return;
        };
        let corpo = self.acervo.montar(&aparencia);
        let modelo = &self.acervo.modelos[corpo.base];
        let (sela, quantos) = (modelo.no_solto("Bone15"), modelo.juntas.len() as u32);
        let ossos = self.pedir_ossos(quantos);
        if let Some(v) = self.seres.get_mut(&id) {
            v.montado = Some(Box::new(Montado {
                aparencia,
                corpo,
                ossos,
                globais: Vec::new(),
                animador: Animador::default(),
                sela,
                clipe_do_cavaleiro,
            }));
        }
    }

    pub fn definir_estado(&mut self, id: i32, estado: Estado) {
        self.vivo(id);
        let Some(v) = self.seres.get_mut(&id) else {
            return;
        };
        let nomes = v
            .corpo
            .as_ref()
            .map_or(&[][..], |c| &self.acervo.modelos[c.base].nomes_dos_clipes);
        v.definir_estado(estado, nomes);
    }

    pub fn tocar(&mut self, id: i32, nome: &str) {
        let Some(v) = self.seres.get_mut(&id) else {
            return;
        };
        if let Some(c) = &v.corpo {
            let base = c.base;
            v.tocar(&self.acervo.modelos[base].nomes_dos_clipes, nome);
        }
    }

    pub fn reagir(&mut self, id: i32, de: Vec3) {
        if let Some(v) = self.seres.get_mut(&id)
            && v.ser.gesto != Gesto::Sentado
        {
            v.reacao.bater(v.ser.pes - de);
        }
    }

    pub fn definir_cubicos(&mut self, id: i32, ids: &[i32]) {
        if let Some(v) = self.seres.get_mut(&id) {
            v.cubicos.definir(ids);
        }
    }

    /// Onde estão os cúbicos de quem apareceu neste quadro.
    pub fn cubicos(&self) -> impl Iterator<Item = Cubico> {
        let eu = self.foco;
        self.seres
            .iter()
            .filter(|(_, v)| v.presente && !v.ser.escondido && !v.cubicos.vazio())
            .flat_map(move |(&id, v)| v.cubicos.onde(id, eu))
    }

    /// Ponto onde um efeito se prende (`abnormalvfx.js`).
    #[must_use]
    pub fn ponto(&self, id: i32, ancora: Ancora) -> Option<Vec3> {
        let v = self
            .seres
            .get(&id)
            .filter(|v| v.presente && !v.ser.escondido)?;
        let centro = v.ser.pes + Vec3::Y * v.rotulo.altura_de_colisao.unwrap_or(23.0) * 0.01;
        Some(match ancora {
            Ancora::Pes => v.ser.pes,
            Ancora::Centro => centro,
            Ancora::Cabeca => self
                .osso(v, "Bip01 Head")
                .map_or(centro, |m| Vec3::from(m.translation) + Vec3::Y * 0.085),
        })
    }

    fn osso(&self, v: &Vivo, nome: &str) -> Option<Affine3A> {
        let modelo = &self.acervo.modelos[v.corpo.as_ref()?.base];
        let g = v.globais.get(modelo.no_solto(nome)?)?;
        Some(v.matriz * *g)
    }

    /// Matriz na cena de um osso, para os efeitos de NPC presos nele.
    #[must_use]
    pub fn matriz_do_osso(&self, id: i32, nome: &str) -> Option<Affine3A> {
        let v = self
            .seres
            .get(&id)
            .filter(|v| v.presente && !v.ser.escondido)?;
        self.osso(v, nome)
    }

    /// Nome do clipe em curso (os efeitos de NPC trocam com ele).
    #[must_use]
    pub fn animacao(&self, id: i32) -> Option<&str> {
        let v = self.seres.get(&id)?;
        let modelo = &self.acervo.modelos[v.corpo.as_ref()?.base];
        modelo
            .nomes_dos_clipes
            .get(v.animador.clipe()?)
            .map(String::as_str)
    }

    /// Solta modelos sem dono há mais de `reter_s`.
    pub fn varrer(&mut self, reter_s: f32) {
        let mut em_uso = Vec::new();
        for v in self.seres.values() {
            let montado = v.montado.as_ref().map(|m| &m.corpo);
            for c in v.corpo.iter().chain(montado) {
                em_uso.extend(c.partes.iter().map(|p| p.lote));
            }
        }
        for o in self.objetos.values() {
            em_uso.extend(o.partes.iter().map(|p| p.lote));
        }
        em_uso.sort_unstable();
        em_uso.dedup();
        self.acervo.varrer(&em_uso, reter_s);
    }

    fn nomear_itens(&mut self, foco: Vec3) {
        if !self.nomes_visiveis.itens {
            return;
        }
        let alcance = self.regras.distancia_dos_nomes_m;
        for (&chave, o) in &self.objetos {
            let Some(i) = o.item.as_ref().filter(|_| o.visivel) else {
                continue;
            };
            let ancora = i.pos + Vec3::Y * ALTURA_DO_NOME_DE_ITEM_M;
            if ancora.distance_squared(foco) <= alcance * alcance {
                self.nomes.push(NomeVisivel {
                    de: DonoDoNome::Item(chave),
                    ancora,
                    prioridade: 0,
                });
            }
        }
    }

    /// Objetos visíveis viram instâncias, com o mesmo corte dos seres.
    fn instanciar_objetos(&mut self, visao: &Visao, olho: Vec3, dt: f32) {
        for o in self.objetos.values_mut() {
            o.avancar(dt);
            let (centro, raio) = o.esfera();
            if !o.visivel || !visao.ve_esfera(centro, raio + lod::MARGEM_DE_VISAO_M) {
                continue;
            }
            let olho2 = centro.distance_squared(olho);
            for parte in &o.partes {
                posar::empurrar(
                    &mut self.instancias,
                    &mut self.contadores.instancias,
                    parte,
                    (o.matriz, 0),
                    &[],
                    (olho2, [255; 4], false),
                );
            }
        }
    }

    pub fn esquecer(&mut self, id: i32) {
        self.pendentes.retain(|(i, _)| *i != id);
        if let Some(v) = self.seres.remove(&id) {
            let montado = v.montado.map(|m| m.ossos);
            for (i, n) in v.ossos.into_iter().chain(montado) {
                self.arena.devolver(i, n);
            }
        }
        if self.alvo == Some(id) {
            self.alvo = None;
        }
    }

    /// Normal do chão sob um jogador em movimento.
    pub fn inclinar(&mut self, id: i32, normal: Vec3) {
        if let Some(v) = self.seres.get_mut(&id) {
            v.normal = normal;
        }
    }

    #[must_use]
    pub fn altura_da_cabeca(&self, id: i32) -> Option<Vec3> {
        let v = self.seres.get(&id).filter(|v| v.presente)?;
        Some(v.ser.pes + Vec3::Y * v.ancora())
    }

    #[must_use]
    pub fn rotulo(&self, id: i32) -> Option<&Rotulo> {
        self.seres.get(&id).map(|v| &v.rotulo)
    }

    /// Quem está no quadro e à vista.
    pub fn presentes(&self) -> impl Iterator<Item = &Vivo> {
        self.seres
            .values()
            .filter(|v| v.presente && !v.ser.escondido)
    }

    /// Texturas de aparências que ainda não foram preparadas.
    pub fn texturas_pendentes(&self) -> impl Iterator<Item = &str> {
        self.pendentes
            .iter()
            .flat_map(|(_, a)| {
                std::iter::once(&a.corpo)
                    .chain(&a.pecas)
                    .chain(a.presos.iter().map(|p| &p.modelo))
            })
            .flat_map(|m| m.materiais.iter().filter_map(|m| m.textura.as_deref()))
    }

    pub fn texturas_dos_rotulos(&self) -> impl Iterator<Item = &str> {
        self.seres
            .values()
            .flat_map(|v| [&v.rotulo.brasao, &v.rotulo.brasao_da_alianca])
            .filter_map(|n| n.as_deref())
    }

    /// Cilindros de colisão dos seres presentes (sem tamanho não há clique, como no cliente anterior).
    pub fn capsulas(&self) -> impl Iterator<Item = Capsula> {
        self.seres.iter().filter_map(|(&id, v)| {
            if !v.presente || v.ser.escondido {
                return None;
            }
            let raio = v.rotulo.raio_de_colisao? * 0.01;
            let meia = v.rotulo.altura_de_colisao? * 0.01;
            Some(Capsula {
                id,
                centro: v.ser.pes + Vec3::Y * meia,
                raio,
                meia_altura: meia,
            })
        })
    }

    /// Avança o quadro: escolhe o que se vê, calcula poses e junta as instâncias.
    pub fn atualizar(&mut self, seres: &[Ser], vista_projecao: Mat4, olho: Vec3, dt: f32) {
        let visao = Visao::de(vista_projecao);
        let dt = dt.clamp(0.0, 1.0);
        let foco = seres
            .iter()
            .find(|s| s.tipo == Tipo::Eu)
            .map_or(olho, |s| s.pes);
        self.foco = foco;
        self.contadores = Contadores {
            seres: seres.len() as u32,
            ..Contadores::default()
        };
        self.preparar_pendentes();
        self.acervo.agora += dt;
        self.desde_a_varredura += dt;
        if self.desde_a_varredura >= VARRER_A_CADA_S {
            self.desde_a_varredura = 0.0;
            self.varrer(self.regras.reter_s);
        }
        if self.sujos.len() > SUJOS_DEMAIS {
            self.sujos = vec![(0, self.ossos.len() as u32)];
        }
        self.sombras.clear();
        self.nomes.clear();
        self.instancias
            .resize_with(self.acervo.lotes.len() * 2, Vec::new);
        for l in &mut self.instancias {
            l.clear();
        }
        for v in self.seres.values_mut() {
            v.presente = false;
        }
        let longe = self.separar_longe(seres, foco);
        for s in seres {
            self.um(s, &visao, foco, olho, dt, longe);
        }
        self.instanciar_objetos(&visao, olho, dt);
        self.nomear_itens(foco);
        self.sujos.sort_unstable();
    }

    /// Distância (ao quadrado) a partir da qual o celular não desenha.
    fn separar_longe(&mut self, seres: &[Ser], foco: Vec3) -> f32 {
        let Some((alcance, maximo)) = self.regras.limite_de_seres else {
            return f32::INFINITY;
        };
        let perto = &mut self.rascunho.perto;
        perto.clear();
        perto.extend(
            seres
                .iter()
                .filter(|s| !s.escondido)
                .map(|s| (distancia2_no_chao(s.pes, foco), s.id)),
        );
        let alcance2 = alcance * alcance;
        if maximo == 0 || perto.len() <= maximo {
            return alcance2;
        }
        perto.select_nth_unstable_by(maximo - 1, |a, b| a.0.total_cmp(&b.0));
        perto[maximo - 1].0.min(alcance2)
    }

    fn um(&mut self, s: &Ser, visao: &Visao, foco: Vec3, olho: Vec3, dt: f32, longe2: f32) {
        let alvo = self.alvo == Some(s.id);
        let protegido =
            alvo || s.tipo == Tipo::Eu || matches!(s.gesto, Gesto::Atacando | Gesto::Conjurando);
        let vivo = self.seres.entry(s.id).or_insert_with(|| Vivo::novo(*s));
        let giro = vivo.receber(s, dt);
        if !vivo.cubicos.vazio() {
            let dono = crate::cubicos::Dono {
                pes: s.pes,
                giro,
                raio_uu: vivo.rotulo.raio_de_colisao.unwrap_or(9.0),
                altura_uu: vivo.rotulo.altura_de_colisao.unwrap_or(23.0),
                velocidade: vivo.velocidade,
            };
            vivo.cubicos.avancar(&dono, dt);
        }
        if s.escondido {
            vivo.fora = true;
            return;
        }
        let perto_bastante = protegido || distancia2_no_chao(s.pes, foco) <= longe2;
        let altura = vivo.altura().max(0.5);
        let raio = (altura * 0.75)
            .max(2.0 * vivo.rotulo.raio_de_colisao.unwrap_or(0.0) * 0.01)
            .max(2.0)
            + lod::MARGEM_DE_VISAO_M;
        let na_tela = visao.ve_esfera(s.pes + Vec3::Y * (altura * 0.5), raio);

        let mostra_nome = match s.tipo {
            Tipo::Eu => self.nomes_visiveis.meu,
            Tipo::Jogador => self.nomes_visiveis.jogadores,
            Tipo::Npc => self.nomes_visiveis.npcs,
        };
        let ancora = s.pes + Vec3::Y * vivo.ancora();
        let sempre = alvo || self.destaque == Some(s.id);
        if mostra_nome
            && !vivo.estado.nome_escondido
            && !vivo.rotulo.nome.is_empty()
            && perto_bastante
            && (sempre || s.pes.distance_squared(foco) <= ALCANCE_DOS_NOMES_M.powi(2))
        {
            self.nomes.push(NomeVisivel {
                de: DonoDoNome::Ser(s.id),
                ancora,
                prioridade: if s.tipo == Tipo::Eu {
                    2
                } else {
                    u8::from(alvo)
                },
            });
        }

        let reentrou = vivo.fora && na_tela && perto_bastante;
        vivo.fora = !(na_tela && perto_bastante);
        if !vivo.fora {
            self.posar(s, foco, protegido, reentrou);
            self.instanciar(s, giro, olho);
        }
    }

    /// Listas com instâncias, na ordem de desenho: `(modo, lote, lista)`. Opacos primeiro;
    /// transparentes de trás para a frente.
    pub fn lotes_do_quadro(&mut self, saida: &mut Vec<(Modo, usize, usize)>) {
        saida.clear();
        for (i, l) in self.instancias.iter_mut().enumerate() {
            if l.is_empty() {
                continue;
            }
            let lote = i / 2;
            let mut modo = self.acervo.materiais[self.acervo.lotes[lote].material].modo;
            if i % 2 == 1 && modo != Modo::Soma {
                modo = Modo::Mistura;
            }
            if matches!(modo, Modo::Mistura | Modo::Soma) {
                l.sort_unstable_by(|a, b| b.0.total_cmp(&a.0));
            }
            saida.push((modo, lote, i));
        }
        saida.sort_unstable_by_key(|&(m, _, i)| (m as u8, i));
    }
}

#[cfg(test)]
#[path = "elenco_testes.rs"]
mod testes;
