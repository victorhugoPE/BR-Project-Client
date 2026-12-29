//! Mensagens do gateway que o mundo usa. As demais passam como texto para a página.
mod corpos;
mod extra;
mod mundo;

use serde::de::DeserializeOwned;
use serde_json::Value;

pub use corpos::*;
pub use extra::*;
pub use mundo::*;

#[derive(Debug, Clone, PartialEq)]
pub enum Servidor {
    AuthOk,
    LoginFalhou(Motivo),
    ResumeOk(Sessao),
    ResumeFalhou,
    Sessao(Sessao),
    Desconectar(Motivo),
    Pong,
    EntrarNoMundo(Box<Personagem>),
    Ficha(Box<Ficha>),
    MeuStatus(Vida),
    Status(Status),
    Npc(Box<Npc>),
    Jogador(Box<Jogador>),
    Queda(Queda),
    Remover(Id),
    Andar(Andar),
    AndarAtePeao(AtePeao),
    Parar(Posicao),
    Validar(Posicao),
    Teleporte(Posicao),
    Ataque(Ataque),
    AutoAtaque(AutoAtaque),
    Morreu(Morte),
    Reviveu(Id),
    AlvoOk(Alvo),
    AlvoPerdido(Id),
    MudouPasso(Passo),
    MudouPostura(Postura),
    Conjurar(Conjuracao),
    SkillLancada(Conjuracao),
    SkillCancelada(Cancelamento),
    Girar(Giro),
    PortaInfo(Porta),
    PortaEstado(Porta),
    Montar(Montar),
    VeiculoInfo(Veiculo),
    VeiculoParte(Veiculo),
    VeiculoConfere(Veiculo),
    VeiculoMarcha(Veiculo),
    Embarcou(Passageiro),
    Desembarcou(Passageiro),
    AndarNoBarco(Passageiro),
    PararNoBarco(Passageiro),
    ValidarNoBarco(Passageiro),
    Tremor(Tremor),
    Medidor(Medidor),
    Social(Social),
    Sistema(MensagemDoSistema),
    Som(SomPedido),
    Voar(Voo),
    Pegar(Pegar),
    LojaDeOutro(Loja),
    MinhaLoja(EstadoLoja),
    Relacao(Relacao),
    AlvoDoOutro(AlvoDoOutro),
    Grupo(Grupo),
    VidaDoGrupo(Membro),
    PosicoesDoGrupo(PosicoesDoGrupo),
    Mascote(Mascote),
    MascoteStatus(Status),
    MascoteSaiu(Mascote),
    PescaComeca(Pesca),
    PescaFim(Mascote),
    Recargas(Recargas),
    DueloComeca,
    DueloFim,
    ObjetoEstatico(ObjetoEstatico),
    Cadeira(Cadeira),
    Inventario(Inventario),
    MudouInventario(MudouInventario),
    Mundo(Box<DoMundo>),
}

#[derive(Debug, Clone, PartialEq)]
pub enum Recebida {
    /// Batida do gateway: só alimenta o vigia, não vai para a página.
    Batida,
    Mensagem(Servidor),
    /// Operação que o mundo não usa.
    Outra,
    /// Não é um objeto JSON com `op`, ou falta um campo sem o qual não há o que fazer.
    Invalida,
}

fn ler<T: DeserializeOwned>(v: Value, f: impl FnOnce(T) -> Servidor) -> Recebida {
    serde_json::from_value::<T>(v).map_or(Recebida::Invalida, |m| Recebida::Mensagem(f(m)))
}

/// Nunca falha nem entra em pânico: o que não se entende vira `Outra` ou `Invalida`.
#[must_use]
pub fn interpretar(texto: &str) -> Recebida {
    let Ok(v) = serde_json::from_str::<Value>(texto) else {
        return Recebida::Invalida;
    };
    let Some(op) = v.get("op").and_then(Value::as_str).map(str::to_owned) else {
        return Recebida::Invalida;
    };
    use Servidor as S;
    match op.as_str() {
        "hb" => Recebida::Batida,
        "auth_ok" => Recebida::Mensagem(S::AuthOk),
        "login_fail" => ler(v, S::LoginFalhou),
        "resume_ok" => ler(v, S::ResumeOk),
        "resume_failed" => Recebida::Mensagem(S::ResumeFalhou),
        "session" => ler(v, S::Sessao),
        "disconnect" => ler(v, S::Desconectar),
        "pong" => Recebida::Mensagem(S::Pong),
        "enterWorld" => ler(v, |m: Entrada| S::EntrarNoMundo(Box::new(m.personagem))),
        "charSheet" => ler(v, |m| S::Ficha(Box::new(m))),
        "selfStatus" => ler(v, S::MeuStatus),
        "status" => ler(v, S::Status),
        "addNpc" => ler(v, |m| S::Npc(Box::new(m))),
        "addPlayer" => ler(v, |m| S::Jogador(Box::new(m))),
        "addDrop" => ler(v, S::Queda),
        "remove" => ler(v, S::Remover),
        "move" => ler(v, S::Andar),
        "moveToPawn" => ler(v, S::AndarAtePeao),
        "stopMove" => ler(v, S::Parar),
        "validate" => ler(v, S::Validar),
        "teleport" => ler(v, S::Teleporte),
        "attack" => ler(v, S::Ataque),
        "autoAttack" => ler(v, S::AutoAtaque),
        "die" => ler(v, S::Morreu),
        "revive" => ler(v, S::Reviveu),
        "target_ok" => ler(v, S::AlvoOk),
        "target_lost" => ler(v, S::AlvoPerdido),
        "changeMove" => ler(v, S::MudouPasso),
        "changeWait" => ler(v, S::MudouPostura),
        "skillCast" => ler(v, S::Conjurar),
        "skillLaunch" => ler(v, S::SkillLancada),
        "skillCancel" => ler(v, S::SkillCancelada),
        "startRotating" | "finishRotating" => ler(v, S::Girar),
        "doorInfo" => ler(v, S::PortaInfo),
        "doorStatus" => ler(v, S::PortaEstado),
        "ride" => ler(v, S::Montar),
        "vehicleInfo" => ler(v, S::VeiculoInfo),
        "vehicleDeparture" => ler(v, S::VeiculoParte),
        "vehicleCheck" => ler(v, S::VeiculoConfere),
        "vehicleStart" => ler(v, S::VeiculoMarcha),
        "vehicleGetOn" => ler(v, S::Embarcou),
        "vehicleGetOff" => ler(v, S::Desembarcou),
        "vehicleMove" => ler(v, S::AndarNoBarco),
        "vehicleStop" => ler(v, S::PararNoBarco),
        "vehicleValidate" => ler(v, S::ValidarNoBarco),
        "earthquake" => ler(v, S::Tremor),
        "gauge" => ler(v, S::Medidor),
        "socialAction" => ler(v, S::Social),
        "sysMsg" => ler(v, S::Sistema),
        "playSound" => ler(v, S::Som),
        "flyTo" => ler(v, S::Voar),
        "getItem" => ler(v, S::Pegar),
        "playerStore" => ler(v, S::LojaDeOutro),
        "storeState" => ler(v, S::MinhaLoja),
        "relationChanged" => ler(v, S::Relacao),
        "targetSelected" => ler(v, S::AlvoDoOutro),
        "party" => ler(v, S::Grupo),
        "partyMemberStatus" => ler(v, S::VidaDoGrupo),
        "partyPositions" => ler(v, S::PosicoesDoGrupo),
        "petInfo" => ler(v, S::Mascote),
        "petStatus" => ler(v, S::MascoteStatus),
        "petDelete" => ler(v, S::MascoteSaiu),
        "fishingStart" => ler(v, S::PescaComeca),
        "fishingEnd" => ler(v, S::PescaFim),
        "skillCoolTime" => ler(v, S::Recargas),
        "staticObject" => ler(v, S::ObjetoEstatico),
        "chairSit" => ler(v, S::Cadeira),
        "itemList" => ler(v, S::Inventario),
        "invUpdate" => ler(v, S::MudouInventario),
        "duelStart" => Recebida::Mensagem(S::DueloComeca),
        "duelEnd" => Recebida::Mensagem(S::DueloFim),
        _ => mundo::ler(&op, v),
    }
}

#[cfg(test)]
mod testes;
