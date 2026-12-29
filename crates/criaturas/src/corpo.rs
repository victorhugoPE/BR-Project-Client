//! Monta o corpo de um ser com o que já foi preparado e junta o que é igual em lotes:
//! mesma malha e mesmo material são um desenho só, com tantas instâncias quantos seres.
use crate::anim::escolha::{ClipesDoNpc, Postura};
use crate::entrada::{Aparencia, Especie};
use crate::preparado::{MalhaPreparada, ModeloPreparado};
use contratos::modelo::{Alfa, Modelo};
use glam::{Affine3A, Vec3};
use std::collections::HashMap;
use std::sync::Arc;

/// Como o material se mistura com o que já foi desenhado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Modo {
    Opaco,
    Recorte,
    Mistura,
    /// `Brighten` do cliente: soma sem escurecer (fantasmas).
    Soma,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MaterialDeLote {
    pub textura: Option<String>,
    pub modo: Modo,
    pub corte: f32,
    pub cor: [f32; 4],
    /// Brilho próprio (linear), somado antes da névoa.
    pub emissivo: [f32; 3],
    /// Lambert: sem o reflexo do sol.
    pub fosco: bool,
    /// Portas, barcos e itens respeitam o `doubleSided` do glTF, como o cliente anterior: o avesso some.
    pub uma_face: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Lote {
    pub malha: usize,
    pub material: usize,
}

#[derive(Debug, Clone, Copy)]
pub struct ParteDoCorpo {
    pub lote: usize,
    /// Nó do corpo e posição local, para o que é rígido.
    pub preso: Option<(usize, Affine3A)>,
}

#[derive(Debug, Clone)]
pub struct Corpo {
    /// Animação de cada `SocialAction`.
    pub sociais: HashMap<u32, usize>,
    /// Animação de cada magia do NPC; só o que o corpo já traz.
    pub magias: HashMap<u32, usize>,
    pub base: usize,
    pub partes: Vec<ParteDoCorpo>,
    /// Leva o centro da caixa para os pés.
    pub deslocamento: Vec3,
    pub altura_m: f32,
    pub npc: Option<ClipesDoNpc>,
    pub id_modelo: String,
    pub postura: Postura,
}

/// Modelos preparados, malhas e materiais compartilhados entre os seres.
#[derive(Debug, Default)]
pub struct Acervo {
    pub modelos: Vec<ModeloPreparado>,
    /// Segura o `Arc` para o endereço não ser reusado por outro modelo.
    por_endereco: HashMap<usize, (Arc<Modelo>, usize)>,
    pub malhas: Vec<MalhaPreparada>,
    chaves_de_malha: HashMap<(usize, usize, Option<usize>), usize>,
    pub materiais: Vec<MaterialDeLote>,
    pub lotes: Vec<Lote>,
    marcadores: [Option<Arc<Modelo>>; 3],
    /// Relógio da memória, avançado pelo elenco.
    pub agora: f32,
    /// Segundos do último uso de cada modelo.
    usado_em: Vec<f32>,
    vagas_de_modelo: Vec<usize>,
    vagas_de_malha: Vec<usize>,
    vagas_de_lote: Vec<usize>,
    vagas_de_material: Vec<usize>,
    /// Malhas e materiais soltos, para a placa esquecer os dela.
    pub soltos: Soltos,
}

#[derive(Debug, Default)]
pub struct Soltos {
    pub malhas: Vec<usize>,
    pub materiais: Vec<usize>,
}

/// Vaga sem dono de um lote ou de um material.
const SEM_DONO: usize = usize::MAX;

fn guardar<T>(lista: &mut Vec<T>, vagas: &mut Vec<usize>, novo: T) -> usize {
    match vagas.pop() {
        Some(i) => {
            lista[i] = novo;
            i
        }
        None => {
            lista.push(novo);
            lista.len() - 1
        }
    }
}

impl Acervo {
    fn modelo(&mut self, m: &Arc<Modelo>) -> usize {
        let chave = Arc::as_ptr(m) as usize;
        if let Some((_, i)) = self.por_endereco.get(&chave) {
            return *i;
        }
        let i = guardar(
            &mut self.modelos,
            &mut self.vagas_de_modelo,
            ModeloPreparado::de(m),
        );
        self.usado_em.resize(self.modelos.len(), 0.0);
        self.usado_em[i] = self.agora;
        self.por_endereco.insert(chave, (m.clone(), i));
        i
    }

    /// `vestida_em`: modelo cujo esqueleto a peça passa a usar.
    fn malha(&mut self, modelo: usize, indice: usize, vestida_em: Option<usize>) -> Option<usize> {
        let chave = (modelo, indice, vestida_em);
        if let Some(&i) = self.chaves_de_malha.get(&chave) {
            return Some(i);
        }
        let malha = match vestida_em {
            Some(base) => self.modelos[base].vestir(&self.modelos[modelo], indice)?,
            None => self.modelos[modelo].malhas.get(indice)?.clone(),
        };
        let i = guardar(&mut self.malhas, &mut self.vagas_de_malha, malha);
        self.chaves_de_malha.insert(chave, i);
        Some(i)
    }

    fn material(&mut self, modelo: usize, indice: Option<usize>, objeto: bool) -> usize {
        let m = indice.and_then(|i| self.modelos[modelo].materiais.get(i));
        let novo = m.map_or(
            MaterialDeLote {
                textura: None,
                modo: Modo::Opaco,
                corte: 0.0,
                cor: [1.0; 4],
                emissivo: [0.0; 3],
                fosco: false,
                uma_face: false,
            },
            |m| {
                let (modo, corte) = match m.alfa {
                    Alfa::Opaco => (Modo::Opaco, 0.0),
                    Alfa::Recortado(c) => (Modo::Recorte, c),
                    Alfa::Mistura => (Modo::Mistura, 0.0),
                    Alfa::Soma => (Modo::Soma, 0.0),
                };
                MaterialDeLote {
                    textura: m.textura.clone(),
                    modo,
                    corte,
                    cor: m.cor,
                    emissivo: std::array::from_fn(|i| {
                        m.extras["emissivo"][i].as_f64().unwrap_or(0.0) as f32
                    }),
                    fosco: m.extras["fosco"].as_bool() == Some(true),
                    uma_face: objeto && !m.dois_lados,
                }
            },
        );
        self.materiais
            .iter()
            .position(|x| *x == novo)
            .unwrap_or_else(|| guardar(&mut self.materiais, &mut self.vagas_de_material, novo))
    }

    fn lote(&mut self, malha: usize, material: usize) -> usize {
        let lote = Lote { malha, material };
        self.lotes
            .iter()
            .position(|&l| l == lote)
            .unwrap_or_else(|| guardar(&mut self.lotes, &mut self.vagas_de_lote, lote))
    }

    fn partes_de(
        &mut self,
        modelo: usize,
        vestida_em: Option<usize>,
        preso: Option<(usize, Affine3A)>,
        esconder: &[String],
        saida: &mut Vec<ParteDoCorpo>,
        objeto: bool,
    ) {
        for i in 0..self.modelos[modelo].malhas.len() {
            let origem = &self.modelos[modelo].malhas[i];
            if esconder.iter().any(|n| n.eq_ignore_ascii_case(&origem.no)) {
                continue;
            }
            let material = origem.material;
            let Some(malha) = self.malha(modelo, i, vestida_em) else {
                continue;
            };
            let material = self.material(modelo, material, objeto);
            let lote = self.lote(malha, material);
            saida.push(ParteDoCorpo { lote, preso });
        }
    }

    /// Vértices que ainda faltam preparar para usar estes modelos.
    #[must_use]
    pub fn custo_de_preparo<'a>(&self, modelos: impl Iterator<Item = &'a Arc<Modelo>>) -> usize {
        modelos
            .filter(|m| !self.por_endereco.contains_key(&(Arc::as_ptr(m) as usize)))
            .flat_map(|m| m.primitivas.iter())
            .map(|p| p.posicoes.len())
            .sum()
    }

    /// Solta o que ninguém usa há mais de `reter_s`. `em_uso` são os lotes de quem existe.
    pub fn varrer(&mut self, em_uso: &[usize], reter_s: f32) {
        let mut vivos = vec![false; self.modelos.len()];
        for &l in em_uso {
            let malha = self.lotes[l].malha;
            for (&(m, _, base), &i) in &self.chaves_de_malha {
                if i == malha {
                    vivos[m] = true;
                    if let Some(b) = base {
                        vivos[b] = true;
                    }
                }
            }
        }
        for (i, &vivo) in vivos.iter().enumerate() {
            if vivo {
                self.usado_em[i] = self.agora;
            }
        }
        let velhos: Vec<bool> = self
            .usado_em
            .iter()
            .zip(&vivos)
            .map(|(&t, &vivo)| !vivo && self.agora - t >= reter_s)
            .collect();
        let mut soltar = Vec::new();
        self.por_endereco.retain(|_, (_, i)| {
            let fica = !velhos[*i];
            if !fica {
                soltar.push(*i);
            }
            fica
        });
        if soltar.is_empty() {
            return;
        }
        for &i in &soltar {
            self.modelos[i] = ModeloPreparado::default();
            self.usado_em[i] = self.agora;
            self.vagas_de_modelo.push(i);
        }
        let mut malhas = Vec::new();
        self.chaves_de_malha.retain(|&(m, _, base), &mut i| {
            let fica = !soltar.contains(&m) && base.is_none_or(|b| !soltar.contains(&b));
            if !fica {
                malhas.push(i);
            }
            fica
        });
        for &i in &malhas {
            self.malhas[i] = MalhaPreparada::default();
            self.vagas_de_malha.push(i);
        }
        for (i, l) in self.lotes.iter_mut().enumerate() {
            if malhas.contains(&l.malha) {
                l.malha = SEM_DONO;
                self.vagas_de_lote.push(i);
            }
        }
        for (i, m) in self.materiais.iter_mut().enumerate() {
            let usado = self
                .lotes
                .iter()
                .any(|l| l.malha != SEM_DONO && l.material == i);
            // Corte negativo não casa com nenhum material de verdade.
            if !usado && m.corte >= 0.0 {
                m.corte = -1.0;
                m.textura = None;
                self.vagas_de_material.push(i);
                self.soltos.materiais.push(i);
            }
        }
        self.soltos.malhas.extend(malhas);
        // Um marcador solto volta a ser feito quando preciso.
        for m in &mut self.marcadores {
            if m.as_ref().is_some_and(|m| Arc::strong_count(m) == 1) {
                *m = None;
            }
        }
    }

    /// Texturas que os materiais vivos pedem.
    pub fn texturas_em_uso(&self) -> impl Iterator<Item = &str> {
        self.materiais.iter().filter_map(|m| m.textura.as_deref())
    }

    /// Modelos parados (portas, barcos, itens): partes e caixa em volta de todos.
    pub fn montar_objeto(&mut self, modelos: &[Arc<Modelo>]) -> (Vec<ParteDoCorpo>, (Vec3, Vec3)) {
        let mut partes = Vec::new();
        let (mut min, mut max) = (Vec3::splat(f32::MAX), Vec3::splat(f32::MIN));
        for m in modelos {
            let i = self.modelo(m);
            self.partes_de(i, None, None, &[], &mut partes, true);
            let (a, b) = self.modelos[i].caixa();
            (min, max) = (min.min(a), max.max(b));
        }
        if min.x > max.x {
            (min, max) = (Vec3::ZERO, Vec3::ZERO);
        }
        (partes, (min, max))
    }

    /// Um marcador por cor, feito uma vez.
    pub fn marcador(&mut self, item_id: i32) -> Arc<Modelo> {
        let classe = match item_id {
            57 => 0,
            1000..2000 => 1,
            _ => 2,
        };
        self.marcadores[classe]
            .get_or_insert_with(|| Arc::new(crate::objetos::marcador(item_id)))
            .clone()
    }

    pub fn montar(&mut self, a: &Aparencia) -> Corpo {
        let base = self.modelo(&a.corpo);
        if let Some(extras) = &a.clipes {
            self.modelos[base].juntar_clipes(extras);
        }
        let mut partes = Vec::new();
        self.partes_de(base, None, None, &a.esconder, &mut partes, false);
        for peca in &a.pecas {
            let m = self.modelo(peca);
            self.partes_de(m, Some(base), None, &[], &mut partes, false);
        }
        for p in &a.presos {
            let m = self.modelo(&p.modelo);
            let Some(no) = self.modelos[base].no(&p.osso) else {
                log::warn!("sem o osso {}", p.osso);
                continue;
            };
            let local = Affine3A::from_rotation_translation(p.giro, p.posicao);
            self.partes_de(m, None, Some((no, local)), &[], &mut partes, false);
        }
        let (min, max) = self.modelos[base].caixa();
        let centro = (min + max) * 0.5;
        let nomes = &self.modelos[base].nomes_dos_clipes;
        let clipe = |n: &Option<String>| n.as_ref().and_then(|n| nomes.iter().position(|x| x == n));
        let mut sociais = HashMap::new();
        let mut magias = HashMap::new();
        let (npc, id_modelo, postura) = match &a.especie {
            Especie::Jogador {
                id_modelo,
                postura,
                sociais: nomes_sociais,
            } => {
                sociais = nomes_sociais
                    .iter()
                    .filter_map(|(&k, v)| Some((k, nomes.iter().position(|x| x == v)?)))
                    .collect();
                (None, id_modelo.clone(), Postura::de_nome(postura))
            }
            Especie::Npc(m) => {
                magias = m
                    .magias
                    .iter()
                    .filter_map(|(&k, v)| Some((k, nomes.iter().position(|x| x == v)?)))
                    .collect();
                (
                    Some(ClipesDoNpc {
                        parado: clipe(&m.parado),
                        andar: clipe(&m.andar),
                        correr: clipe(&m.correr),
                        atacar: clipe(&m.atacar),
                        morrer: clipe(&m.morrer),
                        guarda: clipe(&m.guarda),
                        gestos: [0, 1, 2].map(|i| clipe(&m.gestos[i])),
                    }),
                    String::new(),
                    Postura::Mao,
                )
            }
        };
        Corpo {
            sociais,
            magias,
            base,
            partes,
            deslocamento: -Vec3::new(centro.x, min.y, centro.z),
            altura_m: (max.y - min.y) * a.escala.y,
            npc,
            id_modelo,
            postura,
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use crate::entrada::{Movimentos, Preso};
    use crate::preparado::testes::modelo_de_teste;
    use glam::Quat;

    #[test]
    fn solta_o_que_ninguem_usa_e_reusa_a_vaga() {
        let mut acervo = Acervo::default();
        let a = Arc::new(modelo_de_teste());
        let (partes, _) = acervo.montar_objeto(std::slice::from_ref(&a));
        acervo.agora = 100.0;
        acervo.varrer(&[partes[0].lote], 10.0);
        assert!(acervo.soltos.malhas.is_empty());
        acervo.agora = 200.0;
        acervo.varrer(&[], 10.0);
        assert_eq!(
            (acervo.soltos.malhas.len(), acervo.soltos.materiais.len()),
            (1, 1)
        );
        assert_eq!(Arc::strong_count(&a), 1);
        let b = Arc::new(modelo_de_teste());
        let (novas, _) = acervo.montar_objeto(&[b]);
        assert_eq!(novas[0].lote, partes[0].lote);
        assert_eq!((acervo.modelos.len(), acervo.malhas.len()), (1, 1));
    }

    #[test]
    fn dois_iguais_dividem_o_lote_e_a_arma_vai_no_osso() {
        let corpo = Arc::new(modelo_de_teste());
        let arma = Arc::new(modelo_de_teste());
        let a = Aparencia {
            especie: Especie::Npc(Movimentos {
                parado: Some("idle".into()),
                ..Movimentos::default()
            }),
            corpo,
            escala: Vec3::ONE,
            esconder: Vec::new(),
            pecas: Vec::new(),
            presos: vec![Preso {
                osso: "Weapon_R_Bone".into(),
                posicao: Vec3::X,
                giro: Quat::IDENTITY,
                modelo: arma,
            }],
            clipes: None,
        };
        let mut acervo = Acervo::default();
        let (x, y) = (acervo.montar(&a), acervo.montar(&a));
        assert_eq!(x.partes.len(), 2);
        assert_eq!(x.partes[0].lote, y.partes[0].lote);
        assert_eq!(x.partes[1].preso.unwrap().0, 1);
        assert_eq!(x.npc.unwrap().parado, Some(0));
        assert!((x.altura_m - 1.0).abs() < 1e-5);
        assert!((x.deslocamento - Vec3::new(-0.5, -1.0, 0.0)).length() < 1e-5);
    }
}
