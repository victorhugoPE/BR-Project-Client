//! Aba escondida: o socket continua, os quadros não. Fica o estado; o momentâneo sai.
use super::Nucleo;
use contratos::pagina::DoMotor;
use efeitos::Evento;
use rede::Transporte;

/// Teto do que espera o próximo quadro.
const FILA_MAXIMA: usize = 1024;

impl<T: Transporte> Nucleo<T> {
    pub(super) fn descartar_momentaneos(&mut self) {
        self.efeitos.retain(|e| {
            matches!(
                e,
                Evento::Cancelar { .. }
                    | Evento::Morte { .. }
                    | Evento::Saiu { .. }
                    | Evento::Estado { .. }
                    | Evento::Cubicos { .. }
            )
        });
        let demais = self.efeitos.len().saturating_sub(FILA_MAXIMA);
        self.efeitos.drain(..demais);
        self.povo.descartar_momentaneas();
        self.golpes.clear();
        self.jogo.avisos().for_each(drop);
        self.pedidos();
        self.sons.descartar_momentaneos();
        let comandos: Vec<_> = self.sons.comandos().collect();
        if !comandos.is_empty() {
            self.saida.push(DoMotor::Sons { comandos });
        }
    }
}
