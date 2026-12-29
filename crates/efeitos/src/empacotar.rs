//! Um emissor decodificado (`lineageeffect.json`, `effectclasses.json`, `smoke.json`) para o
//! registro compacto: o gêmeo de `packEffectEmitter` (`skillvfx-emitters.js`).
use crate::emissor::Emissor;
use serde_json::{Map, Value, json};

const EIXOS: [&str; 3] = ["X", "Y", "Z"];
const TAMANHO_SPRITE_PADRAO: f64 = 100.0;

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(0.0)
}

fn verdade(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|n| n != 0.0),
        Value::Null => false,
        _ => true,
    }
}

fn vetor(v: &Value) -> Vec<f64> {
    v.as_array()
        .map(|a| a.iter().map(num).collect())
        .unwrap_or_default()
}

/// `{X: [min, max], ...}` para três faixas; `None` se ausente ou tudo zero.
fn faixas_eixos(v: &Value, k: f64) -> Option<Vec<Vec<f64>>> {
    v.get("X")?;
    let f: Vec<Vec<f64>> = EIXOS
        .iter()
        .map(|a| vetor(&v[*a]).into_iter().map(|x| x * k).collect())
        .collect();
    f.iter().any(|r| r.iter().any(|&x| x != 0.0)).then_some(f)
}

fn min_max(v: &Value, k: f64) -> Value {
    json!([num(&v["Min"]) * k, num(&v["Max"]) * k])
}

/// `textura` e `malha` recebem o nome cheio (`Pacote.nome`). `escala` multiplica as medidas UE.
#[must_use]
pub fn empacotar(em: &Value, escala: f32) -> Option<Emissor> {
    let escala = f64::from(escala);
    let tipo = em["type"].as_str()?;
    let (malha, vm, raio) = (
        tipo == "MeshEmitter",
        tipo == "VertMeshEmitter",
        tipo == "BeamEmitter",
    );
    let nome_malha = em["mesh"]
        .as_str()
        .and_then(|m| m.rsplit('.').next())
        .filter(|m| !m.is_empty());
    if tipo != "SpriteEmitter" && !malha && !vm && !raio {
        return None;
    }
    if verdade(&em["disabled"]) {
        return None;
    }
    let mut s = Map::new();
    let mut textura = None;
    let mut nome_da_malha = None;
    if malha || vm {
        let nome = nome_malha?;
        s.insert("k".into(), json!(if malha { 1 } else { 2 }));
        if malha {
            nome_da_malha = Some(nome.to_owned());
        } else {
            s.insert("vm".into(), json!(nome));
            if num(&em["animRate"]) > 0.0 {
                s.insert("ar".into(), em["animRate"].clone());
            }
        }
        if verdade(&em["twoSided"]) && malha {
            s.insert("ts".into(), json!(1));
        }
        if em["useMeshBlendMode"] != json!(false) {
            s.insert("mb".into(), json!(1));
        }
        if verdade(&em["useParticleColor"]) {
            s.insert("pc".into(), json!(1));
        }
    } else {
        textura = Some(em["texture"].as_str().filter(|t| !t.is_empty())?.to_owned());
        if raio {
            if !em["beam"].is_object() {
                return None;
            }
            s.insert("k".into(), json!(3));
            s.insert("bm".into(), bloco_raio(&em["beam"], escala));
        }
    }
    nascimento(em, &mut s);
    tamanho(em, &mut s, escala, malha || vm);
    cor(em, &mut s, malha || vm);
    giro(em, &mut s);
    movimento(em, &mut s, escala);
    let mut e: Emissor = serde_json::from_value(Value::Object(s)).ok()?;
    e.textura = textura.map(|t| crate::tabelas::nome_de_textura(&t));
    e.malha = nome_da_malha;
    Some(e)
}

fn copiar(em: &Value, s: &mut Map<String, Value>, de: &str, para: &str) {
    if verdade(&em[de]) {
        s.insert(para.into(), em[de].clone());
    }
}

fn nascimento(em: &Value, s: &mut Map<String, Value>) {
    s.insert("n".into(), json!(em["maxParticles"].as_u64().unwrap_or(10)));
    s.insert(
        "l".into(),
        if em["lifetime"].is_array() {
            em["lifetime"].clone()
        } else {
            json!([4, 4])
        },
    );
    copiar(em, s, "particlesPerSecond", "pps");
    if em["autoSpawning"] == json!(false) {
        s.insert("au".into(), json!(0));
    }
    if em["respawn"] == json!(false) {
        s.insert("rs".into(), json!(0));
    }
    for (de, para) in [("initialDelay", "dl"), ("initialTime", "it")] {
        if vetor(&em[de]).iter().any(|&x| x != 0.0) {
            s.insert(para.into(), em[de].clone());
        }
    }
    copiar(em, s, "warmup", "wu");
    for (de, para) in [
        ("forcedLifeTime", "fl"),
        ("forcedFade", "ff"),
        ("forcedMaxParticles", "fm"),
    ] {
        if verdade(&em[de]) {
            s.insert(para.into(), json!(1));
        }
    }
}

fn tamanho(em: &Value, s: &mut Map<String, Value>, escala: f64, malha: bool) {
    let ss = &em["startSize"];
    let uniforme = verdade(&em["uniformSize"]);
    if ss.get("X").is_some() {
        s.insert("z".into(), min_max(&ss["X"], escala));
        if !uniforme && ss.get("Y").is_some() {
            s.insert("zy".into(), min_max(&ss["Y"], escala));
        }
        if !uniforme && ss.get("Z").is_some() && malha {
            s.insert("zz".into(), min_max(&ss["Z"], escala));
        }
    } else if escala != 1.0 {
        let d = if malha { 1.0 } else { TAMANHO_SPRITE_PADRAO } * escala;
        s.insert("z".into(), json!([d, d]));
    }
    if !verdade(&em["useSizeScale"]) {
        return;
    }
    // UseRegularSizeScale é verdadeiro por padrão: a curva dá lugar a 1/(1 + segundos).
    if em["regularSizeScale"] != json!(false) {
        s.insert("zg".into(), json!(1));
        return;
    }
    let curva: Vec<Value> = em["sizeScale"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| !c["t"].is_null() && !c["s"].is_null())
        .map(|c| json!([c["t"], c["s"]]))
        .collect();
    if curva.iter().any(|c| (num(&c[1]) - 1.0).abs() > 1e-3) {
        s.insert("zs".into(), Value::Array(curva));
        copiar(em, s, "sizeScaleRepeats", "zr");
    }
}

fn cor(em: &Value, s: &mut Map<String, Value>, malha: bool) {
    copiar(em, s, "drawStyle", "d");
    if !em["opacity"].is_null() {
        s.insert("o".into(), em["opacity"].clone());
    }
    if !malha || em["useMeshBlendMode"] == json!(false) || verdade(&em["useParticleColor"]) {
        let rampa: Vec<Value> = if verdade(&em["useColorScale"]) {
            em["colors"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|c| {
                    let h = c["c"]
                        .as_str()
                        .unwrap_or("#ffffffff")
                        .trim_start_matches('#');
                    if c["t"].is_null() || h.len() != 8 {
                        return None;
                    }
                    let rgb = u32::from_str_radix(&h[..6], 16).ok()?;
                    let a = u32::from_str_radix(&h[6..], 16).ok()?;
                    Some(json!([c["t"], rgb, a]))
                })
                .collect()
        } else {
            Vec::new()
        };
        if !rampa.is_empty() {
            s.insert("r".into(), Value::Array(rampa));
            copiar(em, s, "colorScaleRepeats", "rr");
        }
        let cm = &em["colorMultiplier"];
        if cm.get("X").is_some() {
            let f: Vec<Vec<f64>> = EIXOS.iter().map(|a| vetor(&cm[*a])).collect();
            if f.iter().any(|r| r.first() != r.get(1)) {
                s.insert("mr".into(), json!(f));
            } else if f.iter().any(|r| r.first() != Some(&1.0)) {
                s.insert(
                    "m".into(),
                    json!(f.iter().map(|r| r[0]).collect::<Vec<_>>()),
                );
            }
        }
    }
    for (liga, fim, para) in [
        ("fadeIn", "fadeInEnd", "fi"),
        ("fadeOut", "fadeOutStart", "fo"),
    ] {
        if verdade(&em[liga]) && !em[fim].is_null() {
            s.insert(para.into(), em[fim].clone());
        }
    }
    for (liga, fator, para) in [
        ("fadeIn", "fadeInFactor", "fic"),
        ("fadeOut", "fadeOutFactor", "foc"),
    ] {
        if verdade(&em[liga]) {
            copiar(em, s, fator, para);
        }
    }
    let (u, v) = (num(&em["texU"]), num(&em["texV"]));
    if u != 0.0 || v != 0.0 {
        let um = |x: f64| if x == 0.0 { 1.0 } else { x };
        s.insert("u".into(), json!([um(u), um(v)]));
        if verdade(&em["randomSubdivision"]) {
            s.insert("ru".into(), json!(1));
        }
    }
    copiar(em, s, "subdivisionStart", "s0");
    copiar(em, s, "subdivisionEnd", "s1");
    if verdade(&em["blendSubdivisions"]) {
        s.insert("bs".into(), json!(1));
    }
    if verdade(&em["useSubdivisionScale"]) && !vetor(&em["subdivisionScale"]).is_empty() {
        s.insert("ss".into(), em["subdivisionScale"].clone());
    }
}

fn giro(em: &Value, s: &mut Map<String, Value>) {
    if !verdade(&em["spin"]) {
        return;
    }
    s.insert("sp".into(), json!(1));
    for (para, campo) in [("q0", "startSpin"), ("qs", "spinsPerSecond")] {
        let v = &em[campo];
        if v.get("X").is_none() {
            continue;
        }
        let f: Vec<[f64; 2]> = EIXOS
            .iter()
            .map(|a| [num(&v[*a]["Min"]), num(&v[*a]["Max"])])
            .collect();
        if f.iter().any(|r| r[0] != 0.0 || r[1] != 0.0) {
            s.insert(para.into(), json!(f));
        }
    }
    if vetor(&em["spinCCWorCW"]).iter().any(|&x| x != 0.5) {
        s.insert("qw".into(), em["spinCCWorCW"].clone());
    }
}

fn movimento(em: &Value, s: &mut Map<String, Value>, escala: f64) {
    let vezes = |v: &Value| json!(vetor(v).iter().map(|x| x * escala).collect::<Vec<_>>());
    if let Some(v) = faixas_eixos(&em["velocity"], escala) {
        s.insert("v".into(), json!(v));
    }
    if let Some(v) = faixas_eixos(&em["velocityLoss"], 1.0) {
        s.insert("vl".into(), json!(v));
    }
    if vetor(&em["acceleration"]).iter().any(|&x| x != 0.0) {
        s.insert("a".into(), vezes(&em["acceleration"]));
    }
    if !em["startShape"].is_null() {
        s.insert("sh".into(), em["startShape"].clone());
    }
    if em["sphereRadius"].is_array() {
        s.insert("sr".into(), vezes(&em["sphereRadius"]));
    }
    if let Some(v) = faixas_eixos(&em["startLocation"], escala) {
        s.insert("sl".into(), json!(v));
    }
    if vetor(&em["startOffset"]).iter().any(|&x| x != 0.0) {
        s.insert("so".into(), vezes(&em["startOffset"]));
    }
    if let Some(mut pl) = faixas_eixos(&em["startPolar"], 1.0) {
        for x in &mut pl[2] {
            *x *= escala;
        }
        s.insert("pl".into(), json!(pl));
    }
    copiar(em, s, "useDirectionAs", "ud");
    copiar(em, s, "velocityDirectionFrom", "vd");
    copiar(em, s, "rotationFrom", "rf");
    let cs = em["coordinateSystem"].as_u64().unwrap_or(1);
    if cs != 1 {
        s.insert("cs".into(), json!(cs));
    }
    let pn = vetor(&em["projectionNormal"]);
    if pn.len() == 3 && (pn[0] != 0.0 || pn[1] != 0.0 || pn[2] != 1.0) {
        s.insert("pn".into(), json!(pn));
    }
    if let Some(vs) = em["velocityScale"].as_array().filter(|a| !a.is_empty()) {
        let t: Vec<Value> = vs
            .iter()
            .map(|c| json!([c["t"], c["v"][0], c["v"][1], c["v"][2]]))
            .collect();
        s.insert("vs".into(), Value::Array(t));
        copiar(em, s, "velocityScaleRepeats", "vr");
    }
    let rev = &em["revolution"];
    if rev.is_object() {
        let mut rv = Map::new();
        if let Some(c) = faixas_eixos(&rev["centerOffset"], escala) {
            rv.insert("c".into(), json!(c));
        }
        if let Some(r) = faixas_eixos(&rev["perSecond"], 1.0) {
            rv.insert("r".into(), json!(r));
        }
        if let Some(sc) = rev["scale"].as_array().filter(|a| !a.is_empty()) {
            let t: Vec<Value> = sc
                .iter()
                .map(|k| json!([k["t"], k["r"][0], k["r"][1], k["r"][2]]))
                .collect();
            rv.insert("s".into(), Value::Array(t));
            if verdade(&rev["scaleRepeats"]) {
                rv.insert("sr".into(), rev["scaleRepeats"].clone());
            }
        }
        if !rv.is_empty() {
            s.insert("rv".into(), Value::Object(rv));
        }
    }
}

fn bloco_raio(b: &Value, escala: f64) -> Value {
    let vec3 = |v: &Value| -> Value {
        match v.get("X") {
            Some(_) => json!(
                EIXOS
                    .iter()
                    .map(|a| vetor(&v[*a]).iter().map(|x| x * escala).collect::<Vec<_>>())
                    .collect::<Vec<_>>()
            ),
            None => Value::Null,
        }
    };
    let mut s = Map::new();
    s.insert("by".into(), json!(b["endBy"].as_u64().unwrap_or(0)));
    s.insert("lf".into(), b["lfPoints"].clone());
    s.insert("hf".into(), b["hfPoints"].clone());
    if let Some(p) = b["endPoints"].as_array().filter(|a| !a.is_empty()) {
        let e: Vec<Value> = p
            .iter()
            .map(|e| json!({"o": vec3(&e["offset"]), "w": num(&e["weight"])}))
            .collect();
        s.insert("eps".into(), Value::Array(e));
    }
    if b["distance"].is_array() {
        s.insert(
            "dist".into(),
            json!(
                vetor(&b["distance"])
                    .iter()
                    .map(|x| x * escala)
                    .collect::<Vec<_>>()
            ),
        );
    }
    s.insert("lfn".into(), vec3(&b["lfNoise"]));
    s.insert("hfn".into(), vec3(&b["hfNoise"]));
    for (campo, tabela, rep, repc) in [
        ("lfScale", "lfs", "lfr", "lfRepeats"),
        ("hfScale", "hfs", "hfr", "hfRepeats"),
    ] {
        if let Some(t) = b[campo].as_array().filter(|a| !a.is_empty()) {
            s.insert(tabela.into(), Value::Array(t.clone()));
            s.insert(rep.into(), json!(num(&b[repc])));
        }
    }
    if verdade(&b["noiseEnd"]) {
        s.insert("ne".into(), json!(1));
    }
    Value::Object(s)
}
