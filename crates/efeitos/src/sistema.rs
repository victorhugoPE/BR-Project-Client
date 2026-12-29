//! A parte do quadro: junta o motor, as texturas e o pintor.
use crate::animadas::MalhasAnimadas;
use crate::cena::Cena;
use crate::desenho::chao::anel;
use crate::desenho::coleta::{Filas, Visao, animadas, flecha, malhas, raios, sprites};
use crate::desenho::filas::{ESTILO_LUZ_DO_MAPA, Fila, Ordem};
use crate::desenho::linhas;
use crate::desenho::pintor::Pintor;
use crate::desenho::texto::{Glifo, Tela, numeros};
use crate::desenho::texturas::Banco;
use crate::do_mapa::{
    DoMapa, PARTE_DO_CLIMA_CELULAR, PARTE_DO_CLIMA_PC, Regra, TETO_CELULAR, TETO_PC,
};
use crate::emissor::Estilo;
use crate::erro::ErroEfeitos;
use crate::evento::Evento;
use crate::fonte::{self, Atlas};
use crate::fumaca::{ALCANCE_CELULAR_M, ALCANCE_PC_M, Fumaca};
use crate::luzes::Claroes;
use crate::malhas::Malhas;
use crate::motor::{Motor, Nivel};
use crate::neblina::Neblina;
use crate::particulas::Particulas;
use placa::{Camera, Fase, Parte, Placa, wgpu};
use std::cell::Cell;

/// Fonte desenhada no maior tamanho dos números (24 px CSS).
const FONTE_CSS: f32 = 24.0;
/// O three ordena pelos objetos, que ficam no lugar do efeito: mais fundo antes.
fn ordem_em(visao: &Visao, lugar: glam::Vec3, serie: u32, emissor: u16) -> Ordem {
    let fundo = (visao.vista_projecao * lugar.extend(1.0)).w.max(0.0);
    Ordem {
        camada: 1,
        longe: u32::MAX - (fundo * 1000.0) as u32,
        serie,
        emissor,
    }
}

/// Só a fumaça (série 0) troca o Brighten por uma baforada em alfa (`fogSmokeMaterial`); os demais
/// emissores dos mapas clareiam como no cliente original.
fn estilo_no_mapa(serie: u32, estilo: Estilo) -> Option<u32> {
    match (serie, estilo) {
        (0, Estilo::Clareia) => Some(7),
        (1, Estilo::Translucido) => Some(ESTILO_LUZ_DO_MAPA),
        _ => None,
    }
}

/// O desenho de um emissor pelo tipo; `estilo` e `neblina` só valem para sprites.
fn emissor_de(
    s: &Particulas,
    visao: &Visao,
    (malhas_fixas, malhas_animadas): (&Malhas, &MalhasAnimadas),
    (banco, filas): (&mut Banco, &mut Filas),
    estilo: Option<u32>,
    neblina: Option<&Neblina>,
) {
    match s.def.k {
        Some(1) => malhas(s, banco, malhas_fixas, filas),
        Some(3) => raios(s, banco, visao, filas),
        Some(2) => animadas(s, banco, malhas_animadas, filas),
        _ => sprites(s, banco, visao, filas, estilo, neblina),
    }
}

pub struct Efeitos {
    pub motor: Motor,
    pub fumaca: Fumaca,
    /// Os demais emissores dos mapas, com teto por aparelho.
    pub do_mapa: DoMapa,
    /// Luz do mundo (linear) sobre fumaça e transparências; branco de dia.
    pub luz_do_mundo: [f32; 3],
    /// Neblina sobre a fumaça das chaminés (o cliente anterior não a põe nos outros efeitos).
    pub neblina: Option<Neblina>,
    banco: Banco,
    malhas: Malhas,
    claroes: Claroes,
    animadas: MalhasAnimadas,
    pintor: Pintor,
    filas: Filas,
    letras: Fila<Glifo>,
    atlas: Option<Atlas>,
    fonte: Vec<u8>,
    tela: Tela,
    escala: f32,
    alvo_desde: (Option<i32>, f64),
    desenhos: Cell<u32>,
}

impl Efeitos {
    #[must_use]
    pub fn novo(placa: &Placa, nivel: Nivel) -> Self {
        let pintor = Pintor::novo(placa);
        let mut motor = Motor::default();
        motor.nivel = nivel;
        let mut fumaca = Fumaca::default();
        let (teto, alcance, clima) = if nivel == Nivel::Baixo {
            fumaca.alcance = ALCANCE_CELULAR_M;
            (TETO_CELULAR, ALCANCE_CELULAR_M, PARTE_DO_CLIMA_CELULAR)
        } else {
            (TETO_PC, ALCANCE_PC_M, PARTE_DO_CLIMA_PC)
        };
        let mut do_mapa = DoMapa::novo(Regra::com_teto(teto), alcance);
        do_mapa.parte_do_clima = clima;
        let mut banco = Banco::default();
        // Um ponto branco não falha; se falhasse, só as cercas ficariam sem desenho.
        let _ = banco.receber_rgba(placa, &pintor.ligacao(), linhas::BRANCO, (1, 1), &[255; 4]);
        Self {
            motor,
            fumaca,
            do_mapa,
            luz_do_mundo: [1.0; 3],
            neblina: None,
            banco,
            malhas: Malhas::default(),
            claroes: Claroes::default(),
            animadas: MalhasAnimadas::default(),
            pintor,
            filas: Filas::default(),
            letras: Fila::default(),
            atlas: None,
            fonte: Vec::new(),
            tela: Tela {
                largura: 1.0,
                altura: 1.0,
            },
            escala: 1.0,
            alvo_desde: (None, 0.0),
            desenhos: Cell::new(0),
        }
    }

    /// `skillmesh.json` e `skillmesh.bin`.
    pub fn carregar_malhas(
        &mut self,
        placa: &Placa,
        json: &[u8],
        bin: &[u8],
    ) -> Result<(), ErroEfeitos> {
        let mut novas = Malhas::carregar(json, bin)?;
        // Não perde o que já foi acrescentado (flecha, malhas dos mapas).
        novas.juntar(&self.malhas);
        self.trocar_malhas(placa, novas);
        Ok(())
    }

    /// O segundo par, no formato do `skillmesh`, com as malhas dos emissores dos mapas; pode vir
    /// antes ou depois do `skillmesh`.
    pub fn carregar_malhas_do_mapa(
        &mut self,
        placa: &Placa,
        json: &[u8],
        bin: &[u8],
    ) -> Result<(), ErroEfeitos> {
        let mut todas = std::mem::take(&mut self.malhas);
        let r = Malhas::carregar(json, bin).map(|m| todas.juntar(&m));
        self.trocar_malhas(placa, todas);
        r
    }

    fn trocar_malhas(&mut self, placa: &Placa, malhas: Malhas) {
        self.malhas = malhas;
        self.pintor.malhas(placa, &self.malhas);
        self.do_mapa.por_medir = true;
    }

    /// `vertmesh.json` e `vertmesh.bin` (partículas de VertMeshEmitter).
    pub fn carregar_malhas_animadas(
        &mut self,
        placa: &Placa,
        json: &[u8],
        bin: &[u8],
    ) -> Result<(), ErroEfeitos> {
        let mut novas = MalhasAnimadas::carregar(json, bin)?;
        novas.juntar(&self.animadas);
        self.trocar_animadas(placa, novas);
        Ok(())
    }

    /// Como `carregar_malhas_do_mapa`, para o formato do `vertmesh`.
    pub fn carregar_malhas_animadas_do_mapa(
        &mut self,
        placa: &Placa,
        json: &[u8],
        bin: &[u8],
    ) -> Result<(), ErroEfeitos> {
        let mut todas = std::mem::take(&mut self.animadas);
        let r = MalhasAnimadas::carregar(json, bin).map(|m| todas.juntar(&m));
        self.trocar_animadas(placa, todas);
        r
    }

    fn trocar_animadas(&mut self, placa: &Placa, animadas: MalhasAnimadas) {
        self.animadas = animadas;
        self.pintor.malhas_animadas(placa, &self.animadas);
        self.do_mapa.por_medir = true;
    }

    /// A flecha do arco (`/characters/weapons/models/wooden_arrow_m00_et.gltf` e `.bin`); chame
    /// depois de `carregar_malhas`.
    pub fn carregar_flecha(
        &mut self,
        placa: &Placa,
        gltf: &[u8],
        bin: &[u8],
    ) -> Result<(), ErroEfeitos> {
        self.malhas.acrescentar_flecha(gltf, bin)?;
        self.pintor.malhas(placa, &self.malhas);
        Ok(())
    }

    /// Textura já decodificada (RGBA sRGB), para o que não tem KTX2 nativo na placa (a flecha no
    /// computador).
    pub fn receber_textura_rgba(
        &mut self,
        placa: &Placa,
        nome: &str,
        (largura, altura): (u32, u32),
        rgba: &[u8],
    ) -> Result<(), ErroEfeitos> {
        self.banco
            .receber_rgba(placa, &self.pintor.ligacao(), nome, (largura, altura), rgba)
    }

    /// A textura original no lugar da cor provisória (a flecha, que não vem em `/fx-ktx2/`).
    pub fn trocar_textura(
        &mut self,
        placa: &Placa,
        nome: &str,
        formato: placa::ktx2::Formato,
        lado: (u32, u32),
        niveis: &[&[u8]],
    ) -> Result<(), ErroEfeitos> {
        let ligacao = self.pintor.ligacao();
        self.banco
            .trocar(placa, &ligacao, nome, formato, lado, niveis)
    }

    /// `Lineage2-latin.ttf`, para os números.
    pub fn carregar_fonte(&mut self, placa: &Placa, ttf: &[u8]) -> Result<(), ErroEfeitos> {
        self.fonte = ttf.to_vec();
        self.refazer_atlas(placa)
    }

    fn refazer_atlas(&mut self, placa: &Placa) -> Result<(), ErroEfeitos> {
        let atlas = fonte::montar(&self.fonte, FONTE_CSS * self.escala)
            .ok_or(ErroEfeitos::Formato("fonte"))?;
        self.pintor.atlas(placa, &atlas);
        self.atlas = Some(atlas);
        Ok(())
    }

    /// Tamanho da tela em pixels CSS e pixels reais por pixel CSS.
    pub fn definir_tela(&mut self, placa: &Placa, largura: f32, altura: f32, escala: f32) {
        self.tela = Tela {
            largura: largura.max(1.0),
            altura: altura.max(1.0),
        };
        let escala = escala.clamp(0.5, 3.0);
        if (escala - self.escala).abs() > 0.01 {
            self.escala = escala;
            if !self.fonte.is_empty() {
                // A fonte já foi aceita uma vez.
                let _ = self.refazer_atlas(placa);
            }
        }
    }

    /// Texturas que faltam (`Pacote/nome`). No servidor, a chave no `/fx-ktx2/manifest.json` é
    /// `/native_utx/Pacote/nome`, e o arquivo nativo é `<path sem .ktx2>.astc|bc7.ktx2`.
    pub fn texturas_faltando(&mut self) -> Vec<String> {
        self.banco.faltando()
    }

    pub fn receber_textura(
        &mut self,
        placa: &Placa,
        nome: &str,
        ktx2: &[u8],
    ) -> Result<(), ErroEfeitos> {
        self.banco
            .receber(placa, &self.pintor.ligacao(), nome, ktx2)
    }

    /// O download ou a leitura de uma textura pedida falhou: ela volta a ser pedida, poucas vezes.
    pub fn textura_falhou(&mut self, nome: &str) {
        self.banco.falhou(nome);
    }

    pub fn receber(&mut self, ev: &Evento, cena: &dyn Cena) {
        self.motor.receber(ev, cena);
    }

    /// Um passo de simulação e a montagem das instâncias; uma vez por quadro, antes de desenhar.
    pub fn avancar(&mut self, dt: f32, camera: &Camera, cena: &dyn Cena) {
        self.motor.avancar(dt, cena);
        if self.do_mapa.por_medir || self.fumaca.por_medir {
            self.do_mapa.medir(&self.malhas, &self.animadas);
            self.do_mapa.calar_repetidos(&self.fumaca);
            self.fumaca.por_medir = false;
        }
        if let Some(eu) = cena.corpo(self.motor.eu) {
            let vp = &camera.vista_projecao;
            // Um nascimento por quadro, somando os dois.
            let nasceu = self.fumaca.atualizar(dt, eu.pes, vp, true);
            self.do_mapa.atualizar(dt, eu.pes, vp, !nasceu);
        }
        if self.alvo_desde.0 != self.motor.alvo {
            self.alvo_desde = (self.motor.alvo, self.motor.agora);
        }
        self.montar(camera, cena);
        let visiveis = self
            .motor
            .efeitos
            .iter()
            .filter(|e| e.dono.is_none_or(|d| !cena.escondido(d)));
        self.claroes.atualizar(visiveis, &self.banco, dt);
    }

    /// As luzes das magias neste quadro, para o `Mundo` juntar às dele.
    #[must_use]
    pub fn luzes(&self) -> &[placa::Candidata] {
        self.claroes.luzes()
    }

    fn montar(&mut self, camera: &Camera, cena: &dyn Cena) {
        let visao = Visao::de(camera.vista_projecao, camera.olho);
        self.filas.limpar(self.motor.nivel.max_particulas());
        self.letras.limpar();
        if let (Some(alvo), desde) = self.alvo_desde {
            let t = (self.motor.agora - desde) as f32;
            // `renderOrder` -1 no cliente anterior: antes de todo efeito.
            self.filas.ordem(Ordem::default());
            anel(alvo, t, cena, &mut self.banco, &visao, &mut self.filas);
        }
        // Os mais novos primeiro: se o limite apertar, saem os velhos.
        for e in self.motor.efeitos.iter().rev() {
            if e.dono.is_some_and(|d| cena.escondido(d)) || visao.fora(e.pos, 4.0) {
                continue;
            }
            for (emissor, s) in (0u16..).zip(&e.emissores) {
                self.filas.ordem(ordem_em(&visao, e.pos, e.serie, emissor));
                let destino = (&mut self.banco, &mut self.filas);
                emissor_de(
                    s,
                    &visao,
                    (&self.malhas, &self.animadas),
                    destino,
                    None,
                    None,
                );
            }
        }
        self.filas.ordem(Ordem {
            camada: 1,
            ..Default::default()
        });
        let agora = self.motor.agora;
        for f in self.motor.flechas.iter().filter(|f| f.visivel(agora)) {
            if !cena.escondido(f.de) {
                flecha(f, &mut self.banco, &self.malhas, &mut self.filas);
            }
        }
        for (serie, fonte) in [(0, &self.fumaca), (1, &self.do_mapa)] {
            for (n, a) in (0u16..).zip(&fonte.atores) {
                let Some(s) = a.particulas.as_ref().filter(|_| a.visivel) else {
                    continue;
                };
                self.filas.ordem(ordem_em(&visao, s.dono.pos, serie, n));
                let estilo = estilo_no_mapa(serie, s.def.estilo());
                let destino = (&mut self.banco, &mut self.filas);
                let malhas = (&self.malhas, &self.animadas);
                emissor_de(s, &visao, malhas, destino, estilo, self.neblina.as_ref());
            }
        }
        self.filas.ordem(Ordem {
            camada: 1,
            ..Default::default()
        });
        let resolucao = glam::Vec2::new(self.tela.largura, self.tela.altura) * self.escala;
        linhas::cercas(
            self.motor.cercas.segmentos(),
            &mut self.banco,
            &visao,
            resolucao,
            &mut self.filas,
        );
        if let Some(a) = &self.atlas {
            numeros(
                &self.motor.numeros,
                &camera.vista_projecao,
                a,
                self.tela,
                self.motor.agora,
                &mut self.letras,
            );
        }
    }

    /// Desenhos feitos no último quadro.
    #[must_use]
    pub fn desenhos(&self) -> u32 {
        self.desenhos.get()
    }

    #[must_use]
    pub fn particulas(&self) -> usize {
        self.filas.particulas
    }

    #[must_use]
    pub fn bytes_de_textura(&self) -> usize {
        self.banco.bytes
    }
}

impl Parte for Efeitos {
    fn preparar(&mut self, placa: &Placa, _camera: &Camera) {
        let cor = self.neblina.map_or([0.0; 3], |n| n.cor);
        self.pintor.luz(placa, self.luz_do_mundo, cor);
        self.filas.quadrados.subir(placa);
        self.filas.tiras.subir(placa);
        self.filas.objetos.subir(placa);
        self.filas.animados.subir(placa);
        self.filas.intercalar();
        self.letras.subir(placa);
        self.desenhos.set(0);
    }

    fn desenhar(&self, fase: Fase, passe: &mut wgpu::RenderPass<'_>) {
        let n = self.pintor.desenhar(
            fase,
            passe,
            &self.banco,
            (&self.malhas, &self.animadas),
            &self.filas,
        );
        self.desenhos.set(self.desenhos.get() + n);
    }

    fn sobre(&self, passe: &mut wgpu::RenderPass<'_>) {
        let n = self.pintor.letras(passe, &self.letras);
        self.desenhos.set(self.desenhos.get() + n);
    }
}
