//! `ObjetoPronto` no fio.
use super::{ErroFio, Escritor, Leitor, campo, modelo};
use crate::coisas::ObjetoPronto;
use serde_json::{Value, json};
use std::sync::Arc;

pub(super) fn escrever(e: &mut Escritor, o: &ObjetoPronto) -> Value {
    let modelos: Vec<Value> = o.modelos.iter().map(|m| modelo::escrever(e, m)).collect();
    let texturas: Vec<Value> = o
        .texturas
        .iter()
        .map(|(nome, t)| json!({"nome": nome, "textura": e.textura(t)}))
        .collect();
    json!({"modelos": modelos, "texturas": texturas, "nome": o.nome, "repouso": o.repouso_uu,
        "animacao": o.animacao, "tipo": o.tipo, "conves": o.conves})
}

pub(super) fn ler(l: &Leitor, v: &Value) -> Result<ObjetoPronto, ErroFio> {
    let lista = |nome: &'static str| {
        v.get(nome)
            .and_then(Value::as_array)
            .ok_or(ErroFio::Falta(nome))
    };
    let mut o = ObjetoPronto {
        nome: campo(v, "nome")?,
        repouso_uu: campo(v, "repouso")?,
        animacao: campo(v, "animacao")?,
        tipo: campo(v, "tipo")?,
        conves: campo(v, "conves")?,
        ..ObjetoPronto::default()
    };
    for m in lista("modelos")? {
        o.modelos.push(Arc::new(modelo::ler(l, m)?));
    }
    for x in lista("texturas")? {
        let t = x.get("textura").ok_or(ErroFio::Falta("textura"))?;
        o.texturas
            .insert(campo(x, "nome")?, Arc::new(l.textura(t)?));
    }
    Ok(o)
}
