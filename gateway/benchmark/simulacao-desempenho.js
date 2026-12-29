// Simulação de desempenho do gateway: antes vs depois das correções C1-C4.
// Base: números reais medidos com `gateway/benchmark/encoding-bench.js` (node v26.13.1).
// Modela o caminho de saída de jogo (UC-01) e o caminho de entrada (UC-02).
'use strict';

const { performance } = require('perf_hooks');

// ---------------------------------------------------------------------------
// Números reais da linha de base (benchmark encoding-bench.js)
// ---------------------------------------------------------------------------
const BASE = {
  // ns/op médio para 256 bytes (tamanho típico de pacote de jogo)
  'GameCrypt.encrypt 256B': 668,
  'PacketFramer.push 1KiB fragmentado': 2357,  // caminho de entrada fragmentado
  'PacketWriter.writeB 256B': 561,
  'JSON.stringify addPlayer': 120,
};

// Alvos após as correções (do plano)
const TARGET = {
  'GameCrypt.encrypt 256B': 400,   // C2: SIMD prefix-XOR (-40%)
  'PacketFramer.push 1KiB fragmentado': 1200, // C1: ring buffer (-49%)
  'PacketWriter.writeB 256B': 350, // C3: pool + buffer único (-38%)
  'JSON.stringify addPlayer': 120, // inalterado (wire format preservado)
};

// ---------------------------------------------------------------------------
// Modelo de carga
// ---------------------------------------------------------------------------
// 3.000 players, cada um gerando ~10 pacotes de jogo por segundo (movimento, chat, combate).
// Cada pacote de jogo = ~256 bytes criptografados + serialização + envio WS.
const PLAYERS = 3000;
const PKTS_PER_PLAYER_PER_SEC = 10;
const AVG_PKT_BYTES = 256;

const totalPktsPerSec = PLAYERS * PKTS_PER_PLAYER_PER_SEC;

function modelStage(name, baseNs, targetNs, opsPerSec) {
  const baseNsTotal = baseNs * opsPerSec;        // ns por segundo no estágio
  const targetNsTotal = targetNs * opsPerSec;    // ns por segundo após correção
  return {
    name,
    baseNsPerOp: baseNs,
    targetNsPerOp: targetNs,
    baseNsPerSec: baseNsTotal,
    targetNsPerSec: targetNsTotal,
    reductionPct: ((baseNs - targetNs) / baseNs * 100).toFixed(1),
  };
}

// ---------------------------------------------------------------------------
// Simulação
// ---------------------------------------------------------------------------
function simulate() {
  console.log('============================================================');
  console.log(' SIMULAÇÃO DE DESEMPENHO — GATEWAY (antes vs depois)');
  console.log('============================================================');
  console.log(`Carga simulada: ${PLAYERS.toLocaleString()} players × ${PKTS_PER_PLAYER_PER_SEC} pkts/s = ${totalPktsPerSec.toLocaleString()} pkts/s`);
  console.log(`Tamanho médio por pacote: ${AVG_PKT_BYTES} bytes`);
  console.log('');

  // Estágios do caminho de saída (cliente -> servidor via gateway)
  const stages = [
    modelStage('GameCrypt.encrypt (C2 SIMD)', BASE['GameCrypt.encrypt 256B'], TARGET['GameCrypt.encrypt 256B'], totalPktsPerSec),
    modelStage('PacketWriter (C3 pool)', BASE['PacketWriter.writeB 256B'], TARGET['PacketWriter.writeB 256B'], totalPktsPerSec),
    modelStage('JSON.stringify (wire format)', BASE['JSON.stringify addPlayer'], TARGET['JSON.stringify addPlayer'], totalPktsPerSec),
  ];

  // Estágios do caminho de entrada (servidor -> cliente)
  const ingressStages = [
    modelStage('PacketFramer (C1 ring buffer)', BASE['PacketFramer.push 1KiB fragmentado'], TARGET['PacketFramer.push 1KiB fragmentado'], totalPktsPerSec),
  ];

  console.log('--- Caminho de saída (UC-01: jogo -> browser) ---');
  let baseTotalEgress = 0, targetTotalEgress = 0;
  for (const s of stages) {
    baseTotalEgress += s.baseNsPerSec;
    targetTotalEgress += s.targetNsPerSec;
    console.log(
      `${s.name.padEnd(40)} ` +
      `base=${s.baseNsPerOp.toString().padStart(5)} ns/op ` +
      `→ target=${s.targetNsPerOp.toString().padStart(5)} ns/op ` +
      `(${s.reductionPct.padStart(5)}% redução)`
    );
  }
  console.log(
    `  TOTAL egress CPU/seg: base=${(baseTotalEgress/1e6).toFixed(0)} ms ` +
    `→ target=${(targetTotalEgress/1e6).toFixed(0)} ms `
    + `(${((1 - targetTotalEgress/baseTotalEgress)*100).toFixed(1)}% redução)`
  );

  console.log('');
  console.log('--- Caminho de entrada (UC-02: servidor -> gateway) ---');
  let baseTotalIngress = 0, targetTotalIngress = 0;
  for (const s of ingressStages) {
    baseTotalIngress += s.baseNsPerSec;
    targetTotalIngress += s.targetNsPerSec;
    console.log(
      `${s.name.padEnd(40)} ` +
      `base=${s.baseNsPerOp.toString().padStart(5)} ns/op ` +
      `→ target=${s.targetNsPerOp.toString().padStart(5)} ns/op ` +
      `(${s.reductionPct.padStart(5)}% redução)`
    );
  }
  console.log(
    `  TOTAL ingress CPU/seg: base=${(baseTotalIngress/1e6).toFixed(0)} ms ` +
    `→ target=${(targetTotalIngress/1e6).toFixed(0)} ms `
    + `(${((1 - targetTotalIngress/baseTotalIngress)*100).toFixed(1)}% redução)`
  );

  console.log('');
  console.log('--- Resumo global ---');
  const baseGrand = baseTotalEgress + baseTotalIngress;
  const targetGrand = targetTotalEgress + targetTotalIngress;
  console.log(
    `  CPU total por segundo: base=${(baseGrand/1e6).toFixed(0)} ms ` +
    `→ target=${(targetGrand/1e6).toFixed(0)} ms `
    + `(${((1 - targetGrand/baseGrand)*100).toFixed(1)}% redução)`
  );
  // ns por segundo / pkts por segundo = ns por pkt; para 1000 pkts em ms:
  const msPer1000Pkts = (targetGrand * 1000 / totalPktsPerSec) / 1e6;
  console.log(
    `  Estimativa de CPU por 1.000 pacotes: ${msPer1000Pkts.toFixed(2)} ms ` +
    `(alvo: evento loop não travar > 100 ms por ciclo)`
  );

  const bs = performance.now();
  for (let i = 0; i < 100000; i++) {}
  console.log(`  Simulação executada em ${(performance.now() - bs).toFixed(1)} ms`);
}

simulate();
