#![allow(clippy::unwrap_used)]
use super::*;
use contratos::modelo::Alfa;

const TEXTO: &str = r#"{
 "buffers":[{"uri":"t.bin","byteLength":42}],
 "bufferViews":[{"buffer":0,"byteLength":36},{"buffer":0,"byteOffset":36,"byteLength":6}],
 "accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3"},
              {"bufferView":1,"componentType":5123,"count":3,"type":"SCALAR"}],
 "meshes":[{"primitives":[{"attributes":{"POSITION":0},"indices":1,"material":0}]}],
 "materials":[{"name":"f","alphaMode":"MASK","doubleSided":true,"extras":{"lightmapSheet":2},
   "pbrMetallicRoughness":{"baseColorTexture":{"index":0}}}],
 "textures":[{"source":0}],"images":[{"uri":"textures/a%20b.png"}],
 "nodes":[{"name":"filho","mesh":0},{"name":"raiz","children":[0]}]
}"#;

fn buffer(indices: [u16; 3]) -> Bytes {
    let mut v = vec![0; 36];
    v.extend(indices.iter().flat_map(|i| i.to_le_bytes()));
    v.into()
}

#[test]
fn le_malha_material_e_poe_o_pai_antes() {
    assert_eq!(buffers_de("t", TEXTO.as_bytes()).unwrap(), ["t.bin"]);
    let m = ler("t", TEXTO.as_bytes(), &[buffer([0, 1, 2])], "/m/props/").unwrap();
    assert_eq!(vertices_de(&m), 3);
    assert_eq!((m.nos[0].nome.as_str(), m.nos[1].pai), ("raiz", Some(0)));
    assert_eq!(m.nos[1].primitivas, [0]);
    let mat = &m.materiais[0];
    assert_eq!(mat.alfa, Alfa::Recortado(0.5));
    assert_eq!(mat.extras["lightmapSheet"], 2);
    assert_eq!(mat.textura.as_deref(), Some("/m/props/textures/a b.png"));
}

#[test]
fn estragado_da_erro_e_nao_panico() {
    let t = TEXTO.as_bytes();
    let le = |t: &[u8], b: &[Bytes]| ler("t", t, b, "/");
    assert!(le(t, &[buffer([0, 1, 9])]).is_err(), "índice fora");
    assert!(le(t, &[buffer([0, 1, 2]).slice(..30)]).is_err());
    assert!(le(t, &[]).is_err());
    assert!(le(&t[..t.len() / 2], &[buffer([0, 1, 2])]).is_err());
    for (de, para) in [
        (
            r#""count":3,"type":"VEC3""#,
            r#""count":9000000000000000000,"type":"VEC3""#,
        ),
        (r#""byteOffset":36"#, r#""byteOffset":18446744073709551615"#),
        (r#""children":[0]"#, r#""children":[1]"#),
        (r#""source":0"#, r#""source":5"#),
    ] {
        let ruim = TEXTO.replace(de, para);
        assert!(le(ruim.as_bytes(), &[buffer([0, 1, 2])]).is_err(), "{para}");
    }
}
