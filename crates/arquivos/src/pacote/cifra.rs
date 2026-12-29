//! Chunks dos pacotes v10: `iv (12) || cifrado || tag (16)`, AES-256-GCM,
//! AAD `elbera-chunk:<package_id>:<índice>` do cliente anterior).
use crate::erro::Erro;
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use serde::Deserialize;

pub(super) const IV: usize = 12;
pub(super) const TAG: usize = 16;

#[must_use]
pub fn aad(pacote: &str, indice: u32) -> String {
    format!("elbera-chunk:{pacote}:{indice}")
}

/// Resposta de `/ktx2-pkg/<perfil>/key`. Não tem `Debug` com o valor, nunca vai para o cache nem para o log.
#[derive(Clone)]
pub struct Chave {
    pub kid: String,
    cifra: Aes256Gcm,
    /// Só no navegador, para entregar ao `crypto.subtle`.
    #[cfg(target_arch = "wasm32")]
    bruta: std::rc::Rc<[u8]>,
}

impl std::fmt::Debug for Chave {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Chave(kid={})", self.kid)
    }
}

impl Chave {
    pub fn ler(json: &[u8]) -> Result<Self, Erro> {
        #[derive(Deserialize)]
        struct Corpo {
            kid: String,
            k: String,
        }
        // A mensagem do serde pode repetir o conteúdo: não passa adiante.
        let ruim = || Erro::Cifra("chave inválida".into());
        let c: Corpo = serde_json::from_slice(json).map_err(|_| ruim())?;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(c.k)
            .map_err(|_| ruim())?;
        let cifra = Aes256Gcm::new_from_slice(&bytes).map_err(|_| ruim())?;
        Ok(Self {
            kid: c.kid,
            cifra,
            #[cfg(target_arch = "wasm32")]
            bruta: bytes.into(),
        })
    }

    #[cfg(target_arch = "wasm32")]
    pub(super) fn bruta(&self) -> &[u8] {
        &self.bruta
    }
}

/// Função pura: pode rodar em outro Worker. `aad`: o que amarra os bytes ao nome deles.
pub fn decifrar(chave: &Chave, aad: &str, dados: &[u8]) -> Result<Vec<u8>, Erro> {
    let ruim = || Erro::Cifra(aad.to_string());
    if dados.len() <= IV + TAG {
        return Err(ruim());
    }
    let (iv, corpo) = dados.split_at(IV);
    chave
        .cifra
        .decrypt(
            Nonce::from_slice(iv),
            Payload {
                msg: corpo,
                aad: aad.as_bytes(),
            },
        )
        .map_err(|_| ruim())
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
pub mod testes {
    use super::*;

    pub const CHAVE_JSON: &str =
        r#"{"kid":"teste","k":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}"#;

    /// Cifra como o empacotador do cliente anterior faz, com a chave de teste.
    pub fn cifrar(pacote: &str, indice: u32, claro: &[u8]) -> Vec<u8> {
        cifrar_com(&aad(pacote, indice), claro)
    }

    pub fn cifrar_com(aad: &str, claro: &[u8]) -> Vec<u8> {
        let chave = Chave::ler(CHAVE_JSON.as_bytes()).unwrap();
        let iv = [3u8; IV];
        let mut saida = iv.to_vec();
        saida.extend(
            chave
                .cifra
                .encrypt(
                    Nonce::from_slice(&iv),
                    Payload {
                        msg: claro,
                        aad: aad.as_bytes(),
                    },
                )
                .unwrap(),
        );
        saida
    }

    #[test]
    fn ida_e_volta_e_amarrado_ao_pacote_e_indice() {
        let chave = Chave::ler(CHAVE_JSON.as_bytes()).unwrap();
        let c = cifrar("v10-astc-x", 7, b"textura");
        assert_eq!(
            decifrar(&chave, &aad("v10-astc-x", 7), &c).unwrap(),
            b"textura"
        );
        assert!(decifrar(&chave, &aad("v10-astc-x", 8), &c).is_err());
        assert!(decifrar(&chave, &aad("v10-bc7-x", 7), &c).is_err());
        assert!(decifrar(&chave, &aad("v10-astc-x", 7), &c[..20]).is_err());
        assert!(!format!("{chave:?}").contains("AAAA"));
    }
}
