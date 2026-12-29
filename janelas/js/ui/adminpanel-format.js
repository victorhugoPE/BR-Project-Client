// Textos e contas do painel do administrador, sem DOM (testáveis em node).

const UNITS = [[1e12, 'tri'], [1e9, 'bi'], [1e6, 'mi'], [1e3, 'mil']];
const TOWNS = { talking_island: 'Talking Island', darkelf: 'Dark Elven Village', elf: 'Elven Village', orc: 'Orc Village', dwarf: 'Dwarven Village',
  hunter: 'Hunters Village', heiness: 'Heine', godard: 'Goddard', town_of_schuttgart: 'Schuttgart', giran_habor: 'Giran Harbor' };
const ADENA_ALERT_PCT = 10;

/** 1234567 -> "1,2 mi"; ausente -> "-". */
export function fmtShort(n) {
  if (n == null || !Number.isFinite(Number(n))) return '-';
  const v = Number(n);
  if (Math.abs(v) < 10000) return v.toLocaleString('pt-BR');
  const [size, unit] = UNITS.find(([u]) => Math.abs(v) >= u);
  const x = v / size;
  return `${x.toLocaleString('pt-BR', { maximumFractionDigits: Math.abs(x) < 100 ? 1 : 0 })} ${unit}`;
}

export const percent = (n) => (n == null || n < 0 ? '-' : `${n}%`);

function span(seconds) {
  const m = Math.max(0, Math.floor(seconds / 60));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} h ${String(m % 60).padStart(2, '0')}` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 && d < 7 ? `${d} d ${h % 24} h` : `${d} d`;
}

export function fmtAgo(seconds, prefix = 'há ') {
  return prefix && seconds < 60 ? 'agora' : `${prefix}${span(seconds)}`;
}

export const fmtIn = (seconds) => `em ${span(seconds)}`;

export function fmtDate(epoch) {
  return epoch > 0 ? new Date(epoch * 1000).toLocaleDateString('pt-BR') : '-';
}

/** "[giran_castle_town]" -> "Giran". */
export function placeName(key) {
  const k = String(key || '').replace(/[[\]]/g, '').replace(/_(castle_)?(town|village)$/, '');
  if (!k) return 'Fora do mapa';
  return TOWNS[k] || k.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/** Oito faixas de dez níveis com a largura da barra em %. */
export function bands(counts) {
  const max = Math.max(1, ...counts);
  return Array.from({ length: 8 }, (_, i) => {
    const n = counts[i] || 0;
    return { label: `${i * 10 + 1}-${i * 10 + 10}`, n, width: n ? Math.max(2, Math.round((n / max) * 100)) : 0 };
  });
}

/** O que merece um olhar agora; `open` é um comando // ou "page:x". */
export function alerts(d) {
  const out = [];
  if (d.petitions > 0) out.push({ text: `${d.petitions} ${d.petitions === 1 ? 'petição aberta' : 'petições abertas'}`, open: 'view_petitions' });
  if (Math.abs(d.adenaPct ?? 0) >= ADENA_ALERT_PCT) {
    out.push({ text: `Adena ${d.adenaPct > 0 ? 'subiu' : 'caiu'} ${Math.abs(d.adenaPct)}% em 24 h`, open: 'page:economy' });
  }
  if (d.rareNew > 0) out.push({ text: `${d.rareNew} ${d.rareNew === 1 ? 'item novo' : 'itens novos'} +16 ou mais em 24 h`, open: 'page:economy' });
  if (d.security > 0) out.push({ text: `${d.security} ${d.security === 1 ? 'alerta' : 'alertas'} de segurança em 24 h`, open: 'page:server' });
  return out;
}
