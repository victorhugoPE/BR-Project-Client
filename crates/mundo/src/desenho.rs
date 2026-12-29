//! `placa::Parte`: os valores do quadro, o corte e a ordem do desenho.
use crate::ambiente::{ceu, dia, linear, neblina, rampas};
use crate::chao::Limites;
use crate::corte::Visao;
use crate::entrada::LuzDoMapa;
use crate::globais::{Globais, LUZES};
use crate::luz::{LuzDaCena, LuzesLocais};
use crate::mundo::{Contadores, Detalhe, Mundo, Nivel};
use crate::vagalumes;
use glam::{Vec3, Vec4};
use placa::{Camera, Fase, Parte, Placa};

const LUZ_DAS_FOLHAS: Vec3 = Vec3::new(0.5, 1.0, 0.35);
const ALCANCE_DOS_OBJETOS: f32 = 300.0;
const FOLGA_DA_NEBLINA: f32 = 40.0;
const TRANSICAO_DA_CHUVA: f32 = 3.0;
/// 1/s: cobertura de nuvens e modo de neblina.
const PASSO_DAS_NUVENS: f32 = 4.0;
const PASSO_DA_NEBLINA: f32 = 0.8;
/// `redSky` do cliente anterior (`world-events.js`), sobre o sol branco.
const SOL_VERMELHO: u32 = 0x00ff_2222;
const TRANSICAO_DO_VERMELHO: f32 = 1.0;
/// `RAIN_SKY` do `daynight.js`.
const CEU_DE_CHUVA: Vec3 = Vec3::new(0.55, 0.58, 0.62);

impl Nivel {
    #[must_use]
    pub const fn de_sempre(self) -> Detalhe {
        match self {
            Self::Celular => Detalhe::Medio,
            Self::Computador => Detalhe::Avancado,
        }
    }

    /// Onde a neblina começa a fechar o mundo e onde fecha (m).
    #[must_use]
    pub fn borda(self, detalhe: Detalhe) -> [f32; 2] {
        match (self, detalhe) {
            (Self::Celular, Detalhe::Lite) => [80.0, 140.0],
            (Self::Celular, Detalhe::Medio) => [120.0, 200.0],
            (Self::Celular, Detalhe::Avancado) => [200.0, 320.0],
            (Self::Computador, Detalhe::Lite) => [140.0, 230.0],
            (Self::Computador, Detalhe::Medio) => [220.0, 350.0],
            (Self::Computador, Detalhe::Avancado) => [300.0, 480.0],
        }
    }

    #[must_use]
    pub fn alcance_dos_objetos(self, detalhe: Detalhe) -> f32 {
        ALCANCE_DOS_OBJETOS.min(self.borda(detalhe)[1] + FOLGA_DA_NEBLINA)
    }

    #[must_use]
    pub fn limites_do_chao(self, d: Detalhe) -> Limites {
        let (assado, detalhe) = match (self, d) {
            (Self::Celular, Detalhe::Lite) => (40.0, [50.0, 90.0]),
            (Self::Celular, Detalhe::Medio) => (90.0, [100.0, 170.0]),
            (Self::Celular, Detalhe::Avancado) => (130.0, [130.0, 230.0]),
            (Self::Computador, Detalhe::Lite) => (70.0, [90.0, 170.0]),
            (Self::Computador, Detalhe::Medio) => (120.0, [120.0, 220.0]),
            (Self::Computador, Detalhe::Avancado) => (170.0, [160.0, 300.0]),
        };
        Limites {
            assado,
            neblina: self.borda(d)[1],
            detalhe,
        }
    }
}

fn cor_srgb([r, g, b]: [u8; 3]) -> Vec3 {
    linear(u32::from(r) << 16 | u32::from(g) << 8 | u32::from(b))
}

fn v4(v: Vec3, w: f32) -> [f32; 4] {
    Vec4::from((v, w)).to_array()
}

impl Mundo {
    /// Os mapas a desenhar; a medida `?perf=1` pode pedir só o do centro.
    fn mapas_da_medida(&self) -> impl Iterator<Item = &crate::mundo::Mapa> {
        let centro = self.ocultar.vizinhos_de.as_deref();
        self.mapas
            .iter()
            .filter(move |(nome, _)| centro.is_none_or(|c| c == nome.as_str()))
            .map(|(_, m)| m)
    }

    fn globais(&mut self, placa: &Placa, camera: &Camera) -> (Globais, ceu::Ceu, neblina::Neblina) {
        let piso = f32::from(u8::from(
            self.desenho_do_chao.piso != crate::chao::Piso::Atual,
        ));
        let dt = self
            .tempo_anterior
            .map_or(f32::INFINITY, |t| (camera.tempo - t).clamp(0.0, 0.5));
        self.tempo_anterior = Some(camera.tempo);
        self.chuva.segura_o_chao = dt.is_finite() && !self.tempo.molhado;
        self.chuva.avancar(dt);
        let passo = (dt / TRANSICAO_DA_CHUVA).min(1.0);
        self.chuva_atual += (self.chuva.ceu_fechado() - self.chuva_atual).clamp(-passo, passo);
        self.escolher_tempo(placa, passo);
        let passo = (dt / TRANSICAO_DO_VERMELHO).min(1.0);
        let alvo = f32::from(u8::from(self.clima.sol_vermelho));
        self.vermelho_atual += (alvo - self.vermelho_atual).clamp(-passo, passo);
        let alvo = f32::from(u8::from(self.cidade));
        self.cidade_atual += (alvo - self.cidade_atual) * (dt * 1.5).min(1.0);

        let ambiente = self.luz_do_mapa.ambiente.map(Vec3::from_array);
        let mut luzes = if self.masmorra {
            dia::masmorra(ambiente)
        } else {
            dia::luzes(
                self.ambientes.as_ref(),
                ambiente,
                self.hora,
                self.chuva_atual,
            )
        };
        if !self.masmorra {
            luzes.sol *= Vec3::ONE.lerp(linear(SOL_VERMELHO), self.vermelho_atual);
        }
        let mut ceu = ceu::calcular(
            self.hora,
            camera.tempo,
            self.chuva_atual,
            // Só o resto do ciclo de 8 dias: o número inteiro não cabe em f32.
            (self.dia_de_jogo % 8.0) as f32,
        );
        let escolhida = self.clima.nuvens;
        let quer = ceu::cobertura(camera.tempo, self.chuva_atual, escolhida);
        let cobertura = self.cobertura_atual.map_or(quer, |c| {
            c + (quer - c) * (dt * PASSO_DAS_NUVENS).min(1.0) * 0.25
        });
        self.cobertura_atual = Some(cobertura);
        ceu.cobertura = cobertura;
        ceu.cirros = ceu::cirros(self.chuva_atual, escolhida);
        let noite = if self.masmorra { 0.0 } else { ceu.noite };
        luzes = dia::anoitecer(luzes, noite);
        let (mut nev, reta) = self.neblina(&ceu, camera, dt);
        nev.cor = dia::luar(nev.cor, noite);
        let inv = camera.vista_projecao.inverse();
        // Base da vista (sem o espelho) para a luz das folhas, que no cliente anterior gira com a câmera.
        let frente =
            (inv.project_point3(Vec3::new(0.0, 0.0, 0.5)) - camera.olho).normalize_or(Vec3::NEG_Z);
        let direita = frente.cross(Vec3::Y).normalize_or(Vec3::X);
        let l = LUZ_DAS_FOLHAS.normalize();
        let folha = direita * l.x + direita.cross(frente) * l.y - frente * l.z;
        let (atual, proxima, mistura) = rampas::luz_gravada(self.hora);

        let computador = self.nivel == Nivel::Computador;
        self.luz = LuzDaCena::de(&luzes, &ceu, &nev, !computador);
        if reta {
            self.luz.nevoa = Some((nev.borda[0], nev.borda[1]));
            self.luz.atmosfera = None;
        }
        let [aldeia, dourado] = vagalumes::aceso(self.hora);
        let mut g = Globais {
            inv_vp: inv.to_cols_array_2d(),
            sol_dir: v4(
                luzes.sol_dir,
                match (computador, self.detalhe) {
                    (false, _) => 0.0,
                    (true, Detalhe::Avancado) => 2.0,
                    (true, _) => 1.0,
                },
            ),
            sol_cor: v4(luzes.sol, dourado),
            ambiente: v4(luzes.ambiente, 0.0),
            hemi_ceu: v4(luzes.hemisferio_ceu, 0.0),
            hemi_chao: v4(luzes.hemisferio_chao, 0.0),
            tinta: v4(
                luzes.tinta,
                self.relogio_do_cenario.unwrap_or(camera.tempo) % 3600.0,
            ),
            nev: [
                nev.densidade,
                nev.queda,
                nev.base_y,
                f32::from(u8::from(reta)),
            ],
            nev_sol: v4(ceu.sol, nev.espalhamento * ceu.sol_visivel),
            nev_cor_sol: v4(ceu.cores[2], nev.opacidade_max),
            nev_borda: [
                nev.borda[0],
                nev.borda[1],
                nev.limpo,
                self.nivel.limites_do_chao(self.detalhe).detalhe[0],
            ],
            nev_cor: v4(nev.cor, 0.0),
            folha: v4(folha, f32::from(u8::from(self.amostras))),
            foco: v4(self.foco.unwrap_or(camera.olho), noite),
            luz: [f32::from(atual), f32::from(proxima), mistura, piso],
            agua: v4(
                dia::luar(ceu.cores[0], noite),
                f32::from(u8::from(self.desenho_da_agua.animada())),
            ),
            encanto: vagalumes::encanto(aldeia, self.masmorra, camera.olho),
            encanto_centro: v4(vagalumes::ARVORE, vagalumes::forca(noite)),
            chuva: self.molhado(),
            tempo_ruim: if self.masmorra {
                [0.0; 4]
            } else {
                [self.chuva_atual, self.tempo.nos_predios, 0.0, 0.0]
            },
            lampada_pos: [[0.0; 4]; LUZES],
            lampada_cor: [[0.0; 4]; LUZES],
        };
        if self.ocultar.luzes {
            return (g, ceu, nev);
        }
        if self.masmorra {
            self.luzes_da_masmorra(camera, &mut g);
        }
        let tempo = self.relogio_do_cenario.unwrap_or(camera.tempo);
        self.acender(camera.olho, tempo, dt, &mut g);
        (g, ceu, nev)
    }

    /// Masmorra não molha.
    fn molhado(&self) -> [f32; 4] {
        let c = &self.chuva;
        if self.masmorra {
            return [0.0; 4];
        }
        [
            c.molhado,
            c.pocas,
            c.atual.aneis,
            f32::from(u8::from(c.coberta >= 0.5)),
        ]
    }

    /// A neblina do quadro e se ela é reta pela profundidade da vista (masmorra e modo
    /// `original`) ou a atmosférica.
    fn neblina(&mut self, ceu: &ceu::Ceu, camera: &Camera, dt: f32) -> (neblina::Neblina, bool) {
        let base = self.foco.map_or(camera.olho.y - 4.0, |f| f.y);
        let luz = self.luz_do_mapa;
        let do_mapa = luz.neblina_cor.map(cor_srgb);
        // A cor crua do mapa (`ZoneInfo`) na hora, com o cinza da chuva.
        let crua = || {
            let cor = do_mapa.unwrap_or_else(|| cor_srgb([128; 3]));
            let hora = if self.clima.nevoa_por_hora {
                dia::fator_da_neblina(self.ambientes.as_ref(), self.hora)
            } else {
                Vec3::ONE
            };
            cor * hora * Vec3::ONE.lerp(CEU_DE_CHUVA, self.chuva_atual)
        };
        let alvo = self.clima.nevoa.alvo(self.hora);
        let modo = alvo.map(|a| {
            let k = (dt * PASSO_DA_NEBLINA).min(1.0);
            self.modo_atual.map_or(a, |m| m.rumo(a, k))
        });
        self.modo_atual = modo.or(self.modo_atual);
        let mut nev = match modo {
            Some(m) => neblina::calcular(
                m,
                self.chuva.atual.umidade,
                self.cidade_atual,
                base,
                self.nivel.borda(self.detalhe),
                ceu.horizonte(),
                do_mapa,
            ),
            None => neblina::desligada(crua(), base),
        };
        if self.masmorra {
            (nev.cor, nev.borda) = neblina::de_masmorra(&luz);
            return (nev, true);
        }
        if self.clima.nevoa == neblina::Escolha::Original {
            let (_, borda) = neblina::de_masmorra(&LuzDoMapa {
                neblina_ligada: true,
                ..luz
            });
            nev.borda = borda;
            return (nev, true);
        }
        (nev, false)
    }

    #[must_use]
    pub fn contadores(&self) -> Contadores {
        let mut c = Contadores::default();
        let mut somar = |(d, t): (u32, u64)| {
            c.desenhos += d;
            c.triangulos += t;
        };
        for m in self.mapas.values() {
            if let Some(x) = &m.chao {
                somar(x.contagem());
            }
            if let Some(x) = &m.predios {
                somar(x.contagem());
            }
            for x in &m.objetos {
                somar(x.carga.contagem());
            }
            if let Some(x) = &m.agua {
                somar(x.contagem());
            }
            if let Some(x) = &m.grama {
                somar(x.contagem());
            }
        }
        somar(self.raios.contagem());
        somar(self.halos.contagem());
        somar(self.vagalumes.contagem());
        somar(self.pingos.contagem());
        if self.ceu.is_some() && !self.masmorra {
            somar((1, 1));
        }
        for m in self.mapas.values() {
            if let Some(x) = &m.chao {
                c.bytes_textura += x.bytes_textura;
                c.bytes_geometria += x.bytes_geometria;
            }
            if let Some(x) = &m.predios {
                c.bytes_textura += x.bytes_textura;
                c.bytes_geometria += x.bytes_geometria;
            }
            for x in &m.objetos {
                c.bytes_textura += x.carga.bytes_textura;
                c.bytes_geometria += x.carga.bytes_geometria;
            }
            if let Some(x) = &m.agua {
                c.bytes_textura += x.bytes_textura;
            }
            if let Some(x) = &m.grama {
                c.bytes_textura += x.bytes_textura;
                c.bytes_geometria += x.bytes_geometria;
                c.tufos_de_grama += x.total;
            }
        }
        c.bytes_textura += self.ceu.as_ref().map_or(0, |x| x.bytes_textura);
        c
    }
}

impl Parte for Mundo {
    fn receber_sombra(&mut self, placa: &Placa, recepcao: &placa::Recepcao) {
        self.comum.receber_sombra(&placa.device, recepcao);
    }

    fn revisao_parada(&self) -> u64 {
        self.revisao_das_sombras()
    }

    fn projetar(
        &mut self,
        placa: &Placa,
        vista: &placa::VistaDaLuz<'_>,
        passe: &mut wgpu::RenderPass<'_>,
    ) {
        self.projetar_parado(placa, vista, passe);
    }

    fn preparar(&mut self, placa: &Placa, camera: &Camera) {
        self.enviar_do_quadro(placa);
        let (g, ceu, nev) = self.globais(placa, camera);
        self.locais = LuzesLocais::de(&g, self.masmorra);
        self.luzes.para_os_seres(&mut self.locais);
        placa
            .queue
            .write_buffer(&self.comum.buffer, 0, bytemuck::bytes_of(&g));
        let visao = Visao::de(camera.vista_projecao);
        let mut limites = self.nivel.limites_do_chao(self.detalhe);
        // Sem neblina atmosférica fechando na borda, os objetos vão até o alcance do jogo.
        limites.neblina = g.nev_borda[1];
        let alcance = ALCANCE_DOS_OBJETOS.min(g.nev_borda[1] + FOLGA_DA_NEBLINA);
        let (alcance, limites) = if self.masmorra {
            (
                self.nivel.alcance_dos_objetos(self.detalhe),
                self.nivel.limites_do_chao(self.detalhe),
            )
        } else {
            (alcance, limites)
        };
        let foco = self.foco.unwrap_or(camera.olho);
        for m in self.mapas.values_mut() {
            if let Some(c) = &mut m.chao {
                c.preparar(
                    placa,
                    &mut self.desenho_do_chao,
                    &self.comum.layout,
                    &visao,
                    camera.olho,
                    limites,
                );
            }
            if let Some(p) = &mut m.predios {
                p.preparar(&visao, camera.olho, alcance);
            }
            for o in &mut m.objetos {
                o.carga.preparar(&visao, camera.olho, alcance);
            }
            if let Some(g) = &mut m.grama {
                g.preparar(&visao, foco);
            }
        }
        let lampioes = self
            .mapas
            .values()
            .filter(|_| self.com_halos && self.clima.lampadas)
            .flat_map(|m| &m.lampioes);
        let brilhos = self
            .mapas
            .values()
            .filter(|_| self.clima.lampadas && !self.masmorra)
            .flat_map(|m| &m.postes.brilhos);
        let copas = self
            .mapas
            .values()
            .filter(|_| self.clima.raios && !self.masmorra)
            .flat_map(|m| &m.objetos)
            .flat_map(|o| &o.copas);
        self.raios.preparar(
            placa,
            &self.comum.layout,
            copas,
            foco,
            Vec3::new(g.sol_dir[0], g.sol_dir[1], g.sol_dir[2]),
            (self.hora, self.chuva_atual),
            self.nivel,
        );
        self.halos.preparar(
            placa,
            &self.comum.layout,
            lampioes,
            brilhos,
            camera.olho,
            self.hora,
        );
        self.vagalumes.preparar(
            placa,
            &self.comum.layout,
            camera.olho,
            self.nivel,
            self.masmorra || !self.clima.lampadas,
        );
        self.pingos.preparar(
            placa,
            &self.comum.layout,
            &self.chuva,
            Vec3::new(g.nev_cor[0], g.nev_cor[1], g.nev_cor[2]),
            self.relogio_do_cenario.unwrap_or(camera.tempo),
            self.nivel == Nivel::Celular,
        );
        if let (Some(c), false) = (&self.ceu, self.masmorra || self.ocultar.ceu) {
            c.preparar(
                placa,
                &ceu,
                &nev,
                camera.tempo,
                self.nivel == Nivel::Celular,
            );
        }
    }

    fn desenhar(&self, fase: Fase, passe: &mut wgpu::RenderPass<'_>) {
        passe.set_bind_group(1, &self.comum.grupo, &[]);
        let objetos = |passe: &mut wgpu::RenderPass<'_>| {
            if self.ocultar.objetos {
                return;
            }
            for o in self.mapas_da_medida().flat_map(|m| &m.objetos) {
                o.carga.desenhar(&self.desenho_de_objetos, fase, passe);
            }
        };
        let chao = |passe: &mut wgpu::RenderPass<'_>| {
            if self.ocultar.chao {
                return;
            }
            for c in self.mapas_da_medida().filter_map(|m| m.chao.as_ref()) {
                c.desenhar(&self.desenho_do_chao, passe);
            }
        };
        if self.amostras {
            if fase == Fase::Opaco {
                chao(passe);
            }
            return;
        }
        match fase {
            // O chão por último: o que os prédios e objetos cobrem não é pintado.
            Fase::Opaco => {
                let predios = self.mapas_da_medida().filter_map(|m| m.predios.as_ref());
                for p in predios.filter(|_| !self.ocultar.objetos) {
                    p.desenhar(self.desenho_de_predios(), passe);
                }
                objetos(passe);
                chao(passe);
            }
            Fase::Recortado => {
                objetos(passe);
                if let (Some(c), false) = (&self.ceu, self.masmorra || self.ocultar.ceu) {
                    c.desenhar(passe);
                }
            }
            Fase::Transparente => {
                for g in self
                    .mapas_da_medida()
                    .filter_map(|m| m.grama.as_ref())
                    .filter(|_| self.clima.grama)
                {
                    g.desenhar(passe);
                }
                objetos(passe);
                // A água do cliente anterior tem `renderOrder` 1: sai depois de tudo que é misturado, mesmo do
                // que está atrás dela (os canais de Heine têm a malha azul por baixo da lâmina).
                let aguas = self.mapas_da_medida().filter_map(|m| m.agua.as_ref());
                for a in aguas.filter(|_| !self.ocultar.agua) {
                    a.desenhar(&self.desenho_da_agua, passe);
                }
                self.raios.desenhar(passe);
                self.halos.desenhar(passe);
                self.vagalumes.desenhar(passe);
                self.pingos.desenhar(passe);
            }
        }
    }
}
