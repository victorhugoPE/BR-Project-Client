use super::*;

fn montar(indice: &str, dados: &[u8]) -> Bytes {
    let mut v = u32::try_from(indice.len()).unwrap().to_le_bytes().to_vec();
    v.extend_from_slice(indice.as_bytes());
    v.extend_from_slice(dados);
    v.into()
}

#[test]
fn devolve_os_bytes_de_cada_arquivo_e_so_na_versao_certa() {
    let p = montar(
        r#"{"arquivos":[["a.json",2,"aaaa1111"],["textures/b.png",0,"bb"],["c.bin",3,"cc"]]}"#,
        b"{}xyz",
    );
    let a = Aberto::ler("p", p).unwrap();
    assert_eq!(a.arquivo("a.json", "aaaa1111").unwrap().as_ref(), b"{}");
    assert_eq!(a.arquivo("textures/b.png", "bb").unwrap().as_ref(), b"");
    assert_eq!(a.arquivo("c.bin", "cc").unwrap().as_ref(), b"xyz");
    assert!(a.arquivo("a.json", "ffff").is_none());
    assert!(a.arquivo("d.json", "aaaa1111").is_none());
}

#[test]
fn recusa_lixo_corte_sobra_e_caminho_que_sobe() {
    let um = |nome: &str, bytes: usize| {
        montar(
            &format!(r#"{{"arquivos":[["{nome}",{bytes},"v"]]}}"#),
            b"abc",
        )
    };
    assert!(Aberto::ler("p", um("a", 3)).is_ok());
    for ruim in [
        Bytes::new(),
        Bytes::from_static(b"ab"),
        Bytes::from_static(b"lixo que nao e pacote"),
        Bytes::from_static(&[255, 255, 255, 255, b'{']),
        um("a", 4),
        um("a", 2),
        um("a", usize::MAX),
        um("../a", 3),
        um("x/../../a", 3),
        um("/etc/passwd", 3),
        um("", 3),
        um("x/./a", 3),
        montar(r#"{"arquivos":[["a",1,"v"],["a",2,"v"]]}"#, b"abc"),
        montar(r#"{"arquivos":7}"#, b""),
    ] {
        assert!(Aberto::ler("p", ruim.clone()).is_err(), "{ruim:?}");
    }
    let inteiro = um("a", 3);
    for n in 0..inteiro.len() {
        assert!(
            Aberto::ler("p", inteiro.slice(..n)).is_err(),
            "corte em {n}"
        );
    }
}

#[test]
fn cada_nome_vai_para_o_seu_pacote() {
    let g = |n| grupo_de(n, "astc");
    for n in ["ring.json", "heightmap.u16", "terrain-edges.json"] {
        assert_eq!(g(n), Some(Grupo::Anel), "{n}");
    }
    for n in [
        "bsp.bin",
        "textures/21_19_G.png",
        "decos/x.gltf",
        "decos/textures/Grass08.astc.ktx2",
    ] {
        assert_eq!(g(n), Some(Grupo::Mapa), "{n}");
    }
    for n in [
        "scene.json",
        "light.json",
        "audio.json",
        "smoke.json",
        "props.abc.pack",
        "ring-ground.astc.ktx2",
        "lightmap/g0p0.astc.ktx2",
        "decos/textures/Grass08.bc7.ktx2",
        "decos/textures/Grass08.ktx2",
        "decos/textures/Grass08xastc.ktx2",
        "assets.astc.123.json",
    ] {
        assert_eq!(g(n), None, "{n}");
    }
}

#[test]
fn indice_de_mapas_recusa_o_que_nao_entende() {
    let n = "0123456789abcdef";
    let bom = format!(r#"{{"versao":1,"kid":"k","mapas":{{"1_1":{{"anel":["{n}",1,2,"{n}"]}}}}}}"#);
    let i = IndiceDeMapas::ler("i", bom.as_bytes()).unwrap();
    assert!(i.item("1_1", Grupo::Anel).is_some());
    assert!(i.item("1_1", Grupo::Mapa).is_none());
    assert!(i.item("2_2", Grupo::Anel).is_none());
    for ruim in [
        bom.replace(r#""versao":1"#, r#""versao":2"#),
        bom.replace(&format!(r#"["{n}""#), r#"["../../x""#),
        bom.replace(",1,2,", ",1,999999999999,"),
        "lixo".to_string(),
    ] {
        assert!(IndiceDeMapas::ler("i", ruim.as_bytes()).is_err(), "{ruim}");
    }
}
