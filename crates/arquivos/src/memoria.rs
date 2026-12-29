//! Aperto de memória no celular (`request-scheduler.js`, `setMemoryPressure`): menos downloads
//! e soltar o que se refaz.
use crate::Arquivos;
use crate::agendador::Pressao;
use crate::transporte::Transporte;

impl<T: Transporte + 'static> Arquivos<T> {
    /// Moderada: o fundo (vizinhos) para. Crítica: metade das vagas e solta chunks, catálogos
    /// e modelos sem dono. `Pressao::Nenhuma` volta ao normal.
    pub fn aliviar(&self, pressao: Pressao) {
        self.pacote.baixador.pressao(pressao);
        if pressao == Pressao::Nenhuma {
            return;
        }
        self.pacote.soltar(pressao == Pressao::Critica);
        for m in [&self.modelos, &self.variantes] {
            m.borrow_mut().retain(|_, m| m.strong_count() > 0);
        }
    }
}
