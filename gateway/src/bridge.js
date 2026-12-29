// Bridges one browser WebSocket client to one L2 game session.
// Implements the FROZEN bridge contract (see gateway/README.md).
'use strict';

const crypto = require('crypto');

// Delay before RequestReload after the first UserInfo of a session (see
// userInfo handler): lets the page finish entering before the resend.
const RELOAD_AFTER_ENTER_MS = 1000;
const { login } = require('./loginclient.js');
const { GameSession } = require('./gameclient.js');
const { npcName, npcLevel } = require('./npcnames.js');
const { questName } = require('./questnames.js');
const { weaponType, size: weaponTableSize } = require('./weapontypes.js');
const { ACTION_USE_IDS, isValidName, isObjectId } = require('./actions.js');
const { buildMarketBypass } = require('./market.js');
const { sharedResumeSessions } = require('./resume-sessions.js');
const { SessionTelemetry, LAG_TICK_MS } = require('./telemetry.js');
const { Areas } = require('./areas/index.js');
const { sharedPreferences } = require('./preferences.js');

// "Another person has logged in with the same account." (systemmsg 421): the
// server is about to drop this session for another login on the account.
const SYSMSG_DUPLICATE_LOGIN = 421;
// App-level beat so the browser notices a dead link in seconds (the WS ping
// frames are invisible to page JS; a dropped Wi-Fi can take minutes to close).
const APP_BEAT_MS = 5000;

// actionname-e.dat UI id -> servidor RequestSocialAction id. servidor carries no
// social NAMES (verified: RequestSocialAction relays the number only); the
// convention is retail socialname-e.dat: 2 Greeting, 3 Victory, 4 Advance,
// 5 No, 6 Yes, 7 Bow, 8 Unaware, 9 Waiting, 10 Laugh, 11 Applaud,
// 12 Dance, 13 Sorrow. Everything NOT a key here goes verbatim to
// RequestActionUse(0x45) — including non-social actionname ids 2..13
// (Attack 2, Exchange 3, Next Target 4, Pick Up 5, Assist 6, Invite 7,
// Leave Party 8, Dismiss 9, Party Matching 11), which server handles with
// their own packets (its RequestActionUse switch just warns on them).
// server World.MAP_* (Config GEO_X 15..26, GEO_Y 10..26, MapMin/MaxZ).
const WORLD_BOUNDS = Object.freeze({
  minX: -163840, maxX: 229375, minY: -262144, maxY: 294911, minZ: -32768, maxZ: 32767,
});
const VALIDATE_POS_MIN_INTERVAL_MS = 500;
// RequestUserCommand: the ids of handler/usercommandhandlers, one per 500 ms
// (0 loc, 52 unstuck, 61 mount, 62 dismount, 77 time, 81 party info, 88..90
// clan wars, 93/96/97 command channel, 99 siege status, 100 clan penalty,
// 109 olympiad stat, 110 graduates, 203 buff shop).
const USER_COMMAND_IDS = new Set([0, 52, 61, 62, 77, 81, 88, 89, 90, 93, 96, 97, 99, 100, 109, 110, 203]);
const USER_COMMAND_MIN_INTERVAL_MS = 500;
// F3-G1: a self teleport to another L2 tile holds Appearing (0x30) until the
// browser reports {op:'sceneReady'}; this timeout sends it anyway. Was 30 s:
// until Appearing the server keeps the player out of the world (decayMe), so a
// slow phone showed an empty town for up to 30 s and players pressed F5 in that
// window (2026-12-16, NPCs missing after Bless Scroll of Escape + reloads).
const SCENE_READY_TIMEOUT_MS = 8000;
// Entry with 0 NpcInfo after RequestReload: one more Appearing + RequestReload.
const RELOAD_CHECK_MS = 5000;
const RELOAD_RETRY_GAP_MS = 1100;   // server packet filter: 1 RequestReload / 1000 ms
// Server target on an object the browser never got (server NpcSpawnPacer drops a
// paced NpcInfo when the player is out of range at dispatch, and never resends
// it): RequestReload resends every visible object. At most once per this gap.
const UNKNOWN_TARGET_RELOAD_GAP_MS = 5000;
// server sends NpcInfo through a 25 ms queue, so MyTargetSelected can beat it.
const UNKNOWN_TARGET_GRACE_MS = 150;
// Ceiling for the follow-up of useSkill/talk when no MyTargetSelected comes.
const TARGET_CONFIRM_MAX_MS = 400;
// Player orders that supersede a follow-up still waiting for the target.
const ORDERS_CANCELLING_PENDING = new Set(['moveTo', 'moveInVehicle', 'target',
  'attack', 'cancelTarget', 'useSkill', 'talk', 'action', 'bypass']);
// L2 tile of a world position (tile X 20 / Y 18 starts at world 0,0).
const l2Tile = (x, y) => `${Math.floor(x / 32768) + 20}_${Math.floor(y / 32768) + 18}`;

const SOCIAL_UI_TO_SERVER = {
  12: 2, 13: 3, 14: 4, 25: 5, 24: 6, 26: 7,
  29: 8, 30: 9, 31: 10, 33: 11, 34: 12, 35: 13,
};
const SOCIAL_NAMES = {
  2: 'Greeting', 3: 'Victory', 4: 'Advance', 5: 'No', 6: 'Yes', 7: 'Bow',
  8: 'Unaware', 9: 'Waiting', 10: 'Laugh', 11: 'Applaud', 12: 'Dance', 13: 'Sorrow',
};

// ---------------------------------------------------------------- hit timing
//
// server broadcasts ONE Attack packet at the START of a swing, carrying every
// hit's damage — but it APPLIES those hits later, and at different moments per
// weapon class. A client that draws the damage the instant the packet arrives
// puts the number at the start of the swing, ~half a swing before the target's
// HP actually moves (the StatusUpdate and the damage system message both ride
// the later application). These offsets are transcribed from BRProject's
// CreatureAttack.doAttack / onHitTimer and
// Formulas.calculateTimeBetweenAttacks:
//
//   base    = player with attack range <= 80 ? 350000 : 500000
//   timeAtk = max(100, base / pAtkSpd) + (NPC ? 300 : 0)
//   BOW            hit 0 at timeAtk
//   DUAL/DUALFIST  hit 0 at timeAtk / 4, hit 1 one recovery later
//                  (that interval x the player's DEX factor)
//   default, POLE  every hit at timeAtk / 2
//
// Only bows pass range 80 (the pole SA "Towering Blow" sets exactly 80). A
// summon is neither Player nor Npc (500000, no +300) and always swings as
// default (Summon.getActiveWeaponItem is null; pet weapons are type PET).
// Java integer division throughout, so Math.floor is deliberate.

// players.properties DexAttackRecovery* the gateway cannot read the server's
// config, so keep these equal to it.
const DEX_RECOVERY = Object.freeze({ base: 20, divisor: 45, bonus: 0.45, min: 0.5, max: 1.15 });
// CharInfo carries no DEX: assume the human fighter's (factor 0.9).
const DEFAULT_DEX = 30;

function dexRecoveryFactor(dex) {
  const f = 1 - ((dex - DEX_RECOVERY.base) / DEX_RECOVERY.divisor) * DEX_RECOVERY.bonus;
  return Math.min(DEX_RECOVERY.max, Math.max(DEX_RECOVERY.min, f));
}

/** atk: {kind: 'player'|'npc'|'summon', pAtkSpd, dex?} */
function hitDelays(atk, atkType, hitCount) {
  const { kind, pAtkSpd, dex = DEFAULT_DEX } = atk;
  if (!(pAtkSpd > 0)) return null;                  // attacker never described
  // Without the item table a bow cannot be told apart: keep 500000 then.
  const melee = kind === 'player' && atkType !== 'BOW' && weaponTableSize() > 0;
  const timeAtk = Math.max(100, Math.floor((melee ? 350000 : 500000) / pAtkSpd))
    + (kind === 'npc' ? 300 : 0);
  if (atkType === 'BOW') return [timeAtk];
  const half = Math.max(100, Math.floor(timeAtk / 2));
  if (atkType === 'DUAL' || atkType === 'DUALFIST') {
    const first = Math.max(50, Math.floor(half / 2));
    const factor = kind === 'player' ? dexRecoveryFactor(dex) : 1;
    const recovery = Math.max(50, Math.trunc(first * factor));
    return Array.from({ length: hitCount }, (_, i) => first + i * recovery);
  }
  return Array.from({ length: hitCount }, () => half);
}

// Part of the derivation: changing it changes the account of every device already playing.
const CREDENTIALS_PREFIX = process.env.BRPC_CREDENTIALS_PREFIX || 'brpc';

function deriveCredentials(deviceId, hwid) {
  const id = String(deviceId || 'anonymous');
  const hw = String(hwid || '');
  const h1 = crypto.createHash('sha256').update(`${CREDENTIALS_PREFIX}-account:${id}`).digest('hex');
  const h2 = crypto.createHash('sha256').update(`${CREDENTIALS_PREFIX}-pass:${id}`).digest('hex');
  const account = hw.length > 0
    ? 'w' + crypto.createHash('sha256').update(`${CREDENTIALS_PREFIX}-hwid:${hw}`).digest('hex').slice(0, 12)
    : 'w' + h1.slice(0, 12); // 13 chars, [a-z0-9]
  return {
    account: account,
    password: h2.slice(0, 16),
    charName: 'W' + h1.slice(12, 23), // 12 chars, alphanumeric, unique per device
    hwid: hw,
  };
}

// Legacy first-login auto-create (default Human Fighter). Every existing
// test/test script logs in with a fresh deviceId and immediately enterChar
// slot 0, so it relies on this — default ON, disable with
// GATEWAY_AUTOCREATE=0, or per-session with login{noAutoCreate:true} (the
// browser then drives createChar itself from an empty auth_ok).
const AUTOCREATE = process.env.GATEWAY_AUTOCREATE !== '0';

// LoginFail (login server 0x01) reasons the browser gets as login_fail.reason.
const LOGIN_FAIL_USER_OR_PASS_WRONG = 3;
const LOGIN_FAIL_ACCOUNT_IN_USE = 7;
// Wrong account or password: 2 = BrProject "wrong password"; 3 = BrProject
// "no such account", and both cases on servidor. Only these count for the limit.
const LOGIN_FAIL_CREDENTIALS = new Set([2, LOGIN_FAIL_USER_OR_PASS_WRONG]);

// The account as the login server reads it (14 bytes, trimmed, lower case), so
// that variants of one name share one failure count.
function accountLimitKey(account) {
  const bytes = Buffer.from(account.slice(0, 14), 'ascii').toString('latin1');
  return bytes.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').toLowerCase();
}
const LOGIN_FAIL_REASONS = {
  1: 'server_error',
  2: 'wrong_password',
  4: 'account_blocked',
  7: 'account_in_use',
  15: 'server_full',
  16: 'server_maintenance',
};

// Character creation contract (server RequestCharacterCreate 0x0b — see
// README §character creation for the traps). Base classIds (ClassId.java
// ordinals, classBaseLevel 1) mapped to their race; classId is
// AUTHORITATIVE — server only range-checks the race field and takes the race
// from the class template, so the gateway derives race from classId and
// ignores the client-sent race.
const BASE_CLASS_RACE = { 0: 0, 10: 0, 18: 1, 25: 1, 31: 2, 38: 2, 44: 3, 49: 3, 53: 4 };
// server CnameTemplate (server.properties): 2..16 chars. server template
// also accepts Cyrillic letters + digits; the web client only offers ASCII,
// so the gateway deliberately accepts the ASCII subset only.
const CHAR_NAME_RE = /^[A-Za-z0-9]{2,16}$/;
// server hard-codes "charcount >= 8" -> fail 1, but CharSelectInfo only lists
// 7, so the 8th character would be invisible: cap at 7 gateway-side.
const MAX_CHARS = 7;
// server drops some creates silently (2nd/3rd-profession classId, DB insert
// failure, exceptions, packet-filter drop of a 2nd create within 1200 ms).
const CREATE_TIMEOUT_MS = 10000;
// SetupGauge(0x6d) colors, in GaugeColor enum order (enums/GaugeColor.java).
const GAUGE_COLORS = ['blue', 'red', 'cyan', 'green'];
// server CharacterCreateFail(0x1a) reason codes. 0 also covers appearance out
// of range; 2 covers both "name taken" and "forbidden name". Unknown codes
// fall back to 'creation_failed' (the raw code is still forwarded).
const CREATE_FAIL_REASONS = {
  0: 'creation_failed',
  1: 'too_many_characters',
  2: 'name_already_exists',
  3: '16_eng_chars',
};

class Bridge {
  constructor(ws, config, log) {
    this.ws = ws;
    this.config = config;
    this.log = log;
    this.clientIp = config.clientIp;
    this.clientCfIp = config.clientCfIp;
    this.game = null;
    this.selfId = 0;
    this.knownObjects = new Set();   // NPC/player ids forwarded to the browser (removed on DeleteObject)
    this._unknownReloadAt = -Infinity;
    this.chars = [];
    this.pendingCreate = null;
    this.pendingCreateTimer = null;
    this.createTimeoutMs = Number(config.createTimeoutMs || CREATE_TIMEOUT_MS);
    this.pendingCharOp = null;
    this.closed = false;
    this.loginPending = false;
    this.loginAttempt = null; // slot held in config.loginFailures
    this.maxWsMessageBytes = Number(config.maxWsMessageBytes || 64 * 1024);
    this.maxBufferedBytes = Number(config.maxBufferedBytes || 4 * 1024 * 1024);
    // Heartbeat para detecção rápida de desconexão do browser
    this.wsPingTimer = null;
    this.wsPongTimeout = null;
    this.WS_HEARTBEAT_INTERVAL_MS = Number(config.wsHeartbeatIntervalMs || 15000);
    this.WS_PONG_TIMEOUT_MS = Number(config.wsPongTimeoutMs || 5000);
    // F5 resume (resume-sessions.js) and the reason sent before a server-side close.
    this.resumeSessions = config.resumeSessions || sharedResumeSessions;
    this.resumeToken = null;
    this.loginCreds = null;
    this.preferences = config.preferences || sharedPreferences;
    this.gameAccount = null; // the account of this.game, as the login server reads it
    this.enterSlot = 0;
    this.closeReason = null;
    this.appBeatTimer = null;
    // M3 combat state: merged attribute view per object id, and self stats.
    this.statusById = new Map(); // id -> {hp, maxHp, mp, maxMp}
    // Attack timing inputs per object id: {pAtkSpd, rhand}. UserInfo, CharInfo
    // and NpcInfo all carry pAtkSpd and the right-hand item; together they are
    // everything CreatureAttack.doAttack needs to say WHEN each hit of a swing
    // lands (see hitDelays()).
    this.atkById = new Map();
    this.self = null; // {hp, maxHp, mp, maxMp, cp, maxCp, level, exp, sp}
    this.entered = false; // enterWorld must fire exactly once
    // Respawn vertical: SELF death state (Die 0x06 for own objectId). The
    // contract respawn{} op is only meaningful while dead (server
    // RequestRestartPoint silently drops it otherwise — guard here).
    this.dead = false;
    // M4: current target (for useSkill) and login-time list ordering. The
    // server sends SkillList/ItemList BEFORE UserInfo during EnterWorld, but
    // the contract wants them right AFTER enterWorld: queue and flush.
    this.currentTarget = 0;
    this._pendingTarget = null; // { game, targetId, run, timer }
    this.telemetry = new SessionTelemetry();
    this.pendingSkillList = null;
    this.pendingItemList = null;
    this.pendingQuestList = null;
    this.pendingShortcutInit = null;
    this.pendingShortcutChanges = new Map(); // latest pre-entry change per position
    this.pendingHennaInfo = null; // full server snapshot; EnterWorld sends it before UserInfo
    this._pendingAppearing = null; // { game, timer } while a teleport awaits sceneReady
    this.pendingStorageMaxCount = null; // capacity snapshot also precedes UserInfo
    // M9 party state: full snapshot rebuilt on every composition packet;
    // status updates flow as their own op (see README §M9 for the choice).
    this.party = { leaderId: 0, lootRule: 0, members: new Map() }; // id -> member
    this.selfInfo = null; // {id, name, classId, level, race} from UserInfo
    // M11 shop state: last merchant list id + inventory (objectId -> itemId)
    // to resolve RequestSellItem entries.
    this.lastBuyListId = null; // no merchant list has been received
    this.inventory = new Map();
    // M12 trade state: visible players id -> name (CharInfo). server
    // TradeRequest is objectId-based; the contract op is name-based, and
    // tradeAsk/tradeStart resolve ids back to names through this map.
    this.playersByName = new Map();
    // M13 private-store state: last manage type (routes storeTitle), own
    // open-store type (routes storeStop, drives storeState), store titles
    // per objectId (PrivateStoreMsg* broadcasts, folded into playerStore),
    // and the last observed store lists per storeId (resolve storeBuy
    // prices and storeSell itemId/enchant).
    this.storeManageType = null; // 'sell' | 'buy'
    this.ownStoreType = null; // 'sell' | 'buy' while a store is open
    this.storeTitles = new Map(); // objectId -> title
    this.playerStores = new Map(); // storeId -> {type, items}
    // M14 clan state: clan info (PledgeShowMemberListAll header merged with
    // PledgeShowInfoUpdate) and the member snapshot keyed by NAME
    // (PledgeShowMemberListDelete is name-based, and these packets never
    // carry an offline member's objectId). Like M9 party: FULL snapshot
    // re-emitted on every change, no incremental ops.
    this.clan = null; // {id, name, leaderName, level, reputation, crestId, allyId, allyName}
    this.clanMembers = new Map(); // name -> {id, name, level, classId, online}
    this.pendingClanInfo = null; // queued until after enterWorld (EnterWorld
    this.pendingClanMembers = null; // sends the clan packets BEFORE UserInfo)

    this.clanMembers = new Map(); // name -> {id, name, level, classId, online}
    this.pendingClanInfo = null; // queued until after enterWorld (EnterWorld
    this.pendingClanMembers = null; // sends the clan packets BEFORE UserInfo)

    ws.on('message', (data) => this._onMessage(data));
    ws.on('close', () => this._shutdown());
    ws.on('error', () => this._shutdown());
    ws.on('pong', () => this._wsOnPong());

    // Inicia heartbeat para detecção rápida de desconexão do browser.
    // Somente se setInterval estiver disponível (ambientes de teste isolados
    // via vm.runInNewContext podem não expor globais do browser/Node).
    if (typeof setInterval !== 'undefined') {
      this.wsPingTimer = setInterval(() => this._heartbeatTick(), this.WS_HEARTBEAT_INTERVAL_MS);
      this.appBeatTimer = setInterval(() => this.send({ op: 'hb' }), APP_BEAT_MS);
      this.appBeatTimer.unref?.();   // never keeps the process alive on its own
      this.telemetryTimer = setInterval(() => this._telemetryTick(), LAG_TICK_MS);
      this.telemetryTimer.unref?.();
    }
  }

  send(obj) {
    if (this.closed || this.ws.readyState !== 1) return false;
    this.telemetry.buffered(this.ws.bufferedAmount);
    if (this.ws.bufferedAmount > this.maxBufferedBytes) {
      this.log(`backpressure: dropping outbound op=${obj && obj.op ? String(obj.op) : 'unknown'}`);
      return false;
    }
    const payload = JSON.stringify(obj);
    if (Buffer.byteLength(payload, 'utf8') > this.maxWsMessageBytes) {
      this.log(`outbound payload rejected op=${obj && obj.op ? String(obj.op) : 'unknown'}`);
      return false;
    }
    this.ws.send(payload);
    return true;
  }

  // The character's POSITION, as the server itself last stated it. Every
  // client->server packet that carries an origin (MoveBackwardToLocation,
  // Action, AttackRequest, ValidatePosition) reads it from GameSession.pos, so
  // this is the one place allowed to write it. Sources, in the order they
  // arrive: UserInfo (gameclient sets pos directly), MoveToLocation's cx,cy,cz,
  // ValidateLocation, TeleportToLocation. A DESTINATION is never a position.
  _notePos(x, y, z, heading) {
    if (!this.game) return;
    this.game.pos = {
      x: x | 0, y: y | 0, z: z | 0,
      heading: heading == null ? this.game.pos.heading : heading | 0,
    };
  }

  // 'validatePosition' op -> C->S ValidatePosition (0x48) with the BROWSER's
  // drawn position. Dropped (not queued) when malformed, outside the server
  // world bounds (World.MAP_MIN/MAX_* with GEO_X 15..26, GEO_Y 10..26,
  // MapMin/MaxZ), or within VALIDATE_POS_MIN_INTERVAL_MS of the last one sent.
  _validatePosition(msg) {
    if (this.game?.state !== 'IN_GAME') return false;
    const { x, y, z, heading } = msg;
    const inRange = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
    // On a boat the coordinates are boat-relative (small), not world.
    const boatId = Number.isFinite(msg.boatId) ? msg.boatId | 0 : 0;
    if (boatId) {
      if (!inRange(x, -20000, 20000) || !inRange(y, -20000, 20000) ||
          !inRange(z, -20000, 20000) || !inRange(heading, 0, 65535)) return false;
    } else if (!inRange(x, WORLD_BOUNDS.minX, WORLD_BOUNDS.maxX) ||
        !inRange(y, WORLD_BOUNDS.minY, WORLD_BOUNDS.maxY) ||
        !inRange(z, WORLD_BOUNDS.minZ, WORLD_BOUNDS.maxZ) ||
        !inRange(heading, 0, 65535)) return false;
    const now = this._now();
    if (this._lastValidatePosAt != null &&
        now - this._lastValidatePosAt < VALIDATE_POS_MIN_INTERVAL_MS) return false;
    this._lastValidatePosAt = now;
    this.game.validatePosition(Math.round(x), Math.round(y), Math.round(z), Math.round(heading) & 0xffff, boatId);
    return true;
  }

  _now() { return Date.now(); }

  _holdAppearing(game) {
    const pending = { game, timer: null };
    pending.timer = setTimeout(() => this._releaseAppearing(pending, 'timeout'), SCENE_READY_TIMEOUT_MS);
    this._pendingAppearing = pending;
  }

  _clearPendingAppearing() {
    if (this._pendingAppearing) clearTimeout(this._pendingAppearing.timer);
    this._pendingAppearing = null;
  }

  // sceneReady or timeout: one Appearing, only to the session that teleported.
  _releaseAppearing(pending, reason = 'sceneReady') {
    if (!pending || pending !== this._pendingAppearing) return;
    this._clearPendingAppearing();
    if (!this.closed && this.game === pending.game && !pending.game.closed) {
      pending.game.appearing();
      this.log(`teleport: Appearing enviado (${reason})`);
    }
  }

  // RequestReload and, RELOAD_CHECK_MS later, log how many NpcInfo came back.
  // Zero (player still out of the world after a teleport + F5) retries once:
  // Appearing (clears a stale isTeleporting -> onTeleported -> spawnMe) and a
  // second RequestReload.
  _reloadWithCheck(game, retry = true) {
    if (this.closed || this.game !== game || game.closed) return;
    game.requestReload();
    this._npcAfterReload = 0;
    this.log(`reload: RequestReload enviado${retry ? '' : ' (nova tentativa)'}`);
    setTimeout(() => {
      if (this.closed || this.game !== game || game.closed) return;
      const n = this._npcAfterReload;
      this.log(`reload: ${n} NpcInfo em ${RELOAD_CHECK_MS / 1000} s`);
      if (n === 0 && retry) {
        game.appearing();
        this.log('reload: 0 NpcInfo -> Appearing + nova tentativa');
        setTimeout(() => this._reloadWithCheck(game, false), RELOAD_RETRY_GAP_MS);
      }
    }, RELOAD_CHECK_MS);
  }

  _onUnknownTarget(game, id) {
    setTimeout(() => {
      if (this.closed || game.closed || this.game !== game || this.knownObjects.has(id)) return;
      const now = Date.now();
      const reload = now - this._unknownReloadAt >= UNKNOWN_TARGET_RELOAD_GAP_MS;
      this.log(`alvo: ${id} desconhecido do cliente (NpcInfo nunca chegou)${reload ? ' -> RequestReload' : ''}`);
      if (!reload) return;
      this._unknownReloadAt = now;
      game.requestReload();
    }, UNKNOWN_TARGET_GRACE_MS);
  }

  // Runs `run` once the server confirms targetId, or at the ceiling.
  _afterTarget(targetId, run) {
    const pending = { game: this.game, targetId, run, timer: null };
    pending.timer = setTimeout(() => this._firePendingTarget(pending), TARGET_CONFIRM_MAX_MS);
    this._pendingTarget = pending;
  }

  _firePendingTarget(pending) {
    if (pending !== this._pendingTarget) return;
    this._cancelPendingTarget();
    if (!this.closed && this.game === pending.game && !pending.game.closed) pending.run();
  }

  _cancelPendingTarget() {
    if (this._pendingTarget) clearTimeout(this._pendingTarget.timer);
    this._pendingTarget = null;
  }

  _telemetryTick() {
    const t = this.telemetry;
    if (!this.entered || this.game?.state !== 'IN_GAME') { t.lastTick = Date.now(); t.reset(); return; }
    t.tick();
    if (!t.due()) return;
    const line = t.report(this.game.packetLog);
    if (line) this.log(line);
  }

  // Movement/attack about an object the browser does not hold is dropped there.
  _noteRef(op, id) {
    if (this.entered && id !== this.selfId && !this.knownObjects.has(id)) this.telemetry.unknownId(op);
  }

  async _onMessage(data) {
    const bytes = Buffer.byteLength(data, 'utf8');
    if (bytes > this.maxWsMessageBytes) {
      this.log(`inbound payload rejected bytes=${bytes}`);
      this._shutdown();
      return;
    }
    let msg;
    try {
      msg = JSON.parse(data);
    } catch (_) {
      return;
    }
    try {
      // A repeated useSkill on the awaited target must not send Action again:
      // server reads the second Action as an attack order.
      const waiting = this._pendingTarget;
      if (waiting && msg && ORDERS_CANCELLING_PENDING.has(msg.op) &&
          !(msg.op === 'useSkill' && (msg.targetId | 0) === waiting.targetId)) {
        this._cancelPendingTarget();
      }
      switch (msg.op) {
        case 'login':
          // noAutoCreate: skip the legacy first-login auto-create for THIS
          // session only (the world client sends it so a fresh account gets
          // auth_ok{chars:[]} and can drive createChar from the browser).
          await this._login(String(msg.deviceId || 'anonymous'), !!msg.noAutoCreate,
            (msg.account && msg.password) ? { account: msg.account, password: msg.password } : null,
            !!(msg.account && msg.password));
          break;
        case 'register': {
          // Login screen "Create Account": only on a connection that has not
          // logged in, one request in flight at a time.
          if (this.game || this.loginPending || this.registerPending) break;
          const registrar = this.config.registrar;
          if (!registrar) {
            this.send({ op: 'register_result', ok: false, reason: 'registration_disabled' });
            break;
          }
          this.registerPending = true;
          try {
            const ip = this.clientCfIp && this.clientCfIp !== 'none' && /^(127\.|::1|::ffff:127\.)/.test(this.clientIp || '')
              ? this.clientCfIp : this.clientIp;
            const result = await registrar.register(ip || 'unknown', msg);
            this.send({ op: 'register_result', ok: result.ok, reason: result.reason || null, login: result.login || null });
          } finally {
            this.registerPending = false;
          }
          break;
        }
        case 'enterChar':
          if (this.game) {
            this.enterSlot = msg.slot | 0;
            this.game.selectChar(this.enterSlot);
          }
          break;
        case 'ping': {
          // Tela de servidores: o cliente mede o tempo de ida e volta.
          this.send({ op: 'pong', t: Number(msg.t) || 0 });
          break;
        }
        case 'netStats': {
          // ?perf=1 capture: counters of the L2 server link since the last request.
          if (this.game) this.send({ op: 'netStats', ...this.game.takeNetStats() });
          break;
        }
        case 'resume': {
          // F5: the tab's token stands in for the login. Single use; the
          // client then enters the same slot (resume_ok) as a normal login.
          if (this.game || this.loginPending) break;
          const entry = this.resumeSessions.take(typeof msg.token === 'string' ? msg.token : '');
          if (!entry) { this.send({ op: 'resume_failed' }); break; }
          this.send({ op: 'resume_ok', slot: entry.slot });
          await this._login(String(msg.deviceId || 'anonymous'), false, entry.creds);
          break;
        }
        case 'createChar': {
          // Character creation (server RequestCharacterCreate 0x0b). ALL fields
          // are validated gateway-side BEFORE touching server: the server does
          // not validate sex (sex >= 2 throws server-side with NO fail
          // packet) and treats race as decorative — race is derived from
          // classId here (classId authoritative), msg.race ignored.
          const invalid = validateCreateChar(msg);
          if (invalid) {
            this.send({ op: 'charCreateFail', reason: invalid });
            break;
          }
          if (!this.game || this.game.state !== 'AUTHED') {
            this.send({ op: 'charCreateFail', reason: 'not_ready' });
            break;
          }
          if (this.pendingCreate) {
            this.send({ op: 'charCreateFail', reason: 'create_in_progress' });
            break;
          }
          if (this.chars.length >= MAX_CHARS) {
            this.send({ op: 'charCreateFail', reason: 'too_many_characters' });
            break;
          }
          this._beginCreate(msg.name);
          this.game.createCharacter({
            name: msg.name,
            race: BASE_CLASS_RACE[msg.classId],
            sex: msg.sex,
            classId: msg.classId,
            hairStyle: msg.hairStyle | 0,
            hairColor: msg.hairColor | 0,
            face: msg.face | 0,
          });
          break;
        }
        case 'deleteChar':
        case 'restoreChar': {
          // Character select only: the session is AUTHED (CharSelectInfo
          // received) and has not entered the world. Slot must be a real index
          // in the current list. Restore replies only via the refreshed list.
          const isDelete = msg.op === 'deleteChar';
          const fail = (reason) => this.send(isDelete
            ? { op: 'charDeleteResult', ok: false, reason }
            : { op: 'charRestoreResult', ok: false, reason });
          if (!this.game || this.game.state !== 'AUTHED' || this.entered) { fail('not_ready'); break; }
          if (!Number.isInteger(msg.slot) || msg.slot < 0 || msg.slot >= this.chars.length) { fail('bad_slot'); break; }
          if (this.pendingCharOp) { fail('in_progress'); break; }
          this.pendingCharOp = isDelete ? 'delete' : 'restore';
          // Never leave the lock stuck if the server answers nothing.
          setTimeout(() => { this.pendingCharOp = null; }, 10000).unref();
          if (isDelete) this.game.requestCharacterDelete(msg.slot);
          else this.game.requestCharacterRestore(msg.slot);
          break;
        }
        case 'moveTo':
          // MoveBackwardToLocation carries a destination AND an origin, and the
          // origin is the character's position — it used to be overwritten with
          // the DESTINATION here, so every move packet claimed origin ==
          // target. That is not cosmetic: server refuses a destination further
          // than 9900 units from the origin
          // (`targetLoc.isIn3DRadius(_originX,_originY,_originZ, 9900)`), and
          // with origin == target the distance is 0, so the guard could never
          // fire. Measured live (verify-movement.js D1/D2): a 12000-unit order
          // with the real origin is refused with ActionFailed and no
          // MoveToLocation; the same order with origin == target is accepted.
          // The origin is now a real position: the browser's own (ox,oy,oz),
          // which is what the retail client puts there, falling back to the
          // last position the server stated (_notePos) when the client does
          // not send one.
          if (this.game) {
            if (msg.ox != null && msg.oy != null && msg.oz != null) {
              this._notePos(msg.ox, msg.oy, msg.oz);
            }
            this.game.moveTo(msg.x | 0, msg.y | 0, msg.z | 0);
          }
          break;
        case 'validatePosition':
          this._validatePosition(msg);
          break;
        case 'boardVehicle': // C2S 0x42 (boat-relative x,y,z)
          if (this.game?.state === 'IN_GAME') this.game.getOnVehicle(msg.boatId | 0, msg.x | 0, msg.y | 0, msg.z | 0);
          break;
        case 'leaveVehicle': // C2S 0x43 (world x,y,z)
          if (this.game?.state === 'IN_GAME') this.game.getOffVehicle(msg.boatId | 0, msg.x | 0, msg.y | 0, msg.z | 0);
          break;
        case 'moveInVehicle': // C2S 0x5C (dest + origin, boat-relative)
          if (this.game?.state === 'IN_GAME') this.game.moveInVehicle(msg.boatId | 0, msg.x | 0, msg.y | 0, msg.z | 0, msg.ox | 0, msg.oy | 0, msg.oz | 0);
          break;
        case 'stopInVehicle': // C2S 0x5D (boat-relative + heading)
          if (this.game?.state === 'IN_GAME') this.game.cannotMoveInVehicle(msg.boatId | 0, msg.x | 0, msg.y | 0, msg.z | 0, msg.heading | 0);
          break;
        case 'sceneReady':
          // Browser finished loading the teleport destination (F3-G1).
          this._releaseAppearing(this._pendingAppearing, 'sceneReady');
          break;
        case 'say':
          if (this.game) this.game.say(msg.channel | 0, String(msg.text || '').slice(0, 100), msg.target ? String(msg.target) : null);
          break;
        case 'target':
          // Action (0x04): plain click — target/interact. Also used to loot:
          // targeting a ground drop walks there and picks it up.
          // shift (boolean only; anything else counts as false) = shift+click.
          if (this.game) this.game.action(msg.id | 0, msg.shift === true);
          break;
        case 'attack':
          // AttackRequest (0x0a): ctrl+click — force attack; shift = in place.
          if (this.game) this.game.attackRequest(msg.id | 0, msg.shift === true);
          break;
        case 'cancelTarget':
          // RequestTargetCanceld (0x37). unselect=false (ESC) aborts a cast
          // first; unselect=true only drops the target.
          if (!this.closed && this.game?.state === 'IN_GAME' && this.entered)
            this.game.targetCancel(msg.unselect === true);
          break;
        case 'acquireSkillInfo':
          if (this.game?.state === 'IN_GAME')
            this.game.requestAcquireSkillInfo(msg.id, msg.level, msg.type);
          break;
        case 'acquireSkill':
          if (this.game?.state === 'IN_GAME')
            this.game.requestAcquireSkill(msg.id, msg.level, msg.type);
          break;
        case 'logout':
          // Botão Quit: o servidor decide (recusa em combate etc. com SystemMsg;
          // aceito -> LeaveWorld 0x7E e a conexão fecha com reason 'logout').
          if (this._inGame()) { this.game.logout(); this.log('logout: pedido enviado'); }
          break;
        case 'shortcutRegister':
          if (this.game?.state === 'IN_GAME' && this.entered)
            this.game.requestShortcutRegister(msg);
          break;
        case 'recipeBookOpen':
          if (!this.closed && this.game?.state === 'IN_GAME' && this.entered)
            this.game.requestRecipeBookOpen(msg.bookType);
          break;
        case 'recipeBookDestroy':
        case 'recipeMakeInfo':
        case 'recipeMakeSelf': {
          const method = { recipeBookDestroy: 'requestRecipeBookDestroy',
            recipeMakeInfo: 'requestRecipeMakeInfo', recipeMakeSelf: 'requestRecipeMakeSelf' }[msg.op];
          if (!this.closed && this.game?.state === 'IN_GAME' && this.entered) this.game[method](msg.recipeId);
          break;
        }
        case 'hennaEquipList':
        case 'hennaUnequipList':
          if (!this.closed && this.game?.state === 'IN_GAME' && this.entered)
            this.game[msg.op === 'hennaEquipList' ? 'requestHennaEquipList' : 'requestHennaUnequipList'](msg.unknown);
          break;
        case 'hennaItemInfo':
        case 'hennaEquip':
        case 'hennaUnequipInfo':
        case 'hennaUnequip': {
          const method = { hennaItemInfo: 'requestHennaItemInfo', hennaEquip: 'requestHennaEquip',
            hennaUnequipInfo: 'requestHennaUnequipInfo', hennaUnequip: 'requestHennaUnequip' }[msg.op];
          if (!this.closed && this.game?.state === 'IN_GAME' && this.entered) this.game[method](msg.symbolId);
          break;
        }
        case 'shortcutDelete':
          if (this.game?.state === 'IN_GAME' && this.entered)
            this.game.requestShortcutDelete(msg);
          break;
        case 'useSkill':
          // RequestMagicSkillUse. Optional targetId presets the target first.
          if (this.game) {
            const skillId = msg.skillId | 0;
            const targetId = msg.targetId | 0;
            // ctrl/shift: booleans only (anything else counts as false).
            const ctrl = msg.ctrl === true, shift = msg.shift === true;
            const run = () => this.game.useSkill(skillId, ctrl, shift);
            if (targetId && targetId !== this.currentTarget) {
              if (this._pendingTarget) this._pendingTarget.run = run; // same target, latest skill
              else {
                this.game.action(targetId);
                this._afterTarget(targetId, run);
              }
            } else {
              this._cancelPendingTarget();
              this.game.useSkill(skillId, ctrl, shift);
            }
          }
          break;
        case 'useItem':
          if (this.game) {
            this.game.useItem(msg.objectId | 0);
            // trace (2026-12-16, Soulshot Ticket refused on mobile): what the server answers
            this._useTrace = Date.now() + 3000;
            this.log(`item: useItem objectId=${msg.objectId | 0}`);
          }
          break;
        case 'autoShot':
          // Toggle automatic soulshot/spiritshot use. itemId is the ITEM id
          // (1463 = Soulshot D...), not an inventory object id — the server
          // looks it up with getItemByItemId.
          if (this.game) this.game.autoSoulShot(msg.itemId | 0, !!msg.enable);
          break;
        case 'talk':
          // Talk/interact with an NPC. server Creature.onAction: first Action
          // only TARGETS; a second Action on the current target INTERACTS
          // (dialog) for non-attackable NPCs — and ATTACKS for attackable
          // ones (attackable-without-force) or with ctrl. So talk sends
          // Action twice; on attackable NPCs the second Action is a swing
          // (server routing, not packet-level — use the attack op for those).
          if (this.game) {
            const id = msg.id | 0;
            this.game.action(id);
            if (id !== this.currentTarget) this._afterTarget(id, () => this.game.action(id));
          }
          break;
        case 'bypass':
          // RequestBypassToServer(0x21) with the raw bypass command string.
          // Legacy browsers rewrote tutorial links to bypasses. Keep that
          // compatibility route; current browsers use tutorialLink. server uses
          // RequestTutorialLinkHtml(0x7b), NOT 0x21 (its bypass switch has
          // no TE branch — clientpackets/RequestBypassToServer.java).
          if (this.game) {
            const command = String(msg.command || '').slice(0, 200);
            if (/^TE\d*$/.test(command)) this.game.tutorialLink(command);
            else this.game.bypass(command);
          }
          break;
        case 'market': {
          // cliente market: whitelisted actions only, turned into a "_market" bypass.
          const command = buildMarketBypass(msg);
          if (this.game && command) this.game.bypass(command);
          else if (!command) this.send({ op: 'market', data: { t: 'result', op: String(msg.action || ''), ok: false, msg: 'Pedido inválido.' } });
          break;
        }
        case 'adminCommand':
          // SendBypassBuildCmd (0x5b): canonical opcode for all GM commands ("//")
          if (this.game) {
            const cmd = String(msg.command || '').trim();
            this.game.adminCommand(cmd);
          }
          break;
        case 'tutorialQuestionMark':
          // RequestTutorialQuestionMark(0x7d): D markId — the answer to a
          // tutorialQuestionMark op (server notifies the Tutorial script
          // "QM<markId>").
          if (this.game) this.game.tutorialQuestionMark(msg.markId | 0);
          break;
        case 'tutorialLink':
          // Transport bound, not a game value: fit opcode + UTF-16 string +
          // terminator in the protocol's uint16 packet length. Reject rather
          // than silently truncate an original link into a different action.
          if (this.game && typeof msg.command === 'string' && msg.command.length <= 32765
              && !msg.command.includes('\0')) this.game.tutorialLink(msg.command);
          break;
        case 'tutorialEvent':
          // RequestTutorialClientEvent(0x7e): D eventId — reports a UI event
          // the server armed with TutorialEnableClientEvent(0xa2).
          if (this.game) this.game.tutorialClientEvent(msg.eventId | 0);
          break;
        case 'action':
        case 'petAction': {
          // Character/pet action. actionId is an actionname-e.dat UI id.
          // Socials are remapped to RequestSocialAction(0x1b); ids server
          // RequestActionUse implements go to 0x45 (see actions.js); anything
          // else is rejected locally instead of earning an ActionFailed.
          if (!this._inGame()) break;
          const actionId = msg.actionId | 0;
          const socialId = SOCIAL_UI_TO_SERVER[actionId];
          if (socialId !== undefined) {
            this.log(`action: id=${actionId} -> 0x1b social=${socialId} (${SOCIAL_NAMES[socialId]})`);
            this.game.requestSocialAction(socialId);
          } else if (ACTION_USE_IDS.has(actionId)) {
            const ctrl = !!msg.ctrl, shift = !!msg.shift;
            this.log(`action: id=${actionId} ctrl=${ctrl ? 1 : 0} shift=${shift ? 1 : 0} -> 0x45`);
            this._lastActionAt = Date.now();
            this.game.requestActionUse(actionId, ctrl, shift);
          } else {
            this.log(`action: id=${actionId} -> rejected(unsupported)`);
            this.send({ op: 'actionRejected', actionId, reason: 'unsupported' });
          }
          break;
        }
        case 'recommend':
          if (this._inGame() && isObjectId(msg.targetId)) {
            this.log('recommend -> 0xb9');
            this.game.recommend(msg.targetId);
          }
          break;
        case 'partyLeader':
          if (this._inGame() && isValidName(msg.name)) {
            this.log('partyLeader -> 0xd0:04');
            this.game.partyLeader(msg.name);
          }
          break;
        case 'ccInvite':
          if (this._inGame() && isValidName(msg.name)) {
            this.log('ccInvite -> 0xd0:0d');
            this.game.ccInvite(msg.name);
          }
          break;
        case 'duelStart':
          if (this._inGame() && isValidName(msg.name)) {
            this.log(`duelStart party=${msg.party ? 1 : 0} -> 0xd0:27`);
            this.game.duelStart(msg.name, !!msg.party);
          }
          break;
        case 'duelSurrender':
          if (this._inGame()) {
            this.log('duelSurrender -> 0xd0:30');
            this.game.duelSurrender();
          }
          break;
        case 'petPickup':
          if (this._inGame() && isObjectId(msg.itemId)) {
            this.log('petPickup -> 0x8f');
            this.game.petPickup(msg.itemId);
          }
          break;
        case 'respawn':
          // RequestRestartPoint(0x6d): 0 village, 1 clan hall, 2 castle,
          // 3 siege flag; anything else becomes 0. The server checks the
          // right to each (clan, castle, siege). Guard: only while dead —
          // the server silently ignores the packet for a living player.
          if (this.game && this.dead)
            this.game.requestRestartPoint([1, 2, 3].includes(msg.type) ? msg.type : 0);
          break;
        case 'userCommand': {
          if (!this._inGame() || !USER_COMMAND_IDS.has(msg.id)) break;
          const now = this._now();
          if (this._lastUserCommandAt != null &&
              now - this._lastUserCommandAt < USER_COMMAND_MIN_INTERVAL_MS) break;
          this._lastUserCommandAt = now;
          this.game.userCommand(msg.id);
          break;
        }
        case 'questAbort':
          // RequestQuestAbort(0x64).
          if (this.game) this.game.requestQuestAbort(msg.id | 0);
          break;
        case 'partyInvite':
          // RequestJoinParty(0x29): S name, D lootRule (LootRule ordinal:
          // 0 finder, 1 random, 2 random+spoil, 3 by turn, 4 by turn+spoil).
          // The server indexes its array with it: never forward out of range.
          if (this.game) this.game.requestJoinParty(String(msg.name || '').slice(0, 16),
            [1, 2, 3, 4].includes(msg.loot) ? msg.loot : 0);
          break;
        case 'partyAnswer':
          // RequestAnswerJoinParty(0x2a): D 1 accept / 0 refuse.
          if (this.game) this.game.answerJoinParty(msg.accept ? 1 : 0);
          break;
        case 'partyLeave':
          // RequestWithdrawParty(0x2b): empty.
          if (this.game) this.game.withdrawParty();
          break;
        case 'partyKick':
          // RequestOustPartyMember(0x2c): S name.
          if (this.game) this.game.oustPartyMember(String(msg.name || '').slice(0, 16));
          break;
        // ----------------------------------------------------- M14: clan
        case 'clanInvite': {
          // RequestJoinPledge(0x24): D targetId, D pledgeType. OBJECTID-based
          // in this rev (unlike party, which is name-based) — resolve the
          // name via the visible-players map (CharInfo), like tradeRequest.
          // pledgeType 0 = main clan. Server checks join conditions
          // (clan.checkClanJoinCondition) and the request expires after 15s.
          const name = String(msg.name || '').slice(0, 16);
          let id = 0;
          for (const [pid, pname] of this.playersByName) if (pname === name) { id = pid; break; }
          const unit = [-1, 100, 200, 1001, 1002, 2001, 2002].includes(msg.pledgeType) ? msg.pledgeType : 0;
          if (this.game && id) this.game.requestJoinPledge(id, unit);
          else this.log(`clanInvite: no visible player named "${name}"`);
          break;
        }
        case 'clanAnswer':
          // RequestAnswerJoinPledge(0x25): D 1 accept / 0 refuse.
          if (this.game) this.game.answerJoinPledge(msg.accept ? 1 : 0);
          break;
        case 'clanLeave':
          // RequestWithdrawPledge(0x26): empty. The clan LEADER cannot
          // withdraw (CLAN_LEADER_CANNOT_WITHDRAW) — dissolve is not bridged.
          if (this.game) this.game.withdrawPledge();
          break;
        case 'clanOust':
          // RequestOustPledgeMember(0x27): S name. Needs SP_DISMISS
          // privilege (leader has it); target must not be in combat.
          if (this.game) this.game.oustPledgeMember(String(msg.name || '').slice(0, 16));
          break;
        case 'clanCrestRequest':
          // RequestPledgeCrest(0x68): D crestId.
          if (this.game) this.game.requestPledgeCrest(msg.id | 0);
          break;
        case 'buy':
          // RequestBuyItem(0x1f) with the last BuyList's listId. Requires the
          // merchant as current target (client sends target{id} first).
          if (!this.closed && this.entered && this.game?.state === 'IN_GAME'
              && !this.game.closed && this.lastBuyListId !== null) {
            this.game.requestBuyItem(this.lastBuyListId, msg.items);
          }
          break;
        case 'sell':
          // RequestSellItem(0x1e, listId 0). itemId resolved from the
          // inventory map (RequestSellItem carries objectId+itemId+count).
          if (!this.closed && this.entered && this.game?.state === 'IN_GAME'
              && !this.game.closed && Array.isArray(msg.items)) {
            // Preserve every row. The packet writer rejects the whole request
            // if an object is unknown or any value is invalid; filtering or
            // truncating would silently sell a different selection.
            const items = msg.items.map((it) => ({
              objectId: it?.objectId,
              itemId: this.inventory.get(it?.objectId),
              count: it?.count,
            }));
            this.game.requestSellItem(0, items);
          }
          break;
        case 'multisellChoose':
          // MultiSellChoose(0xa7): D listId, D entryId, D amount. Server-side
          // validated against the PreparedListContainer stored on the Player
          // when MultiSellList was sent — the npc must be the current folk
          // (talk/bypass first) and within interaction range.
          if (this.game) this.game.multiSellChoose(msg.listId | 0, msg.entryId | 0, msg.count | 0 || 1);
          break;
        // ---------------------------------------------- M16: warehouse
        case 'whDepositItems':
          // SendWarehouseDepositList(0x31): D count, per item D objectId,
          // D count. Deposits into the ACTIVE warehouse — set server-side by
          // the DepositP/DepositC bypass (talk to the keeper and follow the
          // real html link first). Fee: 30 adena PER ENTRY, charged by the
          // server. Adena is a normal entry (itemId 57, objectId from the
          // whDeposit list) — no special adena packet in this rev.
          if (this.game && Array.isArray(msg.items)) {
            this.game.whDepositItems(msg.items.slice(0, 50).map((it) => ({ objectId: it.objectId | 0, count: it.count | 0 })));
          }
          break;
        case 'whWithdrawItems':
          // SendWarehouseWithdrawList(0x32): same layout, from the active
          // warehouse (WithdrawP/WithdrawC bypass first).
          if (this.game && Array.isArray(msg.items)) {
            this.game.whWithdrawItems(msg.items.slice(0, 50).map((it) => ({ objectId: it.objectId | 0, count: it.count | 0 })));
          }
          break;
        case 'destroyItem':
          // inventory TrashButton (server RequestDestroyItem)
          if (this.game && Number.isInteger(msg.count) && msg.count >= 0 && msg.count <= 0x7fffffff) {
            this.game.destroyItem(msg.objectId | 0, msg.count);
          }
          break;
        case 'crystallizeItem':
          // inventory CrystallizeButton (server RequestCrystallizeItem)
          if (this.game && Number.isInteger(msg.count) && msg.count >= 0 && msg.count <= 0x7fffffff) {
            this.game.crystallizeItem(msg.objectId | 0, msg.count);
          }
          break;
        // ---------------------------------------------------- M12: trade
        case 'tradeRequest': {
          // TradeRequest(0x15) is objectId-based in this rev; the contract
          // op is name-based — resolve via the visible-players map (CharInfo).
          // Server-side the requestor must KNOW the target (Player.knows) and
          // the target must not be busy; request expires after 15s.
          const name = String(msg.name || '').slice(0, 16);
          let id = 0;
          for (const [pid, pname] of this.playersByName) if (pname === name) { id = pid; break; }
          if (this.game && id) this.game.tradeRequest(id);
          else this.log(`tradeRequest: no visible player named "${name}"`);
          break;
        }
        case 'tradeAnswer':
          // AnswerTradeRequest(0x44): D 1 accept / 0 refuse.
          if (this.game) this.game.answerTradeRequest(msg.accept ? 1 : 0);
          break;
        case 'tradeAdd':
          // AddTradeItem(0x16): D tradeId(unused, 0), D objectId, D count.
          if (this.game) this.game.addTradeItem(msg.objectId | 0, msg.count | 0);
          break;
        case 'tradeDone':
          // TradeDone(0x17) response 1 = confirm. TWO-PHASE in server: the
          // first confirm only marks the side (TradePressOwnOk/OtherOk);
          // the exchange happens when BOTH confirmed (TradeList.confirm).
          if (this.game) this.game.tradeDone(1);
          break;
        case 'tradeCancel':
          // TradeDone(0x17) response 0 = cancel the trade for BOTH parties.
          if (this.game) this.game.tradeDone(0);
          break;
        // ---------------------------------------------- M13: private stores
        case 'storeManageSell':
          // RequestPrivateStoreManageSell(0x73): open the sell manage view.
          if (this.game) {
            this.storeManageType = 'sell';
            this.game.requestPrivateStoreManageSell();
          }
          break;
        case 'storeManageBuy':
          // RequestPrivateStoreManageBuy(0x90): open the buy manage view.
          if (this.game) {
            this.storeManageType = 'buy';
            this.game.requestPrivateStoreManageBuy();
          }
          break;
        case 'storeTitle':
          // SetPrivateStoreMsgSell(0x77)/Buy(0x94), routed by the last
          // manage/set type. Set BEFORE storeSetSell/Buy so the store-open
          // broadcast carries the title (it survives TradeList.clear()).
          if (this.game) {
            const title = String(msg.title || '').slice(0, 29);
            if (this.storeManageType === 'buy') this.game.setPrivateStoreMsgBuy(title);
            else this.game.setPrivateStoreMsgSell(title);
          }
          break;
        case 'storeSetSell':
          // SetPrivateStoreListSell(0x74): D packageSale, D count, per item
          // D objectId, D count, D price. THIS OPENS THE STORE in server
          // (sitDown + OperateType.SELL + broadcast) — there is no separate
          // start packet. Optional title is sent first (see storeTitle).
          if (this.game && Array.isArray(msg.items)) {
            this.storeManageType = 'sell';
            if (typeof msg.title === 'string') this.game.setPrivateStoreMsgSell(msg.title.slice(0, 29));
            this.game.setPrivateStoreListSell(msg.items.slice(0, 50), !!msg.packageSale);
          }
          break;
        case 'storeSetBuy':
          // SetPrivateStoreListBuy(0x91): D count, per item D itemId,
          // H enchant, H 0, D count, D price. Opens the buy-store.
          if (this.game && Array.isArray(msg.items)) {
            this.storeManageType = 'buy';
            if (typeof msg.title === 'string') this.game.setPrivateStoreMsgBuy(msg.title.slice(0, 29));
            this.game.setPrivateStoreListBuy(msg.items.slice(0, 50));
          }
          break;
        case 'storeStart':
          // No-op: server has NO separate start packet — the store opens
          // inside SetPrivateStoreListSell/Buy (verified in the server
          // clientpackets: sitDown + setOperateType + broadcast).
          this.log('storeStart: no-op (server opens the store in storeSetSell/storeSetBuy)');
          break;
        case 'storeStop':
          // RequestPrivateStoreQuitSell(0x76)/QuitBuy(0x93). Both just set
          // OperateType.NONE + broadcastUserInfo, so either closes any store.
          if (this.game) {
            if (this.ownStoreType === 'buy') this.game.requestPrivateStoreQuitBuy();
            else this.game.requestPrivateStoreQuitSell();
          }
          break;
        case 'storeBuy': {
          // RequestPrivateStoreBuy(0x79): buy FROM someone's sell-store.
          // The packet needs the store price per item (server validates
          // objectId+price against the TradeList) — resolved from the last
          // playerStore list seen for storeId.
          const store = this.playerStores.get(msg.storeId | 0);
          if (this.game && store && store.type === 'sell' && Array.isArray(msg.items)) {
            const priceByOid = new Map(store.items.map((it) => [it.objectId, it.price]));
            const items = msg.items.slice(0, 50)
              .map((it) => ({ objectId: it.objectId | 0, count: it.count | 0, price: it.price | 0 || priceByOid.get(it.objectId | 0) || 0 }))
              .filter((it) => it.objectId > 0 && it.count > 0 && it.price > 0);
            if (items.length) this.game.requestPrivateStoreBuy(msg.storeId | 0, items);
            else this.log(`storeBuy: no known prices for store ${msg.storeId} (click the store first)`);
          }
          break;
        }
        case 'storeSell': {
          // RequestPrivateStoreSell(0x96): sell INTO someone's buy-store.
          // itemId/enchant resolved from the last playerStore list (the
          // observer view of a buy-store carries the VIEWER's own items).
          const store = this.playerStores.get(msg.storeId | 0);
          if (this.game && store && store.type === 'buy' && Array.isArray(msg.items)) {
            const byOid = new Map(store.items.map((it) => [it.objectId, it]));
            const items = msg.items.slice(0, 50)
              .map((it) => {
                const ref = byOid.get(it.objectId | 0);
                return {
                  objectId: it.objectId | 0,
                  itemId: ref ? ref.itemId : (this.inventory.get(it.objectId | 0) || 0),
                  enchant: ref ? ref.enchant : 0,
                  count: it.count | 0,
                  price: it.price | 0 || (ref ? ref.price : 0),
                };
              })
              .filter((it) => it.objectId > 0 && it.itemId > 0 && it.count > 0 && it.price > 0);
            if (items.length) this.game.requestPrivateStoreSell(msg.storeId | 0, items);
            else this.log(`storeSell: no resolvable items for store ${msg.storeId} (click the store first)`);
          }
          break;
        }
        case 'prefsGet': {
          const account = this._authedAccount();
          if (!account) break;
          const saved = await this.preferences.load(account, msg.profile);
          this.send({ op: 'prefs', profile: msg.profile, screen: saved?.screen ?? null, data: saved?.data ?? null, account: this.preferences.idOf(account) });
          break;
        }
        case 'prefsSet': {
          const account = this._authedAccount();
          if (!account) break;
          // the browser keeps its copy until this answer: a write that got lost is sent again
          if (await this.preferences.save(account, msg.profile, msg.screen, msg.data)) this.send({ op: 'prefsSaved', profile: msg.profile, n: msg.n | 0 });
          break;
        }
        default: {
          if (this._inGame()) this.game.areas?.request(msg);
          break;
        }
      }
    } catch (e) {
      this.log(`bridge error: ${e.message}`);
    }
  }

  /** The account of the current session once the game server sent its characters, or null. */
  _authedAccount() { return this.closed || !this.game || this.game.closed ? null : this.gameAccount; }

  _inGame() {
    return !!this.game && !this.closed && this.entered && !this.game.closed && this.game.state === 'IN_GAME';
  }

  // limitFailures: typed account/password only, never the F5 resume.
  async _login(deviceId, noAutoCreate = false, explicitCreds = null, limitFailures = false) {
    // WebSocket message handlers overlap while awaiting authentication. Claim
    // this connection before the first await, including the retry backoff.
    if (this.closed || this.loginPending || this.game) return;
    this.loginPending = true;
    // Explicit account/password (the player's own server account) take
    // precedence over the per-device derived credentials.
    const creds = (explicitCreds && explicitCreds.account && explicitCreds.password)
      ? { account: String(explicitCreds.account), password: String(explicitCreds.password),
          charName: null }
      : deriveCredentials(deviceId);
    this.loginCreds = creds;
    this.log(`login: account=${creds.account}`);
    this.log(JSON.stringify({
      event: 'login',
      account: creds.account,
      ip: this.clientIp || 'unknown',
      cfIp: this.clientCfIp || 'none',
      ts: Date.now(),
    }));

    const limiter = limitFailures ? this.config.loginFailures : null;
    let attemptSlot = null;
    if (limiter) {
      attemptSlot = limiter.start(this.config.rateKey || this.clientIp || 'unknown',
        accountLimitKey(creds.account));
      if (!attemptSlot) {
        this.log(`login blocked: account=${creds.account} too many wrong passwords`);
        this._failLogin(new Error('too many failed logins'), 'too_many_attempts');
        return;
      }
    }
    this.loginAttempt = attemptSlot;

    // Timeout geral da operação de login para não deixar o cliente esperando
    // indefinidamente quando o servidor não responde.
    const LOGIN_TOTAL_TIMEOUT_MS = 20000;
    const totalTimer = setTimeout(() => {
      if (!this.closed && this.loginPending) {
        this.log('login total timeout exceeded');
        this._failLogin(new Error('login server did not respond in time'));
      }
    }, LOGIN_TOTAL_TIMEOUT_MS);

    let lastError = null;
    try {
      for (let attempt = 1; attempt <= 2 && !this.closed; attempt++) {
        // Verificar se o WebSocket ainda está vivo antes de tentar logar
        if (this.ws.readyState !== 1) {
          this.log('WebSocket não está mais aberto — abortando login');
          return;
        }
        try {
          // Sempre refaz o login no loginserver: reusar uma sessionKey antiga
          // dispara ACCOUNT_IN_USE (0x07) no servidor BrProject porque a chave
          // já está vinculada a uma sessão anterior encerrada.
          await this._loginOnce(creds, noAutoCreate);
          return;
        } catch (e) {
          // Counted even if the browser already left, so closing early is no way out.
          if (LOGIN_FAIL_CREDENTIALS.has(e.loginFailCode)) attemptSlot?.failed();
          if (this.closed) return;
          this.log(`login attempt ${attempt} failed: ${e.message}`);
          if (this.game) {
            this.game.close();
            this.game = null;
          }
          lastError = e;
          // The login server rejected the credentials: retrying cannot help.
          // ACCOUNT_IN_USE (7) is the one rejection worth a second attempt.
          if (e.loginFailCode != null && e.loginFailCode !== LOGIN_FAIL_ACCOUNT_IN_USE) {
            await this._rejectLogin(creds.account, e);
            return;
          }
          // Espera maior entre tentativas para evitar ACCOUNT_IN_USE no loginserver
          if (attempt < 2) await new Promise((r) => setTimeout(r, 4000));
          // Verificar novamente após o delay
          if (this.ws.readyState !== 1) {
            this.log('WebSocket não está mais aberto após delay — abortando login');
            return;
          }
        }
      }
      // Every attempt failed: tell the browser instead of leaving it waiting.
      if (!this.closed) this._failLogin(lastError || new Error('login failed'));
    } finally {
      clearTimeout(totalTimer);
      attemptSlot?.release();
      this.loginPending = false;
    }
  }

  /**
   * The login server refused the account. USER_OR_PASS_WRONG covers both a
   * missing account and a wrong password, so the auth database decides which
   * one the player sees (the login screen then offers Create Account).
   */
  async _rejectLogin(account, error) {
    const code = error.loginFailCode;
    let reason = LOGIN_FAIL_REASONS[code] || 'login_rejected';
    if (code === LOGIN_FAIL_USER_OR_PASS_WRONG) {
      const exists = await this.config.registrar?.accountExists?.(account);
      reason = exists === false ? 'account_not_found' : 'wrong_password';
    }
    this.log(`login rejected: account=${account} reason=${reason} (LoginFail ${code})`);
    this._failLogin(error, reason);
  }

  /**
   * Notifica o cliente que a autenticação falhou, para parar de enviar disparos.
   */
  _failLogin(error, reason = null) {
    if (this.closed) return;
    // Send before marking the bridge closed: send() drops everything once
    // closed, which used to swallow this message and leave the browser waiting.
    try {
      this.send({ op: 'login_fail', reason: reason || 'login_failed',
        code: error.loginFailCode ?? null, detail: error.message || 'login failed' });
    } catch (_) { /* ignore */ }
    // _shutdown() marks the bridge closed and closes the game and the
    // WebSocket. Setting `closed` here first made it return early and leave the
    // browser's socket open, so the next attempt went to a dead bridge.
    this._shutdown();
  }

  /**
   * Conecta ao game usando uma sessionKey obtida no login atual.
   * Nunca reusa sessionKey de tentativas anteriores para evitar ACCOUNT_IN_USE.
   */
  async _loginOnce(creds, noAutoCreate) {
    const { sessionKey, server } = await login(
      this.config.loginHost, this.config.loginPort,
      creds.account, creds.password, this.config.serverId
    );
    this.loginAttempt?.succeeded(); // accepted: clears this account+IP
    // Authentication can finish after the browser has disconnected. Never
    // attach a new game session to a bridge whose cleanup already ran.
    if (this.closed) return;
    this.sessionKey = sessionKey; // reutilizado em tentativas seguintes (evita ACCOUNT_IN_USE)
    this.log(`login ok: server [${server.id}] ${server.host}:${server.port}`);
    this.serverInfo = { id: server.id, online: server.online, max: server.max };

    const game = new GameSession();
    this.game = game;
    this._wireGame(game, creds, noAutoCreate);

    // Resolve when the game session reaches the char list, reject on early close.
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for CharSelectInfo')), 15000);
      game.once('charList', () => { clearTimeout(timer); resolve(); });
      game.once('close', () => { clearTimeout(timer); reject(new Error(`game socket closed (state=${game.state})`)); });
      game.once('error', (e) => { clearTimeout(timer); reject(e); });
      game.connect(server.host, server.port, creds.account, sessionKey);
    });

    // Login sequence complete: from now on, a game socket loss ends the WS
    // session. The page is told why first (another login on the account, or
    // the server closed / went down) so it can say so instead of going blank.
    game.on('close', () => {
      this.log(`game socket closed (state=${game.state})`);
      if (this.game === game) this.send({ op: 'disconnect', reason: this.closeReason || 'server' });
      this._shutdown();
    });
  }

  _wireGame(game, creds, noAutoCreate = false) {
    this.gameAccount = null;
    this.lastBuyListId = null;
    this.inventory.clear();
    this.pendingItemList = null;
    this.pendingShortcutInit = null;
    this.pendingShortcutChanges.clear();
    this.pendingHennaInfo = null;
    this.pendingStorageMaxCount = null;
    game.on('error', (e) => this.log(`game socket error: ${e.message}`));
    game.on('debug', (m) => this.log(`game: ${m}`));
    game.on('parseError', ({ op, error }) => this.log(`parse error op=0x${op.toString(16)}: ${error.message}`));

    // Liga o bridge ao GameSession para que ele possa verificar se o WebSocket
    // do browser ainda está vivo antes de enviar pacotes C2S para o servidor L2.
    game._setBridge(this);
    game.areas = new Areas(this, game);

    // Opcode trace for packet-capture harnesses (GW_TRACE=1 only; the
    // production gateway runs without it and is byte-for-byte unchanged).
    // GameSession emits 'packet' for every opcode its switch does NOT decode,
    // so this is the ONLY way to see what server sends that never reaches the
    // browser. Used by gateway/test/capture-skills.js.
    if (process.env.GW_TRACE) {
      game.on('packet', (op) => this.send({
        op: 'traceUndecoded',
        packet: typeof op === 'number' ? '0x' + op.toString(16) : String(op),
      }));
    }

    game.on('charList', (chars) => {
      this.gameAccount = creds.account ? accountLimitKey(String(creds.account)) : null;
      if (chars.length === 0 && !this.pendingCreate && AUTOCREATE && !noAutoCreate) {
        // Legacy first-login path: auto-create a default Human Fighter.
        // Skipped with GATEWAY_AUTOCREATE=0 or login{noAutoCreate:true} —
        // the empty auth_ok below lets the client drive createChar itself.
        this._beginCreate(creds.charName);
        this.log(`no characters, creating ${creds.charName}`);
        game.createCharacter({ name: creds.charName, race: 0, sex: 0, classId: 0 });
        return;
      }
      this.chars = chars;
      this.send({
        op: 'auth_ok',
        chars: chars.map((c) => ({
          slot: c.slot, name: c.name, race: c.race, classId: c.classId,
          sex: c.sex, level: c.level,
          hairStyle: c.hairStyle, hairColor: c.hairColor, face: c.face,
          curHp: c.curHp, curMp: c.curMp, maxHp: c.maxHp, maxMp: c.maxMp,
          sp: c.sp, exp: c.exp, karma: c.karma, paperdoll: c.paperdoll,
          deleteSeconds: c.deleteSeconds | 0,
        })),
        server: this.serverInfo || null,
      });
    });

    // CharCreateOk(0x19)/CharCreateFail(0x1a): a successful create is
    // followed by a FRESH CharSelectInfo (the charList handler above
    // re-fires and sends the updated auth_ok). On failure nothing else
    // follows — without these forwards the browser hung forever.
    game.on('charCreateOk', () => {
      this._endCreate();
      this.send({ op: 'charCreateOk' });
    });
    // CharDeleteOk(0x23)/CharDeleteFail(0x24): after Ok the server sends a fresh
    // CharSelectInfo (charList handler above re-sends auth_ok). Restore has no
    // dedicated reply, only that fresh list, so charRestoreResult is sent when
    // the list arrives after a restore request.
    game.on('charDeleteOk', () => {
      this.pendingCharOp = null;
      this.send({ op: 'charDeleteResult', ok: true });
    });
    game.on('charDeleteFail', (reason) => {
      this.pendingCharOp = null;
      this.send({ op: 'charDeleteResult', ok: false, reason });
    });
    game.on('charList', () => {
      if (this.pendingCharOp !== 'restore') return;
      this.pendingCharOp = null;
      this.send({ op: 'charRestoreResult', ok: true });
    });
    game.on('charCreateFail', (code) => {
      this._endCreate();
      this.send({ op: 'charCreateFail', reason: CREATE_FAIL_REASONS[code] || 'creation_failed', code });
    });

    // Logout aceito: o fechamento que vem a seguir é a saída pedida, não uma
    // queda — a página volta ao login e a chave do F5 deixa de valer.
    game.on('leaveWorld', () => {
      if (this.closed || this.game !== game) return;
      this.closeReason = 'logout';
      this.log('logout: LeaveWorld');
    });

    game.on('userInfo', (u) => {
      // A retired connection must not flush a replacement's queued snapshots.
      if (this.closed || this.game !== game) return;
      this.selfId = u.id;
      this.selfInfo = { id: u.id, name: u.name, classId: u.classId, level: u.level, race: u.race };
      // Seed/refresh self stats; UserInfo re-sends (level up, stat changes)
      // must NOT re-emit enterWorld — only the first one does.
      this.self = {
        hp: u.hp, maxHp: u.maxHp, mp: u.mp, maxMp: u.maxMp,
        cp: u.cp, maxCp: u.maxCp, level: u.level, exp: u.exp, sp: u.sp,
      };
      if (!this.entered) {
        this.entered = true;
        // server reattaches the SAME Player on re-login (loadCharFromDisk /
        // SafeDisconnectManager) and EnterWorld keeps Creature.isTeleporting.
        // A previous page that closed before answering a teleport (held
        // Appearing, socket gone mid-teleport) leaves that flag set, and every
        // later teleToLocation then drops its TeleportToLocation silently.
        // Appearing clears a stale flag; otherwise the server just replies
        // ActionFailed (Appearing.java).
        game.appearing();
        // Same reattach, second effect: EnterWorld only calls spawnMe() when
        // Player.entering is true (first entry of that Player object). A
        // reattached Player (F5, quick reopen) skips it, so the NEW page never
        // gets the monsters/NPCs/players already around it. server
        // RequestReload (0xCF: sendUserInfo + World.showObjectsToPlayer)
        // resends everything visible; on a fresh entry it only repeats objects
        // the client updates in place. Packet filter allows 1 per 1000 ms.
        this.log('entrada: Appearing enviado (limpa teleporte pendente)');
        setTimeout(() => this._reloadWithCheck(game), RELOAD_AFTER_ENTER_MS);
        // UserInfo is the current server appearance. CharSelectInfo remains
        // the earlier selection snapshot and must not override this packet.
        this.send({
          op: 'enterWorld',
          char: {
            id: u.id, name: u.name, race: u.race, classId: u.classId,
            sex: u.sex, hairStyle: u.hairStyle, hairColor: u.hairColor, face: u.face,
            paperdoll: u.paperdoll,
            appearanceItems: u.paperdollObjectIds,
            x: u.x, y: u.y, z: u.z, heading: u.heading,
            mountType: u.mountType, mountNpcId: u.mountNpcId, cubics: u.cubics,
          },
        });
        this._issueResumeToken();
        // só o GM (ou quem veio depois de um na mesma página) recebe
        if (u.isGM || this.gm) this.send({ op: 'gmAccess', gm: (this.gm = !!u.isGM) });
        // Flush login-time lists right after enterWorld (contract order).
        if (this.pendingSkillList) {
          this.send({ op: 'skillList', skills: this.pendingSkillList });
          this.pendingSkillList = null;
        }
        if (this.pendingItemList) {
          this.send({ op: 'itemList', items: this.pendingItemList });
          this.pendingItemList = null;
        }
        if (this.pendingQuestList) {
          this.send({ op: 'questList', quests: this.pendingQuestList });
          this.pendingQuestList = null;
        }
        // zona atual (o servidor manda no EnterWorld, antes de o cliente entrar)
        if (this.zoneCode != null) this.send({ op: 'zone', code: this.zoneCode, peace: this.zoneCode === 12 });
        if (this.pendingShortcutInit !== null) {
          this.send({ op: 'shortcutInit', shortcuts: this.pendingShortcutInit });
          this.pendingShortcutInit = null;
        }
        for (const event of this.pendingShortcutChanges.values()) this.send(event);
        this.pendingShortcutChanges.clear();
        if (this.pendingHennaInfo !== null) {
          this.send({ op: 'hennaInfo', ...this.pendingHennaInfo });
          this.pendingHennaInfo = null;
        }
        if (this.pendingStorageMaxCount !== null) {
          this.send({ op: 'storageMaxCount', ...this.pendingStorageMaxCount });
          this.pendingStorageMaxCount = null;
        }
        if (this.pendingClanInfo) {
          // EnterWorld sends PledgeShowMemberListAll BEFORE UserInfo
          // (EnterWorld.java:164 vs :223), so clan ops queue like the lists.
          this.send(this.pendingClanInfo);
          this.pendingClanInfo = null;
        }
        if (this.pendingClanMembers) {
          this.send({ op: 'clanMembers', members: this.pendingClanMembers });
          this.pendingClanMembers = null;
        }
        game.areas?.flush();
      }
      // storeState: UserInfo carries OperateType (writeC after mountType).
      // 1 SELL / 8 PACKAGE_SELL -> 'sell', 3 BUY -> 'buy'; 2/4 are the
      // manage views (store NOT visible to observers), 0 NONE. Emitted on
      // transitions only; covers storeSet*, storeStop and the auto-close
      // when a store sells out (OperateType.NONE + broadcastUserInfo).
      const STORE_OPEN = { 1: 'sell', 3: 'buy', 5: 'craft', 8: 'sell' };
      const nowType = STORE_OPEN[u.operateType] || null;
      if (nowType !== this.ownStoreType) {
        if (this.ownStoreType) this.send({ op: 'storeState', open: false });
        this.ownStoreType = nowType;
        if (nowType) this.send({ op: 'storeState', open: true, type: nowType });
      }
      // attack-timing inputs for our own swings (see hitDelays)
      this.atkById.set(u.id, {
        kind: 'player', dex: u.dex,
        pAtkSpd: u.pAtkSpd,
        rhand: (u.paperdoll && u.paperdoll.rhand) || 0,
      });
      this.send({ op: 'selfStatus', ...this.self });
      // charSheet: sent right after enterWorld (first UserInfo) and again on
      // every UserInfo re-send (stat changes).
      this.send(this._charSheet = {
        op: 'charSheet',
        classId: u.currentClassId,
        sex: u.sex, hairStyle: u.hairStyle, hairColor: u.hairColor, face: u.face,
        str: u.str, dex: u.dex, con: u.con, int: u.int, wit: u.wit, men: u.men,
        pAtk: u.pAtk, pDef: u.pDef, mAtk: u.mAtk, mDef: u.mDef,
        accuracy: u.accuracy, evasion: u.evasion, critical: u.critical,
        runSpeed: u.runSpeed, walkSpeed: u.walkSpeed,
        // The multiplier the two speeds above are NOT scaled by. server moves the
        // character at getMoveSpeed() = base x speedMul (CreatureMove
        // .updatePosition covers getMoveSpeed()/10 every 100 ms), so the client
        // must draw base x speedMul or it trails the server for good. Measured
        // live (gateway/test/verify-movement.js): base runSpeed 115, speedMul
        // 1.10, server ground speed 125.3 u/s — 9% above the base alone.
        speedMul: u.speedMul,
        pAtkSpd: u.pAtkSpd, mAtkSpd: u.mAtkSpd,
        // Attack cadence and swing-animation rate. pAtkSpd feeds
        // Formulas.calculateTimeBetweenAttacks (see hitDelays);
        // atkSpdMul is CreatureStatus.getAttackSpeedMultiplier, which server
        // documents as the value "used by client to set correct
        // character/object attack speed".
        atkSpdMul: u.atkSpdMul,
        collisionRadius: u.collisionRadius, collisionHeight: u.collisionHeight,
        // walk/run stance (UserInfo isRunning byte). setRunning(true) at world
        // entry never broadcasts ChangeMoveType, so without this the client has
        // to guess the stance.
        running: u.running,
        // team ring byte: 2 (red) while the server autofarm runs (client toggle button)
        team: u.team,
        // Inventory weight gauge: BOTH halves. UserInfo carries
        // getCurrentWeight() immediately before getWeightLimit(), and only
        // maxLoad was being forwarded — so the gauge had a scale and no needle.
        curLoad: u.currentWeight,
        maxLoad: u.maxLoad,
        // equipped item ids (UserInfo's 17-slot layout) — what the client
        // renders in the hand and on the body
        paperdoll: u.paperdoll,
        // Original UserInfo fills User+0x98 from the object-ID bank. Its
        // HaveItem hair/accessory checks must not read the template-ID bank.
        appearanceItems: u.paperdollObjectIds,
        paperdollObjectIds: u.paperdollObjectIds,
        crystallizeAbility: u.crystallizeAbility,
        // mount + active cubics (UserInfo re-sends on every change; the client diffs)
        mountType: u.mountType, mountNpcId: u.mountNpcId, cubics: u.cubics,
        // status window (DetailStatusWnd): title + social block
        title: u.title, karma: u.karma, pkCount: u.pkKills, pvpCount: u.pvpKills,
        nameColor: u.nameColor, titleColor: u.titleColor, pvpFlag: u.pvpFlag,
        enchant: u.enchant,
        recLeft: u.recomLeft, recHave: u.recomHave,
        abnormal: u.abnormal, // persistent effect mask (0 clears)
        hero: u.hero, // hero aura (absent on a short UserInfo tail)
        // clan window and nameplate: permissions and crest ids
        clanId: u.clanId, crestId: u.crestId, allyId: u.allyId, allyCrestId: u.allyCrestId,
        clanPrivileges: u.clanPrivileges, largeCrestId: u.largeCrestId, noble: u.noble,
      });
    });

    // Ride 0x86 (s2c/Ride.java): mount / dismount broadcast.
    game.on('ride', (r) => {
      if (this.closed || this.game !== game) return;
      this.send({ op: 'ride', id: r.id, riding: r.riding, mountType: r.mountType,
        npcId: r.npcId, x: r.x, y: r.y, z: r.z });
    });

    // ExAutoSoulShot — the server's confirmation that the toggle took. Only
    // arrives on success, so the client should drive its shot indicator from
    // this rather than from its own optimistic click.
    game.on('market', (data) => {
      this.send({ op: 'market', data });
    });

    game.on('autoShot', (s) => {
      this.send({ op: 'autoShotState', itemId: s.itemId, enabled: s.enabled });
    });

    game.on('npcInfo', (n) => {
      if (this.closed || this.game !== game) return;
      if (this._npcAfterReload != null) this._npcAfterReload++;
      this.knownObjects.add(n.id);
      this.telemetry.added(n.id);
      // SummonInfo shares NpcInfo's opcode; only it writes 1 in the first D
      // after the title (NpcInfo writes 0).
      const kind = n.npcInfoTail?.prefix?.[0] === 1 ? 'summon' : 'npc';
      this.atkById.set(n.id, { kind, pAtkSpd: n.pAtkSpd, rhand: n.rhand || 0 });
      // The subtitle without the level, which already goes in `level`.
      const npcTitle = String(n.title || '').replace(/^Lvl? \d+/, '').trim();
      this.send({
        op: 'addNpc',
        id: n.id,
        npcId: n.npcId,
        // NpcInfo.isAttackable (wire int). The client uses it to decide which
        // NPCs line of sight can hide (editor/world/js/line-of-sight.js).
        isAttackable: n.isAttackable,
        name: n.name || npcName(n.npcId),
        // servidor NpcInfo carries no level: prefer the live "Lv N" title
        // prefix (ShowNpcLevel), else the datapack template level, else null.
        level: n.level ?? npcLevel(n.npcId),
        ...(npcTitle ? { npcTitle } : {}),
        ...(kind === 'summon' ? { summon: true } : {}),
        x: n.x, y: n.y, z: n.z, heading: n.heading,
        // L2 units/s, straight from NpcInfo — the client animates with these
        // instead of one constant for every creature in the game
        // NpcInfo writes the BASE speeds (AbstractNpcInfo's constructor calls
        // getBaseRunSpeed/getBaseWalkSpeed) and the multiplier separately, the
        // same as UserInfo — every Creature carries FuncMoveSpeed, so a mob's
        // multiplier is not 1 either.
        runSpeed: n.runSpeed, walkSpeed: n.walkSpeed, speedMul: n.speedMul,
        running: n.running, waitType: n.waitType, combat: n.combat,
        summonAnimationRaw: n.summonAnimationRaw,
        ...(n.npcInfoTail ? { npcInfoTail: n.npcInfoTail } : {}),
        ...(n.abnormal === undefined ? {} : { abnormal: n.abnormal }),
        // attack cadence / swing rate, same fields and same meaning as on
        // charSheet (NpcInfo carries them per creature)
        pAtkSpd: n.pAtkSpd, mAtkSpd: n.mAtkSpd, atkSpdMul: n.atkSpdMul,
        collisionRadius: n.collisionRadius, collisionHeight: n.collisionHeight, dead: n.dead,
        // right-hand item id: the client resolves the server WeaponType from it
        // (itemtypes.json) to pick the CreatureAttack branch for hit timing
        rhand: n.rhand, chest: n.chest, lhand: n.lhand,
      });
    });

    game.on('charInfo', (c) => {
      if (this.closed || this.game !== game || c.id === this.selfId) return;
      this.knownObjects.add(c.id);
      this.playersByName.set(c.id, c.name);
      this.atkById.set(c.id, {
        kind: 'player',
        pAtkSpd: c.pAtkSpd,
        rhand: (c.paperdoll && c.paperdoll.rhand) || 0,
      });
      this.send({
        op: 'addPlayer',
        id: c.id,
        name: c.name,
        race: c.race,
        sex: c.sex,
        hairStyle: c.hairStyle, hairColor: c.hairColor, face: c.face,
        classId: c.classId,
        store: c.operateType, // OperateType id: 0 takes the store plate down
        // servidor CharInfo carries no level field; unavailable in-protocol.
        level: null,
        x: c.x, y: c.y, z: c.z, heading: c.heading,
        // equipped item ids (CharInfo's 12-slot layout — a different order
        // from UserInfo's, see readPaperdollItems)
        paperdoll: c.paperdoll,
        // CharInfo fills the same native presence slots from its item-ID bank.
        appearanceItems: c.paperdoll,
        // attack cadence / swing rate / walk-run stance, same fields and same
        // meaning as on charSheet (CharInfo carries them per player)
        pAtkSpd: c.pAtkSpd, mAtkSpd: c.mAtkSpd, atkSpdMul: c.atkSpdMul,
        collisionRadius: c.collisionRadius, collisionHeight: c.collisionHeight, dead: c.dead,
        running: c.running, waitType: c.waitType,
        // locomotion, same three fields as charSheet: CharInfo writes the base
        // run/walk speeds and the multiplier separately (CharInfo.java:89-103)
        runSpeed: c.runSpeed, walkSpeed: c.walkSpeed, speedMul: c.speedMul,
        // mount (CharInfo mountType / mountNpcId) and active cubics
        mountType: c.mountType, mountNpcId: c.mountNpcId, cubics: c.cubics,
        abnormal: c.abnormal,
        hero: c.hero,
        fishing: c.fishing,
        // nameplate: title and crests
        title: c.title, crestId: c.crestId, allyCrestId: c.allyCrestId,
        // colors are 0xRRGGBB; pvpFlag 0 none, 1 flagged, 2 ending
        nameColor: c.nameColor, titleColor: c.titleColor, karma: c.karma,
        pvpFlag: c.pvpFlag, enchant: c.enchant, team: c.team,
      });
    });

    // THREE DIFFERENT THINGS, three different ops. MoveToLocation,
    // TeleportToLocation and ValidateLocation used to collapse into one `move`
    // op carrying only a destination, which made a teleport indistinguishable
    // from a walk order — a teleport landing mid-walk had the client WALK to
    // the teleport point. Verified live (verify-movement.js C1/C2): the server
    // sends TeleportToLocation (0x28) and the character is AT the point on the
    // next position sample, 2121 units from where it was walking.
    game.on('move', (m) => {
      // MoveToLocation carries the mover's CURRENT server position (cx,cy,cz)
      // alongside the destination. For ourselves that is the only in-protocol
      // statement of where the server thinks we are, and it is what every
      // outgoing packet must use as its origin.
      if (m.id === this.selfId) this._notePos(m.x, m.y, m.z);
      this._noteRef('move', m.id);
      this.send({ op: 'move', id: m.id, tx: m.tx, ty: m.ty, tz: m.tz, x: m.x, y: m.y, z: m.z });
    });

    // FlyToLocation (charge, throw): relayed only; tx/ty/tz is the destination.
    game.on('flyTo', (f) => {
      if (this.closed || this.game !== game) return;
      this.send({ op: 'flyTo', id: f.id, tx: f.tx, ty: f.ty, tz: f.tz, x: f.x, y: f.y, z: f.z, flyType: f.flyType });
    });

    game.on('teleport', (t) => {
      if (t.id === this.selfId) {
        const from = this.game.pos;
        const sameTile = l2Tile(from.x, from.y) === l2Tile(t.x, t.y);
        this._notePos(t.x, t.y, t.z);
        // server keeps _isTeleporting until the client answers with
        // Appearing(0x30) (clientpackets/Appearing.java -> onTeleported);
        // while set, denyAiAction() rejects interacts/attacks silently.
        // Like the retail client, answer only once the destination is loaded:
        // another tile waits for {op:'sceneReady'} (or the timeout).
        this._clearPendingAppearing();
        if (sameTile || process.env.BRPC_TELEPORT_IMMEDIATE_APPEARING === '1') {
          this.game.appearing();
          this.log(`teleport: tile ${l2Tile(t.x, t.y)} (mesmo tile), Appearing enviado na hora`);
        } else {
          this._holdAppearing(this.game);
          this.log(`teleport: tile ${l2Tile(from.x, from.y)} -> ${l2Tile(t.x, t.y)}, Appearing aguardando sceneReady (max ${SCENE_READY_TIMEOUT_MS / 1000} s)`);
        }
      }
      this.send({ op: 'teleport', id: t.id, x: t.x, y: t.y, z: t.z });
    });

    game.on('validate', (v) => {
      if (v.id === this.selfId) this._notePos(v.x, v.y, v.z, v.heading);
      this.send({ op: 'validate', id: v.id, x: v.x, y: v.y, z: v.z, heading: v.heading });
    });

    game.on('delete', (id) => {
      this.knownObjects.delete(id);
      this.telemetry.removed(id);
      this.playersByName.delete(id);
      this.atkById.delete(id);
      this.playerStores.delete(id);
      this.storeTitles.delete(id);
      this.send({ op: 'remove', id });
    });

    game.on('say', (s) => {
      if (Date.now() < (this._useTrace || 0)) this.log(`item: resposta chat [${s.channel}] ${s.text}`);
      const msg = { op: 'chat', from: s.name, channel: s.channel, text: s.text, objectId: s.objectId };
      // TELL (2): the packet's name is the other party. The sender's own echo
      // arrives as "->targetName" (chathandlers/ChatTell.java); strip it.
      if (s.channel === 2) msg.target = s.name.startsWith('->') ? s.name.slice(2) : s.name;
      this.send(msg);
    });

    // Fala de NPC/monstro (NpcSay 0x02). SHOUT (1) segue como grito; o resto
    // (ALL, NPC_NORMAL…) vai como fala comum, igual ao chat do original.
    game.on('npcSay', (s) => {
      this.send({ op: 'chat', npc: true, npcId: s.npcId, objectId: s.objectId,
        channel: s.chatType === 1 ? 1 : 0, text: s.text });
    });

    // ---------------------------------------------------------- M3 combat

    // StatusType ids (enums/StatusType.java): LEVEL 1, EXP 2, CUR_HP 9,
    // MAX_HP 10, CUR_MP 11, MAX_MP 12, SP 13, CUR_CP 33, MAX_CP 34.
    game.on('statusUpdate', ({ id, attrs }) => {
      if (id === this.selfId) {
        if (!this.self) {
          this.self = { hp: 0, maxHp: 0, mp: 0, maxMp: 0, cp: 0, maxCp: 0, level: 0, exp: 0, sp: 0 };
        }
        let touched = false;
        const load = {};
        for (const a of attrs) {
          switch (a.type) {
            case 14: load.curLoad = a.value; break;
            case 15: load.maxLoad = a.value; break;
            case 1: this.self.level = a.value; touched = true; break;
            case 2: this.self.exp = a.value; touched = true; break;
            case 9: this.self.hp = a.value; touched = true; break;
            case 10: this.self.maxHp = a.value; touched = true; break;
            case 11: this.self.mp = a.value; touched = true; break;
            case 12: this.self.maxMp = a.value; touched = true; break;
            case 13: this.self.sp = a.value; touched = true; break;
            case 33: this.self.cp = a.value; touched = true; break;
            case 34: this.self.maxCp = a.value; touched = true; break;
          }
        }
        if (touched) this.send({ op: 'selfStatus', ...this.self });
        // The windows read the weight from charSheet: send the last one again
        // with the new value. running is left out (ChangeMoveType may be newer).
        if (this._charSheet && Object.keys(load).length) {
          this._charSheet = { ...this._charSheet, ...load };
          const { running, ...sheet } = this._charSheet;
          this.send(sheet);
        }
        return;
      }
      const cur = this.statusById.get(id) || { hp: 0, maxHp: 0, mp: 0, maxMp: 0 };
      let touched = false;
      for (const a of attrs) {
        // ATK_SPD: buffs on others arrive here, without a new CharInfo/NpcInfo.
        const atk = a.type === 18 && this.atkById.get(id);
        if (atk) atk.pAtkSpd = a.value;
        if (a.type === 9) { cur.hp = a.value; touched = true; }
        else if (a.type === 10) { cur.maxHp = a.value; touched = true; }
        else if (a.type === 11) { cur.mp = a.value; touched = true; }
        else if (a.type === 12) { cur.maxMp = a.value; touched = true; }
      }
      this.statusById.set(id, cur);
      if (touched) this.send({ op: 'status', id, hp: cur.hp, maxHp: cur.maxHp, mp: cur.mp, maxMp: cur.maxMp });
    });

    game.on('attack', ({ attackerId, hits, x, y, z }) => {
      this._noteRef('attack', attackerId);
      const atk = this.atkById.get(attackerId);
      // Creature.getAttackType() = the wielded weapon's type, NONE unarmed
      // (a Player's fists are FIST items, so they take the default branch too).
      const atkType = atk && atk.kind !== 'summon' ? weaponType(atk.rhand) : 'NONE';
      const delays = atk ? hitDelays(atk, atkType, hits.length) : null;
      for (let i = 0; i < hits.length; i++) {
        const h = hits[i];
        this.send({
          op: 'attack',
          id: attackerId,
          targetId: h.targetId,
          damage: h.damage,
          // Position inside the SAME Attack packet. server applies the hits of
          // one swing at different times (CreatureAttack.onHitTimer: a dual
          // wield lands hit 0, then hit 1 one _afterAttackDelay later), so the
          // client cannot reproduce the cadence from a flat stream of ops.
          hitIndex: i,
          hitCount: hits.length,
          // attacker position from the same Attack packet (retail OnAttack
          // AdjustPawnLocation(attacker, x, y, z) before the blow); raw Z
          x, y, z,
          // ms after this packet at which the server actually applies this
          // hit (CreatureAttack; see hitDelays). null when the attacker was
          // never described to us — the client then shows the hit at once,
          // which is the old behaviour.
          hitDelay: delays ? delays[i] : null,
          // the attacker's server WeaponType, which is what selected the branch
          attackType: atkType,
          // Attack.java: HITFLAG_SS 0x10, CRIT 0x20, SHLD 0x40, MISS 0x80.
          // The soulshot bit is how a shot becomes visible at all — there is
          // no separate packet for it, the flash and its sound ride the blow.
          soulshot: (h.flags & 0x10) !== 0,
          // Low nibble of the hit flags: soulshot grade (0 none/NG .. 5 S).
          ssGrade: h.flags & 0x0f,
          critical: (h.flags & 0x20) !== 0,
          shield: (h.flags & 0x40) !== 0,
          miss: (h.flags & 0x80) !== 0,
        });
      }
    });

    // Die(0x06) now carries the parsed respawn options (gameclient.js).
    // Retain the configured server's corpse field without fabricating a
    // visual effect or client-side skill eligibility. A SELF death adds
    // `canRespawn` (server always allows "to village" — the flag is its
    // toVillage dword) so the client can show the Respawn button.
    game.on('die', (d) => {
      if (this.closed || game.closed || this.game !== game) return;
      const corpse = Number.isInteger(d.sweepableRaw) && d.sweepableRaw >= -0x80000000 && d.sweepableRaw <= 0x7fffffff
        ? { sweepableRaw: d.sweepableRaw, sweepable: d.sweepableRaw !== 0 } : {};
      if (d.id === this.selfId) {
        this.dead = true;
        this.send({ op: 'die', id: d.id, ...corpse, canRespawn: d.toVillage,
          respawnOptions: { village: d.toVillage, clanHall: d.toClanHall,
            castle: d.toCastle, siegeFlag: d.toSiegeHQ } });
      } else {
        this.send({ op: 'die', id: d.id, ...corpse });
      }
    });
    // Revive(0x07): clears the dead state for self (respawn accepted,
    // skill res, GM res). The respawn teleport itself arrives as the
    // regular move op (TeleportToLocation handler above).
    game.on('revive', (id) => {
      if (this.closed || game.closed || this.game !== game) return;
      if (id === this.selfId) this.dead = false;
      this.send({ op: 'revive', id });
    });
    game.on('myTarget', (t) => {
      this.currentTarget = t.id;
      if (t.id !== this.selfId && !this.knownObjects.has(t.id)) this._onUnknownTarget(game, t.id);
      // color = MyTargetSelected color: viewer level - target level for
      // attackable targets (the retail con-color basis), 0 otherwise.
      this.send({ op: 'target_ok', id: t.id, color: t.color });
      const pending = this._pendingTarget;
      if (pending && pending.game === game && pending.targetId === t.id) this._firePendingTarget(pending);
    });

    // StartRotating(0x62) / FinishRotating(0x63): another creature turning
    // (Bluff, AI facing). heading/speed are raw L2 units (0..65535).
    game.on('startRotating', (r) => {
      if (!this.closed && this.entered && this.game === game)
        this.send({ op: 'startRotating', id: r.id, heading: r.heading, side: r.side, speed: r.speed });
    });
    game.on('finishRotating', (r) => {
      if (!this.closed && this.entered && this.game === game)
        this.send({ op: 'finishRotating', id: r.id, heading: r.heading, speed: r.speed });
    });
    // TargetSelected(0x29): someone else (id) selected targetId; x,y,z = id's position.
    game.on('targetSelected', (t) => {
      if (!this.closed && this.entered && this.game === game)
        this.send({ op: 'targetSelected', id: t.id, targetId: t.targetId, x: t.x, y: t.y, z: t.z });
    });

    game.on('systemMessage', (sm) => {
      if (Date.now() < (this._useTrace || 0)) this.log(`item: resposta SystemMessage ${sm.id} ${JSON.stringify(sm.params.map(p => p.value))}`);
      if (sm.id === SYSMSG_DUPLICATE_LOGIN) this.closeReason = 'duplicate';
      this.send({ op: 'sysMsg', id: sm.id,
        // Preserve the existing flat contract, including numeric skill IDs.
        // New consumers use typedParams instead of guessing types by message ID.
        params: sm.params.map(p => p.type === 4 ? p.value.id : p.value),
        typedParams: sm.params,
      });
    });

    // ------------------------------------------------------ M4: skills & items

    game.on('acquireSkillList', data => this.send({ op: 'acquireSkillList', ...data }));
    game.on('shortcutInit', ({ shortcuts, skipped }) => {
      if (this.closed || this.game !== game) return;
      if (skipped) this.log(`shortcutInit: ${skipped} linha(s) invalida(s) ignorada(s)`);
      if (this.entered) this.send({ op: 'shortcutInit', shortcuts });
      else {
        this.pendingShortcutInit = shortcuts;
        this.pendingShortcutChanges.clear(); // Full snapshot replaces earlier changes.
      }
    });
    for (const op of ['shortcutRegister', 'shortcutDelete']) game.on(op, data => {
      if (this.closed || this.game !== game) return;
      const event = { op, ...data }, row = data.shortcut || data;
      if (this.entered) this.send(event);
      else this.pendingShortcutChanges.set(row.page * 12 + row.slot, event);
    });
    game.on('acquireSkillInfo', data => this.send({ op: 'acquireSkillInfo', ...data }));
    game.on('acquireSkillDone', () => this.send({ op: 'acquireSkillDone' }));

    game.on('storageMaxCount', data => {
      if (this.closed || game.closed || this.game !== game) return;
      if (this.entered) this.send({ op: 'storageMaxCount', ...data });
      else this.pendingStorageMaxCount = data;
    });
    for (const op of ['recipeBook', 'recipeMakeInfo']) game.on(op, data => {
      if (this.closed || game.closed || this.game !== game || !this.entered) return;
      this.send({ op, ...data });
    });

    game.on('hennaInfo', data => {
      if (this.closed || this.game !== game) return;
      if (this.entered) this.send({ op: 'hennaInfo', ...data });
      else this.pendingHennaInfo = data; // full replacement, including zero symbols
    });
    for (const op of ['hennaEquipList', 'hennaItemInfo', 'hennaUnequipList', 'hennaUnequipInfo']) {
      game.on(op, data => {
        if (this.closed || this.game !== game) return;
        this.send({ op, ...data });
      });
    }

    game.on('skillList', (skills) => {
      // SkillList (0x58) carries per skill: passive flag, level, id, disabled
      // flag. The retail client keys its skill window off exactly these --
      // ESkillCategory{SKILL_Active, SKILL_Passive} and the `Lock` field --
      // so both are forwarded rather than dropped.
      const mapped = skills.map((s) => ({
        id: s.id, level: s.level, passive: !!s.passive, disabled: !!s.disabled,
      }));
      if (this.entered) this.send({ op: 'skillList', skills: mapped });
      else this.pendingSkillList = mapped;
    });

    game.on('skillUse', (s) => {
      this.send({
        op: 'skillCast',
        casterId: s.casterId,
        targetId: s.targetId,
        skillId: s.skillId,
        level: s.level,
        hitTime: s.hitTime,
        reuse: s.reuse, // reuse delay in MILLISECONDS (MagicSkillUse field)
        // MagicSkillUse positions (raw server Z, no shift): caster then target
        casterX: s.casterX, casterY: s.casterY, casterZ: s.casterZ,
        targetX: s.targetX, targetY: s.targetY, targetZ: s.targetZ,
      });
    });

    game.on('skillLaunch', (s) => {
      // Contract shape carries a single targetId; emit one op per target.
      for (const targetId of (s.targetIds.length ? s.targetIds : [0])) {
        this.send({ op: 'skillLaunch', casterId: s.casterId, targetId, skillId: s.skillId, level: s.level });
      }
    });

    // MagicSkillCanceled(0x49): the in-flight cast died. Until this landed the
    // browser had NO abort signal at all and was cancelling its casting bar on
    // any ActionFailed — which server also sends for a move click during a cast
    // (PlayableAI.onIntentionMoveTo), for a reuse denial, for a bad target...
    game.on('skillCancel', (c) => this.send({ op: 'skillCancel', casterId: c.casterId }));

    // SetupGauge(0x6d): the retail bar, with its own color and duration.
    // server s2c/SetupGauge.java: 0 BLUE cast, 1 RED, 2 CYAN; maxTime === time.
    game.on('gauge', (g) => {
      if (!this.closed && this.entered && this.game === game) {
        this.send({
          op: 'gauge',
          color: GAUGE_COLORS[g.color] || String(g.color),
          time: g.time,
          maxTime: g.maxTime,
        });
      }
    });

    game.on('itemList', (items) => {
      if (this.closed || this.game !== game) return;
      this.inventory.clear();
      for (const it of items) this.inventory.set(it.objectId, it.itemId);
      if (this.entered) this.send({ op: 'itemList', items });
      else this.pendingItemList = items;
    });

    // ItemState ordinals (enums/items/ItemState.java): 0 UNCHANGED,
    // 1 ADDED, 2 MODIFIED, 3 REMOVED.
    game.on('invUpdate', (updated) => {
      if (Date.now() < (this._useTrace || 0)) this.log(`item: resposta InventoryUpdate ${JSON.stringify((updated || []).map(u => [u.itemId, u.count, u.change]))}`);
      if (this.closed || this.game !== game) return;
      for (const it of updated) {
        if (it.change === 3) this.inventory.delete(it.objectId);
        else this.inventory.set(it.objectId, it.itemId);
      }
      const CHANGE = ['unchanged', 'add', 'modify', 'remove'];
      this.send({
        op: 'invUpdate',
        updated: updated.map((it) => ({
          change: CHANGE[it.change] || String(it.change),
          objectId: it.objectId,
          itemId: it.itemId,
          count: it.count,
          // Item.TYPE2_* (3 == QUEST): the inventory's quest tab has no other
          // source — the client's etcitemgrp does not carry quest-ness.
          type2: it.type2,
          slot: it.slot,
          equipped: it.equipped,
          enchant: it.enchant,
          augmented: it.augmented,
          augmentation: it.augmentation,
          timeLeft: it.timeLeft, // seconds; absent unless the item is temporary
        })),
      });
    });

    // Merchant shops: BuyList (store it for RequestBuyItem) and SellList.
    game.on('buyList', (b) => {
      if (this.closed || this.game !== game || !this.entered) return;
      this.lastBuyListId = b.listId;
      this.send({ op: 'buyList', listId: b.listId, money: b.money, items: b.items });
    });
    game.on('sellList', (s) => {
      if (this.closed || this.game !== game || !this.entered) return;
      this.send({ op: 'sellList', money: s.money, items: s.items });
    });

    // MultiSellList (0xd0): pages already merged by the game client; the
    // contract op is the full list (entryId = 1-based index into the
    // server-side prepared list — use it verbatim in multisellChoose).
    game.on('multiSellList', (m) => {
      this.send({
        op: 'multisellList',
        listId: m.listId,
        items: m.items.map((e) => ({ entryId: e.entryId, products: e.products, ingredients: e.ingredients })),
      });
    });

    // Warehouse lists (0x41/0x42): whDeposit = own inventory items eligible
    // for deposit into the ACTIVE warehouse (set by the DepositP bypass);
    // whWithdraw = the active warehouse's contents. Both carry current adena
    // and whType (1 private, 2 clan, 3 castle, 4 freight).
    game.on('whDepositList', (w) => {
      this.send({ op: 'whDeposit', whType: w.whType, adena: w.adena, items: w.items });
    });
    game.on('whWithdrawList', (w) => {
      this.send({ op: 'whWithdraw', whType: w.whType, adena: w.adena, items: w.items });
    });

    game.on('drop', (d) => {
      this.send({ op: 'addDrop', id: d.id, itemId: d.itemId, count: d.count, x: d.x, y: d.y, z: d.z,
        dropperId: d.dropperId ?? null, thrown: !!d.thrown });
    });
    // Boats (0x59/5A/5B/5C/5D/71/72/73/BA) -> one op per kind.
    game.on('vehicle', (v) => {
      const { kind, ...rest } = v;
      const op = { info: 'vehicleInfo', departure: 'vehicleDeparture', check: 'vehicleCheck',
        getOn: 'vehicleGetOn', getOff: 'vehicleGetOff', move: 'vehicleMove', stop: 'vehicleStop',
        validate: 'vehicleValidate', start: 'vehicleStart' }[kind];
      if (op) this.send({ op, ...rest });
    });
    // Doors (0x4C/0x4D), StaticObject (0x99), RelationChanged (0xCE).
    game.on('door', (d) => {
      const { kind, ...rest } = d;
      this.send({ op: kind === 'info' ? 'doorInfo' : 'doorStatus', ...rest });
    });
    game.on('staticObject', (s) => this.send({ op: 'staticObject', staticId: s.staticId, objId: s.objId }));
    // ExSetCompassZoneCode: o cliente libera os serviços de cidade só em zona de paz (12)
    game.on('zone', (z) => {
      this.zoneCode = z.code;
      if (this.entered) this.send({ op: 'zone', code: z.code, peace: z.code === 12 });
    });

    game.on('relation', (r) => this.send({ op: 'relationChanged', id: r.id, relation: r.relation,
      autoAttackable: r.autoAttackable, karma: r.karma, pvpFlag: r.pvpFlag }));

    // GetItem (0x0d): the pickup gesture; the item's DeleteObject follows.
    game.on('getItem', (g) => {
      this.send({ op: 'getItem', id: g.id, itemObjId: g.itemObjId, x: g.x, y: g.y, z: g.z });
    });

    // QuestList (0x80): after enterWorld (queued) and on every re-send.
    // progress = raw QuestState flags dword (bit31 = started, low bits =
    // cond mask per QuestState.calculateFlags) — passed through uninterpreted.
    game.on('questList', (quests) => {
      const mapped = quests.map((q) => ({ id: q.id, name: questName(q.id), progress: q.flags }));
      if (this.entered) this.send({ op: 'questList', quests: mapped });
      else this.pendingQuestList = mapped;
    });

    // A sound is transient, not a state snapshot. The original handler needs
    // the current viewport/pawn. Do not replay pre-entry feedback later, or
    // forward an event from a replaced/closed game session.
    game.on('playSound', data => {
      if (this.closed || this.game !== game || !this.entered) return;
      this.send({ op: 'playSound', ...data });
    });

    // ------------------------------------------------------------ M9 party
    game.on('partyAsk', (a) => this.send({ op: 'partyAsk', from: a.from, loot: a.lootRule }));

    game.on('partyAll', (p) => {
      // PartySmallWindowAll excludes the receiver: rebuild with self.
      this.party.leaderId = p.leaderId;
      this.party.lootRule = p.lootRule;
      this.party.members = new Map(p.members.map((m) => [m.id, m]));
      this._sendPartySnapshot();
    });

    game.on('partyAdd', (p) => {
      this.party.leaderId = p.leaderId;
      this.party.lootRule = p.lootRule;
      this.party.members.set(p.member.id, p.member);
      this._sendPartySnapshot();
    });

    game.on('partyDelete', (d) => {
      this.party.members.delete(d.id);
      this._sendPartySnapshot();
    });

    game.on('partyDeleteAll', () => {
      this.party = { leaderId: 0, lootRule: 0, members: new Map() };
      this._sendPartySnapshot();
    });

    game.on('partyUpdate', (u) => {
      const m = this.party.members.get(u.id);
      if (m) Object.assign(m, u);
      this.send({
        op: 'partyMemberStatus',
        id: u.id, hp: u.hp, maxHp: u.maxHp, mp: u.mp, maxMp: u.maxMp,
      });
    });

    // ------------------------------------------------------------- M14 clan
    // AskJoinPledge(0x32) carries the requestor objectId; resolve to a name
    // via the visible-players map (same pattern as tradeAsk).
    game.on('clanAsk', (a) => {
      this.send({ op: 'clanAsk', from: this.playersByName.get(a.fromId) || String(a.fromId), clanName: a.clanName });
    });

    // JoinPledge(0x33, to the new member on accept): decoded, log-only —
    // the PledgeShowMemberListAll that follows carries everything.
    game.on('clanJoined', (clanId) => this.log(`clan: JoinPledge ${clanId}`));

    // PledgeShowMemberListAll(0x53): full clan info (header) + member list.
    // Sub-pledge lists (pledgeType != 0: academy/royal/knight) go as clanUnit.
    game.on('clanAll', (p) => {
      if (p.pledgeType !== 0) return game.areas?.emit({ op: 'clanUnit', id: p.pledgeType, name: p.name,
        leader: p.leaderName, members: p.members.map(pledgeMemberView) });
      this.clan = {
        id: p.clanId, name: p.name, leaderName: p.leaderName, level: p.level,
        reputation: p.reputation, crestId: p.crestId, allyId: p.allyId, allyName: p.allyName,
      };
      this.clanMembers = new Map(p.members.map((m) => [m.name, pledgeMemberView(m)]));
      this._sendClanInfo();
      this._sendClanMembers();
    });

    // PledgeShowMemberListAdd(0x55): a member joined (existing members' view).
    game.on('clanMemberAdd', (m) => {
      if (m.pledgeType) return game.areas?.emit({ op: 'clanUnitMember', unit: m.pledgeType, member: pledgeMemberView(m) });
      this.clanMembers.set(m.name, pledgeMemberView(m));
      this._sendClanMembers();
    });

    // PledgeShowMemberListUpdate(0x54): member login/logout/level refresh
    // (also broadcast when a clanmate logs in — EnterWorld.java:122).
    game.on('clanMemberUpdate', (m) => {
      if (m.pledgeType) return game.areas?.emit({ op: 'clanUnitMember', unit: m.pledgeType, member: pledgeMemberView(m) });
      const cur = this.clanMembers.get(m.name);
      if (!cur) return; // login-time self update; the All packet follows
      Object.assign(cur, pledgeMemberView(m));
      this._sendClanMembers();
    });

    // PledgeShowMemberListDelete(0x56): name-based (a member left/was ousted).
    game.on('clanMemberDelete', (name) => {
      if (this.clanMembers.delete(name)) this._sendClanMembers();
      else game.areas?.emit({ op: 'clanUnitMemberDelete', name });
    });

    // PledgeShowMemberListDeleteAll(0x82): YOU left / were ousted / the clan
    // was dissolved. Clears the clan state: clanInfo{id:0} + empty members.
    game.on('clanDeleteAll', () => {
      this.clan = null;
      this.clanMembers = new Map();
      this._sendClanInfo();
      this._sendClanMembers();
    });

    // PledgeShowInfoUpdate(0x88): crest/level/ally changes, broadcast to all
    // members. Carries NO clan name / leader name — merge into local state.
    game.on('clanInfoUpdate', (u) => {
      if (!this.clan || this.clan.id !== u.clanId) return;
      Object.assign(this.clan, { crestId: u.crestId, level: u.level, reputation: u.reputation,
        allyId: u.allyId, allyName: u.allyName });
      this._sendClanInfo();
    });

    // PledgeInfo(0x83, answer to RequestPledgeInfo — not sent proactively):
    // merge name/allyName when it matches our clan.
    game.on('clanPledgeInfo', (p) => {
      if (!this.clan || this.clan.id !== p.id) return;
      this.clan.name = p.name;
      this.clan.allyName = p.allyName;
      this._sendClanInfo();
    });

    // PledgeStatusChanged(0xcd, rides RequestPledgeInfo answers): decoded,
    // log-only — not a contract op.
    game.on('clanStatusChanged', (s) => this.log(`clan: statusChanged clan=${s.clanId} crest=${s.crestId}`));

    // PledgeCrest(0x6c): raw DDS bytes (CrestCache stores .dds files, pledge
    // crest max 256 bytes per RequestSetPledgeCrest). data = base64 or null
    // (crestId without data). OPTIONAL contract op — the web client may not
    // decode DDS.
    game.on('clanCrest', (c) => {
      this.send({ op: 'clanCrest', id: c.id, data: c.data ? c.data.toString('base64') : null });
    });

    // ------------------------------------------------- M10: buffs & reuse
    // AbnormalStatusUpdate is a FULL SNAPSHOT of self effects each time
    // (built fresh with all current buffs+debuffs on every add/remove).
    // duration is in SECONDS from the packet; -1 = toggle/infinite.
    game.on('abnormal', (effects) => this.send({ op: 'buffs', effects }));

    // SkillCoolTime: reuse + remaining in SECONDS (packet divides by 1000).
    game.on('coolTime', (skills) => this.send({ op: 'skillCoolTime', skills }));

    // ------------------------------------------------------------ M12 trade
    // SendTradeRequest(0x5e) carries the requestor objectId; resolve to name
    // via the visible-players map (server guarantees the requestor is known).
    game.on('tradeAsk', (a) => {
      this.send({ op: 'tradeAsk', from: this.playersByName.get(a.fromId) || String(a.fromId) });
    });

    // TradeStart(0x1e): session open. items = own tradable inventory
    // snapshot (the packet's payload), forwarded uninterpreted.
    game.on('tradeStart', (t) => {
      this.send({
        op: 'tradeStart',
        partnerId: t.partnerId,
        partner: this.playersByName.get(t.partnerId) || null,
        items: t.items,
      });
    });

    // TradeOwnAdd(0x20)/TradeOtherAdd(0x21): per-add packets (H count is
    // always 1 in this rev); forwarded as one-item lists.
    game.on('tradeOwnAdd', (items) => this.send({ op: 'tradeOwn', items }));
    game.on('tradeOtherAdd', (items) => this.send({ op: 'tradeOther', items }));

    // SendTradeDone(0x22): 1 = exchange done, 0 = cancelled/failed.
    game.on('tradeEnd', (e) => this.send({ op: 'tradeEnd', reason: e.success ? 'done' : 'cancel' }));

    // Two-phase confirm markers (TradePressOwnOk 0x75 / TradePressOtherOk
    // 0x7c, both empty): only the partner's reaches the browser.
    game.on('tradePressOwnOk', () => this.log('trade: own confirm registered (waiting for partner)'));
    game.on('tradePressOtherOk', () => this.send({ op: 'tradeOtherConfirmed' }));

    // ------------------------------------------------- M13: private stores
    // PrivateStoreManageListSell(0x9a): own sell-store manage view. items =
    // current store contents (price + storePrice=referencePrice); sellables
    // (additive) = what can be listed.
    game.on('storeManageSell', (s) => {
      this.send({
        op: 'storeMsgSell',
        packageSale: s.packageSale,
        adena: s.adena,
        items: s.items,
        sellables: s.sellables,
      });
    });

    // PrivateStoreManageListBuy(0xb7): own buy-store manage view. items =
    // current store contents; buyables (additive) = owned reference items.
    game.on('storeManageBuy', (s) => {
      this.send({
        op: 'storeMsgBuy',
        adena: s.adena,
        items: s.items,
        buyables: s.buyables,
      });
    });

    // PrivateStoreMsgSell(0x9c)/MsgBuy(0xb9): title broadcast (store open)
    // or echo (storeTitle). Not a contract op by itself — cached and folded
    // into playerStore.title.
    game.on('storeTitle', (t) => {
      this.storeTitles.set(t.id, t.title || '');
    });

    // PrivateStoreListSell(0x9b)/ListBuy(0xb8): what an observer sees when
    // clicking a store (Player.onInteract). Cached per storeId so storeBuy /
    // storeSell can resolve prices and itemIds; title folded in from the
    // PrivateStoreMsg* broadcast seen at store open.
    game.on('storeListSell', (s) => {
      this.playerStores.set(s.storeId, { type: 'sell', items: s.items });
      this.send({
        op: 'playerStore',
        id: s.storeId,
        type: 'sell',
        title: this.storeTitles.get(s.storeId) || '',
        packageSale: s.packageSale,
        adena: s.adena,
        items: s.items,
      });
    });

    game.on('storeListBuy', (s) => {
      this.playerStores.set(s.storeId, { type: 'buy', items: s.items });
      this.send({
        op: 'playerStore',
        id: s.storeId,
        type: 'buy',
        title: this.storeTitles.get(s.storeId) || '',
        adena: s.adena,
        items: s.items,
      });
    });

    // NpcHtmlMessage (0x0f) — villager dialogs, .menu, teleporters, shops.
    game.on('html', (h) => {
      this.send({ op: 'npcHtml', html: h.html });
      this.log(`npcHtml (html window, ${h.html.length} chars, objectId ${h.objectId}) >>>${h.html.replace(/\s+/g, ' ')}<<<`);
    });

    // ------------------------------------------------------ M17: tutorial
    // TutorialShowHtml belongs to the original TutorialViewerWnd, separate
    // from NPC dialogs. Preserve the server's HTML and its `link` actions.
    game.on('tutorialHtml', (html) => {
      this.send({ op: 'tutorialHtml', html });
      this.log(`tutorialHtml (${html.length} chars)`);
    });

    // TutorialCloseHtml (0xa3) — close the dialog window (new small op:
    // npcHtml has no close semantics).
    game.on('tutorialCloseHtml', () => this.send({ op: 'tutorialHtmlClose' }));

    // TutorialShowQuestionMark (0xa1) — blink the tutorial "?" icon (new
    // small op: no existing op carries it).
    game.on('tutorialQuestionMark', (markId) => this.send({ op: 'tutorialQuestionMark', markId }));
    // Original FE/1A marker is client UI state; clicking it sends no bypass.
    game.on('questMark', (msg) => {
      if (this.closed || this.game !== game || !this.entered) return;
      this.send({ op: 'questMark', questId: msg.questId });
    });

    // TutorialEnableClientEvent (0xa2) — server arms reporting of a client
    // UI event (answered with the tutorialEvent op -> 0x7e).
    game.on('tutorialEvent', (eventId) => this.send({ op: 'tutorialEvent', eventId }));

    // ActionFailed (0x25) — talk/action rejected.
    game.on('actionFailed', () => {
      if (Date.now() < (this._useTrace || 0)) this.log('item: resposta ActionFailed');
      if (Date.now() - (this._lastActionAt || 0) < 1500) { this.log('action: server ActionFailed'); this._lastActionAt = 0; }
      this.send({ op: 'actionFailed' });
    });

    // ------------------------------------------------------- approach/stance
    //
    // GHOST NPCs. Measured live with GW_TRACE=1
    // (gateway/test/repro-ghost-pair.js): an AttackRequest against a mob that
    // is outside physical attack range is answered by server with exactly ONE
    // packet — MoveToPawn(0x60) — and nothing else. PlayerAI.thinkAttack:
    //
    //   if (_actor.getMove().maybeMoveToPawn(target, physicalAttackRange, shift))
    //       { if (shift) { doIdleIntention(); clientActionFailed(); } return; }
    //
    // With shift = 0 (which is what gameclient.attackRequest sends, correctly)
    // there is no ActionFailed and no SystemMessage on that branch. The
    // gateway used to drop 0x60, so the browser saw NOTHING AT ALL: no swing,
    // no refusal, no character walking to the mob. That is the whole "the mob
    // answers target_ok and then swallows every attack" report — the mob is
    // real and healthy, it is simply out of reach, and the server's "your
    // character is running to it" order was being thrown away.
    //
    // Paired measurement, same objectIds, one session: out of range 5/5 swings
    // answered by MoveToPawn and 0 Attack packets; walked into melee range,
    // 0 MoveToPawn and every swing answered. See the repro for the numbers.
    game.on('moveToPawn', (m) => {
      // For ourselves this is also the server's own statement of where we are
      // at the moment the approach starts — the same reason the move/validate
      // handlers call _notePos. Without it our outgoing packets keep claiming
      // the pre-approach origin.
      if (m.id === this.selfId) this._notePos(m.x, m.y, m.z);
      this._noteRef('moveToPawn', m.id);
      this.send({
        op: 'moveToPawn',
        id: m.id,
        targetId: m.targetId,
        // MoveToPawn carries the MOVER's position, not a destination: the
        // retail client walks toward the pawn and stops `distance` short.
        distance: m.distance,
        x: m.x, y: m.y, z: m.z,
      });
    });

    // TargetUnselected (0x2a): the server dropped this creature's target.
    // Also silent until now — the browser kept drawing a target the server no
    // longer holds, and the next AttackRequest against it then only RE-TARGETS
    // (Creature.onAction takes the `player.getTarget() != this` branch), which
    // is a second, independent way to swallow a swing.
    game.on('targetUnselected', (t) => {
      if (t.id === this.selfId) this.currentTarget = 0;
      this.send({ op: 'target_lost', id: t.id, x: t.x, y: t.y, z: t.z });
    });

    // AutoAttackStart(0x2b) / AutoAttackStop(0x2c): the in-combat stance
    // broadcast. `id` is the creature entering/leaving auto-attack.
    game.on('autoAttack', (a) => this.send({ op: 'autoAttack', id: a.id, on: a.on }));

    // StopMove (0x47): preserve all wire fields. The original client handler
    // ignores heading and conditionally corrects position; receiving these
    // values alone does not establish the browser's rendered pose/location.
    game.on('stopMove', (s) => {
      if (this.closed || game.closed || this.game !== game) return;
      if (s.id === this.selfId) this._notePos(s.x, s.y, s.z, s.heading);
      this._noteRef('stopMove', s.id);
      this.send({ op: 'stopMove', id: s.id, x: s.x, y: s.y, z: s.z, heading: s.heading });
    });

    // Action broadcasts (additive): social emotes, sit/stand, walk/run.
    game.on('socialAction', (s) => this.send({ op: 'socialAction', id: s.id, actionId: s.actionId }));
    // Original remote placement consumes these coordinates before duplicate
    // wait-state suppression. The browser's native correction is still open;
    // retain wire inputs without substituting a guessed local-player snap.
    game.on('changeWait', (c) => this.send({ op: 'changeWait', id: c.id, waitType: c.waitType,
      x: c.x, y: c.y, z: c.z }));
    game.on('changeMove', (c) => {
      if (this.closed || game.closed || this.game !== game) return;
      this.send({ op: 'changeMove', id: c.id, running: c.running, environmentRaw: c.environmentRaw });
    });

    // ------------------------------------------------------------- Canonical original Packets
    game.on('screenMessage', (msg) => this.send({ op: 'screenMessage', ...msg }));
    game.on('redSky', (d) => this.send({ op: 'redSky', duration: d.duration }));
    game.on('clientSetTime', (d) => this.send({ op: 'clientSetTime', minutes: d.minutes, ratio: d.ratio }));
    game.on('ssqSky', (d) => this.send({ op: 'ssqSky', value: d.value }));
    game.on('duelAsk', (d) => this.send({ op: 'duelAsk', ...d }));
    game.on('duelReady', (d) => this.send({ op: 'duelReady', ...d }));
    game.on('duelStart', (d) => this.send({ op: 'duelStart', ...d }));
    game.on('duelEnd', (d) => this.send({ op: 'duelEnd', ...d }));
    game.on('duelUpdateUserInfo', (d) => this.send({ op: 'duelUpdateUserInfo', ...d }));
  }

  _sendPartySnapshot() {
    // Full snapshot: self first (from local state), then packet members,
    // leader flag per leaderId. Emitted on every composition change
    // (All/Add/Delete/DeleteAll); status flows via partyMemberStatus.
    const members = [];
    if (this.selfInfo && (this.party.members.size > 0 || this.party.leaderId === this.selfId)) {
      members.push({
        id: this.selfId,
        name: this.selfInfo.name,
        classId: this.selfInfo.classId,
        level: this.selfInfo.level,
        hp: this.self ? this.self.hp : 0,
        maxHp: this.self ? this.self.maxHp : 0,
        mp: this.self ? this.self.mp : 0,
        maxMp: this.self ? this.self.maxMp : 0,
        leader: this.party.leaderId === this.selfId,
      });
    }
    for (const m of this.party.members.values()) {
      members.push({
        id: m.id,
        name: m.name,
        classId: m.classId,
        level: m.level,
        hp: m.hp,
        maxHp: m.maxHp,
        mp: m.mp,
        maxMp: m.maxMp,
        leader: m.id === this.party.leaderId,
      });
    }
    this.send({ op: 'party', members });
  }

  // M14: clanInfo + clanMembers emitters. Before enterWorld they queue the
  // latest state (EnterWorld sends the clan packets before UserInfo — same
  // queue+flush pattern as skillList/itemList/questList).
  _sendClanInfo() {
    const c = this.clan;
    const info = c
      ? {
          op: 'clanInfo', id: c.id, name: c.name, leaderName: c.leaderName, level: c.level,
          reputation: c.reputation,
          ...(c.crestId ? { crestId: c.crestId } : {}),
          ...(c.allyId ? { allyId: c.allyId, allyName: c.allyName } : {}),
        }
      : { op: 'clanInfo', id: 0 }; // no clan (initial state or after leaving)
    if (!this.entered) { this.pendingClanInfo = info; return; }
    this.send(info);
  }

  _sendClanMembers() {
    const members = [...this.clanMembers.values()];
    if (!this.entered) { this.pendingClanMembers = members; return; }
    this.send({ op: 'clanMembers', members });
  }

  _wsOnPong() {
    if (this.wsPongTimeout) {
      clearTimeout(this.wsPongTimeout);
      this.wsPongTimeout = null;
    }
  }

  _heartbeatTick() {
    if (this.closed) {
      clearInterval(this.wsPingTimer);
      return;
    }
    if (this.ws.readyState !== 1) {
      this.log('WebSocket not open (readyState=' + this.ws.readyState + ') — shutting down');
      this._shutdown();
      return;
    }
    this.wsPongTimeout = setTimeout(() => {
      this.log('WebSocket ping timeout — shutting down');
      this._shutdown();
    }, this.WS_PONG_TIMEOUT_MS);
    if (typeof this.ws.ping === 'function') {
      this.ws.ping();
    }
  }

  // A tab that entered the world gets a resume token (F5 without a new login).
  _issueResumeToken() {
    if (!this.loginCreds || !this.loginCreds.password) return;
    if (this.resumeToken) this.resumeSessions.revoke(this.resumeToken);
    this.resumeToken = this.resumeSessions.issue(this.loginCreds, this.enterSlot);
    this.send({ op: 'session', token: this.resumeToken, slot: this.enterSlot });
  }

  // Create-in-flight bookkeeping: pendingCreate blocks a second create and
  // the timer reports 'timeout' when server drops the request silently.
  _beginCreate(name) {
    this._endCreate();
    this.pendingCreate = name;
    this.pendingCreateTimer = setTimeout(() => {
      this.pendingCreateTimer = null;
      if (!this.pendingCreate) return;
      this.pendingCreate = null;
      this.send({ op: 'charCreateFail', reason: 'timeout' });
    }, this.createTimeoutMs);
    this.pendingCreateTimer.unref?.();
  }

  _endCreate() {
    this.pendingCreate = null;
    if (this.pendingCreateTimer) clearTimeout(this.pendingCreateTimer);
    this.pendingCreateTimer = null;
  }

  _shutdown() {
    if (this.closed) return;
    this.closed = true;
    this._endCreate();
    // The token outlives the tab for the SafeDisconnect window, except when
    // another login took the account: that tab must not take it back by itself.
    if (this.resumeToken) {
      if (this.closeReason === 'duplicate' || this.closeReason === 'logout') this.resumeSessions.revoke(this.resumeToken);
      else this.resumeSessions.detach(this.resumeToken);
    }
    if (typeof clearInterval !== 'undefined') { clearInterval(this.wsPingTimer); clearInterval(this.appBeatTimer); clearInterval(this.telemetryTimer); }
    this._cancelPendingTarget();
    if (typeof clearTimeout !== 'undefined') clearTimeout(this.wsPongTimeout);
    this._clearPendingAppearing();
    this.loginPending = false; // não bloquear próximo login após fechamento do WS
    this.pendingHennaInfo = null;
    this.pendingStorageMaxCount = null;
    if (this.game) {
      this.game.close();
      this.game = null;
    }
    try { this.ws.close(); } catch (_) { /* ignore */ }
  }
}

// M14: contract view of a decoded pledge member. id = the online objectId
// (0 when offline — the pledge packets never carry an offline member's id).
function pledgeMemberView(m) {
  return { id: m.onlineId, name: m.name, level: m.level, classId: m.classId, online: m.online };
}

// createChar field validation, mirroring server RequestCharacterCreate checks
// PLUS the sex clamp the server lacks. Returns the invalid_<field> reason or
// null when the request is safe to forward. race is not checked here — it is
// derived from classId by the caller.
function validateCreateChar(msg) {
  if (typeof msg.name !== 'string' || !CHAR_NAME_RE.test(msg.name)) return 'invalid_name';
  if (!Number.isInteger(msg.sex) || msg.sex < 0 || msg.sex > 1) return 'invalid_sex';
  if (!Number.isInteger(msg.classId) || !(msg.classId in BASE_CLASS_RACE)) return 'invalid_classId';
  const maxHair = msg.sex === 0 ? 4 : 6; // server: male 0..4, female 0..6
  const hairStyle = msg.hairStyle | 0;
  if (!Number.isInteger(hairStyle) || hairStyle < 0 || hairStyle > maxHair) return 'invalid_hairStyle';
  const hairColor = msg.hairColor | 0;
  if (!Number.isInteger(hairColor) || hairColor < 0 || hairColor > 3) return 'invalid_hairColor';
  const face = msg.face | 0;
  if (!Number.isInteger(face) || face < 0 || face > 2) return 'invalid_face';
  return null;
}

module.exports = { Bridge, deriveCredentials, validateCreateChar, CREATE_FAIL_REASONS };
