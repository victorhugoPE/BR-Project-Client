//! Pacote de objetos do mapa (`streamer/prop-pack.js`): "EPK1", u32 N, JSON de N bytes, dados.
use crate::erro::{Erro, json};
use bytes::Bytes;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

const CABECALHO_MAXIMO: usize = 16 * 1024 * 1024;

#[derive(Deserialize)]
struct Indice {
    version: u32,
    entries: Vec<Entrada>,
}

#[derive(Deserialize)]
struct Entrada {
    path: String,
    offset: usize,
    length: usize,
}

/// Caminho relativo à pasta do mapa → bytes (vista do pacote, sem cópia).
pub fn abrir(onde: &str, pacote: &Bytes) -> Result<HashMap<String, Bytes>, Erro> {
    let ruim = |m: &str| Erro::formato(onde, m);
    if pacote.get(..4) != Some(b"EPK1") {
        return Err(ruim("sem a marca EPK1"));
    }
    let n = pacote
        .get(4..8)
        .and_then(|b| b.try_into().ok())
        .map(|b| u32::from_le_bytes(b) as usize)
        .filter(|n| *n <= CABECALHO_MAXIMO)
        .ok_or_else(|| ruim("tamanho de cabeçalho inválido"))?;
    let texto = pacote
        .get(8..8 + n)
        .ok_or_else(|| ruim("cabeçalho cortado"))?;
    let indice: Indice = json(onde, texto)?;
    if indice.version != 1 {
        return Err(ruim("versão desconhecida"));
    }
    let dados = pacote.slice(8 + n..);
    indice
        .entries
        .into_iter()
        .map(|e| match e.offset.checked_add(e.length) {
            Some(fim) if fim <= dados.len() => Ok((
                e.path.trim_start_matches("./").to_string(),
                dados.slice(e.offset..fim),
            )),
            _ => Err(ruim("entrada fora do pacote")),
        })
        .collect()
}

/// O mesmo pacote lido enquanto desce: cada entrada fica pronta quando os bytes dela chegam.
#[derive(Default)]
pub struct Leitor {
    onde: String,
    dados: Vec<u8>,
    /// Ainda não prontas, da que termina primeiro para a última (invertida).
    faltam: Vec<(usize, usize, String)>,
    nomes: HashSet<String>,
    /// Onde começam os dados; `None` até o cabeçalho inteiro chegar.
    base: Option<usize>,
    prontas: HashMap<String, Bytes>,
    erro: Option<Erro>,
}

impl Leitor {
    #[must_use]
    pub fn novo(onde: &str) -> Self {
        Self {
            onde: onde.to_string(),
            ..Self::default()
        }
    }

    /// O arquivo inteiro chegou (do cache ou no fim da transferência): completa o que falta,
    /// como vistas dele, sem cópia.
    pub fn inteiro(&mut self, pacote: &Bytes) {
        match abrir(&self.onde, pacote) {
            Ok(tudo) => {
                for (nome, d) in tudo {
                    self.nomes.insert(nome.clone());
                    self.prontas.entry(nome).or_insert(d);
                }
                self.base = Some(0);
                self.faltam = Vec::new();
                self.dados = Vec::new();
                self.erro = None;
            }
            Err(e) => self.erro = Some(e),
        }
    }

    pub fn receber(&mut self, parte: &[u8]) {
        if self.erro.is_some() {
            return;
        }
        self.dados.extend_from_slice(parte);
        if self.base.is_none()
            && let Err(e) = self.ler_cabecalho()
        {
            self.erro = Some(e);
            return;
        }
        let Some(base) = self.base else { return };
        while let Some(&(inicio, fim, _)) = self.faltam.last() {
            let Some(d) = self.dados.get(base + inicio..base + fim) else {
                break;
            };
            let d = Bytes::copy_from_slice(d);
            if let Some((.., nome)) = self.faltam.pop() {
                self.prontas.insert(nome, d);
            }
        }
    }

    fn ler_cabecalho(&mut self) -> Result<(), Erro> {
        let ruim = |m: &str| Erro::formato(self.onde.clone(), m);
        let Some(inicio) = self.dados.get(..8) else {
            return Ok(());
        };
        if inicio.get(..4) != Some(b"EPK1") {
            return Err(ruim("sem a marca EPK1"));
        }
        let n = u32::from_le_bytes([inicio[4], inicio[5], inicio[6], inicio[7]]) as usize;
        if n > CABECALHO_MAXIMO {
            return Err(ruim("tamanho de cabeçalho inválido"));
        }
        let Some(texto) = self.dados.get(8..8 + n) else {
            return Ok(());
        };
        let indice: Indice = json(&self.onde, texto)?;
        if indice.version != 1 {
            return Err(ruim("versão desconhecida"));
        }
        for e in indice.entries {
            let fim = e
                .offset
                .checked_add(e.length)
                .ok_or_else(|| ruim("entrada fora do pacote"))?;
            let nome = e.path.trim_start_matches("./").to_string();
            self.nomes.insert(nome.clone());
            if !self.prontas.contains_key(&nome) {
                self.faltam.push((e.offset, fim, nome));
            }
        }
        self.faltam
            .sort_by_key(|(_, fim, _)| std::cmp::Reverse(*fim));
        self.base = Some(8 + n);
        Ok(())
    }

    #[must_use]
    pub fn entrada(&self, nome: &str) -> Option<Bytes> {
        self.prontas.get(nome).cloned()
    }

    /// Já se sabe que o pacote não tem `nome`.
    #[must_use]
    pub fn nao_tem(&self, nome: &str) -> bool {
        self.base.is_some() && !self.nomes.contains(nome)
    }

    #[must_use]
    pub fn erro(&self) -> Option<Erro> {
        self.erro.clone()
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    fn pacote(json: &str, dados: &[u8]) -> Bytes {
        let mut v = b"EPK1".to_vec();
        v.extend((json.len() as u32).to_le_bytes());
        v.extend(json.as_bytes());
        v.extend(dados);
        v.into()
    }

    #[test]
    fn abre_e_recusa_estragado() {
        let j = r#"{"version":1,"entries":[{"path":"props/a.bin","offset":1,"length":2}]}"#;
        let p = pacote(j, &[9, 8, 7]);
        assert_eq!(&abrir("p", &p).unwrap()["props/a.bin"][..], &[8, 7]);
        for fim in [0, 3, 6, 20, p.len() - 1] {
            assert!(abrir("p", &p.slice(..fim)).is_err(), "cortado em {fim}");
        }
        let fora =
            r#"{"version":1,"entries":[{"path":"a","offset":18446744073709551615,"length":2}]}"#;
        assert!(abrir("p", &pacote(fora, &[0])).is_err());
    }

    #[test]
    fn aos_pedacos_cada_entrada_fica_pronta_quando_chega() {
        let j = r#"{"version":1,"entries":[{"path":"b","offset":2,"length":2},{"path":"./a","offset":0,"length":2}]}"#;
        let p = pacote(j, &[1, 2, 3, 4]);
        let mut l = Leitor::novo("p");
        for b in &p[..p.len() - 2] {
            l.receber(std::slice::from_ref(b));
        }
        assert_eq!(&l.entrada("a").unwrap()[..], &[1, 2]);
        assert!(l.entrada("b").is_none() && !l.nao_tem("b") && l.nao_tem("c"));
        l.receber(&p[p.len() - 2..]);
        assert_eq!(&l.entrada("b").unwrap()[..], &[3, 4]);
        let mut cortado = Leitor::novo("p");
        cortado.receber(&p[..20]);
        cortado.inteiro(&p);
        assert_eq!(&cortado.entrada("b").unwrap()[..], &[3, 4]);
        let mut ruim = Leitor::novo("p");
        ruim.receber(b"lixo de verdade");
        assert!(ruim.erro().is_some());
    }
}
