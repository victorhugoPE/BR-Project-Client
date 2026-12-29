//! Uma magia de projétil: fotos conjurando, voando, acertando e sumindo.
use crate::Res;
use crate::cena::{Ambiente, Cena, ponto};
use contratos::medidas::l2_para_cena;
use efeitos::{Corpo, Evento, Marco};
use glam::Vec3;
use placa::Parte;

const DT: f32 = 1.0 / 60.0;

struct Par {
    eu: Corpo,
    ele: Corpo,
}

impl efeitos::Cena for Par {
    fn corpo(&self, id: i32) -> Option<Corpo> {
        match id {
            1 => Some(self.eu),
            2 => Some(self.ele),
            _ => None,
        }
    }

    fn chao(&self, _x: f32, _z: f32, _y: f32) -> Option<f32> {
        Some(self.eu.pes.y)
    }
}

fn corpo(pes: Vec3, para: Vec3, npc: bool) -> Corpo {
    let d = para - pes;
    Corpo {
        pes,
        giro: d.x.atan2(d.z),
        raio: 0.09,
        altura: 0.23,
        morto: false,
        npc,
        arma: 0,
        escudo: false,
    }
}

pub fn rodar(ambiente: &mut Ambiente, c: &Cena) -> Res<()> {
    let _ = l2_para_cena;
    let camera = ambiente.camera(c);
    let (l, a) = ambiente.tamanho;
    let hora = c.horas.first().copied().unwrap_or(23.0);
    let mut mundo = ambiente.mundo(c, hora)?;
    let (mut de, mut para) = (ponto(&c.dados["conjurador"]), ponto(&c.dados["vitima"]));
    for p in [&mut de, &mut para] {
        p.y = mundo
            .trace(*p + Vec3::Y * 1.5, Vec3::NEG_Y, 20.0)
            .map_or(p.y, |t| t.ponto.y);
    }
    let cena = Par {
        eu: corpo(de, para, false),
        ele: corpo(para, de, true),
    };
    let skill = c.dados["skill"].as_u64().unwrap_or(1230) as u32;
    let conjura = c.dados["duracao"].as_f64().unwrap_or(2.0) as f32;
    let mut ef = crate::apoio::novo_efeitos(&ambiente.placa);
    ef.definir_tela(&ambiente.placa, l as f32, a as f32, 1.0);
    ef.motor.eu = 1;
    ef.receber(
        &Evento::Conjurar {
            conjurador: 1,
            alvo: 2,
            id: skill,
            nivel: 1,
            duracao: conjura,
        },
        &cena,
    );
    ef.receber(
        &Evento::Lancar {
            conjurador: 1,
            alvo: 2,
            id: skill,
        },
        &cena,
    );
    let (mut t, mut impacto, mut feitas) = (0.0f32, None, 0usize);
    let nomes = ["1-conjurando", "2-voando", "3-acertando", "4-sumindo"];
    while t < 12.0 && feitas < 4 {
        ef.avancar(DT, &camera, &cena);
        crate::apoio::servir_texturas(&ambiente.placa, &mut ef);
        if impacto.is_none()
            && ef
                .motor
                .marcos
                .iter()
                .any(|m| matches!(m, Marco::Impacto { .. }))
        {
            impacto = Some(t);
        }
        ef.motor.marcos.clear();
        t += DT;
        let voo = ef
            .motor
            .efeitos
            .iter()
            .find(|e| e.voando())
            .map(|e| e.pos.distance(de) / para.distance(de));
        let tirar = match feitas {
            0 => t >= conjura * 0.6,
            1 => voo.is_some_and(|f| f >= 0.45) || impacto.is_some(),
            2 => impacto.is_some_and(|i| t >= i + 0.1),
            _ => impacto.is_some_and(|i| t >= i + 0.9),
        };
        mundo.luzes_moveis(ef.luzes());
        if !tirar {
            // O mundo acompanha as luzes quadro a quadro (uma foto pequena basta).
            ambiente
                .quadro
                .fotografar(&ambiente.placa, l, a, &camera, &mut [&mut mundo])?;
            continue;
        }
        let pixels = {
            let mut partes: [&mut dyn Parte; 2] = [&mut mundo, &mut ef];
            ambiente
                .quadro
                .fotografar(&ambiente.placa, l, a, &camera, &mut partes)?
        };
        let nome = format!(
            "saida/noite/{}-{}-{}.png",
            c.nome,
            nomes[feitas],
            ambiente.sufixo()
        );
        crate::apoio::gravar(std::path::Path::new(&nome), l, a, &pixels);
        let magias: Vec<_> = ef
            .luzes()
            .iter()
            .map(|c| {
                let k = c.luz.cor;
                format!("({:.1} {:.1} {:.1} a{:.1})", k.x, k.y, k.z, c.luz.alcance)
            })
            .collect();
        println!("{nome}\tt={t:.2}\tmagia {magias:?}");
        feitas += 1;
    }
    if let Some(erro) = ambiente.placa.erro() {
        return Err(erro.into());
    }
    Ok(())
}
