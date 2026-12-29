//! Leitura tolerante, como o JavaScript do cliente anterior faz (`msg.x || 0`, `!!msg.flag`):
//! um campo de tipo errado vale como ausente, nunca derruba a mensagem.
use serde::{Deserialize, Deserializer};
use serde_json::Value;

fn valor<'de, D: Deserializer<'de>>(d: D) -> Result<Value, D::Error> {
    Value::deserialize(d)
}

fn numero(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::Bool(b) => Some(f64::from(u8::from(*b))),
        _ => None,
    }
    .filter(|n| n.is_finite())
}

pub fn int<'de, D: Deserializer<'de>>(d: D) -> Result<i32, D::Error> {
    Ok(numero(&valor(d)?).map_or(0, |n| n as i32))
}

pub fn talvez_int<'de, D: Deserializer<'de>>(d: D) -> Result<Option<i32>, D::Error> {
    Ok(numero(&valor(d)?).map(|n| n as i32))
}

pub fn talvez_num<'de, D: Deserializer<'de>>(d: D) -> Result<Option<f64>, D::Error> {
    Ok(numero(&valor(d)?))
}

pub fn talvez_bool<'de, D: Deserializer<'de>>(d: D) -> Result<Option<bool>, D::Error> {
    Ok(match valor(d)? {
        Value::Bool(b) => Some(b),
        Value::Number(n) => Some(n.as_f64().is_some_and(|n| n != 0.0)),
        _ => None,
    })
}

pub fn sim<'de, D: Deserializer<'de>>(d: D) -> Result<bool, D::Error> {
    Ok(talvez_bool(d)?.unwrap_or(false))
}

pub fn texto<'de, D: Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    Ok(match valor(d)? {
        Value::String(s) => s,
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    })
}
