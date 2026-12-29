//! Pose dos ossos e instâncias de um ser no quadro.
use super::vivo::Montado;
use super::{Elenco, Instancia, Sombra};
use crate::anim::animador::Contexto;
use crate::anim::lod;
use crate::anim::pose::{Trs, globais, linhas};
use crate::corpo::{Corpo, ParteDoCorpo};
use crate::preparado::ModeloPreparado;
use crate::visao::matriz_do_ser;
use contratos::cena::{Gesto, Ser};
use glam::{Affine3A, Mat3A, Quat, Vec3};

impl Elenco {
    /// Calcula a pose, se for a vez deste ser, e escreve os ossos dele.
    pub(super) fn posar(&mut self, s: &Ser, foco: Vec3, protegido: bool, reentrou: bool) {
        let Some(vivo) = self.seres.get_mut(&s.id) else {
            return;
        };
        let (Some(corpo), Some((inicio, quantos))) = (&vivo.corpo, vivo.ossos) else {
            return;
        };
        // Paralisado ou de pedra: a pose fica como estava.
        if vivo.visual.congelado && vivo.intervalo.is_some() && !vivo.refazer {
            vivo.acumulado = 0.0;
            return;
        }
        let andando = matches!(s.gesto, Gesto::Andando | Gesto::Correndo);
        let primeira = vivo.intervalo.is_none();
        let mudou = primeira
            || vivo.refazer
            || vivo.gesto != Some(s.gesto)
            || reentrou
            || s.tempo_gesto < vivo.tempo_gesto;
        let mut intervalo = lod::intervalo(distancia2_no_chao(s.pes, foco), mudou, andando);
        if protegido {
            intervalo = lod::intervalo_protegido(intervalo, andando);
        }
        let reagindo = vivo.reacao.ativa();
        if reagindo || vivo.unico.is_some() {
            intervalo = intervalo.min(lod::INTERVALO_PROTEGIDO_PARADO_S);
        }
        if vivo.intervalo != Some(intervalo) && intervalo > 0.0 {
            vivo.acumulado += lod::fase(s.id, intervalo);
        }
        vivo.intervalo = Some(intervalo);
        if !primeira && !vivo.refazer && vivo.acumulado < intervalo {
            return;
        }
        let dt = vivo.acumulado;

        if let Some(m) = &mut vivo.montado {
            posar_montaria(
                &self.acervo.modelos[m.corpo.base],
                m,
                s,
                dt,
                &mut self.rascunho.locais,
                &mut self.rascunho.aux,
            );
            escrever_ossos(
                &mut self.ossos,
                &self.acervo.modelos[m.corpo.base],
                &m.globais,
                m.ossos.0,
            );
            self.sujos.push(m.ossos);
            self.contadores.ossos += m.ossos.1;
        }

        let modelo = &self.acervo.modelos[corpo.base];
        if std::mem::take(&mut vivo.levantar) {
            // `DeathStandAnimName`.
            vivo.unico = modelo
                .nomes_dos_clipes
                .iter()
                .position(|n| n == "rebirth")
                .map(|i| (i, 0.0));
        }
        let montado = vivo.montado.as_ref().and_then(|m| {
            modelo
                .nomes_dos_clipes
                .iter()
                .position(|n| n.eq_ignore_ascii_case(&m.clipe_do_cavaleiro))
        });
        if vivo
            .unico
            .is_some_and(|(i, t)| modelo.clipes.get(i).is_none_or(|c| t >= c.duracao))
        {
            vivo.unico = None;
        }
        let contexto = Contexto {
            nomes: &modelo.nomes_dos_clipes,
            clipes: &modelo.clipes,
            npc: corpo.npc,
            modelo: &corpo.id_modelo,
            postura: corpo.postura,
            tabela: self.tabela.as_ref(),
            golpe: vivo.golpe,
            ataque: vivo.ataque,
            horario: vivo.horario.as_ref(),
            sequencia: vivo.sequencia,
            montado,
            unico: vivo.unico,
            andar_sobre_correr: vivo.rotulo.andar_sobre_correr,
            nadando: vivo.estado.nadando,
        };
        let (gesto, tempo) = match s.gesto {
            _ if vivo.deitado => (Gesto::Morto, vivo.fingindo_s),
            Gesto::Parado | Gesto::ParadoEmCombate if vivo.cauda.is_some() => {
                (Gesto::Conjurando, vivo.cauda.unwrap_or_default())
            }
            Gesto::Atacando | Gesto::Conjurando if s.tempo_gesto < vivo.atraso_s => {
                (Gesto::ParadoEmCombate, 0.0)
            }
            g => (g, s.tempo_gesto - vivo.atraso_s),
        };
        vivo.animador.avancar(&contexto, gesto, tempo, s.ritmo, dt);
        vivo.acumulado = 0.0;
        vivo.gesto = Some(s.gesto);
        vivo.tempo_gesto = s.tempo_gesto;
        vivo.refazer = false;
        vivo.animador.pose(
            &modelo.clipes,
            &modelo.repouso,
            &mut self.rascunho.locais,
            &mut self.rascunho.aux,
        );
        let locais = &mut self.rascunho.locais;
        if let Some(cabeca) = modelo.cabeca.filter(|_| vivo.visual.cabecao)
            && let Some(l) = locais.get_mut(cabeca)
        {
            l.escala *= 2.0;
        }
        globais(&modelo.pais, locais, &mut vivo.globais);
        let bloqueada =
            vivo.deitado || matches!(s.gesto, Gesto::Morto | Gesto::Sentado | Gesto::Conjurando);
        if let (Some(tronco), Some(giro)) = (modelo.tronco, vivo.reacao.giro())
            && !bloqueada
        {
            let corpo_na_cena = matriz_do_ser(
                s.pes,
                vivo.giro.unwrap_or(s.giro),
                vivo.inclina,
                Vec3::ZERO,
                Vec3::ONE,
            );
            let cena = Quat::from_mat3a(&corpo_na_cena.matrix3);
            dobrar(
                modelo,
                locais,
                &vivo.globais,
                tronco,
                cena.inverse() * giro * cena,
            );
            globais(&modelo.pais, locais, &mut vivo.globais);
        }
        escrever_ossos(&mut self.ossos, modelo, &vivo.globais, inicio);
        self.sujos.push((inicio, quantos));
        self.contadores.poses += 1;
        self.contadores.ossos += quantos;
    }

    /// Uma instância por parte do corpo (e da montaria), e a sombra.
    pub(super) fn instanciar(&mut self, s: &Ser, giro: f32, olho: Vec3) {
        let Some(vivo) = self.seres.get_mut(&s.id) else {
            return;
        };
        let (Some(corpo), Some((inicio, _)), Some(aparencia)) =
            (&vivo.corpo, vivo.ossos, &vivo.aparencia)
        else {
            return;
        };
        // Antes da primeira pose não há ossos.
        if vivo.globais.is_empty() {
            return;
        }
        let tinta = vivo.visual.em_bytes();
        let destaque = self.destaque == Some(s.id);
        let olho2 = s.pes.distance_squared(olho);
        let do_chao = |corpo: &Corpo, a: &crate::entrada::Aparencia| {
            matriz_do_ser(
                s.pes,
                giro,
                vivo.inclina,
                corpo.deslocamento * a.escala,
                a.escala,
            )
        };
        let montado = vivo.montado.as_deref().filter(|m| !m.globais.is_empty());
        let ser_m = match montado {
            // `AttachToBone(rider, "Bone15")` sem deslocamento; o tamanho do cavaleiro não muda.
            Some(m) => {
                let na_montaria = do_chao(&m.corpo, &m.aparencia);
                let sela = m
                    .sela
                    .and_then(|n| m.globais.get(n))
                    .copied()
                    .unwrap_or(Affine3A::IDENTITY);
                let escala = aparencia.escala / m.aparencia.escala.x.max(1e-3);
                let n = na_montaria * sela * Affine3A::from_scale(escala);
                for parte in &m.corpo.partes {
                    empurrar(
                        &mut self.instancias,
                        &mut self.contadores.instancias,
                        parte,
                        (na_montaria, m.ossos.0),
                        &m.globais,
                        (olho2, tinta, false),
                    );
                }
                n
            }
            None => do_chao(corpo, aparencia),
        };
        vivo.matriz = ser_m;
        // Como no cliente anterior, acende o corpo com o que veste e empunha; a montaria não.
        for parte in &corpo.partes {
            empurrar(
                &mut self.instancias,
                &mut self.contadores.instancias,
                parte,
                (ser_m, inicio),
                &vivo.globais,
                (olho2, tinta, destaque),
            );
        }
        self.contadores.visiveis += 1;
        if s.gesto != Gesto::Morto && !vivo.deitado && vivo.visual.sombra {
            self.sombras.push(Sombra {
                centro: s.pes.to_array(),
                tamanho: vivo.raio_da_sombra() * 2.0,
                declive: vivo.mancha.declive.to_array(),
            });
        }
    }
}

/// Vaga da lista de instâncias de um lote; a ímpar é a dos translúcidos.
pub(super) fn empurrar(
    instancias: &mut [Vec<(f32, Instancia)>],
    total: &mut u32,
    parte: &ParteDoCorpo,
    (corpo_m, inicio): (Affine3A, u32),
    globais: &[Affine3A],
    (olho2, tinta, destaque): (f32, [u8; 4], bool),
) {
    let (matriz, ossos) = match parte.preso {
        None => (corpo_m, inicio),
        Some((no, local)) => match globais.get(no) {
            Some(g) => (corpo_m * *g * local, 0),
            None => return,
        },
    };
    let vaga = parte.lote * 2 + usize::from(tinta[3] < 255);
    if let Some(lista) = instancias.get_mut(vaga) {
        let instancia = Instancia {
            destaque: u32::from(destaque),
            ..Instancia::nova(&matriz, ossos, tinta)
        };
        lista.push((olho2, instancia));
        *total += 1;
    }
}

fn posar_montaria(
    modelo: &ModeloPreparado,
    m: &mut Montado,
    s: &Ser,
    dt: f32,
    locais: &mut Vec<Trs>,
    aux: &mut Vec<Trs>,
) {
    let contexto = Contexto {
        nomes: &modelo.nomes_dos_clipes,
        clipes: &modelo.clipes,
        npc: m.corpo.npc,
        modelo: "",
        postura: m.corpo.postura,
        tabela: None,
        golpe: None,
        ataque: 0,
        horario: None,
        sequencia: None,
        montado: None,
        unico: None,
        andar_sobre_correr: None,
        nadando: false,
    };
    let gesto = match s.gesto {
        Gesto::Andando | Gesto::Correndo => Gesto::Correndo,
        Gesto::Morto | Gesto::Atacando => s.gesto,
        _ => Gesto::Parado,
    };
    m.animador
        .avancar(&contexto, gesto, s.tempo_gesto, s.ritmo.clamp(0.5, 2.0), dt);
    m.animador
        .pose(&modelo.clipes, &modelo.repouso, locais, aux);
    globais(&modelo.pais, locais, &mut m.globais);
}

/// Gira um nó no espaço do modelo, mexendo só na posição local dele.
fn dobrar(modelo: &ModeloPreparado, locais: &mut [Trs], mundo: &[Affine3A], no: usize, giro: Quat) {
    let pai = modelo.pais[no]
        .and_then(|p| mundo.get(p))
        .map_or(Quat::IDENTITY, |m| {
            let c = m.matrix3;
            Quat::from_mat3a(&Mat3A::from_cols(
                c.x_axis.normalize_or_zero(),
                c.y_axis.normalize_or_zero(),
                c.z_axis.normalize_or_zero(),
            ))
        });
    if let Some(l) = locais.get_mut(no) {
        l.giro = pai.inverse() * giro * pai * l.giro;
    }
}

fn escrever_ossos(
    destino: &mut [crate::anim::pose::Osso],
    modelo: &ModeloPreparado,
    mundo: &[Affine3A],
    inicio: u32,
) {
    for (i, (&no, &inversa)) in modelo.juntas.iter().zip(&modelo.inversas).enumerate() {
        if let Some(o) = destino.get_mut(inicio as usize + i) {
            *o = linhas(&(mundo[no] * inversa));
        }
    }
}

pub(super) fn distancia2_no_chao(a: Vec3, b: Vec3) -> f32 {
    let d = a - b;
    d.x * d.x + d.z * d.z
}
