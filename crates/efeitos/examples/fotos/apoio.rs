//! Placa, fundo, cenário e arquivos do cliente anterior lidos do disco para o exemplo `fotos`.
use efeitos::{Cena, Corpo, Efeitos, Evento, Nivel};
use glam::{Mat4, Quat, Vec3};
use placa::{Camera, Fase, Opcoes, Parte, Placa, Quadro, Receita, wgpu};
use serde_json::Value;
use std::path::Path;
use std::sync::OnceLock;
use std::time::Instant;

pub const DADOS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo");

/// O caminho do celular (o das fotos do cliente anterior); `LINEAR=1` usa o do computador com passada final.
pub fn abrir() -> Placa {
    let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes::default())).expect("placa");
    if std::env::var_os("LINEAR").is_some() {
        placa
    } else {
        placa.escrevendo_srgb()
    }
}

fn ler(caminho: &str) -> Vec<u8> {
    let c = format!("{DADOS}/{caminho}");
    std::fs::read(&c).unwrap_or_else(|e| panic!("{c}: {e}"))
}

pub fn gravar(caminho: &Path, largura: u32, altura: u32, pixels: &[u8]) {
    let arquivo = std::io::BufWriter::new(std::fs::File::create(caminho).unwrap());
    let mut e = png::Encoder::new(arquivo, largura, altura);
    e.set_color(png::ColorType::Rgba);
    e.set_depth(png::BitDepth::Eight);
    e.write_header().unwrap().write_image_data(pixels).unwrap();
}

pub fn novo_efeitos(placa: &Placa) -> Efeitos {
    let mut ef = Efeitos::novo(placa, Nivel::Medio);
    let dados = |n: &str| ler(&format!("assets/gamedata/{n}"));
    ef.motor
        .tabelas
        .classes(&dados("effectclasses.json"))
        .unwrap();
    ef.motor.tabelas.magias(&dados("skillvfx.json")).unwrap();
    ef.motor
        .tabelas
        .nativas(
            &dados("skillfx-native.json"),
            &dados("soulshot.json"),
            &dados("skillanim.json"),
        )
        .unwrap();
    ef.carregar_malhas(placa, &dados("skillmesh.json"), &dados("skillmesh.bin"))
        .unwrap();
    ef.carregar_malhas_animadas(placa, &dados("vertmesh.json"), &dados("vertmesh.bin"))
        .unwrap();
    let arma = "editor/characters/weapons/models/wooden_arrow_m00_et";
    ef.carregar_flecha(
        placa,
        &ler(&format!("{arma}.gltf")),
        &ler(&format!("{arma}.bin")),
    )
    .unwrap();
    ef.carregar_fonte(placa, &ler("editor/world/ui/font/Lineage2-latin.ttf"))
        .unwrap();
    ef
}

pub fn carregar_fumaca(ef: &mut Efeitos, mapa: &str) {
    ef.fumaca.alcance = efeitos::fumaca::ALCANCE_PC_M;
    ef.fumaca
        .carregar(mapa, &ler(&format!("assets/world/{mapa}/smoke.json")))
        .unwrap();
}

fn manifesto() -> &'static Value {
    static M: OnceLock<Value> = OnceLock::new();
    M.get_or_init(|| {
        serde_json::from_slice(&ler("assets/rebuild/full/ktx2-fx-v1/manifest.json")).unwrap()
    })
}

pub fn servir_texturas(placa: &Placa, ef: &mut Efeitos) {
    for nome in ef.texturas_faltando() {
        // A flecha só tem KTX2 ASTC/Basis; aqui (BC7) entra a cor da madeira.
        if nome == efeitos::malhas::TEXTURA_DA_FLECHA {
            ef.receber_textura_rgba(placa, &nome, (1, 1), &[120, 90, 60, 255])
                .unwrap();
            continue;
        }
        let Some(caminho) = manifesto()["entries"][format!("/native_utx/{nome}")]["path"].as_str()
        else {
            println!("  sem textura no manifesto: {nome}");
            continue;
        };
        let nativo = caminho.replace(".ktx2", ".bc7.ktx2");
        ef.receber_textura(
            placa,
            &nome,
            &ler(&format!("assets/rebuild/full/ktx2-fx-v1/{nativo}")),
        )
        .unwrap();
    }
}

struct Ser {
    id: i32,
    corpo: Corpo,
    ossos: Vec<(String, Vec3, Quat)>,
}

pub struct Cenario {
    pub camera: Camera,
    seres: Vec<Ser>,
    chegou: std::cell::Cell<Option<Vec3>>,
    relevo: Option<Relevo>,
}

/// Alturas do chão desenhado pelo cliente anterior em volta do alvo (grade regular em x, z).
struct Relevo {
    x0: f32,
    z0: f32,
    passo: f32,
    n: usize,
    h: Vec<f32>,
}

impl Relevo {
    fn de(v: &Value) -> Option<Self> {
        let h = v.get("h")?;
        Some(Self {
            x0: v["x0"].as_f64()? as f32,
            z0: v["z0"].as_f64()? as f32,
            passo: v["passo"].as_f64()? as f32,
            n: v["n"].as_u64()? as usize,
            h: numeros(h),
        })
    }

    fn altura(&self, x: f32, z: f32) -> Option<f32> {
        let (fx, fz) = ((x - self.x0) / self.passo, (z - self.z0) / self.passo);
        let dentro = |f: f32| f >= 0.0 && f < (self.n - 1) as f32;
        if !dentro(fx) || !dentro(fz) {
            return None;
        }
        let (i, j) = (fx as usize, fz as usize);
        let h = |i: usize, j: usize| self.h[j * self.n + i];
        let (u, v) = (fx.fract(), fz.fract());
        let a = h(i, j) + (h(i + 1, j) - h(i, j)) * u;
        let b = h(i, j + 1) + (h(i + 1, j + 1) - h(i, j + 1)) * u;
        Some(a + (b - a) * v)
    }
}

fn numeros(v: &Value) -> Vec<f32> {
    v.as_array()
        .unwrap()
        .iter()
        .map(|x| x.as_f64().unwrap() as f32)
        .collect()
}

impl Cenario {
    pub fn de(r: &Value) -> Self {
        let c = &r["camera"];
        let mat = |v: &Value| Mat4::from_cols_slice(&numeros(v));
        let p = numeros(&c["projecao"]);
        let projecao = glam::camera::rh::proj::directx::perspective_infinite_reverse(
            2.0 * (1.0 / p[5]).atan(),
            p[5] / p[0],
            0.1,
        );
        let o = numeros(&c["olho"]);
        let camera = Camera {
            // A imagem do cliente anterior é espelhada, como a da `Camera::olhando`.
            vista_projecao: Mat4::from_scale(Vec3::new(-1.0, 1.0, 1.0))
                * projecao
                * mat(&c["vista"]),
            olho: Vec3::new(o[0], o[1], o[2]),
            tempo: 0.0,
        };
        let eu = r["eu"].as_i64().unwrap() as i32;
        let seres = r["seres"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| {
                let v = |x: &Value| Vec3::from_slice(&numeros(x));
                let id = s["id"].as_i64().unwrap() as i32;
                Ser {
                    id,
                    corpo: Corpo {
                        pes: v(&s["pes"]),
                        giro: s["giro"].as_f64().unwrap() as f32,
                        raio: s["raio"].as_f64().unwrap() as f32,
                        altura: s["altura"].as_f64().unwrap() as f32,
                        morto: false,
                        npc: id != eu,
                        arma: 0,
                        escudo: false,
                    },
                    ossos: s["ossos"]
                        .as_object()
                        .unwrap()
                        .iter()
                        .map(|(n, o)| {
                            (
                                n.clone(),
                                v(&o["pos"]),
                                Quat::from_slice(&numeros(&o["giro"])),
                            )
                        })
                        .collect(),
                }
            })
            .collect();
        Self {
            camera,
            seres,
            chegou: Default::default(),
            relevo: Relevo::de(&r["chao"]),
        }
    }
}

impl Cenario {
    /// O personagem chegou ao destino clicado.
    pub fn chegar(&self, destino: Vec3) {
        self.chegou.set(Some(destino));
    }
}

impl Cena for Cenario {
    fn corpo(&self, id: i32) -> Option<Corpo> {
        let chegou = self
            .chegou
            .get()
            .filter(|_| self.seres.first().is_some_and(|eu| eu.id == id));
        let mut corpo = self.seres.iter().find(|s| s.id == id)?.corpo;
        corpo.pes = chegou.unwrap_or(corpo.pes);
        Some(corpo)
    }

    fn osso(&self, id: i32, nome: &str) -> Option<(Vec3, Quat)> {
        let s = self.seres.iter().find(|s| s.id == id)?;
        s.ossos.iter().find(|o| o.0 == nome).map(|o| (o.1, o.2))
    }

    fn chao(&self, x: f32, z: f32, _y: f32) -> Option<f32> {
        let relevo = self.relevo.as_ref().and_then(|r| r.altura(x, z));
        relevo.or_else(|| self.seres.first().map(|s| s.corpo.pes.y))
    }
}

/// A foto do cliente anterior como fundo do quadro.
pub struct Fundo {
    pub tamanho: (u32, u32),
    pipeline: wgpu::RenderPipeline,
    grupo: wgpu::BindGroup,
}

const TINTA: &str = "
@group(1) @binding(0) var foto: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) v: u32) -> @builtin(position) vec4f {
  return vec4f(f32((v << 1u) & 2u) * 2.0 - 1.0, f32(v & 2u) * 2.0 - 1.0, 0.0, 1.0);
}
@group(1) @binding(1) var<uniform> chao: Chao;
struct Chao { inversa: mat4x4f, tela_y: vec4f }
struct Saida { @location(0) cor: vec4f, @builtin(frag_depth) fundura: f32 }
// A foto não tem profundidade: o chão vira um plano na altura dos pés, para esconder o que afunda.
@fragment fn fs(@builtin(position) p: vec4f) -> Saida {
  let n = vec2f(p.x / chao.tela_y.x * 2.0 - 1.0, 1.0 - p.y / chao.tela_y.y * 2.0);
  let a = chao.inversa * vec4f(n, 1.0, 1.0);
  let b = chao.inversa * vec4f(n, 0.01, 1.0);
  let de = a.xyz / a.w;
  let dir = b.xyz / b.w - de;
  let t = (chao.tela_y.z - 0.03 - de.y) / dir.y;
  var fundura = 0.0;
  if t > 0.0 {
    let q = camera.vista_projecao * vec4f(de + dir * t, 1.0);
    fundura = q.z / q.w;
  }
  let c = textureLoad(foto, vec2i(p.xy), 0);
  return Saida(vec4f(na_saida(c.rgb), c.a), fundura);
}";

impl Fundo {
    pub fn novo(placa: &Placa, caminho: &Path, camera: &Camera, chao: f32) -> Self {
        let mut leitor = png::Decoder::new(std::io::BufReader::new(
            std::fs::File::open(caminho).unwrap(),
        ))
        .read_info()
        .unwrap();
        let mut dados = vec![0; leitor.output_buffer_size().unwrap()];
        let info = leitor.next_frame(&mut dados).unwrap();
        let canais = info.color_type.samples();
        let rgba: Vec<u8> = dados[..info.buffer_size()]
            .chunks(canais)
            .flat_map(|p| [p[0], p[1], p[2], 255])
            .collect();
        let layout = placa
            .device
            .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: None,
                entries: &[
                    wgpu::BindGroupLayoutEntry {
                        binding: 0,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Texture {
                            sample_type: wgpu::TextureSampleType::Float { filterable: true },
                            view_dimension: wgpu::TextureViewDimension::D2,
                            multisampled: false,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 1,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Buffer {
                            ty: wgpu::BufferBindingType::Uniform,
                            has_dynamic_offset: false,
                            min_binding_size: None,
                        },
                        count: None,
                    },
                ],
            });
        let textura = placa.device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d {
                width: info.width,
                height: info.height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8UnormSrgb,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        placa.queue.write_texture(
            textura.as_image_copy(),
            &rgba,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(info.width * 4),
                rows_per_image: None,
            },
            textura.size(),
        );
        let mut dados = [0f32; 20];
        dados[..16].copy_from_slice(&camera.vista_projecao.inverse().to_cols_array());
        dados[16..19].copy_from_slice(&[info.width as f32, info.height as f32, chao]);
        let uniforme = placa.device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: 80,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let bytes: Vec<u8> = dados.iter().flat_map(|v| v.to_le_bytes()).collect();
        placa.queue.write_buffer(&uniforme, 0, &bytes);
        let grupo = placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(
                        &textura.create_view(&Default::default()),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: uniforme.as_entire_binding(),
                },
            ],
        });
        let receita = Receita {
            rotulo: "fundo",
            codigo: TINTA,
            vertices: &[],
            fase: Fase::Opaco,
            mistura: None,
            dois_lados: true,
        };
        Self {
            tamanho: (info.width, info.height),
            pipeline: placa.pipeline(&receita, &[&layout]),
            grupo,
        }
    }
}

impl Parte for Fundo {
    fn desenhar(&self, fase: Fase, passe: &mut wgpu::RenderPass<'_>) {
        if fase == Fase::Opaco {
            passe.set_pipeline(&self.pipeline);
            passe.set_bind_group(1, &self.grupo, &[]);
            passe.draw(0..3, 0..1);
        }
    }
}

struct Vazio;
impl Parte for Vazio {
    fn desenhar(&self, _: Fase, _: &mut wgpu::RenderPass<'_>) {}
}

fn tempo_de_quadro(
    placa: &Placa,
    quadro: &mut Quadro,
    camera: &Camera,
    parte: &mut dyn Parte,
) -> f64 {
    let alvo = placa.device.create_texture(&wgpu::TextureDescriptor {
        label: None,
        size: wgpu::Extent3d {
            width: 915,
            height: 412,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: placa.formato(),
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
        view_formats: &[placa.formato().remove_srgb_suffix()],
        texture_binding_view_dimension: None,
    });
    let vista = alvo.create_view(&Default::default());
    let mut tempos: Vec<f64> = (0..200)
        .map(|_| {
            let inicio = Instant::now();
            quadro.desenhar(placa, &vista, (915, 412), camera, &mut [&mut *parte]);
            placa
                .device
                .poll(wgpu::PollType::wait_indefinitely())
                .unwrap();
            inicio.elapsed().as_secs_f64() * 1000.0
        })
        .collect();
    tempos.sort_by(f64::total_cmp);
    tempos[tempos.len() / 2]
}

/// 40 efeitos ao mesmo tempo, na câmera do primeiro roteiro: desenhos e milissegundos.
pub fn carga(placa: &mut Placa, pasta: &Path) {
    let r: Value =
        serde_json::from_slice(&std::fs::read(pasta.join("wind-strike.json")).unwrap()).unwrap();
    let cena = Cenario::de(&r);
    let camera = cena.camera;
    let (eu, mob) = (cena.seres[0].id, cena.seres[1].id);
    for (nivel, rotulo) in [(Nivel::Medio, "médio"), (Nivel::Alto, "alto")] {
        let mut ef = novo_efeitos(placa);
        ef.motor.nivel = nivel;
        ef.motor.eu = eu;
        ef.definir_tela(placa, 915.0, 412.0, 1.0);
        let classes = [
            "e_u004_a",
            "it_scroll_of_escape_ta",
            "p_u002_a",
            "m_u000_a",
            "m_u000_d",
            "m_u010_c",
            "m_u008_b",
            "wh_heal_ta",
            "m_u004_b",
            "a_u002_a",
        ];
        let base = cena.seres[0].corpo.pes;
        let pondo = |ef: &mut Efeitos, i: usize| {
            let p = base + Vec3::new((i % 8) as f32 * 0.8 - 1.5, 0.3, (i / 8) as f32 * 1.2 - 1.0);
            ef.motor
                .tocar(classes[i % classes.len()], p, Quat::IDENTITY);
        };
        let mut quadro = Quadro::novo(placa);
        let mut tela = Vec::new();
        let (mut cpu, mut gpu, mut desenhos, mut particulas, mut quadros) =
            (0.0f64, 0.0f64, 0u32, 0usize, 0u32);
        for passo in 0..240u32 {
            for i in 0..40usize.saturating_sub(ef.motor.efeitos.len()) {
                pondo(&mut ef, passo as usize + i);
            }
            if passo % 20 == 0 {
                ef.receber(
                    &Evento::Golpe(efeitos::Golpe {
                        atacante: eu,
                        alvo: mob,
                        dano: 99,
                        atraso: 0.0,
                        errou: false,
                        critico: passo % 40 == 0,
                        soulshot: false,
                        grau: 0,
                        escudo: false,
                    }),
                    &cena,
                );
            }
            let inicio = Instant::now();
            ef.avancar(1.0 / 60.0, &camera, &cena);
            ef.preparar(placa, &camera);
            let ms = inicio.elapsed().as_secs_f64() * 1000.0;
            servir_texturas(placa, &mut ef);
            let mut partes: [&mut dyn Parte; 1] = [&mut ef];
            tela = quadro
                .fotografar(placa, 915, 412, &camera, &mut partes)
                .unwrap();
            placa
                .device
                .poll(wgpu::PollType::wait_indefinitely())
                .unwrap();
            if passo >= 120 {
                cpu += ms;
                gpu += f64::from(quadro.ms_gpu().unwrap_or(0.0));
                desenhos = desenhos.max(ef.desenhos());
                particulas = particulas.max(ef.particulas());
                quadros += 1;
            }
        }
        let n = f64::from(quadros);
        // O relógio da placa no Mac não é confiável nesta medida: mede o tempo de enviar e esperar,
        // com os efeitos e com o quadro vazio, sem leitura de volta.
        let com = tempo_de_quadro(placa, &mut quadro, &camera, &mut ef);
        let sem = tempo_de_quadro(placa, &mut quadro, &camera, &mut Vazio);
        println!(
            "  {rotulo}: quadro 915x412 com efeitos {com:.3} ms, vazio {sem:.3} ms, diferença {:.3} ms",
            com - sem
        );
        println!(
            "carga nível {rotulo}: {} efeitos, até {particulas} partículas, até {desenhos} desenhos, CPU {:.3} ms, relógio da placa {:.3} ms, texturas {} KiB",
            ef.motor.efeitos.len(),
            cpu / n,
            gpu / n,
            ef.bytes_de_textura() / 1024,
        );
        gravar(&pasta.join(format!("carga-{rotulo}.png")), 915, 412, &tela);
    }
}
