//! `Jogo`: recebe o que o servidor diz e o que o jogador faz; a cada passo entrega os seres e a
//! câmera para o desenho e junta os pedidos para o gateway.
mod acoes;
mod armazem;
mod barcos;
mod borda;
mod cameras;
mod combate;
mod cores;
mod desvio;
mod entrada;
mod estados;
mod eu;
mod leque;
mod mensagens;
mod mundo;
mod passo;
mod sumicos;
mod tronos;
mod visao;

use crate::agua::Agua;
use crate::armas::{ErroArmas, PortaoDeArma};
use crate::camera::{Seguidora, fazenda::Fazenda, tremor::Tremor};
use crate::corpo::{Corpo, Golpe, M, Piso, l2, para_l2, rumo_do_giro};
use crate::geodata::{Chao, Geodata};
use crate::piso_bsp::{ErroPisoBsp, PisoBsp};
use crate::portas::{ErroPortas, Porta, Portas};
use crate::toque::projetar;
use armazem::Armazem;
pub(crate) use borda::Fantasma;
use contratos::cena::{Camera, Ser};
use contratos::medidas::mapa_em;
use contratos::pagina::{Lugar, NaTela};
pub(crate) use desvio::Desvio;
use glam::{DVec3, Vec2, Vec3};
use rede::Pedido;
use rede::mensagem::{Andar, AtePeao};
use std::collections::HashMap;

pub use acoes::{Aviso, Cursor, TipoAlvo};
pub use armazem::Aparencia;
pub use estados::{Anormal, Barra, Estado, Placa, Pose, STRIDER, TipoLoja, WYVERN};
pub use mundo::Ceu;
pub use rede::mensagem::{Cerca, Desenho, TipoBrasao};

/// Autofarm ligado no servidor (time vermelho).
const TIME_AUTOFARM: i32 = 2;

/// Um item no chão (não é um `Ser`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Queda {
    pub id: i32,
    pub item_id: i32,
    pub quantidade: i32,
    pub pos: Vec3,
}

/// Ordem que chegou antes de o ser existir.
#[derive(Debug)]
enum Orfa {
    Andar(Andar),
    AtePeao(AtePeao),
}

pub struct Jogo {
    seres: Armazem,
    chao: Chao,
    camera: Seguidora,
    fazenda: Fazenda,
    eu: eu::Eu,
    controles: entrada::Controles,
    alvo: Option<i32>,
    vida: HashMap<i32, (i32, i32)>,
    orfas: HashMap<i32, (f64, Orfa)>,
    quedas: Vec<Queda>,
    saidas: Vec<Pedido>,
    tocou: Option<Option<i32>>,
    cursor_visao: usize,
    desenho: Vec<Ser>,
    agora: f64,
    estados: estados::Estados,
    barcos: barcos::Barcos,
    portas: Portas,
    tremor: Tremor,
    mirando: Option<i32>,
    celular: bool,
    menos_movimento: bool,
    voo_do_fly_to: bool,
    avisos: Vec<Aviso>,
    armas: PortaoDeArma,
    tronos: tronos::Tronos,
    cameras: cameras::Cameras,
    mundo: mundo::Mundo,
    sumicos: sumicos::Sumicos,
    lados: desvio::Lados,
    passadas: HashMap<i32, [f64; 2]>,
}

impl Default for Jogo {
    fn default() -> Self {
        Self::novo()
    }
}

impl Jogo {
    #[must_use]
    pub fn novo() -> Self {
        Self {
            seres: Armazem::default(),
            chao: Chao::default(),
            camera: Seguidora::default(),
            fazenda: Fazenda::default(),
            eu: eu::Eu::default(),
            controles: entrada::Controles::default(),
            alvo: None,
            vida: HashMap::new(),
            orfas: HashMap::new(),
            quedas: Vec::new(),
            saidas: Vec::new(),
            tocou: None,
            cursor_visao: 0,
            desenho: Vec::new(),
            agora: 0.0,
            estados: estados::Estados::default(),
            barcos: barcos::Barcos::default(),
            portas: Portas::default(),
            tremor: Tremor::default(),
            mirando: None,
            celular: false,
            menos_movimento: false,
            voo_do_fly_to: false,
            avisos: Vec::new(),
            armas: PortaoDeArma::default(),
            tronos: tronos::Tronos::default(),
            cameras: cameras::Cameras::default(),
            mundo: mundo::Mundo::default(),
            sumicos: sumicos::Sumicos::default(),
            lados: desvio::Lados::default(),
            passadas: HashMap::new(),
        }
    }

    /// Fim da sessão: some tudo do mundo; a geodata e a tela ficam.
    pub fn limpar(&mut self) {
        self.seres.limpar();
        self.eu = eu::Eu::default();
        self.alvo = None;
        self.vida.clear();
        self.orfas.clear();
        self.quedas.clear();
        self.desenho.clear();
        self.saidas.clear();
        self.estados.limpar();
        self.barcos.limpar();
        self.portas.limpar();
        self.tremor.parar();
        self.mirando = None;
        self.avisos.clear();
        self.armas.limpar();
        self.tronos.limpar();
        self.cameras = cameras::Cameras::default();
        self.mundo.limpar();
    }

    /// Geodata de um mapa (lida dos bytes do `.bin`); os seres reassentam no próximo passo.
    pub fn colocar_geodata(&mut self, g: Geodata) {
        self.chao.colocar(g);
        self.reassentar();
    }

    /// Pisos de prédios e objetos de um mapa (`bspfloor.bin`); saem junto com a geodata dele.
    pub fn colocar_piso_bsp(&mut self, bytes: Vec<u8>) -> Result<(), ErroPisoBsp> {
        self.chao.colocar_piso(PisoBsp::novo(bytes)?);
        self.reassentar();
        Ok(())
    }

    /// O chão sob um ponto da cena (cliente anterior `heightAtWorld`), para efeitos e itens.
    #[must_use]
    pub fn altura_do_chao(&self, cena: &dyn crate::Cenario, x: f64, y: f64, z: f64) -> Option<f64> {
        self.piso(cena).altura(x, z, y)
    }

    pub fn tirar_geodata(&mut self, origem: [f64; 2]) {
        self.chao.tirar(origem);
    }

    /// Chão novo (mapa ou cena): assentar de novo.
    pub fn reassentar(&mut self) {
        for c in &mut self.seres.lista {
            c.chao_visto = None;
        }
        self.eu.assentar = true;
        self.camera.invalidar();
    }

    /// Os seres do último passo, para desenhar.
    pub fn seres(&self) -> &[Ser] {
        &self.desenho
    }

    pub fn camera(&self) -> Camera {
        let c = self.camera_vista();
        let d = self.tremor.deslocamento();
        Camera {
            olho: c.olho + d,
            alvo: c.alvo + d,
            ..c
        }
    }

    /// No celular o tremor é a metade e os nomes vão menos longe.
    pub fn definir_celular(&mut self, celular: bool) {
        self.celular = celular;
    }

    /// `prefers-reduced-motion`: a câmera não treme.
    pub fn definir_menos_movimento(&mut self, sim: bool) {
        self.menos_movimento = sim;
    }

    /// Anima o `flyTo` até o destino. Desligado: o cliente anterior não trata a mensagem, e o `validate`
    /// seguinte põe o corpo no lugar.
    pub fn definir_voo_do_fly_to(&mut self, sim: bool) {
        self.voo_do_fly_to = sim;
    }

    /// `skillweapons.json` e `itemtypes.json`: habilidade sem a arma certa não sai.
    pub fn carregar_armas(&mut self, habilidades: &str, itens: &str) -> Result<(), ErroArmas> {
        self.armas.carregar(habilidades, itens)
    }

    /// Para a barra de atalhos acinzentar a habilidade.
    #[must_use]
    pub fn habilidade_permitida(&self, skill_id: i32) -> bool {
        self.armas.permite(skill_id)
    }

    /// `dropmesh.json`: só os tipos de animação 1, 2 e 3 são arremessados.
    pub fn carregar_quedas(&mut self, json: &str) -> Result<(), serde_json::Error> {
        self.estados.animacoes = Some(crate::queda::animacoes(json)?);
        Ok(())
    }

    /// Ritmo dos clipes de correr e de andar por NPC.
    pub fn carregar_passadas(&mut self, passadas: impl Iterator<Item = (i32, [f64; 2])>) {
        self.passadas = passadas.collect();
        for i in 0..self.seres.lista.len() {
            let id = self.seres.lista[i].id;
            let Some(Aparencia::Npc(n)) = self.seres.aparencia(id) else {
                continue;
            };
            self.seres.lista[i].passadas = self.passada(n.npc_id);
        }
    }

    fn passada(&self, npc: Option<i32>) -> [f64; 2] {
        npc.and_then(|n| self.passadas.get(&n))
            .copied()
            .unwrap_or([1.0; 2])
    }

    /// Avisos para o jogador, na ordem.
    pub fn avisos(&mut self) -> std::vec::Drain<'_, Aviso> {
        self.avisos.drain(..)
    }

    /// Água e masmorra de um mapa carregado (`scene.json`), origem no canto L2 do mapa.
    pub fn colocar_cena(&mut self, origem: [f64; 2], agua: Vec<Agua>, piso: Option<f64>) {
        self.chao.colocar_cena(origem, agua, piso);
        self.reassentar();
    }

    pub fn tirar_cena(&mut self, origem: [f64; 2]) {
        self.chao.tirar_cena(origem);
    }

    /// Tabela de portas (`/gamedata/doors.json`).
    pub fn carregar_portas(&mut self, json: &str) -> Result<(), ErroPortas> {
        self.portas.carregar(json)
    }

    /// Portas a desenhar (anunciadas e as vizinhas ainda fechadas), já na abertura atual.
    pub fn portas(&self) -> impl Iterator<Item = Porta<'_>> {
        let perto = self.eu.servidor.map(|p| [f64::from(p[0]), f64::from(p[1])]);
        self.portas.visiveis(perto)
    }

    /// Caixa da malha de uma porta (espaço da porta, metros): passa a ser obstáculo.
    pub fn definir_caixa_da_porta(&mut self, door_id: i32, min: Vec3, max: Vec3) {
        self.portas.definir_caixa(door_id, min, max);
    }

    /// Tipo da arma de um item (`BOW`, `SWORD`...), pela tabela `itemtypes.json`.
    #[must_use]
    pub fn tipo_de_arma(&self, item_id: i32) -> Option<&str> {
        self.armas.tipo(item_id)
    }

    /// O objeto assado no mapa é substituído por uma porta viva: não desenhar.
    #[must_use]
    pub fn porta_assada(&self, gltf: &str, posicao: [f64; 3], rotacao: [f64; 3]) -> bool {
        self.portas.assada(gltf, posicao, rotacao)
    }

    pub fn giro_camera(&self) -> f32 {
        self.camera.giro() as f32
    }

    pub fn corpo(&self, id: i32) -> Option<&Corpo> {
        self.seres.ver(id)
    }

    pub fn aparencia(&self, id: i32) -> Option<&Aparencia> {
        self.seres.aparencia(id)
    }

    /// O golpe em curso, para acertar o ritmo do clipe (`corpo::planejar_golpe`).
    pub fn golpe(&self, id: i32) -> Option<Golpe> {
        let c = self.seres.ver(id)?;
        c.golpe.filter(|_| c.acao.is_some())
    }

    pub fn quedas(&self) -> &[Queda] {
        &self.quedas
    }

    pub fn alvo(&self) -> Option<i32> {
        self.alvo
    }

    /// Vida (atual, máxima) do ser, quando o servidor informou.
    pub fn vida(&self, id: i32) -> Option<(i32, i32)> {
        self.vida.get(&id).copied()
    }

    pub fn meu_id(&self) -> Option<i32> {
        self.eu.id
    }

    pub fn autofarm(&self) -> bool {
        self.eu.time == TIME_AUTOFARM
    }

    /// Destino clicado que ainda não foi alcançado, na cena (marca do chão).
    pub fn destino_clicado(&self) -> Option<Vec3> {
        self.eu.meta.map(|m| m.marca)
    }

    /// Pedidos para o gateway, na ordem.
    pub fn saidas(&mut self) -> std::vec::Drain<'_, Pedido> {
        self.filtrar_pedidos();
        self.saidas.drain(..)
    }

    /// Há um toque novo num ser (ou em nada) para avisar a página.
    pub fn tocou(&mut self) -> Option<Option<i32>> {
        self.tocou.take()
    }

    fn lugar(c: &Corpo) -> Lugar {
        let [x, y, z] = para_l2(c.pos);
        Lugar {
            id: c.id,
            x,
            y,
            z,
            rumo: rumo_do_giro(c.giro),
        }
    }

    fn meu_corpo(&self) -> Option<&Corpo> {
        self.eu.id.and_then(|id| self.seres.ver(id))
    }

    pub fn eu(&self) -> Option<Lugar> {
        self.meu_corpo().map(Self::lugar)
    }

    /// Nome do mapa onde estou.
    pub fn mapa(&self) -> String {
        self.eu().map(|l| mapa_em(l.x, l.y)).unwrap_or_default()
    }

    /// Todos menos eu, para o radar. Reaproveita o vetor.
    pub fn lugares(&self, para: &mut Vec<Lugar>) {
        para.clear();
        para.extend(
            self.seres
                .lista
                .iter()
                .filter(|c| Some(c.id) != self.eu.id)
                .map(Self::lugar),
        );
    }

    /// Cabeça do ser na tela (balões, placas).
    pub fn na_tela(&self, id: i32) -> Option<NaTela> {
        let c = self.seres.ver(id)?;
        let cabeca = c.visto() + DVec3::Y * (c.meia_altura * 2.0 * M * 1.1);
        let camera = self.camera_vista();
        let tela = self.controles.tela;
        let p = projetar(&camera, tela, cabeca.as_vec3());
        let ponto = p.unwrap_or(Vec2::ZERO);
        let dentro = p.is_some_and(|p| p.cmpge(Vec2::ZERO).all() && p.cmple(tela).all());
        Some(NaTela {
            id,
            x: ponto.x,
            y: ponto.y,
            distancia: camera.olho.distance(cabeca.as_vec3()),
            visivel: dentro && !c.escondido,
        })
    }

    /// Altura do chão em (x, z) para quem está na altura y, na cena.
    #[must_use]
    pub fn chao_sob(&self, p: glam::Vec3, cena: &dyn crate::Cenario) -> Option<f32> {
        let p = p.as_dvec3();
        self.piso(cena).altura(p.x, p.z, p.y).map(|h| h as f32)
    }

    fn piso<'a>(&'a self, cena: &'a dyn crate::Cenario) -> Piso<'a> {
        Piso {
            chao: &self.chao,
            cena,
        }
    }

    fn ponto_l2(x: Option<i32>, y: Option<i32>, z: Option<i32>) -> Option<DVec3> {
        Some(l2(x?, y?, z?))
    }
}
