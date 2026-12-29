// `app.world.net` do cliente anterior sobre o motor: quem tem a conexão é o Worker.
import { NetClient, gatewayUrl, deviceId } from '../net.js';

export class RedeDoMotor extends NetClient {
  constructor(motor, { retomada = () => null } = {}) {
    super();
    this.motor = motor;
    this.retomada = retomada;  // a chave que a página está usando para voltar (F5)
    this.retomaOMotor = false;
    this.ativa = false;        // há uma conexão pedida por esta página
    this.esperando = false;    // recados da conexão anterior ainda podem chegar
    this.mudo = false;
    this.pronto = false;       // o motor já disse `pronto`
    this.pedido = null;        // `conectar` esperando por isso
    motor.ouvir('pronto', () => {
      this.pronto = true;
      if (this.pedido) motor.mandar(this.pedido);
      this.pedido = null;
    });
    motor.ouvir('conexao', r => this._conexao(r.estado));
    motor.ouvir('servidor', r => this._servidor(r.texto));
  }

  connect(url = gatewayUrl()) {
    this.disconnect();
    this.url = url;
    this.ativa = true;
    this.esperando = true;
    const chave = this.retomada();
    this.retomaOMotor = !!chave;
    const recado = { tipo: 'conectar', url, aparelho: deviceId(),
      ...(chave && { retomada: { token: chave.token, slot: chave.slot | 0 } }) };
    // Como a página do motor: antes do `pronto` ele ainda está montando, e o pedido se perde.
    if (this.pronto) this.motor.mandar(recado);
    else this.pedido = recado;
  }

  disconnect() {
    if (!this.ativa) return;
    this.ativa = false;
    this.connected = false;
    if (this.pedido) { this.pedido = null; return; }
    this.motor.mandar({ tipo: 'desconectar' });
  }

  send(op, fields = {}) {
    if (!this.connected) return false;
    // com a chave no `conectar`, quem manda o `resume` é o motor
    if (op === 'resume' && this.retomaOMotor) { this.retomaOMotor = false; return true; }
    if (this.mudo) return true;   // o motor já mandou este pedido (toque no mundo)
    if (this.filter && !this.filter(op, fields)) return false;
    // senha e chave não ficam no registro da página
    this._log('out', op === 'login' || op === 'resume' ? { op } : { op, ...fields });
    this.motor.mandar({ tipo: 'enviar', texto: JSON.stringify({ op, ...fields }) });
    return true;
  }

  /** Roda `f` sem repetir ao servidor o que o motor já pediu. */
  calado(f) {
    this.mudo = true;
    try { f(); } finally { this.mudo = false; }
  }

  _conexao(estado) {
    if (estado === 'abrindo') { this.esperando = false; return; }
    if (!this.ativa || this.esperando) return;
    if (estado === 'aberta') {
      this.connected = true;
      this._emit('open', {});
      if (document.getElementById('login-screen')) return;
      const conta = document.getElementById('account-input')?.value?.trim();
      const senha = document.getElementById('password-input')?.value?.trim();
      this.send('login', conta && senha ? { account: conta, password: senha, deviceId: deviceId() } : { deviceId: deviceId() });
      return;
    }
    const abriu = this.connected;
    this.connected = false;
    this.ativa = false;
    if (!abriu) this._emit('error', {});
    this._emit('close', {});
  }

  _servidor(texto) {
    if (!this.ativa || this.esperando) return;
    let msg;
    try { msg = JSON.parse(texto); } catch { console.warn('[ponte] JSON ruim do servidor', texto); return; }
    if (msg?.op === 'hb') return;   // o silêncio do servidor é vigiado pelo motor, dono da conexão
    if (typeof msg?.op !== 'string') { console.warn('[ponte] mensagem sem op', msg); return; }
    this._log('in', msg);
    this._emit(msg.op, msg);
  }
}
