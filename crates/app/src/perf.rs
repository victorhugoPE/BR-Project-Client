//! Medida `?perf=1` (cliente anterior `perf/perf-probe.js`): junta os tempos de cada quadro numa janela de 2 s
//! e guarda o que as chaves mandam desligar. As contas das linhas são as do cliente anterior, na página.
use serde::Serialize;

/// `SAMPLE_MS` do cliente anterior.
pub const JANELA_MS: f64 = 2000.0;

/// O que cada chave do endereço ou passo da bateria tira do quadro.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Chaves {
    pub sem_grama: bool,
    /// `props` (o `statics` do cliente anterior): prédios e objetos.
    pub sem_objetos: bool,
    pub sem_vizinhos: bool,
    pub sem_luzes: bool,
    pub sem_sombras: bool,
    pub sem_efeitos: bool,
    pub sem_seres: bool,
    pub sem_chao: bool,
    pub sem_ceu: bool,
    pub sem_agua: bool,
    /// `ground`: o piso do cliente anterior no lugar do novo.
    pub sem_piso_novo: bool,
    pub sem_desenho: bool,
    /// Resolução a uma fração da normal.
    pub escala: Option<f32>,
}

impl Chaves {
    /// `nomes` como no cliente anterior (`grass`, `statics`...); o desconhecido não desliga nada.
    #[must_use]
    pub fn novas<'a>(nomes: impl IntoIterator<Item = &'a str>, escala: Option<f64>) -> Self {
        let mut c = Self {
            escala: escala.filter(|e| (0.3..1.0).contains(e)).map(|e| e as f32),
            ..Self::default()
        };
        for nome in nomes {
            match nome {
                "grass" => c.sem_grama = true,
                "statics" | "props" => c.sem_objetos = true,
                "neighbors" => c.sem_vizinhos = true,
                "lights" => c.sem_luzes = true,
                "shadows" => c.sem_sombras = true,
                "fx" => c.sem_efeitos = true,
                "entities" => c.sem_seres = true,
                "terrain" => c.sem_chao = true,
                "sky" => c.sem_ceu = true,
                "water" => c.sem_agua = true,
                "ground" => c.sem_piso_novo = true,
                "norender" => c.sem_desenho = true,
                _ => {}
            }
        }
        c
    }
}

/// Tempos dos quadros de uma janela, em ms.
#[derive(Debug, Default, Serialize)]
pub struct Tempos {
    /// Entre o começo de um quadro desenhado e o do seguinte.
    pub intervalos: Vec<f32>,
    /// O quadro inteiro no processador.
    pub cpu: Vec<f32>,
    /// Só o desenho (montar e enviar os comandos).
    pub render: Vec<f32>,
    pub gpu: Vec<f32>,
    /// Quanto a janela durou.
    pub janela: f64,
}

#[derive(Debug, Default)]
pub struct Janela {
    inicio: Option<f64>,
    anterior: Option<f64>,
    tempos: Tempos,
}

impl Janela {
    /// Um quadro desenhado. `Some`: a janela de 2 s fechou.
    pub fn quadro(
        &mut self,
        instante: f64,
        cpu: f64,
        render: f64,
        gpu: Option<f32>,
    ) -> Option<Tempos> {
        let inicio = *self.inicio.get_or_insert(instante);
        if let Some(antes) = self.anterior.replace(instante) {
            self.tempos.intervalos.push((instante - antes) as f32);
        }
        self.tempos.cpu.push(cpu as f32);
        self.tempos.render.push(render as f32);
        self.tempos.gpu.extend(gpu);
        if instante - inicio < JANELA_MS {
            return None;
        }
        self.inicio = Some(instante);
        let mut t = std::mem::take(&mut self.tempos);
        t.janela = instante - inicio;
        Some(t)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn janela_de_dois_segundos_com_os_intervalos() {
        let mut j = Janela::default();
        let mut saiu = Vec::new();
        for i in 0..=200 {
            saiu.extend(j.quadro(f64::from(i) * 20.0, 5.0, 3.0, Some(2.0)));
        }
        assert_eq!(saiu.len(), 2);
        assert_eq!(saiu[0].intervalos.len(), 100);
        assert_eq!(saiu[0].cpu.len(), 101);
        assert!((saiu[0].janela - 2000.0).abs() < 1e-6);
        assert_eq!(saiu[1].intervalos.len(), 100);
        assert!(saiu[1].intervalos.iter().all(|&v| (v - 20.0).abs() < 1e-3));
    }

    #[test]
    fn chaves_pelos_nomes_do_referencia() {
        let c = Chaves::novas(["grass", "props", "fx", "nada"], Some(0.6));
        assert!(c.sem_grama && c.sem_objetos && c.sem_efeitos);
        assert!(!c.sem_luzes && !c.sem_seres);
        assert_eq!(c.escala, Some(0.6));
        assert_eq!(Chaves::novas(["statics"], Some(1.5)).escala, None);
        assert!(Chaves::novas(["statics"], None).sem_objetos);
    }
}
