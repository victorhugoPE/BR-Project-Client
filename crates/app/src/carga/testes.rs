use super::*;
use arquivos::cache::CacheMemoria;
use arquivos::{PerfilRede, Resposta};
use std::cell::Cell;
use std::pin::Pin;

/// Servidor de mentira: recusa os primeiros `falhas` pedidos de cada teste com `status`.
#[derive(Clone)]
struct Falso {
    status: u16,
    falhas: Rc<Cell<u32>>,
    pedidos: Rc<Cell<u32>>,
}

impl Transporte for Falso {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> Pin<Box<dyn Future<Output = Result<Resposta, Erro>>>> {
        let ruido = url.starts_with("/scenes/sky/dynamic/cloud_noise.png");
        let mut status = 404;
        if ruido {
            self.pedidos.set(self.pedidos.get() + 1);
            status = 200;
            if self.falhas.get() > 0 {
                self.falhas.set(self.falhas.get() - 1);
                status = self.status;
            }
        }
        let mut png = Vec::new();
        if status == 200 {
            let mut e = png::Encoder::new(&mut png, 1, 1);
            e.set_color(png::ColorType::Rgba);
            e.write_header().unwrap().write_image_data(&[1; 4]).unwrap();
        }
        let r = Resposta {
            status,
            corpo: png.into(),
        };
        Box::pin(async move { Ok(r) })
    }

    fn dormir(&self, _: u32) -> Pin<Box<dyn Future<Output = ()>>> {
        Box::pin(async {})
    }
}

/// Pede as imagens do céu e devolve (quantas chegaram, quantas vezes o ruído foi pedido).
fn ceu(status: u16, falhas: u32) -> (usize, u32) {
    let falso = Falso {
        status,
        falhas: Rc::new(Cell::new(falhas)),
        pedidos: Rc::default(),
    };
    let rede = PerfilRede {
        celular: true,
        multiplexado: true,
        restrita: false,
    };
    let arquivos = Arquivos::novo(
        falso.clone(),
        Rc::new(CacheMemoria::default()),
        arquivos::Perfil::Astc,
        rede,
    );
    let chegaram = Rc::new(Cell::new(0));
    let conta = chegaram.clone();
    let carga = Carregador::novo(
        arquivos,
        Rc::new(move |e| {
            if matches!(e, Entrega::Textura { .. }) {
                conta.set(conta.get() + 1);
            }
        }),
    );
    carga.pedir(Pedido::Ceu, pollster::block_on);
    (chegaram.get(), falso.pedidos.get())
}

#[test]
fn queda_de_rede_nao_vira_defeito_permanente() {
    let (chegaram, pedidos) = ceu(503, 20);
    assert_eq!(chegaram, 1, "{pedidos} pedidos");
}

#[test]
fn arquivo_que_nao_existe_nao_e_pedido_para_sempre() {
    let (chegaram, pedidos) = ceu(404, u32::MAX);
    assert_eq!(chegaram, 0);
    assert!(pedidos <= 2, "{pedidos} pedidos");
}

/// Todo mapa tem emissores e malhas; o resto não existe.
#[derive(Clone)]
struct ComEmissores;

impl Transporte for ComEmissores {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> Pin<Box<dyn Future<Output = Result<Resposta, Erro>>>> {
        let status = if url.starts_with("/rs/dados/") {
            200
        } else {
            404
        };
        let r = Resposta {
            status,
            corpo: b"{}".to_vec().into(),
        };
        Box::pin(async move { Ok(r) })
    }

    fn dormir(&self, _: u32) -> Pin<Box<dyn Future<Output = ()>>> {
        Box::pin(async {})
    }
}

#[test]
fn as_malhas_dos_emissores_vao_uma_vez_e_outra_depois_de_perder_a_placa() {
    let rede = PerfilRede {
        celular: true,
        multiplexado: true,
        restrita: false,
    };
    let arquivos = Arquivos::novo(
        ComEmissores,
        Rc::new(CacheMemoria::default()),
        arquivos::Perfil::Astc,
        rede,
    );
    let vistos = Rc::new(RefCell::new(Vec::new()));
    let anota = vistos.clone();
    let carga = Carregador::novo(
        arquivos,
        Rc::new(move |e| {
            if let Entrega::Bytes { assunto, .. } = e {
                anota.borrow_mut().push(assunto);
            }
        }),
    );
    let ambiente = |tile: &str| {
        carga.pedir(Pedido::Ambiente { tile: tile.into() }, pollster::block_on);
        std::mem::take(&mut *vistos.borrow_mut())
    };
    let tudo = [
        Assunto::Emissores,
        Assunto::MalhasDoMapa,
        Assunto::MalhasAnimadasDoMapa,
    ];
    assert_eq!(ambiente("21_19"), tudo);
    assert_eq!(ambiente("21_20"), [Assunto::Emissores]);
    carga.pedir(Pedido::Reiniciar, pollster::block_on);
    assert_eq!(ambiente("21_19"), tudo);
}

/// Tudo existe, menos a tabela de classes dos NPCs.
#[derive(Clone)]
struct SemClasses;

impl Transporte for SemClasses {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> Pin<Box<dyn Future<Output = Result<Resposta, Erro>>>> {
        let status = if url.contains("classes.json") {
            404
        } else {
            200
        };
        let r = Resposta {
            status,
            corpo: b"{}".to_vec().into(),
        };
        Box::pin(async move { Ok(r) })
    }

    fn dormir(&self, _: u32) -> Pin<Box<dyn Future<Output = ()>>> {
        Box::pin(async {})
    }
}

#[test]
fn a_tabela_de_classes_vai_com_os_extras_e_a_falta_dela_nao_os_derruba() {
    let rede = PerfilRede {
        celular: true,
        multiplexado: true,
        restrita: false,
    };
    let arquivos = Arquivos::novo(
        SemClasses,
        Rc::new(CacheMemoria::default()),
        arquivos::Perfil::Astc,
        rede,
    );
    let partes = Rc::new(RefCell::new(Vec::new()));
    let anota = partes.clone();
    let carga = Carregador::novo(
        arquivos,
        Rc::new(move |e| {
            if let Entrega::Bytes {
                assunto: Assunto::Extras,
                partes,
                ..
            } = e
            {
                *anota.borrow_mut() = partes;
            }
        }),
    );
    carga.pedir(Pedido::Extras, pollster::block_on);
    let partes = partes.borrow();
    assert_eq!(partes.len(), 7);
    assert!(partes[6].is_empty());
}

#[test]
fn as_classes_do_golpe_do_cubico_vem_com_os_efeitos() {
    let rede = PerfilRede {
        celular: true,
        multiplexado: true,
        restrita: false,
    };
    let arquivos = Arquivos::novo(
        ComEmissores,
        Rc::new(CacheMemoria::default()),
        arquivos::Perfil::Astc,
        rede,
    );
    let vistos = Rc::new(RefCell::new(Vec::new()));
    let anota = vistos.clone();
    let carga = Carregador::novo(
        arquivos,
        Rc::new(move |e| {
            if let Entrega::Bytes { assunto, .. } = e {
                anota.borrow_mut().push(assunto);
            }
        }),
    );
    carga.pedir(Pedido::Efeitos, pollster::block_on);
    assert!(vistos.borrow().contains(&Assunto::ClassesDoCubo));
}
