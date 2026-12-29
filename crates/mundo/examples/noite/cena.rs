//! Uma cena de `cenas.json` (posições L2) e o mundo montado para ela.
use crate::Res;
use crate::carga::DadosDoJogo;
use contratos::medidas::l2_para_cena;
use glam::Vec3;
use mundo::{Mundo, Nivel};
use placa::{Camera, Opcoes, Parte, Placa, Pos, Quadro};
use serde_json::Value;
use std::time::Instant;

pub struct Cena {
    pub nome: String,
    pub mapa: String,
    pub olho: Vec3,
    pub alvo: Vec3,
    pub horas: Vec<f32>,
    pub dados: Value,
}

pub fn ponto(v: &Value) -> Vec3 {
    let n = |i: usize| v[i].as_f64().unwrap_or(0.0) as f32;
    l2_para_cena(n(0), n(1), n(2))
}

pub fn ler(arquivo: &str) -> Res<Vec<Cena>> {
    let v: Value = serde_json::from_slice(&std::fs::read(arquivo)?)?;
    Ok(v.as_array()
        .ok_or("cenas: esperava uma lista")?
        .iter()
        .map(|c| Cena {
            nome: c["nome"].as_str().unwrap_or("cena").into(),
            mapa: c["mapa"].as_str().unwrap_or("22_22").into(),
            olho: ponto(&c["olho"]),
            alvo: ponto(&c["alvo"]),
            horas: c["horas"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|h| h.as_f64().map(|h| h as f32))
                .collect(),
            dados: c.clone(),
        })
        .collect())
}

pub struct Ambiente {
    pub placa: Placa,
    pub do_jogo: DadosDoJogo,
    pub quadro: Quadro,
    pub computador: bool,
    pub tamanho: (u32, u32),
}

impl Ambiente {
    pub fn abrir(computador: bool) -> Res<Self> {
        let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras: 4 }))?;
        let placa = if computador {
            placa
        } else {
            placa.escrevendo_srgb()
        };
        let astc = !computador && placa.capacidades().astc;
        let do_jogo = DadosDoJogo::abrir(crate::apoio::DADOS.into(), astc)?;
        let mut quadro = Quadro::novo(&placa);
        quadro.pos = computador.then(Pos::default);
        // Celular: 915x412 com dpr 1.4.
        let tamanho = if computador { (1366, 768) } else { (1281, 577) };
        Ok(Self {
            placa,
            do_jogo,
            quadro,
            computador,
            tamanho,
        })
    }

    pub fn camera(&self, c: &Cena) -> Camera {
        Camera::olhando(
            c.olho,
            c.alvo,
            65f32.to_radians(),
            self.tamanho.0 as f32 / self.tamanho.1 as f32,
            0.1,
            30.0,
        )
    }

    pub fn mundo(&mut self, c: &Cena, hora: f32) -> Res<Mundo> {
        let nivel = if self.computador {
            Nivel::Computador
        } else {
            Nivel::Celular
        };
        let mut mundo = Mundo::novo(&self.placa, nivel);
        self.do_jogo.ambiente(&self.placa, &mut mundo)?;
        mundo.foco(c.alvo);
        mundo.hora(hora);
        let jogador = [c.alvo.x * 100.0, -c.alvo.z * 100.0];
        self.do_jogo
            .mapa(&self.placa, &mut mundo, &c.mapa, jogador, hora)?;
        mundo.enviar_tudo(&self.placa);
        Ok(mundo)
    }

    pub fn sufixo(&self) -> &'static str {
        if self.computador { "pc" } else { "cel" }
    }

    /// Uma foto por hora, mais o tempo por quadro na última.
    pub fn fotos(&mut self, c: &Cena) -> Res<()> {
        let camera = self.camera(c);
        let (l, a) = self.tamanho;
        for &hora in &c.horas {
            let mut mundo = self.mundo(c, hora)?;
            // Dois quadros: as luzes entram aos poucos.
            let mut pixels = Vec::new();
            for _ in 0..3 {
                pixels = self
                    .quadro
                    .fotografar(&self.placa, l, a, &camera, &mut [&mut mundo])?;
            }
            let nome = format!(
                "saida/noite/{}-{:02}{:02}-{}.png",
                c.nome,
                hora as u32,
                (hora.fract() * 60.0).round() as u32,
                self.sufixo()
            );
            crate::apoio::gravar(std::path::Path::new(&nome), l, a, &pixels);
            let luzes = mundo.luzes_do_quadro().len();
            let (cpu, total) = self.medir(&camera, &mut [&mut mundo])?;
            println!("{nome}\t{luzes} luzes\tcpu {cpu:.2} ms\tquadro {total:.2} ms");
        }
        if let Some(erro) = self.placa.erro() {
            return Err(erro.into());
        }
        Ok(())
    }

    /// Às 23 h, o quadro com as luzes e sem nenhuma, alternados; fica o menor de 5 rodadas.
    pub fn comparar(&mut self, c: &Cena) -> Res<()> {
        let camera = self.camera(c);
        let (l, a) = self.tamanho;
        let mut com = self.mundo(c, 23.0)?;
        let mut sem = self.mundo(c, 23.0)?;
        sem.adicionar_lampadas(&c.mapa, &[]);
        sem.adicionar_chamas(&c.mapa, Vec::new());
        let mut melhor = [f64::INFINITY; 2];
        let mut acesas = [0, 0];
        for _ in 0..5 {
            for (i, m) in [&mut sem, &mut com].into_iter().enumerate() {
                self.quadro
                    .fotografar(&self.placa, l, a, &camera, &mut [m])?;
                melhor[i] = melhor[i].min(self.medir(&camera, &mut [m])?.1);
                acesas[i] = m.luzes_do_quadro().len();
            }
        }
        println!(
            "{} {}: sem luzes {:.2} ms ({}), com {} luzes {:.2} ms",
            c.nome,
            self.sufixo(),
            melhor[0],
            acesas[0],
            acesas[1],
            melhor[1]
        );
        Ok(())
    }

    /// (ms no processador, ms por quadro com a placa junto) em 200 quadros.
    pub fn medir(&mut self, camera: &Camera, partes: &mut [&mut dyn Parte]) -> Res<(f64, f64)> {
        let (l, a) = self.tamanho;
        let formato = self.placa.formato();
        let alvo = self
            .placa
            .device
            .create_texture(&placa::wgpu::TextureDescriptor {
                label: Some("medida"),
                size: placa::wgpu::Extent3d {
                    width: l,
                    height: a,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: placa::wgpu::TextureDimension::D2,
                format: formato,
                usage: placa::wgpu::TextureUsages::RENDER_ATTACHMENT,
                view_formats: &[formato.remove_srgb_suffix()],
                texture_binding_view_dimension: None,
            });
        let vista = alvo.create_view(&Default::default());
        const QUADROS: u32 = 200;
        let inicio = Instant::now();
        let mut cpu = 0.0;
        for _ in 0..QUADROS {
            let t = Instant::now();
            self.quadro
                .desenhar(&self.placa, &vista, (l, a), camera, partes);
            cpu += t.elapsed().as_secs_f64();
        }
        self.placa
            .device
            .poll(placa::wgpu::PollType::wait_indefinitely())?;
        let q = f64::from(QUADROS) / 1000.0;
        Ok((cpu / q, inicio.elapsed().as_secs_f64() / q))
    }
}
