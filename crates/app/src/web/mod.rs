//! Entrada no navegador. O mesmo wasm roda em duas tarefas: a do motor (desenha e joga) e a
//! `pesado` (baixa, decifra e lê os arquivos).
mod motor;
mod pesado;

use wasm_bindgen::prelude::*;
use web_sys::WorkerGlobalScope;

struct Console;

impl log::Log for Console {
    fn enabled(&self, m: &log::Metadata<'_>) -> bool {
        m.level() <= log::Level::Warn
    }
    fn log(&self, r: &log::Record<'_>) {
        if self.enabled(r.metadata()) {
            let texto = JsValue::from_str(&format!("[{}] {}", r.target(), r.args()));
            if r.level() == log::Level::Error {
                web_sys::console::error_1(&texto);
            } else {
                web_sys::console::warn_1(&texto);
            }
        }
    }
    fn flush(&self) {}
}

fn preparar() {
    std::panic::set_hook(Box::new(|i| {
        web_sys::console::error_1(&JsValue::from_str(&i.to_string()));
    }));
    // Só falha se já houver um registrado.
    if log::set_logger(&Console).is_ok() {
        log::set_max_level(log::LevelFilter::Warn);
    }
}

fn escopo() -> WorkerGlobalScope {
    js_sys::global().unchecked_into()
}

fn celular() -> bool {
    escopo().navigator().user_agent().is_ok_and(|a| {
        ["Android", "iPhone", "iPad", "Mobile"]
            .iter()
            .any(|m| a.contains(m))
    })
}

/// Propriedade de `navigator` que o `web-sys` não traz em todo navegador.
fn do_navegador(nomes: &[&str]) -> JsValue {
    nomes
        .iter()
        .fold(JsValue::from(escopo().navigator()), |v, nome| {
            js_sys::Reflect::get(&v, &JsValue::from_str(nome)).unwrap_or(JsValue::UNDEFINED)
        })
}

fn sinais(placa: String) -> crate::aparelho::Sinais {
    crate::aparelho::Sinais {
        placa,
        memoria: do_navegador(&["deviceMemory"]).as_f64().unwrap_or(0.0),
        nucleos: do_navegador(&["hardwareConcurrency"])
            .as_f64()
            .unwrap_or(0.0),
        iphone: escopo()
            .navigator()
            .user_agent()
            .is_ok_and(|a| a.contains("iPhone")),
    }
}

/// Economia de dados ou 3G para baixo (`navigator.connection`).
fn rede_restrita() -> bool {
    do_navegador(&["connection", "saveData"]).as_bool() == Some(true)
        || do_navegador(&["connection", "effectiveType"])
            .as_string()
            .is_some_and(|t| t != "4g")
}

fn https() -> bool {
    escopo().location().protocol() == "https:"
}

fn agora_ms() -> f64 {
    escopo().performance().map_or(0.0, |p| p.now())
}

/// Memória linear do wasm desta tarefa, em bytes.
fn memoria() -> u64 {
    let m: js_sys::WebAssembly::Memory = wasm_bindgen::memory().unchecked_into();
    let b: js_sys::ArrayBuffer = m.buffer().unchecked_into();
    u64::from(b.byte_length())
}
