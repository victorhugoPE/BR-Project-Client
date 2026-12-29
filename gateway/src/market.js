'use strict';

// cliente market (server custom). The browser sends { op: 'market', action,... };
// the gateway turns it into a "_market ..." bypass (RequestBypassToServer 0x21).
// server answers with ExMarketData (FE:0E1B, S json) — see
// server java/l2/gameserver/market/MarketService.java.
// Only whitelisted actions with integer arguments become bypasses, so the
// browser can never inject another bypass command through this op.

const MARKET_EX_ID = 0x0e1b;
const SORTS = new Set(['new', 'price_asc', 'price_desc']);
const CATEGORIES = new Set(['all', 'weapon', 'armor', 'jewel', 'potion', 'scroll', 'material', 'recipe', 'shot', 'other']);
const GRADES = new Set(['all', 'none', 'd', 'c', 'b', 'a', 's']);
const MAX_QUERY = 40;
const MAX_INT = 2_147_483_647;
const MAX_PRICE = 2_000_000_000;

function positiveInt(v, max = MAX_INT) {
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) && n > 0 && n <= max ? n : null;
}

function nonNegativeInt(v) {
  return v === undefined ? 0 : (v === 0 ? 0 : positiveInt(v));
}

function encodeQuery(q) {
  const text = String(q ?? '').trim().slice(0, MAX_QUERY);
  return text ? encodeURIComponent(text) : '-';
}

/** Returns the bypass string for a browser market request, or null if invalid. */
function buildMarketBypass(msg) {
  const m = msg || {};
  switch (m.action) {
    case 'state':
    case 'mine':
    case 'sellable':
      return `_market ${m.action}`;
    case 'list': {
      const page = nonNegativeInt(m.page);
      if (page === null) return null;
      const sort = SORTS.has(m.sort) ? m.sort : 'new';
      const category = CATEGORIES.has(m.category) ? m.category : 'all';
      const grade = GRADES.has(m.grade) ? m.grade : 'all';
      return `_market list ${page} ${sort} ${category} ${grade} ${encodeQuery(m.query)}`;
    }
    case 'sell': {
      const objectId = positiveInt(m.objectId);
      const count = positiveInt(m.count, MAX_PRICE);
      const unit = positiveInt(m.unitPrice, MAX_PRICE);
      return objectId && count && unit ? `_market sell ${objectId} ${count} ${unit}` : null;
    }
    case 'buy': {
      const id = positiveInt(m.listingId);
      const count = positiveInt(m.count, MAX_PRICE);
      const unit = positiveInt(m.unitPrice, MAX_PRICE);
      return id && count && unit ? `_market buy ${id} ${count} ${unit}` : null;
    }
    case 'cancel': {
      const id = positiveInt(m.listingId);
      return id ? `_market cancel ${id}` : null;
    }
    default:
      return null;
  }
}

/** Reads the ExMarketData body (after the FE sub-opcode). */
function readMarketData(r) {
  const data = JSON.parse(r.readS());
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.t !== 'string') {
    throw new TypeError('invalid market payload');
  }
  return data;
}

module.exports = { MARKET_EX_ID, buildMarketBypass, readMarketData };
