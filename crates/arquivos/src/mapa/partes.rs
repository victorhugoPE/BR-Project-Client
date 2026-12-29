//! Cada estágio do mapa: chão, geodata, prédios, grama, água e lampiões.
use super::tipos::{
    Agua, CamadaChao, CamadaGrama, Chao, Grama, Lamina, LuzGravada, ParteMapa, Predios, Texturas,
};
use super::{Estagio, OpcoesDeMapa, Resumo};
use crate::Arquivos;
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::leitores::cena::Cena;
use crate::leitores::decos::Decos;
use crate::leitores::{bspfloor, geodados, luzes, terreno};
use crate::pacote::Solta;
use crate::textura;
use crate::transporte::Transporte;
use bytes::Bytes;
use contratos::medidas::L2_PARA_M;
use futures_util::future::{join, join_all, join3};
use std::sync::Arc;

/// Unidades L2 por repetição da textura de água.
const REPETE_AGUA: f32 = 128.0;

fn textura_de_materiais(m: &contratos::modelo::Modelo) -> impl Iterator<Item = String> + '_ {
    m.materiais.iter().filter_map(|m| m.textura.clone())
}

pub(super) fn nomes_de_textura<'a>(
    modelos: impl IntoIterator<Item = &'a contratos::modelo::Modelo>,
) -> Vec<String> {
    let mut v: Vec<String> = modelos.into_iter().flat_map(textura_de_materiais).collect();
    v.sort();
    v.dedup();
    v
}

/// A mesma geodata do servidor, convertida (`ferramentas/geodata-do-cliente.sh`).
const GEODATA_CORRIGIDA: &str = "/rs/dados/geodata";

impl<T: Transporte + 'static> Arquivos<T> {
    /// `Ok(None)` se o arquivo não existe no servidor.
    pub(crate) async fn opcional(
        &self,
        url: &str,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Option<Bytes>, Erro> {
        match self.pacote.arquivo(url, p, c).await {
            Ok(d) => Ok(Some(d)),
            Err(Erro::Http { status: 404, .. }) => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// Arquivo citado pelo `scene.json` (ou `None` se ele não cita).
    pub(super) async fn pedaco(
        &self,
        base: &str,
        nome: Option<&str>,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Option<Bytes>, Erro> {
        match nome {
            Some(n) => self
                .pacote
                .arquivo(&format!("{base}{n}"), p, c)
                .await
                .map(Some),
            None => Ok(None),
        }
    }

    pub(super) async fn estagio_chao(
        &self,
        tile: &str,
        cena: &Cena,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Estagio, Erro> {
        let mut saida = Estagio {
            peso: 0.2,
            ..Estagio::default()
        };
        if cena.heightmap.is_none() {
            return Ok(saida);
        }
        let base = format!("/scenes/{tile}/");
        let (alturas, bordas, topologia) = join3(
            self.pedaco(&base, cena.heightmap.as_deref(), p, c),
            self.pedaco(&base, cena.terrain_edges.as_deref(), p, c),
            self.pedaco(&base, cena.topology.as_deref(), p, c),
        )
        .await;
        // O Lobby cita um heightmap que não existe: sem chão, como no cliente anterior.
        if let Err(Erro::Http { status: 404, .. }) = &alturas {
            saida
                .resumo
                .avisos
                .push("chão: sem heightmap no servidor".into());
            return Ok(saida);
        }
        let alturas = alturas?.unwrap_or_default();
        let terreno = terreno::abrir(
            &base,
            cena,
            alturas,
            bordas?.as_deref(),
            topologia?.as_deref(),
        )?;
        let camadas: Vec<CamadaChao> = cena
            .layers
            .iter()
            .filter_map(|l| {
                let difusa = format!("{base}{}", l.diffuse.as_ref()?);
                Some(CamadaChao {
                    nome: l.name.clone().unwrap_or_default(),
                    difusa,
                    mistura: l.splat.as_ref().map(|s| format!("{base}{s}")),
                    uescala: l.uscale.unwrap_or(1.0),
                    vescala: l.vscale.unwrap_or(1.0),
                })
            })
            .collect();
        let difusas = camadas.iter().map(|l| l.difusa.clone()).collect();
        let misturas: Vec<&String> = camadas.iter().filter_map(|l| l.mistura.as_ref()).collect();
        let (difusas, pesos) = join(
            self.pacote.texturas(difusas, p, c),
            join_all(misturas.iter().map(|n| async move {
                let d = self.pacote.arquivo(n, p, c).await?;
                textura::de_png(n, &d, true, false)
            })),
        )
        .await;
        let (mut texturas, faltando) = difusas?;
        saida.resumo.faltando = faltando;
        for (nome, t) in misturas.into_iter().zip(pesos) {
            match t {
                Ok(t) => {
                    texturas.insert(nome.clone(), Arc::new(t));
                }
                Err(Erro::Cancelado) => return Err(Erro::Cancelado),
                Err(_) => saida.resumo.faltando.push(nome.clone()),
            }
        }
        saida.partes.push(ParteMapa::Chao(Box::new(Chao {
            terreno,
            camadas,
            texturas,
        })));
        Ok(saida)
    }

    /// Alturas dos pisos desenhados: as que conhecem os andares da geodata corrigida, ou as do cliente anterior.
    async fn piso_do_mapa(
        &self,
        tile: &str,
        do_referencia: &str,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Option<Bytes>, Erro> {
        let novo = format!("{GEODATA_CORRIGIDA}/{tile}/bspfloor.bin");
        match self.opcional(&novo, p, c).await {
            Ok(Some(d)) => Ok(Some(d)),
            Err(Erro::Cancelado) => Err(Erro::Cancelado),
            _ => self.opcional(do_referencia, p, c).await,
        }
    }

    /// Falha de geodata não derruba o mapa: anda pelo heightmap, como no cliente anterior.
    pub(super) async fn estagio_geodados(
        &self,
        tile: &str,
        cena: &Cena,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Estagio, Erro> {
        let mut saida = Estagio {
            peso: 0.1,
            ..Estagio::default()
        };
        let Some(nome) = cena.geodata.as_deref() else {
            return Ok(saida);
        };
        // A corrigida do servidor (27/12) mora fora do cliente anterior; onde não há, vale a dele.
        let corrigida = match self
            .carregar_geodados(
                &format!("{GEODATA_CORRIGIDA}/{tile}/"),
                "geodata.json",
                p,
                c,
            )
            .await
        {
            Ok(g) => Some(g),
            Err(Erro::Cancelado) => return Err(Erro::Cancelado),
            Err(Erro::Http { status: 404, .. }) => None,
            Err(e) => {
                saida.resumo.avisos.push(format!("geodata corrigida: {e}"));
                None
            }
        };
        let g = match corrigida {
            Some(g) => Ok(g),
            None => {
                self.carregar_geodados(&format!("/scenes/{tile}/"), nome, p, c)
                    .await
            }
        };
        match g {
            Ok(g) => saida.partes.push(ParteMapa::Geodados(Arc::new(g))),
            Err(Erro::Cancelado) => return Err(Erro::Cancelado),
            Err(e) => saida.resumo.avisos.push(format!("geodata: {e}")),
        }
        Ok(saida)
    }

    async fn carregar_geodados(
        &self,
        base: &str,
        nome: &str,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<geodados::Geodados, Erro> {
        let url = format!("{base}{nome}");
        let ficha = geodados::Ficha::ler(&url, &self.pacote.arquivo(&url, p, c).await?)?;
        let camada = ficha
            .layers
            .first()
            .ok_or_else(|| Erro::formato(&url, "sem camada"))?;
        match &camada.zstd {
            Some(z) => {
                let dados = self
                    .pacote
                    .arquivo(&format!("{base}{}", z.data), p, c)
                    .await?;
                geodados::descomprimir(&z.data, &ficha, &dados)
            }
            None => {
                let dados = self
                    .pacote
                    .arquivo(&format!("{base}{}", camada.data), p, c)
                    .await?;
                geodados::abrir(&camada.data, &ficha, dados.to_vec())
            }
        }
    }

    /// Luz gravada dos prédios numa variante (hora / 3, 0 a 7); o desenho chama de novo quando
    /// o relógio do jogo passa para a próxima faixa.
    pub async fn luz_gravada(
        &self,
        tile: &str,
        folhas: &[u32],
        variante: u8,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<(Vec<LuzGravada>, Vec<String>), Erro> {
        // Folha de página única só tem a variante 0: nas outras horas o cliente anterior a deixa sem luz.
        let tem = |folha: u32, v: u8| {
            let base = format!("/scenes/{tile}/lightmap/g{folha}p{v}");
            ["png", "ktx2"]
                .iter()
                .any(|e| self.pacote.listado(&format!("{base}.{e}")))
        };
        let pedidas = folhas
            .iter()
            .filter(|&&f| tem(f, variante % 8) || !tem(f, 0));
        let vindas = join_all(pedidas.map(|&folha| async move {
            let base = format!("/scenes/{tile}/lightmap/g{folha}p{}", variante % 8);
            let (png, ktx2) = (format!("{base}.png"), format!("{base}.ktx2"));
            let png_existe = self.pacote.listado(&png).then_some(png.as_str());
            let t = self
                .pacote
                .textura_solta(
                    &png,
                    Solta {
                        ktx2: Some(&ktx2),
                        png: png_existe,
                        irmao: true,
                        srgb: true,
                    },
                    p,
                    c,
                )
                .await;
            (folha, png.clone(), t)
        }))
        .await;
        let (mut luzes, mut faltando) = (Vec::new(), Vec::new());
        for (folha, nome, t) in vindas {
            match t {
                Ok(textura) => luzes.push(LuzGravada {
                    folha,
                    variante: variante % 8,
                    textura,
                }),
                Err(Erro::Cancelado) => return Err(Erro::Cancelado),
                Err(_) => faltando.push(nome),
            }
        }
        Ok((luzes, faltando))
    }

    pub(super) async fn estagio_predios(
        &self,
        tile: &str,
        opcoes: &OpcoesDeMapa,
        c: &Cancelamento,
    ) -> Result<Estagio, Erro> {
        let p = opcoes.prioridade;
        let mut saida = Estagio {
            peso: 0.15,
            ..Estagio::default()
        };
        let base = format!("/scenes/{tile}/");
        let gltf = format!("{base}bsp.gltf");
        if !self.pacote.listado(&gltf) {
            return Ok(saida);
        }
        let modelo = self.modelo(&gltf, p, c).await?;
        let folhas: Vec<u32> = {
            let mut v: Vec<u32> = modelo
                .materiais
                .iter()
                .filter_map(|m| m.extras["lightmapSheet"].as_u64())
                .filter_map(|f| u32::try_from(f).ok())
                .collect();
            v.sort_unstable();
            v.dedup();
            v
        };
        let atual = (opcoes.hora.rem_euclid(24.0) / 3.0) as u8;
        let piso_url = format!("{base}bspfloor.bin");
        let (texturas, (a, b), piso) = join3(
            self.pacote.texturas(nomes_de_textura([&*modelo]), p, c),
            join(
                self.luz_gravada(tile, &folhas, atual, p, c),
                self.luz_gravada(tile, &folhas, atual + 1, p, c),
            ),
            self.piso_do_mapa(tile, &piso_url, p, c),
        )
        .await;
        let (texturas, faltando): (Texturas, _) = texturas?;
        saida.resumo = Resumo {
            faltando,
            avisos: Vec::new(),
        };
        let mut luzes = Vec::new();
        for r in [a, b] {
            let (l, f) = r?;
            luzes.extend(l);
            saida.resumo.faltando.extend(f);
        }
        let piso = match piso? {
            Some(d) => Some(bspfloor::abrir(&piso_url, d)?),
            None => None,
        };
        saida.partes.push(ParteMapa::Predios(Box::new(Predios {
            modelo,
            luzes,
            piso,
            texturas,
        })));
        Ok(saida)
    }

    pub(super) async fn estagio_grama(
        &self,
        tile: &str,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Estagio, Erro> {
        let mut saida = Estagio {
            peso: 0.1,
            ..Estagio::default()
        };
        match self.carregar_grama(tile, p, c).await {
            Ok(Some((grama, faltando))) => {
                saida.resumo.faltando = faltando;
                saida.partes.push(ParteMapa::Grama(Box::new(grama)));
            }
            Ok(None) => {}
            Err(Erro::Cancelado) => return Err(Erro::Cancelado),
            Err(e) => saida.resumo.avisos.push(format!("grama: {e}")),
        }
        Ok(saida)
    }

    async fn carregar_grama(
        &self,
        tile: &str,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Option<(Grama, Vec<String>)>, Erro> {
        let base = format!("/scenes/{tile}/");
        let url = format!("{base}decolayers.json");
        if !self.pacote.listado(&url) {
            return Ok(None);
        }
        let ficha = Decos::ler(&url, &self.pacote.arquivo(&url, p, c).await?)?;
        let bin = format!("{base}{}", ficha.arquivo_de_densidade());
        let densidade = self.pacote.arquivo(&bin, p, c).await?;
        ficha.conferir_densidade(&bin, densidade.len())?;
        let modelos = join_all(ficha.layers.iter().map(|l| {
            let url = format!("{base}{}", l.gltf);
            async move { self.modelo(&url, p, c).await }
        }))
        .await;
        let camadas = ficha
            .layers
            .iter()
            .zip(modelos)
            .map(|(l, m)| {
                Ok(CamadaGrama {
                    ficha: l.clone(),
                    modelo: m?,
                })
            })
            .collect::<Result<Vec<_>, Erro>>()?;
        let nomes = nomes_de_textura(camadas.iter().map(|c| &*c.modelo));
        let (texturas, faltando) = self.pacote.texturas(nomes, p, c).await?;
        Ok(Some((
            Grama {
                grade: ficha.grid_size,
                terreno: ficha.terrain,
                densidade,
                camadas,
                texturas,
            },
            faltando,
        )))
    }

    pub(super) async fn estagio_agua_e_luzes(
        &self,
        tile: &str,
        cena: &Cena,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Estagio, Erro> {
        let mut saida = Estagio {
            peso: 0.05,
            ..Estagio::default()
        };
        let base = format!("/scenes/{tile}/");
        if !cena.interior && !cena.water.is_empty() {
            let laminas: Vec<Lamina> = cena
                .water
                .iter()
                .map(|a| {
                    let [x0, y0, x1, y1] = a.rect;
                    Lamina {
                        altura: a.height * L2_PARA_M,
                        // L2 Y vira -Z na cena.
                        min: [x0 * L2_PARA_M, -y1 * L2_PARA_M],
                        max: [x1 * L2_PARA_M, -y0 * L2_PARA_M],
                        repeticoes: [(x1 - x0) / REPETE_AGUA, (y1 - y0) / REPETE_AGUA],
                        textura: format!("{base}{}", a.texture),
                    }
                })
                .collect();
            let mut nomes: Vec<String> = laminas.iter().map(|l| l.textura.clone()).collect();
            nomes.sort();
            nomes.dedup();
            let (texturas, faltando) = self.pacote.texturas(nomes, p, c).await?;
            saida.resumo.faltando = faltando;
            saida
                .partes
                .push(ParteMapa::Agua(Agua { laminas, texturas }));
        }
        let url = format!("{base}timedlights.json");
        if let Some(d) = self.opcional(&url, p, c).await? {
            match luzes::lampadas(&url, &d) {
                Ok(l) => saida.partes.push(ParteMapa::Lampadas(l)),
                Err(e) => saida.resumo.avisos.push(e.to_string()),
            }
        }
        Ok(saida)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use crate::cache::CacheMemoria;
    use crate::transporte::Resposta;
    use crate::{Perfil, PerfilRede};
    use futures_executor::block_on;
    use futures_util::FutureExt;
    use futures_util::future::LocalBoxFuture;
    use std::collections::HashMap;
    use std::rc::Rc;

    struct Pasta(HashMap<String, Vec<u8>>);
    impl Transporte for Pasta {
        fn get(
            &self,
            url: &str,
            _: Prioridade,
            _: &Cancelamento,
        ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
            let achado = self.0.get(url).cloned();
            let r = Resposta {
                status: if achado.is_some() { 200 } else { 404 },
                corpo: achado.unwrap_or_default().into(),
            };
            async move { Ok(r) }.boxed_local()
        }
        fn dormir(&self, _: u32) -> LocalBoxFuture<'static, ()> {
            async {}.boxed_local()
        }
    }

    /// Uma região plana na `altura`.
    fn plana(base: &str, altura: i16) -> [(String, Vec<u8>); 2] {
        let mut dados = 0x4C32_4731_u32.to_le_bytes().to_vec();
        dados.extend([0; 4]);
        for _ in 0..geodados::BLOCOS * geodados::BLOCOS {
            dados.push(0);
            dados.extend(altura.to_le_bytes());
        }
        let ficha = format!(
            r#"{{"cellSize":16,"origin":[0,0],"cells":2048,"layers":[{{"data":"g.bin",
            "encoding":"blockstream-v1","bytes":{}}}]}}"#,
            dados.len()
        );
        [
            (format!("{base}geodata.json"), ficha.into_bytes()),
            (format!("{base}g.bin"), dados),
        ]
    }

    fn abrir(arquivos: impl IntoIterator<Item = (String, Vec<u8>)>) -> Arquivos<Pasta> {
        let rede = PerfilRede {
            celular: false,
            multiplexado: true,
            restrita: false,
        };
        Arquivos::novo(
            Pasta(arquivos.into_iter().collect()),
            Rc::new(CacheMemoria::default()),
            Perfil::Astc,
            rede,
        )
    }

    /// Altura do primeiro bloco que o mapa recebe, e quantos avisos.
    fn altura(arquivos: impl IntoIterator<Item = (String, Vec<u8>)>) -> (Option<i16>, usize) {
        let a = abrir(arquivos);
        let cena: Cena =
            serde_json::from_str(r#"{"tile":"1_1","geodata":"geodata.json"}"#).unwrap();
        let e = block_on(a.estagio_geodados("1_1", &cena, Prioridade::P1, &Cancelamento::novo()))
            .unwrap();
        let h = e.partes.iter().find_map(|p| match p {
            ParteMapa::Geodados(g) => Some(i16::from_le_bytes([g.dados[9], g.dados[10]])),
            _ => None,
        });
        (h, e.resumo.avisos.len())
    }

    #[test]
    fn o_piso_novo_vence_o_do_referencia() {
        let piso = |u: &str, b: u8| (u.to_owned(), vec![b]);
        let do_referencia = || piso("/scenes/1_1/bspfloor.bin", 1);
        let novo = || piso("/rs/dados/geodata/1_1/bspfloor.bin", 2);
        let ler = |v: Vec<(String, Vec<u8>)>| {
            let c = Cancelamento::novo();
            let url = "/scenes/1_1/bspfloor.bin";
            block_on(abrir(v).piso_do_mapa("1_1", url, Prioridade::P1, &c)).unwrap()
        };
        assert_eq!(ler(vec![do_referencia(), novo()]).unwrap()[0], 2);
        assert_eq!(ler(vec![do_referencia()]).unwrap()[0], 1);
        assert!(ler(vec![]).is_none());
    }

    #[test]
    fn a_geodata_corrigida_vence_a_do_referencia_e_a_falta_dela_nao_e_erro() {
        let do_referencia = || plana("/scenes/1_1/", 8);
        let nova = || plana("/rs/dados/geodata/1_1/", 16);
        assert_eq!(
            altura(do_referencia().into_iter().chain(nova())),
            (Some(16), 0)
        );
        assert_eq!(altura(do_referencia()), (Some(8), 0));
        // Estragada: avisa e usa a do cliente anterior.
        let mut ruim = nova();
        ruim[1].1.truncate(100);
        assert_eq!(
            altura(do_referencia().into_iter().chain(ruim)),
            (Some(8), 1)
        );
    }
}
