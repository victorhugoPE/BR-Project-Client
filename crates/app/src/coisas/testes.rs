use super::*;
use regras::SemCena;

fn receber(j: &mut Jogo, texto: &str, agora: f64) {
    j.receber_recebida(&rede::interpretar(texto), agora);
    j.receber_texto(texto, agora);
    j.passo(0.016, agora, &SemCena);
}

#[test]
fn item_pede_uma_vez_leva_a_quantidade_e_some() {
    let mut j = Jogo::novo();
    let mut c = Coisas::default();
    receber(
        &mut j,
        r#"{"op":"addDrop","id":9,"itemId":57,"count":46,"x":0,"y":0,"z":0}"#,
        0.1,
    );
    c.sincronizar(&j);
    c.sincronizar(&j);
    let t: Vec<Tarefa> = c.tarefas().collect();
    assert!(matches!(
        t.as_slice(),
        [Tarefa::Pedir(ChaveDeObjeto::Item(57))]
    ));
    c.chegou(
        ChaveDeObjeto::Item(57),
        Some(ObjetoPronto {
            nome: "Adena".into(),
            ..ObjetoPronto::default()
        }),
    );
    c.sincronizar(&j);
    assert!(
        c.tarefas()
            .any(|t| matches!(t, Tarefa::Item { nome, .. } if nome == "Adena (46)"))
    );
    receber(&mut j, r#"{"op":"remove","id":9}"#, 0.2);
    c.sincronizar(&j);
    assert!(c.tarefas().any(|t| matches!(t, Tarefa::Remover(_))));
}

#[test]
fn barco_e_definido_e_so_move_quando_anda() {
    let mut j = Jogo::novo();
    let mut c = Coisas::default();
    receber(
        &mut j,
        r#"{"op":"vehicleInfo","boatId":5,"x":100,"y":200,"z":0,"heading":0}"#,
        0.1,
    );
    c.sincronizar(&j);
    assert!(
        c.tarefas()
            .any(|t| matches!(t, Tarefa::Pedir(ChaveDeObjeto::Barco)))
    );
    c.chegou(ChaveDeObjeto::Barco, Some(ObjetoPronto::default()));
    c.sincronizar(&j);
    assert!(
        c.tarefas()
            .any(|t| matches!(t, Tarefa::Definir { porta: None, .. }))
    );
}
