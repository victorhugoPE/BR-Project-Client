//! Como uma `Entrega` atravessa as duas tarefas: um JSON curto e os blocos de bytes à parte
//! (no navegador, `ArrayBuffer` transferidos). Textura repetida numa mesma carga vai uma vez.
mod modelo;
mod objetos;
mod partes;
mod seres;
#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::panic)]
mod testes;

use crate::carga::{Assunto, Dados, Entrega, Rede};
use arquivos::mapa::tipos::LuzGravada;
use arquivos::{Bytes, Textura};
use contratos::modelo::Modelo;
use serde_json::{Value, json};
pub use seres::LIMITE_DOS_MODELOS;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(Debug, thiserror::Error)]
pub enum ErroFio {
    #[error("recado da carga ilegível: {0}")]
    Json(#[from] serde_json::Error),
    #[error("recado da carga sem {0}")]
    Falta(&'static str),
}

pub(crate) fn campo<T: serde::de::DeserializeOwned>(
    v: &Value,
    nome: &'static str,
) -> Result<T, ErroFio> {
    let x = v.get(nome).ok_or(ErroFio::Falta(nome))?;
    Ok(serde_json::from_value(x.clone())?)
}

/// Lado que manda.
#[derive(Default)]
pub struct Escritor {
    pub(crate) blocos: Vec<Bytes>,
    enviadas: HashMap<u32, HashSet<String>>,
    /// Modelos de seres que o outro lado guarda.
    modelos: seres::Mandados,
}

impl Escritor {
    pub(crate) fn bloco(&mut self, b: Bytes) -> Value {
        self.blocos.push(b);
        json!(self.blocos.len() - 1)
    }

    pub(crate) fn fatia<T: bytemuck::Pod>(&mut self, v: &[T]) -> Value {
        self.bloco(Bytes::copy_from_slice(bytemuck::cast_slice(v)))
    }

    pub(crate) fn texturas(&mut self, id: u32, t: &HashMap<String, Arc<Textura>>) -> Value {
        let lista: Vec<Value> = t
            .iter()
            .map(|(chave, textura)| {
                let nova = self.enviadas.entry(id).or_default().insert(chave.clone());
                if nova {
                    json!({"chave": chave, "textura": self.textura(textura)})
                } else {
                    json!({"chave": chave})
                }
            })
            .collect();
        Value::Array(lista)
    }

    pub(crate) fn textura(&mut self, t: &Textura) -> Value {
        let niveis: Vec<Value> = t.niveis.iter().map(|n| self.bloco(n.clone())).collect();
        json!({
            "nome": t.nome, "formato": partes::formato_para_numero(t.formato), "srgb": t.srgb,
            "largura": t.largura, "altura": t.altura, "niveis": niveis,
        })
    }

    pub fn escrever(&mut self, e: Entrega) -> (String, Vec<Bytes>) {
        let meta = match e {
            Entrega::Chao {
                id,
                tile,
                chao,
                progresso,
            } => {
                let (cabecalho, blocos) = mundo::chao::fio::escrever(*chao);
                let inicio = self.blocos.len();
                self.blocos.extend(blocos.into_iter().map(Bytes::from));
                json!({"tipo": "chao", "id": id, "tile": tile, "progresso": progresso,
                    "cabecalho": cabecalho, "blocos": [inicio, self.blocos.len()]})
            }
            ref e => self.outra(e),
        };
        (meta.to_string(), std::mem::take(&mut self.blocos))
    }

    fn outra(&mut self, e: &Entrega) -> Value {
        match e {
            Entrega::Chao { .. } => Value::Null,
            Entrega::Objeto { chave, objeto } => {
                let objeto = objeto.as_deref().map(|o| objetos::escrever(self, o));
                json!({"tipo": "objeto", "chave": chave, "objeto": objeto})
            }
            Entrega::Icones { ordem, textura } => {
                json!({"tipo": "icones", "ordem": ordem, "textura": self.textura(textura)})
            }
            Entrega::Luz { tile, luzes } => {
                let luzes: Vec<Value> = luzes
                    .iter()
                    .map(|x| {
                        json!({"folha": x.folha, "variante": x.variante,
                            "textura": self.textura(&x.textura)})
                    })
                    .collect();
                json!({"tipo": "luz", "tile": tile, "luzes": luzes})
            }
            Entrega::Mapas(m) => json!({"tipo": "mapas", "mapas": m}),
            Entrega::Parte {
                id,
                tile,
                parte,
                progresso,
            } => {
                let parte = partes::escrever(self, *id, parte);
                json!({"tipo": "parte", "id": id, "tile": tile, "progresso": progresso, "parte": parte})
            }
            Entrega::Dados(d) => json!({"tipo": "dados",
                "nomes": self.bloco(d.nomes.clone()), "placas": self.bloco(d.placas.clone()),
                "magias": self.bloco(d.magias.clone()), "peao": self.bloco(d.peao.clone()),
                "portas": self.bloco(d.portas.clone()), "ambiente": self.bloco(d.ambiente.clone()), "armas": self.bloco(d.armas.clone()),
                "itens": self.bloco(d.itens.clone()), "quedas": self.bloco(d.quedas.clone()), "monstros": self.bloco(d.monstros.clone())}),
            Entrega::Clipes { chave, modelo } => {
                json!({"tipo": "clipes", "chave": chave, "clipes": seres::escrever_clipes(self, modelo)})
            }
            Entrega::Ser { chave, ser } => {
                let ser = ser.as_ref().map(|s| seres::escrever(self, s));
                json!({"tipo": "ser", "chave": chave, "ser": ser})
            }
            Entrega::Bytes {
                assunto,
                nome,
                partes,
            } => {
                let partes: Vec<Value> = partes.iter().map(|p| self.bloco(p.clone())).collect();
                json!({"tipo": "bytes", "assunto": assunto, "nome": nome, "partes": partes})
            }
            Entrega::Textura { nome, textura } => {
                json!({"tipo": "textura", "nome": nome, "textura": self.textura(textura)})
            }
            Entrega::Fim {
                id,
                erro,
                faltas,
                rede,
            } => {
                self.enviadas.remove(id);
                json!({"tipo": "fim", "id": id, "erro": erro, "faltas": faltas, "rede": rede})
            }
        }
    }

    /// Carga cancelada: não haverá `Fim`.
    pub fn esquecer(&mut self, id: u32) {
        self.enviadas.remove(&id);
    }
}

/// Lado que recebe.
#[derive(Default)]
pub struct Leitor {
    pub(crate) blocos: Vec<Bytes>,
    vistas: HashMap<u32, HashMap<String, Arc<Textura>>>,
    modelos: HashMap<u32, Arc<Modelo>>,
}

impl Leitor {
    pub(crate) fn bloco(&self, v: &Value) -> Result<Bytes, ErroFio> {
        v.as_u64()
            .and_then(|i| self.blocos.get(i as usize))
            .cloned()
            .ok_or(ErroFio::Falta("bloco"))
    }

    pub(crate) fn fatia<T: bytemuck::Pod>(&self, v: &Value) -> Result<Vec<T>, ErroFio> {
        let b = self.bloco(v)?;
        if b.len() % size_of::<T>() != 0 {
            return Err(ErroFio::Falta("bloco inteiro"));
        }
        Ok(bytemuck::pod_collect_to_vec(&b))
    }

    pub(crate) fn texturas(
        &mut self,
        id: u32,
        v: &Value,
    ) -> Result<HashMap<String, Arc<Textura>>, ErroFio> {
        let mut saida = HashMap::new();
        for x in v.as_array().ok_or(ErroFio::Falta("texturas"))? {
            let chave: String = campo(x, "chave")?;
            let textura = match x.get("textura") {
                Some(t) => {
                    let t = Arc::new(self.textura(t)?);
                    self.vistas
                        .entry(id)
                        .or_default()
                        .insert(chave.clone(), Arc::clone(&t));
                    t
                }
                None => self
                    .vistas
                    .get(&id)
                    .and_then(|m| m.get(&chave))
                    .cloned()
                    .ok_or(ErroFio::Falta("textura já vista"))?,
            };
            saida.insert(chave, textura);
        }
        Ok(saida)
    }

    pub(crate) fn textura(&self, v: &Value) -> Result<Textura, ErroFio> {
        let niveis: Vec<Value> = campo(v, "niveis")?;
        Ok(Textura {
            nome: campo(v, "nome")?,
            formato: partes::formato_de_numero(campo(v, "formato")?),
            srgb: campo(v, "srgb")?,
            largura: campo(v, "largura")?,
            altura: campo(v, "altura")?,
            niveis: niveis
                .iter()
                .map(|n| self.bloco(n))
                .collect::<Result<_, _>>()?,
        })
    }

    pub fn ler(&mut self, meta: &str, blocos: Vec<Bytes>) -> Result<Entrega, ErroFio> {
        self.blocos = blocos;
        let r = self.entrega(meta);
        self.blocos = Vec::new();
        r
    }

    fn entrega(&mut self, meta: &str) -> Result<Entrega, ErroFio> {
        let v: Value = serde_json::from_str(meta)?;
        let tipo: String = campo(&v, "tipo")?;
        let pedaco = |nome: &'static str| v.get(nome).ok_or(ErroFio::Falta(nome));
        match tipo.as_str() {
            "mapas" => return Ok(Entrega::Mapas(campo(&v, "mapas")?)),
            "dados" => {
                return Ok(Entrega::Dados(Box::new(Dados {
                    nomes: self.bloco(pedaco("nomes")?)?,
                    placas: self.bloco(pedaco("placas")?)?,
                    magias: self.bloco(pedaco("magias")?)?,
                    peao: self.bloco(pedaco("peao")?)?,
                    portas: self.bloco(pedaco("portas")?)?,
                    ambiente: self.bloco(pedaco("ambiente")?)?,
                    armas: self.bloco(pedaco("armas")?)?,
                    itens: self.bloco(pedaco("itens")?)?,
                    quedas: self.bloco(pedaco("quedas")?)?,
                    monstros: self.bloco(pedaco("monstros")?)?,
                })));
            }
            "bytes" => {
                let partes: Vec<Value> = campo(&v, "partes")?;
                return Ok(Entrega::Bytes {
                    assunto: campo::<Assunto>(&v, "assunto")?,
                    nome: campo(&v, "nome")?,
                    partes: partes
                        .iter()
                        .map(|p| self.bloco(p))
                        .collect::<Result<_, _>>()?,
                });
            }
            "objeto" => {
                let objeto = match v.get("objeto").filter(|o| !o.is_null()) {
                    Some(o) => Some(Box::new(objetos::ler(self, o)?)),
                    None => None,
                };
                return Ok(Entrega::Objeto {
                    chave: campo(&v, "chave")?,
                    objeto,
                });
            }
            "icones" => {
                return Ok(Entrega::Icones {
                    ordem: campo(&v, "ordem")?,
                    textura: Arc::new(self.textura(pedaco("textura")?)?),
                });
            }
            "luz" => {
                let luzes: Vec<Value> = campo(&v, "luzes")?;
                return Ok(Entrega::Luz {
                    tile: campo(&v, "tile")?,
                    luzes: luzes
                        .iter()
                        .map(|x| {
                            Ok(LuzGravada {
                                folha: campo(x, "folha")?,
                                variante: campo(x, "variante")?,
                                textura: Arc::new(
                                    self.textura(
                                        x.get("textura").ok_or(ErroFio::Falta("textura"))?,
                                    )?,
                                ),
                            })
                        })
                        .collect::<Result<_, ErroFio>>()?,
                });
            }
            "textura" => {
                return Ok(Entrega::Textura {
                    nome: campo(&v, "nome")?,
                    textura: Arc::new(self.textura(pedaco("textura")?)?),
                });
            }
            "clipes" => {
                let clipes = v.get("clipes").ok_or(ErroFio::Falta("clipes"))?;
                return Ok(Entrega::Clipes {
                    chave: campo(&v, "chave")?,
                    modelo: seres::ler_clipes(self, clipes)?,
                });
            }
            "ser" => {
                let ser = match v.get("ser").filter(|s| !s.is_null()) {
                    Some(s) => Some(Box::new(seres::ler(self, s)?)),
                    None => None,
                };
                return Ok(Entrega::Ser {
                    chave: campo(&v, "chave")?,
                    ser,
                });
            }
            _ => {}
        }
        let id: u32 = campo(&v, "id")?;
        Ok(match tipo.as_str() {
            "parte" => {
                let p = v.get("parte").ok_or(ErroFio::Falta("parte"))?;
                Entrega::Parte {
                    id,
                    tile: campo(&v, "tile")?,
                    progresso: campo(&v, "progresso")?,
                    parte: partes::ler(self, id, p)?,
                }
            }
            "chao" => {
                let [de, ate]: [usize; 2] = campo(&v, "blocos")?;
                let blocos = self
                    .blocos
                    .get_mut(de..ate)
                    .ok_or(ErroFio::Falta("blocos do chão"))?
                    .iter_mut()
                    .map(|b| Vec::from(std::mem::take(b)))
                    .collect();
                let cabecalho: String = campo(&v, "cabecalho")?;
                let chao = mundo::chao::fio::ler(&cabecalho, blocos)
                    .ok_or(ErroFio::Falta("chão inteiro"))?;
                Entrega::Chao {
                    id,
                    tile: campo(&v, "tile")?,
                    chao: Box::new(chao),
                    progresso: campo(&v, "progresso")?,
                }
            }
            _ => {
                self.vistas.remove(&id);
                Entrega::Fim {
                    id,
                    erro: campo(&v, "erro")?,
                    faltas: campo(&v, "faltas")?,
                    rede: campo::<Rede>(&v, "rede")?,
                }
            }
        })
    }

    pub fn esquecer(&mut self, id: u32) {
        self.vistas.remove(&id);
    }

    #[cfg(test)]
    fn cargas_guardadas(&self) -> usize {
        self.vistas.len()
    }

    /// `ler` que joga fora o que é de carga já cancelada (`viva` falso) e não guarda nada dela.
    pub fn ler_vivas(
        &mut self,
        meta: &str,
        blocos: Vec<Bytes>,
        viva: impl Fn(u32) -> bool,
    ) -> Result<Option<Entrega>, ErroFio> {
        let lida = self.ler(meta, blocos);
        let id = serde_json::from_str::<Value>(meta)
            .ok()
            .and_then(|v| v.get("id")?.as_u64())
            .and_then(|i| u32::try_from(i).ok());
        // Só partes e chãos pertencem a uma carga que pode ser cancelada.
        let morta = match &lida {
            Ok(Entrega::Parte { .. } | Entrega::Chao { .. }) | Err(_) => id.filter(|&i| !viva(i)),
            _ => None,
        };
        match morta {
            Some(i) => {
                self.esquecer(i);
                Ok(None)
            }
            None => lida.map(Some),
        }
    }
}
