// Regra de saque do grupo, na ordem de `LootRule.java` (0 a 4).
export const REGRAS_DE_SAQUE = ['quem pega fica', 'aleatório', 'aleatório com spoil', 'por turno', 'por turno com spoil'];

export const regraValida = v => (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) < REGRAS_DE_SAQUE.length ? Number(v) : 0);

/** "Saque: …", ou nada quando o convite não diz a regra. */
export const textoDoSaque = loot => (Number.isInteger(loot) && REGRAS_DE_SAQUE[loot] ? `Saque: ${REGRAS_DE_SAQUE[loot]}.` : '');

/** Todo convite de grupo leva a regra escolhida nas opções, venha de onde vier. */
export function convidarComSaque(net, escolha) {
  const enviar = net.send.bind(net);
  net.send = (op, fields = {}) => enviar(op, op === 'partyInvite' ? { ...fields, loot: regraValida(escolha()) } : fields);
}
