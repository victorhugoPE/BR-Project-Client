//! `SerPronto` no fio. O modelo de um ser vai uma vez e, enquanto o outro lado o guardar, só o
//! número. Quem manda escolhe o que sai da guarda e avisa na própria entrega (`soltar`).
use super::{ErroFio, Escritor, Leitor, campo, modelo};
use crate::ser::{DoNpc, Pendurado, SerPronto, Tipo};
use arquivos::leitores::gltf::bytes_de;
use contratos::modelo::Modelo;
use glam::{Quat, Vec3};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::Arc;

/// Quanto cada lado guarda de modelos sem uso recente.
pub const LIMITE_DOS_MODELOS: usize = 48 << 20;

struct Mandado {
    /// Seguro aqui, para o endereço não ser reaproveitado.
    _modelo: Arc<Modelo>,
    n: u32,
    bytes: usize,
    usado_em: u64,
}

/// Os modelos que o outro lado guarda, do lado de quem manda.
#[derive(Default)]
pub(crate) struct Mandados {
    por_endereco: HashMap<usize, Mandado>,
    proximo: u32,
    entrega: u64,
    bytes: usize,
}

impl Mandados {
    /// Acima do limite, tira o usado há mais tempo (nunca os desta entrega).
    fn aparar(&mut self) -> Vec<u32> {
        let mut soltos = Vec::new();
        while self.bytes > LIMITE_DOS_MODELOS {
            let velho = self
                .por_endereco
                .iter()
                .filter(|(_, m)| m.usado_em < self.entrega)
                .min_by_key(|(_, m)| (m.usado_em, m.n))
                .map(|(&k, _)| k);
            let Some(m) = velho.and_then(|k| self.por_endereco.remove(&k)) else {
                break;
            };
            self.bytes -= m.bytes;
            soltos.push(m.n);
        }
        soltos
    }
}

fn escrever_modelo(e: &mut Escritor, m: &Arc<Modelo>) -> Value {
    let chave = Arc::as_ptr(m) as usize;
    let entrega = e.modelos.entrega;
    if let Some(mandado) = e.modelos.por_endereco.get_mut(&chave) {
        mandado.usado_em = entrega;
        return json!({"n": mandado.n});
    }
    let n = e.modelos.proximo;
    e.modelos.proximo = n.wrapping_add(1);
    let bytes = bytes_de(m);
    e.modelos.bytes += bytes;
    let mandado = Mandado {
        _modelo: Arc::clone(m),
        n,
        bytes,
        usado_em: entrega,
    };
    e.modelos.por_endereco.insert(chave, mandado);
    json!({"n": n, "modelo": modelo::escrever(e, m)})
}

/// Os clipes de um corpo valem para todas as roupas dele: vão uma vez, depois só o número.
pub(super) fn escrever_clipes(e: &mut Escritor, m: &Arc<Modelo>) -> Value {
    e.modelos.entrega += 1;
    let modelo = escrever_modelo(e, m);
    json!({"modelo": modelo, "soltar": e.modelos.aparar()})
}

pub(super) fn ler_clipes(l: &mut Leitor, v: &Value) -> Result<Arc<Modelo>, ErroFio> {
    let lido = parte(v, "modelo").and_then(|m| ler_modelo(l, m));
    for n in campo::<Vec<u32>>(v, "soltar")? {
        l.modelos.remove(&n);
    }
    lido
}

/// As texturas vão sempre: `criaturas` solta as sem uso e o corpo é pedido de novo.
pub(super) fn escrever(e: &mut Escritor, s: &SerPronto) -> Value {
    e.modelos.entrega += 1;
    let tipo = match &s.tipo {
        Tipo::Npc(m) => json!({"npc": m.nomes, "magias": m.magias}),
        Tipo::Jogador {
            id_modelo,
            postura,
            sociais,
        } => json!({"id": id_modelo, "postura": postura, "sociais": sociais}),
    };
    let presos: Vec<Value> = s
        .presos
        .iter()
        .map(|p| {
            json!({"osso": p.osso, "posicao": p.posicao.to_array(), "giro": p.giro.to_array(),
            "modelo": escrever_modelo(e, &p.modelo)})
        })
        .collect();
    let pecas: Vec<Value> = s.pecas.iter().map(|m| escrever_modelo(e, m)).collect();
    let corpo = escrever_modelo(e, &s.corpo);
    let texturas: Vec<Value> = s
        .texturas
        .iter()
        .map(|(nome, t)| json!({"nome": nome, "textura": e.textura(t)}))
        .collect();
    let soltar = e.modelos.aparar();
    json!({"tipo": tipo, "soltar": soltar, "escala": s.escala.to_array(), "esconder": s.esconder, "cavaleiro": s.cavaleiro,
        "presos": presos, "pecas": pecas, "corpo": corpo, "texturas": texturas})
}

fn parte<'a>(v: &'a Value, nome: &'static str) -> Result<&'a Value, ErroFio> {
    v.get(nome).ok_or(ErroFio::Falta(nome))
}

fn lista<'a>(v: &'a Value, nome: &'static str) -> Result<&'a [Value], ErroFio> {
    parte(v, nome)?
        .as_array()
        .map(Vec::as_slice)
        .ok_or(ErroFio::Falta(nome))
}

fn ler_modelo(l: &mut Leitor, v: &Value) -> Result<Arc<Modelo>, ErroFio> {
    let n: u32 = campo(v, "n")?;
    if let Some(m) = v.get("modelo") {
        let m = Arc::new(modelo::ler(l, m)?);
        l.modelos.insert(n, Arc::clone(&m));
        return Ok(m);
    }
    l.modelos
        .get(&n)
        .cloned()
        .ok_or(ErroFio::Falta("modelo já visto"))
}

/// A ordem de leitura repete a de escrita: o modelo vem antes de quem só o cita.
pub(super) fn ler(l: &mut Leitor, v: &Value) -> Result<SerPronto, ErroFio> {
    let lido = ler_ser(l, v);
    // Depois de ler, e mesmo com erro: quem manda já os esqueceu.
    for n in campo::<Vec<u32>>(v, "soltar")? {
        l.modelos.remove(&n);
    }
    lido
}

fn ler_ser(l: &mut Leitor, v: &Value) -> Result<SerPronto, ErroFio> {
    let t = parte(v, "tipo")?;
    let tipo = match t.get("npc") {
        Some(_) => Tipo::Npc(Box::new(DoNpc {
            nomes: campo(t, "npc")?,
            magias: campo(t, "magias")?,
        })),
        None => Tipo::Jogador {
            id_modelo: campo(t, "id")?,
            postura: campo(t, "postura")?,
            sociais: campo(t, "sociais")?,
        },
    };
    let mut presos = Vec::new();
    for p in lista(v, "presos")? {
        presos.push(Pendurado {
            osso: campo(p, "osso")?,
            posicao: Vec3::from_array(campo(p, "posicao")?),
            giro: Quat::from_array(campo(p, "giro")?),
            modelo: ler_modelo(l, parte(p, "modelo")?)?,
        });
    }
    let mut pecas = Vec::new();
    for m in lista(v, "pecas")? {
        pecas.push(ler_modelo(l, m)?);
    }
    let corpo = ler_modelo(l, parte(v, "corpo")?)?;
    let mut texturas = HashMap::new();
    for x in lista(v, "texturas")? {
        texturas.insert(
            campo(x, "nome")?,
            Arc::new(l.textura(parte(x, "textura")?)?),
        );
    }
    Ok(SerPronto {
        tipo,
        corpo,
        escala: Vec3::from_array(campo(v, "escala")?),
        esconder: campo(v, "esconder")?,
        pecas,
        presos,
        texturas,
        cavaleiro: campo(v, "cavaleiro")?,
    })
}
