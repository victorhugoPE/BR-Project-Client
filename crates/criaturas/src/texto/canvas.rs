//! Letras desenhadas pelo próprio navegador num `OffscreenCanvas` (roda no Worker, sem
//! arquivo de fonte).
use super::{Glifo, Rasterizador};
use wasm_bindgen::{JsCast, JsValue};
use web_sys::{
    FontFace, FontFaceDescriptors, FontFaceLoadStatus, FontFaceSet, OffscreenCanvas,
    OffscreenCanvasRenderingContext2d,
};

/// A mesma fonte dos nomes do cliente anterior (subconjunto latino, peso variável).
const ARQUIVO: &str = "url(/ui/fonts/Inter-latin-VF.woff2)";
/// A mesma pilha do cliente anterior: o que a Inter não tem sai na fonte do sistema.
const FAMILIA: &str = "Inter, system-ui, sans-serif";
const LADO: u32 = 256;

pub struct Canvas {
    contexto: OffscreenCanvasRenderingContext2d,
    tamanho: u32,
    /// `None` se o navegador recusou o carregamento: escreve com a reserva.
    fonte: Option<FontFace>,
}

/// O Worker não vê o `@font-face` da página: registra a Inter no escopo dele.
fn carregar_inter() -> Result<FontFace, JsValue> {
    let descricao = FontFaceDescriptors::new();
    descricao.set_weight("100 900");
    let fonte = FontFace::new_with_str_and_descriptors("Inter", ARQUIVO, &descricao)?;
    // O `web-sys` não expõe `self.fonts` no Worker.
    js_sys::Reflect::get(&js_sys::global(), &"fonts".into())?
        .dyn_into::<FontFaceSet>()?
        .add(&fonte)?;
    // O fim do carregamento é visto pelo `status`.
    let _ = fonte.load()?;
    Ok(fonte)
}

impl Canvas {
    pub fn novo() -> Result<Self, JsValue> {
        let tela = OffscreenCanvas::new(LADO, LADO)?;
        let opcoes = js_sys::Object::new();
        js_sys::Reflect::set(&opcoes, &"willReadFrequently".into(), &true.into())?;
        let contexto = tela
            .get_context_with_context_options("2d", &opcoes)?
            .ok_or_else(|| JsValue::from_str("sem contexto 2d"))?
            .dyn_into::<OffscreenCanvasRenderingContext2d>()?;
        let fonte = carregar_inter()
            .inspect_err(|e| log::warn!("sem a Inter: {e:?}"))
            .ok();
        Ok(Self {
            contexto,
            tamanho: 0,
            fonte,
        })
    }

    fn preparar(&mut self, tamanho_px: u32) {
        if self.tamanho != tamanho_px {
            self.contexto
                .set_font(&format!("400 {tamanho_px}px {FAMILIA}"));
            self.tamanho = tamanho_px;
        }
        self.contexto.set_fill_style_str("#fff");
    }
}

impl Rasterizador for Canvas {
    fn glifo(&mut self, letra: char, tamanho_px: u32) -> Glifo {
        self.preparar(tamanho_px);
        let mut bytes = [0; 4];
        let texto = letra.encode_utf8(&mut bytes);
        let Ok(m) = self.contexto.measure_text(texto) else {
            return Glifo::default();
        };
        let avanco = m.width() as f32;
        let esquerda = -(m.actual_bounding_box_left().ceil() as i32);
        let topo = m.actual_bounding_box_ascent().ceil() as i32;
        let largura = (m.actual_bounding_box_right().ceil() as i32 - esquerda).max(0) as u32;
        let altura = (topo + m.actual_bounding_box_descent().ceil() as i32).max(0) as u32;
        let (largura, altura) = (largura.min(LADO), altura.min(LADO));
        let vazio = Glifo {
            avanco,
            ..Glifo::default()
        };
        if largura == 0 || altura == 0 {
            return vazio;
        }
        self.contexto
            .clear_rect(0.0, 0.0, f64::from(LADO), f64::from(LADO));
        if self
            .contexto
            .fill_text(texto, -f64::from(esquerda), f64::from(topo))
            .is_err()
        {
            return vazio;
        }
        let Ok(dados) =
            self.contexto
                .get_image_data(0.0, 0.0, f64::from(largura), f64::from(altura))
        else {
            return vazio;
        };
        Glifo {
            largura,
            altura,
            esquerda,
            topo,
            avanco,
            cobertura: dados
                .data()
                .0
                .as_chunks::<4>()
                .0
                .iter()
                .map(|p| p[3])
                .collect(),
        }
    }

    fn linha(&mut self, tamanho_px: u32) -> (f32, f32) {
        self.preparar(tamanho_px);
        self.contexto.measure_text("x").map_or(
            (tamanho_px as f32 * 0.97, tamanho_px as f32 * 0.24),
            |m| {
                (
                    m.font_bounding_box_ascent() as f32,
                    m.font_bounding_box_descent() as f32,
                )
            },
        )
    }

    fn par(&mut self, antes: char, depois: char, tamanho_px: u32) -> f32 {
        self.preparar(tamanho_px);
        let medir = |t: &str| self.contexto.measure_text(t).map(|m| m.width());
        let (a, b) = (antes.to_string(), depois.to_string());
        match (medir(&format!("{a}{b}")), medir(&a), medir(&b)) {
            (Ok(juntas), Ok(a), Ok(b)) => (juntas - a - b) as f32,
            _ => 0.0,
        }
    }

    fn pronta(&self) -> bool {
        self.fonte.as_ref().is_none_or(|f| {
            !matches!(
                f.status(),
                FontFaceLoadStatus::Unloaded | FontFaceLoadStatus::Loading
            )
        })
    }
}
