//! Corpos, animação, armaduras, armas e nomes dos seres (jogadores, NPCs e monstros).
//!
//! `app` entrega a aparência (de `arquivos`), o rótulo e as texturas uma vez; a cada quadro
//! `atualizar` com os `Ser` das regras, e a placa chama a `Parte`. Ponha `Criaturas` depois do
//! mundo na lista de partes: os nomes são desenhados por cima na fase transparente.
pub mod anim;
mod arena;
pub mod brasoes;
mod corpo;
pub mod cubicos;
mod desenho;
mod elenco;
pub mod entrada;
pub mod estado;
mod largura;
pub mod luz;
pub mod objetos;
#[cfg(test)]
mod paridade;
pub mod pesca;
mod preparado;
pub mod tabelas;
pub mod texto;
mod visao;

pub use anim::conjuracao::fases_da_animacao;
pub use anim::golpe::{PlanoDeGolpe, TipoDeAtaque};
pub use desenho::nomes::Tela;
pub use desenho::profundidade::PasseDeProfundidade;
pub use elenco::{Ancora, Capsula, Conjuracao, Contadores, NomesVisiveis, Regras};
pub use entrada::{
    Aparencia, Especie, FormatoDeImagem, Imagem, Movimentos, Preso, Rotulo, titulo_do_npc,
};
pub use largura::raio_desenhado;
pub use luz::{Luz, LuzPontual, MAXIMO_DE_PONTUAIS, NevoaAtmosferica};
pub use objetos::ItemNoChao;
pub use tabelas::ancora::AjusteDoNome;
pub use tabelas::peao::{SomDoGesto, TabelaDoPeao};

use contratos::cena::{Estado, Pose, Ser};
use contratos::modelo::Modelo;
use cubicos::Cubico;
use desenho::formas::Formas;
use desenho::nomes::{Extra, Nomes};
use desenho::profundidade::Profundidade;
use desenho::recepcao::GrupoDaSombra;
use desenho::seres::Corpos;
use desenho::sombras::Sombras;
use desenho::texturas::Texturas;
use elenco::Elenco;
use glam::{Affine3A, Mat4, Vec3};
use objetos::Objeto;
use placa::{Camera, Fase, Parte, Placa, wgpu};
use std::sync::Arc;

/// Bytes de malhas e texturas que sobem por quadro, para não engasgar.
const ORCAMENTO_PADRAO: usize = 2 * 1024 * 1024;

pub struct Criaturas {
    sem_sombras: bool,
    elenco: Elenco,
    texturas: Texturas,
    corpos: Corpos,
    sombras: Sombras,
    nomes: Nomes,
    formas: Formas,
    profundidade: Profundidade,
    sombra: GrupoDaSombra,
    /// Atlas dos ícones de relação e a ordem das vagas.
    relacao: Option<(String, Vec<String>)>,
    luz: Luz,
    pontuais: Vec<LuzPontual>,
    tempo: f32,
    olho: Vec3,
    trocou_de_mapa: bool,
    orcamento: usize,
}

impl Criaturas {
    #[must_use]
    pub fn novo(placa: &Placa) -> Self {
        let sombra = GrupoDaSombra::novo(placa);
        let corpos = Corpos::novo(placa, &sombra.layout);
        let sombras = Sombras::novo(placa, corpos.globais().0, &sombra.layout);
        Self {
            elenco: Elenco::default(),
            texturas: Texturas::default(),
            sombras,
            sem_sombras: false,
            corpos,
            nomes: Nomes::novo(placa),
            formas: Formas::novo(placa),
            profundidade: Profundidade::novo(placa),
            sombra,
            relacao: None,
            tempo: 0.0,
            olho: Vec3::ZERO,
            trocou_de_mapa: false,
            luz: Luz::default(),
            pontuais: Vec::new(),
            orcamento: ORCAMENTO_PADRAO,
        }
    }

    /// Regras de desktop ([`Regras::DESKTOP`]) ou de celular ([`Regras::celular`] com o limite
    /// do nível do aparelho).
    pub fn definir_regras(&mut self, regras: Regras) {
        self.elenco.regras = regras;
    }

    /// Medida `?perf=1`: tira as sombras nos pés.
    pub fn ocultar_sombras(&mut self, sim: bool) {
        self.sem_sombras = sim;
    }

    pub fn definir_orcamento_de_envio(&mut self, bytes: usize) {
        self.orcamento = bytes.max(1);
    }

    pub fn definir_luz(&mut self, luz: Luz) {
        self.luz = luz;
    }

    /// Entrada única das luzes pontuais dos seres; criaturas não escolhe nem cria luzes. Recebe a
    /// lista de `mundo` (`LuzesLocais::pontos`): posição e alcance em m, cor linear já com a
    /// intensidade e queda. A cada quadro, até [`MAXIMO_DE_PONTUAIS`]; vazia não custa nada.
    pub fn definir_luzes(&mut self, luzes: &[LuzPontual]) {
        self.pontuais.clear();
        self.pontuais.extend_from_slice(luzes);
    }

    /// Tamanho do alvo em pontos físicos e quantos deles há num ponto CSS (para os nomes).
    pub fn definir_tela(&mut self, tela: Tela) {
        if tela.dpr != self.nomes.tela.dpr {
            self.nomes.atlas.limpar();
        }
        self.nomes.tela = tela;
    }

    /// Troca quem desenha as letras (o navegador já vem com o Canvas; no nativo não há nenhum).
    pub fn definir_fonte(&mut self, fonte: Box<dyn texto::Rasterizador>) {
        self.nomes.fonte = Some(fonte);
        self.nomes.atlas.limpar();
    }

    pub fn definir_nomes_visiveis(&mut self, n: NomesVisiveis) {
        self.elenco.nomes_visiveis = n;
    }

    /// `pawnanim.json`: guarda, sentar, golpe e conjuração dos jogadores.
    pub fn definir_tabela_do_peao(&mut self, tabela: TabelaDoPeao) {
        self.elenco.tabela = Some(tabela);
    }

    /// Uma vez por nome de textura usado nos materiais; sobe à placa nos próximos quadros.
    /// Texturas sem uso saem depois de um tempo: antes de reusar um nome, veja [`Self::tem_textura`].
    pub fn registrar_textura(&mut self, nome: &str, imagem: Imagem) {
        self.texturas.registrar(nome, imagem);
    }

    #[must_use]
    pub fn tem_textura(&self, nome: &str) -> bool {
        self.texturas.tem(nome)
    }

    /// Vértices preparados por quadro quando chegam aparências novas.
    pub fn definir_orcamento_de_preparo(&mut self, vertices: usize) {
        self.elenco.orcamento_de_preparo = vertices.max(1);
    }

    /// Aparências ainda na fila de preparo.
    #[must_use]
    pub fn esperando_preparo(&self) -> usize {
        self.elenco.esperando_preparo()
    }

    /// Montaria e pose do cavaleiro (`arquivos::carregar_montaria`); `None` desmonta.
    pub fn definir_montaria(&mut self, id: i32, montaria: Option<(Aparencia, String)>) {
        self.elenco.definir_montaria(id, montaria);
    }

    /// `regras::Jogo::estado`, a cada quadro ou quando mudar.
    pub fn definir_estado(&mut self, id: i32, estado: Estado) {
        self.elenco.definir_estado(id, estado);
    }

    /// Gesto de uma vez pelo nome do clipe (`castShort`, `social_victory`...).
    pub fn tocar(&mut self, id: i32, nome: &str) {
        self.elenco.tocar(id, nome);
    }

    /// Sons marcados no gesto das magias que começaram desde a última chamada.
    pub fn sons_do_gesto(&mut self) -> Vec<(i32, Vec<SomDoGesto>)> {
        std::mem::take(&mut self.elenco.sons_do_gesto)
    }

    /// Ainda no gesto de uma magia, mesmo que ela já tenha saído.
    #[must_use]
    pub fn no_gesto_da_magia(&self, id: i32) -> bool {
        self.elenco.no_gesto_da_magia(id)
    }

    /// Recuo do tronco ao levar um golpe de quem está em `de`. Chame no contato (`hitDelay`).
    pub fn reagir(&mut self, id: i32, de: Vec3) {
        self.elenco.reagir(id, de);
    }

    /// Ids de cúbico do `UserInfo`/`CharInfo`.
    pub fn definir_cubicos(&mut self, id: i32, ids: &[i32]) {
        self.elenco.definir_cubicos(id, ids);
    }

    pub fn cubicos(&self) -> impl Iterator<Item = Cubico> {
        self.elenco.cubicos()
    }

    /// Ponto dos efeitos de estado anormal.
    #[must_use]
    pub fn ponto(&self, id: i32, ancora: Ancora) -> Option<Vec3> {
        self.elenco.ponto(id, ancora)
    }

    /// Osso na cena, para os efeitos de NPC (`efeitos_de_npc`).
    #[must_use]
    pub fn matriz_do_osso(&self, id: i32, nome: &str) -> Option<Affine3A> {
        self.elenco.matriz_do_osso(id, nome)
    }

    /// Clipe em curso.
    #[must_use]
    pub fn animacao(&self, id: i32) -> Option<&str> {
        self.elenco.animacao(id)
    }

    /// Porta ou barco (um ou mais modelos juntos). Chame de novo para trocar o grau de dano.
    pub fn definir_objeto(&mut self, chave: u64, modelos: &[Arc<Modelo>]) {
        let mut novo = Objeto::novo(&mut self.elenco.acervo, modelos);
        if let Some(antigo) = self.elenco.objetos.get(&chave) {
            (novo.matriz, novo.visivel, novo.vida) = (antigo.matriz, antigo.visivel, antigo.vida);
        }
        self.elenco.objetos.insert(chave, novo);
    }

    /// Onde o objeto está neste quadro (as regras animam portas e barcos).
    pub fn mover_objeto(&mut self, chave: u64, matriz: Mat4, visivel: bool) {
        if let Some(o) = self.elenco.objetos.get_mut(&chave) {
            (o.matriz, o.visivel) = (Affine3A::from_mat4(matriz), visivel);
        }
    }

    /// Barra de vida sobre uma porta: `(vida, máxima)`.
    pub fn vida_do_objeto(&mut self, chave: u64, vida: Option<(i32, i32)>) {
        if let Some(o) = self.elenco.objetos.get_mut(&chave) {
            o.vida = vida;
        }
    }

    pub fn definir_item(&mut self, chave: u64, item: ItemNoChao, pos: Vec3) {
        let o = Objeto::item(&mut self.elenco.acervo, item, pos);
        self.elenco.objetos.insert(chave, o);
    }

    /// Posição do item (o arco do arremesso é das regras); `voando` gira quem gira.
    pub fn mover_item(&mut self, chave: u64, pos: Vec3, voando: bool) {
        if let Some(i) = self
            .elenco
            .objetos
            .get_mut(&chave)
            .and_then(|o| o.item.as_mut())
        {
            (i.pos, i.voando) = (pos, voando);
        }
    }

    pub fn remover_objeto(&mut self, chave: u64) {
        self.elenco.objetos.remove(&chave);
    }

    /// Atlas `pledge` já registrado e a ordem das vagas (`pledge.json`).
    pub fn definir_icones_de_relacao(&mut self, textura: &str, ordem: Vec<String>) {
        self.relacao = Some((textura.to_owned(), ordem));
    }

    pub fn definir_rotulo(&mut self, id: i32, rotulo: Rotulo) {
        self.elenco.definir_rotulo(id, rotulo);
    }

    /// Modelos com o mesmo `Arc` são preparados e enviados uma vez só.
    pub fn definir_aparencia(&mut self, id: i32, aparencia: Aparencia) {
        self.elenco.definir_aparencia(id, aparencia);
    }

    pub fn esquecer(&mut self, id: i32) {
        self.elenco.esquecer(id);
    }

    /// Chame depois de esquecer os seres e objetos do mapa antigo: modelos e texturas sem
    /// dono são destruídos agora, sem esperar `reter_s`.
    pub fn trocar_de_mapa(&mut self) {
        self.elenco.varrer(0.0);
        self.trocou_de_mapa = true;
    }

    pub fn definir_alvo(&mut self, id: Option<i32>) {
        self.elenco.alvo = id;
    }

    /// Acende quem está sob o mouse (PC), como o cliente anterior: na hora, sem transição. `None` apaga.
    pub fn definir_destaque(&mut self, id: Option<i32>) {
        self.elenco.destaque = id;
    }

    /// Golpe recebido do servidor: o contato do clipe cai em `hit_delay_ms`.
    pub fn golpear(&mut self, id: i32, hit_delay_ms: f32, tipo: TipoDeAtaque, ritmo_reserva: f32) {
        self.elenco.golpear(id, hit_delay_ms, tipo, ritmo_reserva);
    }

    pub fn conjurar(&mut self, id: i32, conjuracao: &Conjuracao) {
        self.elenco.conjurar(id, conjuracao);
    }

    /// A conjuração quebrou ou foi cancelada.
    pub fn largar_conjuracao(&mut self, id: i32) {
        self.elenco.largar_conjuracao(id);
    }

    /// Normal do chão sob um jogador, para o corpo acompanhar a ladeira ao andar.
    pub fn inclinar(&mut self, id: i32, normal: Vec3) {
        self.elenco.inclinar(id, normal);
    }

    /// Antes de [`Self::atualizar`]: a mancha sob os pés acompanha o chão. `altura`: o chão em
    /// (x, z) para quem está na altura y.
    pub fn deitar_manchas(&mut self, dt: f32, altura: impl Fn(Vec3) -> Option<f32>) {
        self.elenco.deitar_manchas(dt, altura);
    }

    pub fn atualizar(&mut self, seres: &[Ser], camera: &Camera, dt: f32) {
        self.tempo += dt;
        self.olho = camera.olho;
        self.elenco
            .atualizar(seres, camera.vista_projecao, camera.olho, dt);
    }

    /// Linha e bóia de quem pesca e barras das portas.
    fn montar_formas(&mut self) {
        let lista = &mut self.formas.lista;
        lista.0.clear();
        for v in self.elenco.presentes() {
            if let Pose::Pescando(boia) = v.estado.pose {
                lista.pesca(v.ser.pes, boia, self.tempo, self.olho);
            }
        }
        for o in self.elenco.objetos.values() {
            if let Some((vida, maxima)) = o.vida.filter(|v| o.visivel && v.1 > 0) {
                lista.barra(o.ponto_da_barra(), vida as f32 / maxima as f32);
            }
        }
    }

    /// Prepara [`Self::gravar_profundidade`] com a vista de uma luz (sombra do sol no PC).
    /// `vista_projecao` leva da cena ao recorte, na mesma convenção do passe de quem chama.
    pub fn preparar_profundidade(
        &mut self,
        placa: &Placa,
        vista_projecao: Mat4,
        passe: &PasseDeProfundidade,
    ) {
        self.profundidade
            .preparar(placa, vista_projecao, passe, self.corpos.layouts());
    }

    /// Grava corpos, montarias, armas e itens do quadro só com profundidade, reusando as
    /// poses e as instâncias do último [`Parte::preparar`]. Usa os grupos 0 a 2 do passe.
    /// Quem está fora da tela não foi posado e não entra.
    pub fn gravar_profundidade(&self, passe: &mut wgpu::RenderPass<'_>) {
        self.corpos.gravar_profundidade(&self.profundidade, passe);
    }

    /// Onde cada nome de ser foi desenhado no último quadro: `(id, x, y)` em pontos CSS, o meio
    /// da borda de baixo do conjunto.
    pub fn nomes_na_tela(&self) -> &[(i32, f32, f32)] {
        &self.nomes.escritos
    }

    /// Onde fica o nome sobre a cabeça, na cena.
    #[must_use]
    pub fn altura_da_cabeca(&self, id: i32) -> Option<Vec3> {
        self.elenco.altura_da_cabeca(id)
    }

    /// Cilindros para o clique.
    pub fn capsulas(&self) -> impl Iterator<Item = Capsula> {
        self.elenco.capsulas()
    }

    #[must_use]
    pub fn contadores(&self) -> Contadores {
        Contadores {
            desenhos: self.corpos.desenhos()
                + self.sombras.desenhos()
                + self.nomes.desenhos()
                + self.formas.desenhos(),
            triangulos: self.corpos.triangulos(&self.elenco),
            ..self.elenco.contadores
        }
    }

    /// Texturas ainda na fila.
    #[must_use]
    pub fn texturas_esperando(&self) -> usize {
        self.texturas.esperando()
    }

    /// Memória de vídeo das texturas registradas.
    #[must_use]
    pub fn bytes_de_textura(&self) -> usize {
        self.texturas.bytes
    }
}

impl Parte for Criaturas {
    fn preparar(&mut self, placa: &Placa, camera: &Camera) {
        let agora = self.elenco.acervo.agora;
        let regras = self.elenco.regras;
        let em_uso = self
            .elenco
            .acervo
            .texturas_em_uso()
            .chain(self.elenco.texturas_dos_rotulos())
            .chain(self.relacao.iter().map(|r| r.0.as_str()))
            .chain(self.elenco.texturas_pendentes());
        let reter = if std::mem::take(&mut self.trocou_de_mapa) {
            0.0
        } else {
            regras.reter_s
        };
        self.texturas
            .varrer(em_uso, agora, reter, regras.limite_de_texturas);
        let sobra = self.texturas.enviar(placa, self.orcamento, agora);
        let mut luz = self.luz.uniforme();
        luz.acender(&self.pontuais);
        placa
            .queue
            .write_buffer(&self.corpos.luz, 0, bytemuck::bytes_of(&luz));
        self.corpos.com_lampadas = luz.tem_pontuais();
        self.corpos
            .preparar(placa, &mut self.elenco, &self.texturas, sobra.max(1));
        self.sombras.preparar(placa, &self.elenco.sombras);
        let extra = Extra {
            texturas: &self.texturas,
            relacao: self
                .relacao
                .as_ref()
                .map(|(n, o)| (n.as_str(), o.as_slice())),
        };
        self.nomes.preparar(
            placa,
            &self.elenco,
            &extra,
            camera.vista_projecao,
            camera.olho,
        );
        self.montar_formas();
        self.formas.preparar(placa);
    }

    fn receber_sombra(&mut self, placa: &Placa, recepcao: &placa::Recepcao) {
        self.sombra.receber(placa, recepcao);
    }

    fn projetar(
        &mut self,
        placa: &Placa,
        vista: &placa::VistaDaLuz<'_>,
        passe: &mut wgpu::RenderPass<'_>,
    ) {
        if vista.parada {
            return;
        }
        let como = PasseDeProfundidade {
            formato: vista.formato,
            comparar: wgpu::CompareFunction::LessEqual,
            vies: vista.vies,
            amostras: 1,
        };
        self.profundidade
            .preparar(placa, vista.matriz, &como, self.corpos.layouts());
        let desenhos = self.corpos.projetar(&self.profundidade, vista.grupo, passe);
        vista.desenhos.set(vista.desenhos.get() + desenhos);
    }

    fn desenhar(&self, fase: Fase, passe: &mut wgpu::RenderPass<'_>) {
        // Ordem do cliente anterior: corpos translúcidos e sombras; os nomes vão em `sobre`. O anel do alvo
        // é do pacote `efeitos`.
        passe.set_bind_group(3, &self.sombra.grupo, &[]);
        self.corpos.desenhar(fase, passe);
        if fase == Fase::Transparente {
            if !self.sem_sombras {
                self.sombras
                    .desenhar(passe, self.corpos.globais().1, &self.sombra.grupo);
            }
            self.formas.desenhar(passe);
        }
    }

    fn sobre(&self, passe: &mut wgpu::RenderPass<'_>) {
        self.nomes.desenhar(passe);
    }
}
