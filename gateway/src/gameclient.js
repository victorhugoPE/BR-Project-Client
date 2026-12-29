// Game server session (server, port 7777).
//   C->S SendProtocolVersion(0x00)  version 746, plaintext
//   S->C VersionCheck(0x00)         0x01 + key[8], plaintext; enables GameCrypt
//   C->S AuthLogin(0x08)            S account, D playOk2, D playOk1, D loginOk1, D loginOk2
//   S->C CharSelectInfo(0x13)
//   C->S RequestCharacterCreate(0x0b)  (optional, when account has no char)
//   S->C CharCreateOk(0x19) + CharSelectInfo(0x13)
//   C->S RequestGameStart(0x0d)     slot
//   S->C CharSelected(0x15)
//   C->S EnterWorld(0x03)
//   S->C ... UserInfo(0x04), NpcInfo(0x16), CharInfo(0x03), ...
// In game:
//   C->S MoveBackwardToLocation(0x01), Say2(0x38), ValidatePosition(0x48),
//        TradeRequest(0x15), AddTradeItem(0x16), TradeDone(0x17),
//        AnswerTradeRequest(0x44), RequestTutorialLinkHtml(0x7b),
//        RequestTutorialQuestionMark(0x7d), RequestTutorialClientEvent(0x7e)
'use strict';

const net = require('net');
const { EventEmitter } = require('events');
const { PacketWriter, PacketReader, PacketFramer, frame } = require('./l2io.js');
const { MARKET_EX_ID, readMarketData } = require('./market.js');
const { GameCrypt } = require('./crypt.js');
const { gatedConnect } = require('./governor.js');
const { readAcquireSkillList, readAcquireSkillInfo, validSkillTrainingRequest } = require('./skilltraining.js');
const { readHennaInfo, readHennaList, readHennaItemInfo,
  validHennaWord, validHennaSymbolId } = require('./henna.js');
const { readRecipeBook, readRecipeMakeInfo, readStorageMaxCount,
  validRecipeId, validRecipeBookType } = require('./recipes.js');
const { buildPacket, hasRequest } = require('./request-registry.js');

const PROTOCOL_VERSION = 746;
// MTU reported in the NetPing reply; server clamps it to 1433..6144.
const NET_PING_MTU = 1460;
const MAX_PAYLOAD = 0xffff - 2; // the length header is an H and counts itself

class GameSession extends EventEmitter {
  constructor() {
    super();
    this.crypt = new GameCrypt();
    this.state = 'INIT';
    this.closed = false;
    this.pos = { x: 0, y: 0, z: 0, heading: 0 }; // last known own position
    this.packetLog = new Map(); // opcode -> count, for debugging unknown packets
    this.net = { lastIn: 0, gaps500: 0, gapMax: 0, inPkts: 0, outPkts: 0 }; // ?perf=1 netStats counters
    this.areas = null; // packet families of ./areas (set by the Bridge)
    this.wsBridge = null; // referência ao Bridge para verificar se o WebSocket ainda está vivo
  }

  /** Counters since the previous call (browser op 'netStats'); resets them. */
  takeNetStats() {
    const { gaps500, gapMax, inPkts, outPkts } = this.net;
    this.net.gaps500 = this.net.gapMax = this.net.inPkts = this.net.outPkts = 0;
    return { gaps500, gapMax: Math.round(gapMax), inPkts, outPkts };
  }

  /** Liga este GameSession ao Bridge para verificar o estado do WebSocket antes de enviar */
  _setBridge(bridge) { this.wsBridge = bridge; }

  connect(host, port, account, sessionKey) {
    if (this.closed) return;
    this.account = account;
    this.sessionKey = sessionKey;
    this.framer = new PacketFramer((body) => this._onPacket(body), error => {
      this.close();
      this.emit('error', error);
    });
    gatedConnect(() => new Promise((resolve, reject) => {
      // The governor may still be pacing this connection when close() runs.
      if (this.closed) { resolve(); return; }
      this.sock = net.connect(port, host);
      // Nagle off: small requests (move, attack, skill) leave at once instead
      // of waiting for the previous segment's ACK (100-300 ms stalls over WAN
      // with Windows delayed ACK). The server already sets TCP_NODELAY.
      this.sock.setNoDelay?.(true);
      this.sock.on('data', (d) => this.framer.push(d));
      this.sock.on('error', (e) => this.emit('error', e));
      this.sock.on('close', () => {
        this.closed = true;
        this.emit('close');
        // A close before TCP connect must release the governor's lock too.
        resolve();
      });
      this.sock.on('connect', () => {
        // SendProtocolVersion (plaintext)
        this._send(new PacketWriter().writeC(0x00).writeD(PROTOCOL_VERSION).build());
        this.state = 'CONNECTED';
        this.emit('debug', 'socket connected, SendProtocolVersion sent');
        resolve();
      });
      this.sock.once('error', reject);
    })).catch(() => {});
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.sock) this.sock.destroy();
    else this.emit('close');
  }

  // ---------------------------------------------------------------- sends

  _send(payload) {
    if (this.closed) return false;
    // A guarda do WebSocket do browser só decide se a sessão ainda está viva.
    // O pacote C2S é SEMPRE escrito no socket TCP do servidor L2 (this.sock).
    if (this.wsBridge && this.wsBridge.ws.readyState !== 1) {
      this.closed = true;
      return false;
    }
    if (!this.sock || !this.sock.writable) return false;
    // Refused before the cipher moves on, otherwise every later packet is garbage.
    if (payload.length > MAX_PAYLOAD) throw new RangeError('L2 packet too large');
    const buf = Buffer.from(payload);
    this.crypt.encrypt(buf);
    this.net.outPkts++;
    return this.sock.write(frame(buf));
  }

  /**
   * Dispatches any of the 141 canonical Interlude C2S Request* action packets.
   * Delegates binary construction and field validation to the registry.
   * @param {string} name Request name from interface.u canonical catalog
   * @param {Object} [params={}] Key-value parameters to serialize
   * @returns {boolean} true if dispatched successfully
   */
  sendRequest(name, params = {}) {
    if (this.closed || !hasRequest(name)) return false;
    if (this.wsBridge) {
      if (this.wsBridge.ws.readyState !== 1) return false;
    } else if (!this.sock || !this.sock.writable) return false;
    const payload = buildPacket(name, params);
    return this._send(payload);
  }

  authLogin() {
    const k = this.sessionKey;
    this._send(
      new PacketWriter()
        .writeC(0x08)
        .writeS(this.account)
        .writeD(k.playOk2).writeD(k.playOk1)
        .writeD(k.loginOk1).writeD(k.loginOk2)
        .build()
    );
    this.state = 'AUTH_SENT';
  }

  // RequestCharacterCreate (0x0b): S name, D race, D sex, D classId,
  // D int/str/con/men/dex/wit (read but discarded server-side — send 0),
  // D hairStyle, D hairColor, D face. Stats always 0 (server uses the class
  // template). The caller (bridge) validates ALL fields first: server does not
  // validate sex (Sex.VALUES[sex] throws for sex >= 2 with no fail packet)
  // and ignores race beyond a range check (the class template is
  // authoritative for race). Accepts either an opts object or a bare name
  // string (legacy callers — defaults to Human Fighter like the old
  // hardcoded version).
  createCharacter(nameOrOpts) {
    const { name, race = 0, sex = 0, classId = 0, hairStyle = 0, hairColor = 0, face = 0 } =
      typeof nameOrOpts === 'string' ? { name: nameOrOpts } : nameOrOpts;
    this._send(
      new PacketWriter()
        .writeC(0x0b)
        .writeS(name)
        .writeD(race | 0).writeD(sex | 0).writeD(classId | 0)
        .writeD(0).writeD(0).writeD(0).writeD(0).writeD(0).writeD(0) // int str con men dex wit
        .writeD(hairStyle | 0).writeD(hairColor | 0).writeD(face | 0)
        .build()
    );
  }

  // RequestCharacterDelete (0x0c) / RequestCharacterRestore (0x62): both carry
  // only `D slot` (server CharacterDelete/CharacterRestore.readImpl). Delete
  // answers CharDeleteOk(0x23)/CharDeleteFail(0x24 + D reason) and then a fresh
  // CharSelectInfo; restore answers ONLY with a fresh CharSelectInfo.
  requestCharacterDelete(slot) {
    return this._send(new PacketWriter().writeC(0x0c).writeD(slot | 0).build());
  }

  requestCharacterRestore(slot) {
    return this._send(new PacketWriter().writeC(0x62).writeD(slot | 0).build());
  }

  selectChar(slot) {
    this._send(
      new PacketWriter()
        .writeC(0x0d)
        .writeD(slot).writeH(0).writeD(0).writeD(0).writeD(0)
        .build()
    );
    this.state = 'SELECT_SENT';
  }

  enterWorld() {
    this._send(new PacketWriter().writeC(0x03).build());
    this.state = 'ENTERING';
  }

  moveTo(x, y, z) {
    const o = this.pos;
    this._send(
      new PacketWriter()
        .writeC(0x01)
        .writeD(x | 0).writeD(y | 0).writeD(z | 0)
        .writeD(o.x | 0).writeD(o.y | 0).writeD(o.z | 0)
        .writeD(1) // 1 = mouse movement (0 = keyboard, rejected by server)
        .build()
    );
  }

  // RequestChangeMoveType (0x1c): D 1 = run, 0 = walk
  // (clientpackets/RequestChangeMoveType.java -> forceRunStance /
  // forceWalkStance). The server answers with a ChangeMoveType broadcast AND a
  // fresh UserInfo (Player.setWalkOrRun -> broadcastUserInfo) — both measured
  // in gateway/test/verify-movement.js, which is this method's only caller.
  //
  // It is NOT the only way to reach the stance: RequestActionUse action id 1
  // ("Walk/Run", RequestActionUse.java case 1) does the same forceWalkStance /
  // forceRunStance, and the browser already has a path to that one through the
  // bridge's `action` op. Which of the two the retail client sends for the
  // status-window toggle is not something this repo can source, so no bridge op
  // is wired to this — an unused second path would be a guess wearing an API.
  changeMoveType(run) {
    this._send(new PacketWriter().writeC(0x1c).writeD(run ? 1 : 0).build());
  }

  say(channel, text, target) {
    // Say2 (0x38): S text, D type, and S target only when type == TELL (2)
    // (clientpackets/Say2.java).
    const w = new PacketWriter().writeC(0x38).writeS(text).writeD(channel);
    if (channel === 2 && target) w.writeS(String(target));
    this._send(w.build());
  }

  // RequestAutoSoulShot: the client->server extended opcode is 0xD0 with an H
  // sub-opcode (GamePacketHandler.java:666 -> case 5), NOT the 0xFE the server
  // uses coming the other way. Payload is D itemId, D type (1 on / 0 off).
  //
  // The server answers ExAutoSoulShot only on success; a silent non-answer
  // means it refused (no such item in the inventory, dead, trading), so the
  // client must not assume the toggle took.
  autoSoulShot(itemId, enable) {
    this._send(
      new PacketWriter()
        .writeC(0xd0)
        .writeH(5)
        .writeD(itemId | 0)
        .writeD(enable ? 1 : 0)
        .build()
    );
  }

  // Action (0x04): click — target/interact; shift=1 is shift+click (no move).
  action(objectId, shift = false) {
    const o = this.pos;
    this._send(
      new PacketWriter()
        .writeC(0x04)
        .writeD(objectId | 0)
        .writeD(o.x | 0).writeD(o.y | 0).writeD(o.z | 0)
        .writeC(shift ? 1 : 0)
        .build()
    );
  }

  // AttackRequest (0x0a): ctrl+click — force attack; shift=1 attacks in place.
  attackRequest(objectId, shift = false) {
    const o = this.pos;
    this._send(
      new PacketWriter()
        .writeC(0x0a)
        .writeD(objectId | 0)
        .writeD(o.x | 0).writeD(o.y | 0).writeD(o.z | 0)
        .writeC(shift ? 1 : 0)
        .build()
    );
  }

  // RequestMagicSkillUse (0x2f): D skillId, D ctrlPressed, C shiftPressed.
  // The server casts on the CURRENT target; the bridge sets it beforehand
  // with Action when a targetId is given.
  useSkill(skillId, ctrl = false, shift = false) {
    this._send(
      new PacketWriter()
        .writeC(0x2f)
        .writeD(skillId | 0)
        .writeD(ctrl ? 1 : 0) // ctrlPressed: force use on a non-attackable target
        .writeC(shift ? 1 : 0) // shiftPressed: cast without moving into range
        .build()
    );
  }

  // RequestTargetCanceld (0x37): H unselect. server c2s/RequestTargetCanceld:
  // 0 (ESC) aborts an in-flight cast first, else drops the target; 1 only
  // drops the target.
  targetCancel(unselect = false) {
    this._send(new PacketWriter().writeC(0x37).writeH(unselect ? 1 : 0).build());
  }

  // Trainer requests carry the selected skill ID, level and acquisition type.
  // The server validates trainer proximity, class, level and SP/item costs.
  requestAcquireSkillInfo(id, level, type) {
    if (!validSkillTrainingRequest({ id, level, type })) return;
    this._send(new PacketWriter().writeC(0x6b).writeD(id).writeD(level).writeD(type).build());
  }

  requestAcquireSkill(id, level, type) {
    if (!validSkillTrainingRequest({ id, level, type })) return;
    this._send(new PacketWriter().writeC(0x6c).writeD(id).writeD(level).writeD(type).build());
  }

  // Configured server GamePacketHandler BA..BF and RequestHenna*.readImpl.
  // List readers consume an unknown DWORD; the caller must supply it rather
  // than silently inventing a default. Success arrives as HennaInfo/UserInfo.
  _requestHenna(opcode, value, isSymbol) {
    if (this.closed || this.state !== 'IN_GAME'
        || !(isSymbol ? validHennaSymbolId(value) : validHennaWord(value))) return;
    this._send(new PacketWriter().writeC(opcode).writeD(value).build());
  }
  requestHennaEquipList(unknown) { this._requestHenna(0xba, unknown, false); }
  requestHennaItemInfo(symbolId) { this._requestHenna(0xbb, symbolId, true); }
  requestHennaEquip(symbolId) { this._requestHenna(0xbc, symbolId, true); }
  requestHennaUnequipList(unknown) { this._requestHenna(0xbd, unknown, false); }
  requestHennaUnequipInfo(symbolId) { this._requestHenna(0xbe, symbolId, true); }
  requestHennaUnequip(symbolId) { this._requestHenna(0xbf, symbolId, true); }

  // Installed GamePacketHandler AC..AF. Each consumes one DWORD, with a
  // recipe-table ID (not item ID or book row ordinal) for the three actions.
  // The response remains authoritative; sending never synthesizes success.
  _requestRecipe(opcode, value, isBookType) {
    if (this.closed || this.state !== 'IN_GAME'
        || !(isBookType ? validRecipeBookType(value) : validRecipeId(value))) return;
    this._send(new PacketWriter().writeC(opcode).writeD(value).build());
  }
  requestRecipeBookOpen(bookType) { this._requestRecipe(0xac, bookType, true); }
  requestRecipeBookDestroy(recipeId) { this._requestRecipe(0xad, recipeId, false); }
  requestRecipeMakeInfo(recipeId) { this._requestRecipe(0xae, recipeId, false); }
  requestRecipeMakeSelf(recipeId) { this._requestRecipe(0xaf, recipeId, false); }

  // Original RequestShortCutReg: C 0x33, D type, D flattened slot,
  // D object/skill/action id or recipe index, D UserShortCut. Level comes back from the server.
  // Ordinary item/skill/drag controls send UserShortCut=1; verified by
  // tools/ui/check_shortcut_native.py and check_recipe_native.py (RecipeItem).
  // Other owners remain read-only here.
  requestShortcutRegister({ page, slot, type, id, characterType }) {
    const kind = SHORTCUT_TYPES.indexOf(type);
    if (!validShortcutPosition(page, slot) || ![1, 2, 3, 4, 5].includes(kind)
        || !Number.isInteger(id) || id < (kind === 3 ? 0 : 1) || id > 0x7fffffff
        || characterType !== 1) return;
    this._send(new PacketWriter().writeC(0x33).writeD(kind).writeD(page * 12 + slot)
      .writeD(id).writeD(characterType).build());
  }

  requestShortcutDelete({ page, slot }) {
    if (!validShortcutPosition(page, slot)) return;
    this._send(new PacketWriter().writeC(0x35).writeD(page * 12 + slot).build());
  }

  // RequestDestroyItem (0x59): D objectId, D count
  // (server clientpackets/RequestDestroyItem.java readImpl).
  destroyItem(objectId, count) {
    this._send(
      new PacketWriter()
        .writeC(0x59)
        .writeD(objectId | 0)
        .writeD(count | 0)
        .build()
    );
  }

  // RequestCrystallizeItem (0x72): D objectId, D count
  // (server clientpackets/RequestCrystallizeItem.java readImpl).
  crystallizeItem(objectId, count) {
    this._send(
      new PacketWriter()
        .writeC(0x72)
        .writeD(objectId | 0)
        .writeD(count | 0)
        .build()
    );
  }

  // UseItem (0x14): D objectId, D ctrlPressed.
  useItem(objectId) {
    this._send(
      new PacketWriter()
        .writeC(0x14)
        .writeD(objectId | 0)
        .writeD(0) // ctrlPressed = false
        .build()
    );
  }

  // RequestBypassToServer (0x21): S command — raw bypass string from dialog
  // links ("bypass -h <cmd>", e.g. npc_<objectId>_Chat 1) or voiced bypasses.
  bypass(command) {
    this._send(new PacketWriter().writeC(0x21).writeS(String(command)).build());
  }

  // SendBypassBuildCmd (0x5b / 91 decimal): S command — canonical client packet
  // for all "//<cmd>" GM and admin commands. Executed directly by AdminCommandHandler.
  adminCommand(command) {
    this._send(new PacketWriter().writeC(0x5b).writeS(String(command)).build());
  }

  // RequestTutorialLinkHtml (0x7b): S command — the raw string after "link "
  // in a tutorial page (TE0 close, TE1/TE2/... topics). NOT routable through
  // RequestBypassToServer (its switch has no TE branch — verified in
  // clientpackets/RequestBypassToServer.java); server forwards it to the
  // Tutorial script's notifyEvent (clientpackets/RequestTutorialLinkHtml.java).
  tutorialLink(command) {
    this._send(new PacketWriter().writeC(0x7b).writeS(String(command)).build());
  }

  // RequestTutorialQuestionMark (0x7d): D markId — the answer to
  // TutorialShowQuestionMark(0xa1); server notifies the Tutorial script with
  // "QM<markId>" (clientpackets/RequestTutorialQuestionMark.java).
  tutorialQuestionMark(markId) {
    this._send(new PacketWriter().writeC(0x7d).writeD(markId | 0).build());
  }

  // RequestTutorialClientEvent (0x7e): D eventId — reports a UI event the
  // server armed with TutorialEnableClientEvent(0xa2); server notifies the
  // Tutorial script with "CE<eventId>"
  // (clientpackets/RequestTutorialClientEvent.java).
  tutorialClientEvent(eventId) {
    this._send(new PacketWriter().writeC(0x7e).writeD(eventId | 0).build());
  }

  // RequestActionUse (0x45): D actionId, D ctrlPressed, C shiftPressed.
  // Ids (this rev's switch): 0 Sit/Stand, 1 Walk/Run, 10 Store Sell,
  // 28 Store Buy, 37 Dwarven Manufacture, 51 General Manufacture,
  // 61 Package Sell, pet/summon ids...
  requestActionUse(actionId, ctrl = false, shift = false) {
    this._send(
      new PacketWriter()
        .writeC(0x45)
        .writeD(actionId | 0)
        .writeD(ctrl ? 1 : 0) // server: readD == 1
        .writeC(shift ? 1 : 0) // server: readC == 1
        .build()
    );
  }

  // RequestVoteNew (0xB9): D objectId (server RequestVoteNew.readImpl).
  recommend(objectId) {
    this._send(new PacketWriter().writeC(0xb9).writeD(objectId | 0).build());
  }

  // RequestHandOverPartyMaster (0xD0 0x04): S name.
  partyLeader(name) {
    this._send(new PacketWriter().writeC(0xd0).writeH(0x04).writeS(String(name)).build());
  }

  // RequestExMPCCAskJoin (0xD0 0x0D): S name (command channel invite).
  ccInvite(name) {
    this._send(new PacketWriter().writeC(0xd0).writeH(0x0d).writeS(String(name)).build());
  }

  // RequestDuelStart (0xD0 0x27): S name, D partyDuel.
  duelStart(name, party) {
    this._send(new PacketWriter().writeC(0xd0).writeH(0x27).writeS(String(name)).writeD(party ? 1 : 0).build());
  }

  // RequestDuelSurrender (0xD0 0x30): empty.
  duelSurrender() {
    this._send(new PacketWriter().writeC(0xd0).writeH(0x30).build());
  }

  // RequestPetGetItem (0x8F): D objectId (server reads only the id).
  petPickup(objectId) {
    this._send(new PacketWriter().writeC(0x8f).writeD(objectId | 0).build());
  }

  // RequestSocialAction (0x1b): D actionId. server accepts ids 2..13
  // (2 Greeting, 3 Victory, 4 Advance, 5 No, 6 Yes, 7 Bow, 8 Unaware,
  // 9 Waiting, 10 Laugh, 11 Applaud, 12 Dance, 13 Sorrow).
  requestSocialAction(actionId) {
    this._send(new PacketWriter().writeC(0x1b).writeD(actionId | 0).build());
  }

  // RequestQuestAbort (0x64): D questId.
  requestQuestAbort(questId) {
    this._send(new PacketWriter().writeC(0x64).writeD(questId | 0).build());
  }

  // RequestUserCommand (0xaa): D commandId. 52 = /unstuck (Escape skill).
  userCommand(commandId) {
    this._send(new PacketWriter().writeC(0xaa).writeD(commandId | 0).build());
  }

  // RequestBuyItem (0x1f): D listId, D count, per item D itemId, D count.
  requestBuyItem(listId, items) {
    if (!validShopRequest(listId, items, false)) return;
    const w = new PacketWriter().writeC(0x1f).writeD(listId).writeD(items.length);
    for (const it of items) w.writeD(it.itemId).writeD(it.count);
    this._send(w.build());
  }

  // RequestSellItem (0x1e): D listId, D count, per item D objectId,
  // D itemId, D count.
  requestSellItem(listId, items) {
    if (!validShopRequest(listId, items, true)) return;
    const w = new PacketWriter().writeC(0x1e).writeD(listId).writeD(items.length);
    for (const it of items) w.writeD(it.objectId).writeD(it.itemId).writeD(it.count);
    this._send(w.build());
  }

  // MultiSellChoose (0xa7): D listId, D entryId, D amount. The server
  // validates against the PreparedListContainer it stored on the Player when
  // it sent MultiSellList — entryId is 1-based into THAT (prepared) list,
  // exactly as decoded from the packet. Requires the multisell npc as the
  // current folk (talk/bypass first) and newbie status for Newbie_ lists.
  multiSellChoose(listId, entryId, amount) {
    this._send(
      new PacketWriter()
        .writeC(0xa7)
        .writeD(listId | 0)
        .writeD(entryId | 0)
        .writeD(amount | 0)
        .build()
    );
  }

  // SendWarehouseDepositList (0x31): D count, per item D objectId, D count.
  // Deposits into the ACTIVE warehouse (set server-side by the DepositP/
  // DepositC bypass — talk to the keeper and follow the html link first).
  // The server charges a 30 adena fee PER ENTRY. Adena is a normal entry
  // (itemId 57) — there is no special adena packet in this rev.
  whDepositItems(items) {
    const w = new PacketWriter().writeC(0x31).writeD(items.length);
    for (const it of items) w.writeD(it.objectId | 0).writeD(it.count | 0);
    this._send(w.build());
  }

  // SendWarehouseWithdrawList (0x32): same layout; withdraws from the active
  // warehouse (set by the WithdrawP/WithdrawC bypass).
  whWithdrawItems(items) {
    const w = new PacketWriter().writeC(0x32).writeD(items.length);
    for (const it of items) w.writeD(it.objectId | 0).writeD(it.count | 0);
    this._send(w.build());
  }

  // WarehouseDepositList(0x41)/WarehouseWithdrawList(0x42): H whType,
  // D playerAdena, H count, per item: H type1, D objectId, D itemId, D count,
  // H type2, H custom1, D bodyPart, H enchant, H custom2, H 0, D objectId(dup),
  // Q augmentation. whType: 1 private, 2 clan, 3 castle, 4 freight
  // (serverpackets/WarehouseDepositList.java).
  _parseWhList(r, event) {
    const whType = r.readH();
    const adena = r.readD();
    const count = r.readH();
    const items = [];
    for (let i = 0; i < count; i++) {
      r.readH(); // type1
      const objectId = r.readD();
      const itemId = r.readD();
      const cnt = r.readD();
      r.readH(); r.readH(); // type2, custom1
      r.readD(); // bodyPart
      const enchant = r.readH();
      r.readH(); r.readH(); // custom2, 0
      r.readD(); // objectId dup
      // D (id & 0xffff), D (id >> 16), or a zero Q
      const low = r.readD(), high = r.readD();
      items.push({ objectId, itemId, count: cnt, enchant, augmentation: (high << 16) | low });
    }
    this.emit(event, { whType, adena, items });
  }

  // RequestJoinParty (0x29): S targetName, D lootRule
  // (0 ITEM_LOOTER, 1 ITEM_RANDOM, 2 ITEM_RANDOM_SPOIL, 3 ITEM_ORDER,
  // 4 ITEM_ORDER_SPOIL — enums/LootRule.java).
  requestJoinParty(name, lootRule = 0) {
    this._send(new PacketWriter().writeC(0x29).writeS(String(name)).writeD(lootRule).build());
  }

  // RequestAnswerJoinParty (0x2a): D response (1 accept, 0 refuse).
  answerJoinParty(response) {
    this._send(new PacketWriter().writeC(0x2a).writeD(response ? 1 : 0).build());
  }

  // RequestWithdrawParty (0x2b): empty.
  withdrawParty() {
    this._send(new PacketWriter().writeC(0x2b).build());
  }

  // RequestOustPartyMember (0x2c): S targetName.
  oustPartyMember(name) {
    this._send(new PacketWriter().writeC(0x2c).writeS(String(name)).build());
  }

  // RequestJoinPledge (0x24): D targetId, D pledgeType. OBJECTID-based in
  // this rev (clientpackets/RequestJoinPledge.java) — the bridge resolves
  // player names to objectIds for the contract op. pledgeType 0 = main clan.
  requestJoinPledge(targetId, pledgeType = 0) {
    this._send(new PacketWriter().writeC(0x24).writeD(targetId | 0).writeD(pledgeType | 0).build());
  }

  // RequestAnswerJoinPledge (0x25): D response (1 accept, 0 refuse).
  answerJoinPledge(response) {
    this._send(new PacketWriter().writeC(0x25).writeD(response ? 1 : 0).build());
  }

  // RequestWithdrawPledge (0x26): empty. The clan LEADER cannot withdraw
  // (SystemMessageId.CLAN_LEADER_CANNOT_WITHDRAW); dissolve is not bridged.
  withdrawPledge() {
    this._send(new PacketWriter().writeC(0x26).build());
  }

  // RequestOustPledgeMember (0x27): S targetName. Requires SP_DISMISS
  // privilege (the leader has it).
  oustPledgeMember(name) {
    this._send(new PacketWriter().writeC(0x27).writeS(String(name)).build());
  }

  // RequestPledgeCrest (0x68): D crestId.
  requestPledgeCrest(crestId) {
    this._send(new PacketWriter().writeC(0x68).writeD(crestId | 0).build());
  }

  // TradeRequest (0x15): D targetObjectId (objectId-based in this rev —
  // the bridge resolves player names to objectIds for the contract op).
  tradeRequest(objectId) {
    this._send(new PacketWriter().writeC(0x15).writeD(objectId | 0).build());
  }

  // AnswerTradeRequest (0x44): D response (1 accept, 0 refuse).
  answerTradeRequest(response) {
    this._send(new PacketWriter().writeC(0x44).writeD(response ? 1 : 0).build());
  }

  // AddTradeItem (0x16): D tradeId (read but UNUSED in this rev — send 0),
  // D objectId, D count.
  addTradeItem(objectId, count) {
    this._send(
      new PacketWriter()
        .writeC(0x16)
        .writeD(0) // tradeId, unused by server
        .writeD(objectId | 0)
        .writeD(count | 0)
        .build()
    );
  }

  // TradeDone (0x17): D response. 1 = confirm (two-phase: BOTH sides must
  // confirm; the exchange happens on the second confirm — TradeList.confirm).
  // Anything else = cancel the whole trade for both parties.
  tradeDone(response) {
    this._send(new PacketWriter().writeC(0x17).writeD(response ? 1 : 0).build());
  }

  // RequestPrivateStoreManageSell (0x73): opens the sell-store management.
  requestPrivateStoreManageSell() {
    this._send(new PacketWriter().writeC(0x73).build());
  }

  // SetPrivateStoreListSell (0x74): D packageSale, D count, per item
  // D objectId, D count, D price. Opens the store on success.
  setPrivateStoreListSell(items, packageSale = false) {
    const w = new PacketWriter()
      .writeC(0x74)
      .writeD(packageSale ? 1 : 0)
      .writeD(items.length);
    for (const it of items) w.writeD(it.objectId | 0).writeD(it.count | 0).writeD(it.price | 0);
    this._send(w.build());
  }

  // RequestPrivateStoreManageBuy (0x90): opens the buy-store management.
  requestPrivateStoreManageBuy() {
    this._send(new PacketWriter().writeC(0x90).build());
  }

  // SetPrivateStoreListBuy (0x91): D count, per item (16 bytes)
  // D itemId, H enchant, H 0, D count, D price.
  setPrivateStoreListBuy(items) {
    const w = new PacketWriter().writeC(0x91).writeD(items.length);
    for (const it of items) {
      w.writeD(it.itemId | 0).writeH(it.enchant || 0).writeH(0).writeD(it.count | 0).writeD(it.price | 0);
    }
    this._send(w.build());
  }

  // SetPrivateStoreMsgSell (0x77): S title (max 29 chars server-side).
  // The title rides the TradeList and survives clear(), so setting it BEFORE
  // SetPrivateStoreListSell makes the store-open broadcast carry it.
  setPrivateStoreMsgSell(title) {
    this._send(new PacketWriter().writeC(0x77).writeS(String(title).slice(0, 29)).build());
  }

  // SetPrivateStoreMsgBuy (0x94): S title (max 29 chars server-side).
  setPrivateStoreMsgBuy(title) {
    this._send(new PacketWriter().writeC(0x94).writeS(String(title).slice(0, 29)).build());
  }

  // RequestPrivateStoreQuitSell (0x76): empty. Closes ANY store type
  // (server just sets OperateType.NONE + broadcastUserInfo).
  requestPrivateStoreQuitSell() {
    this._send(new PacketWriter().writeC(0x76).build());
  }

  // RequestPrivateStoreQuitBuy (0x93): empty — same effect as 0x76.
  requestPrivateStoreQuitBuy() {
    this._send(new PacketWriter().writeC(0x93).build());
  }

  // RequestPrivateStoreBuy (0x79) — buy FROM someone's sell-store:
  // D storePlayerId, D count, per item (12 bytes) D objectId, D count,
  // D price. The price MUST match the store price (TradeList.privateStoreBuy
  // validates objectId+price against the store TradeList).
  requestPrivateStoreBuy(storeId, items) {
    const w = new PacketWriter().writeC(0x79).writeD(storeId | 0).writeD(items.length);
    for (const it of items) w.writeD(it.objectId | 0).writeD(it.count | 0).writeD(it.price | 0);
    this._send(w.build());
  }

  // RequestPrivateStoreSell (0x96) — sell INTO someone's buy-store:
  // D storePlayerId, D count, per item (20 bytes) D objectId, D itemId,
  // H enchant, H 0, D count, D price. itemId/enchant must match the actual
  // inventory item, price must match the store price.
  requestPrivateStoreSell(storeId, items) {
    const w = new PacketWriter().writeC(0x96).writeD(storeId | 0).writeD(items.length);
    for (const it of items) {
      w.writeD(it.objectId | 0).writeD(it.itemId | 0).writeH(it.enchant || 0).writeH(0).writeD(it.count | 0).writeD(it.price | 0);
    }
    this._send(w.build());
  }

  // ValidatePosition (0x48) — DEFINED AND STILL NOT CALLED, on purpose, and
  // here is what an audit found when it asked why:
  //
  // servidor's ValidatePosition.runImpl changes no server state outside
  // CAMERA_MODE. All it does is (a) run `Player.isFalling(z)`, which is what
  // applies FALL DAMAGE, and (b) answer ValidateLocation when
  // `dist > getMoveSpeed()`. So calling it with the position the gateway
  // tracks — which IS the server's own last statement of where we are — is a
  // guaranteed no-op: the distance is 0 and nothing can ever come back.
  // (Proven live: verify-movement.js uses this method as its position sampler
  // precisely by sending a DELIBERATELY wrong x,y, and that is the only way it
  // answers.)
  //
  // Making it meaningful means sending the BROWSER's drawn position, which is
  // the only thing here that can genuinely desync — and that is a change with
  // teeth: a drawn Z below the server's by more than the template's
  // safeFallHeight (270/250 for a human, data/xml/classes/humanFighter.xml)
  // costs real HP. The retail cadence is not recoverable either:
  // Engine.LineagePlayerController declares `var float ValidateLocationTime`
  // but the class is `native` and no UnrealScript in Engine.u ever reads it.
  // So the interval would have to be invented, and this repo does not invent.
  // Reported rather than guessed.
  //
  // Now wired: the bridge's 'validatePosition' op passes the BROWSER's drawn
  // position (x, y, z, heading), rate-limited in the bridge. server
  // c2s/ValidatePosition.readImpl: D x, D y, D z, D heading, D data
  // (vehicle/boat id, 0 on foot). Z is the raw floor Z, no +16 shift.
  // Called with no arguments it still samples this.pos (verify-movement.js).
  validatePosition(x, y, z, heading, boatId = 0) {
    const o = x == null ? this.pos : { x, y, z, heading };
    this._send(
      new PacketWriter()
        .writeC(0x48)
        .writeD(o.x | 0).writeD(o.y | 0).writeD(o.z | 0)
        .writeD(o.heading | 0).writeD(boatId | 0)
        .build()
    );
  }

  // Vehicle C2S (server c2s/RequestGetOnVehicle|RequestGetOffVehicle|
  // RequestMoveToLocationInVehicle|CannotMoveAnymoreInVehicle). GetOn/CannotMove
  // use boat-relative coordinates, GetOff uses world coordinates.
  getOnVehicle(boatId, x, y, z) { // 0x42
    this._send(new PacketWriter().writeC(0x42).writeD(boatId | 0)
      .writeD(x | 0).writeD(y | 0).writeD(z | 0).build());
  }
  getOffVehicle(boatId, x, y, z) { // 0x43
    this._send(new PacketWriter().writeC(0x43).writeD(boatId | 0)
      .writeD(x | 0).writeD(y | 0).writeD(z | 0).build());
  }
  moveInVehicle(boatId, tx, ty, tz, ox, oy, oz) { // 0x5c
    this._send(new PacketWriter().writeC(0x5c).writeD(boatId | 0)
      .writeD(tx | 0).writeD(ty | 0).writeD(tz | 0)
      .writeD(ox | 0).writeD(oy | 0).writeD(oz | 0).build());
  }
  cannotMoveInVehicle(boatId, x, y, z, heading) { // 0x5d
    this._send(new PacketWriter().writeC(0x5d).writeD(boatId | 0)
      .writeD(x | 0).writeD(y | 0).writeD(z | 0).writeD(heading | 0).build());
  }

  // Appearing (0x30): empty. The retail client sends this after a self
  // TeleportToLocation; server clears _isTeleporting in onTeleported
  // (clientpackets/Appearing.java) — WITHOUT it the player stays
  // teleport-locked and denyAiAction() rejects every interact/attack with a
  // bare ActionFailed (verified live after admin_teleport).
  appearing() {
    this._send(new PacketWriter().writeC(0x30).build());
  }

  // Logout (0x09, empty): server c2s/Logout.java refuses in combat/fishing/
  // olympiad/observer (SystemMsg + ActionFailed) or kicks: LeaveWorld (0x7E)
  // and the connection closes, without SafeDisconnect retention.
  logout() {
    this._send(new PacketWriter().writeC(0x09).build());
  }

  // NetPing reply (0xA8): D id (echoed), D ping ms, D mtu — server
  // c2s/NetPing.java -> GameClient.onPing(id, ping, clamp(mtu, 1433, 6144)).
  netPingReply(id) {
    this._send(new PacketWriter().writeC(0xa8).writeD(id | 0).writeD(0).writeD(NET_PING_MTU).build());
  }

  // RequestReload (0xCF, empty): server c2s/RequestReload.java answers with
  // sendUserInfo + World.showObjectsToPlayer — every visible object again.
  requestReload() {
    this._send(new PacketWriter().writeC(0xcf).build());
  }

  // RequestRestartPoint (0x6d): D requestType — the respawn request after
  // death (clientpackets/RequestRestartPoint.java). Types: 1 clanhall,
  // 2 castle, 3 siege flag, 4 fixed (GM/festival only), 27 jail (forced
  // server-side); ANYTHING ELSE (incl. 0) falls through to the regular
  // "to town" restart point. The server answers with doRevive() (Revive
  // 0x07 + StatusUpdate) and teleportTo (TeleportToLocation) — no
  // dedicated response packet.
  requestRestartPoint(requestType = 0) {
    this._send(new PacketWriter().writeC(0x6d).writeD(requestType | 0).build());
  }

  // ------------------------------------------------------------- receives

  _onPacket(body) {
    // Silence of the game server while in game (gap between inbound packets).
    const n = this.net, at = Date.now();
    n.inPkts++;
    if (this.state === 'IN_GAME' && n.lastIn) {
      const gap = at - n.lastIn;
      if (gap > 500) n.gaps500++;
      if (gap > n.gapMax) n.gapMax = gap;
    }
    n.lastIn = at;
    const buf = Buffer.from(body);
    this.crypt.decrypt(buf);
    const r = new PacketReader(buf);
    const op = r.readC();
    try {
      switch (this.state) {
        case 'CONNECTED':
          if (op === 0x00) { // VersionCheck: C 0x01, B key[8], D, D
            r.readC();
            this.crypt.setKey(Buffer.from(r.readB(8)));
            this.state = 'KEYED';
            this.authLogin();
          }
          break;

        default:
          this._dispatch(op, r);
      }
    } catch (e) {
      this.emit('parseError', { op, error: e });
    }
  }

  _dispatch(op, r) {
    if (this.areas) {
      if (op !== 0xfe) { if (this.areas.receive('receive', op, r)) return; }
      else if (r.remaining() >= 2) {
        if (this.areas.receive('receiveEx', r.readH(), r)) return;
        r.pos -= 2;
      }
    }
    switch (op) {
      case 0x7e: // LeaveWorld (server Player.kick after an accepted Logout)
        this.emit('leaveWorld');
        break;
      case 0xd3: // NetPing (server s2c/RequestNetPing: D id) — keepalive probe
        // servidor IdleConnectionHandler closes a connection with no reads for
        // 2 x 60 s; its first idle event sends this probe. Answering it (as the
        // original client does) starts GameClient's PingTask (every 30 s), so
        // an idle player at char select or AFK in game is never dropped.
        this.netPingReply(r.readD());
        break;
      case 0x13: // CharSelectInfo
        this.state = 'AUTHED';
        this.emit('charList', parseCharSelectInfo(r));
        break;
      case 0x23: // CharDeleteOk (CharacterDeleteSuccess)
        this.emit('charDeleteOk');
        break;
      case 0x24: // CharDeleteFail (CharacterDeleteFail): D reason
        this.emit('charDeleteFail', r.readD());
        break;
      case 0x19: // CharCreateOk
        this.emit('charCreateOk');
        break;
      case 0x1a: // CharCreateFail
        this.emit('charCreateFail', r.readD());
        break;
      case 0x15: // CharSelected -> enter the world
        this.state = 'ENTERING';
        this.enterWorld();
        break;
      case 0x04: { // UserInfo (own character, full parse incl. CP/HP/MP/exp/sp)
        const u = parseUserInfo(r);
        this.pos = { x: u.x, y: u.y, z: u.z, heading: u.heading };
        this.state = 'IN_GAME';
        this.emit('userInfo', u);
        break;
      }
      case 0x05: { // Attack (melee broadcast): D attacker, then per hit D target, D damage, C flags
        // server s2c/Attack.java: D attacker, D target0, D dmg0, C flags0,
        // D x, D y, D z (ATTACKER position — the player's last client position
        // when within 100 of the server one; raw getZ(), no Z shift), H extra,
        // then extra × (D target, D dmg, C flags). Retail OnAttack calls
        // AdjustPawnLocation(attacker, x, y, z) before the blow, so keep them.
        const attackerId = r.readD();
        const hits = [];
        const t0 = r.readD(); const d0 = r.readD(); const f0 = r.readC();
        hits.push({ targetId: t0, damage: d0, flags: f0 });
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        const extra = r.readH();
        for (let i = 0; i < extra; i++) {
          const t = r.readD(); const d = r.readD(); const f = r.readC();
          hits.push({ targetId: t, damage: d, flags: f });
        }
        this.emit('attack', { attackerId, hits, x, y, z });
        break;
      }
      case 0x06: { // Die: D objectId, then respawn options (serverpackets/
        // Die.java): D toVillage (always 1), D toClanHall, D toCastle,
        // D toSiegeHQ, D sweepable (blue glow, Monster only), D fixedRes
        // (GM allowFixedRes). Preserve the exact fifth post-ID DWORD: the
        // configured server calls it sweepable. The original OnDie has a
        // nonzero effect branch, but its protected ParamStack binding remains
        // a separate source gap (native-nexttarget-evidence.md).
        // Emitted as an object — the bridge attaches
        // canRespawn for SELF deaths (contract `die` op).
        const death = {
          id: r.readD(),
          toVillage: r.readD() === 1,
          toClanHall: r.readD() === 1,
          toCastle: r.readD() === 1,
          toSiegeHQ: r.readD() === 1,
          sweepableRaw: r.readD(),
          fixedRes: r.readD() === 1,
        };
        if (r.remaining() !== 0) throw new RangeError('invalid Die packet length');
        death.sweepable = death.sweepableRaw !== 0;
        this.emit('die', death);
        break;
      }
      case 0x07: { // Revive
        this.emit('revive', r.readD());
        break;
      }
      case 0x0e: { // StatusUpdate: D objectId, D count, per attr D type, D value
        const objectId = r.readD();
        const count = r.readD();
        const attrs = [];
        for (let i = 0; i < count; i++) attrs.push({ type: r.readD(), value: r.readD() });
        this.emit('statusUpdate', { id: objectId, attrs });
        break;
      }
      case 0xa6: { // MyTargetSelected: D objectId, H color
        const objectId = r.readD();
        // Native MyTargetSelected sign-extends this word before the UI
        // callback (Engine; readH is otherwise unsigned.
        const color = (r.readH() << 16) >> 16;
        this.emit('myTarget', { id: objectId, color });
        break;
      }
      case 0x62: { // StartRotating (s2c/StartRotating.java): D id, D degree, D side, D speed
        const id = r.readD(), heading = r.readD(), side = r.readD(), speed = r.readD();
        this.emit('startRotating', { id, heading, side, speed });
        break;
      }
      case 0x63: { // FinishRotating: D id, D degree, D speed, then D 0 (server) or C (BRProject StopRotation.java)
        const id = r.readD(), heading = r.readD(), speed = r.readD();
        if (r.remaining() >= 4) r.readD(); else r.readC(); // unused
        this.emit('finishRotating', { id, heading, speed });
        break;
      }
      case 0x29: { // TargetSelected (s2c/TargetSelected.java): D id, D targetId, D x, D y, D z
        const id = r.readD(), targetId = r.readD(), x = r.readD(), y = r.readD(), z = r.readD();
        this.emit('targetSelected', { id, targetId, x, y, z });
        break;
      }
      case 0x64: { // SystemMessage: retain wire types and skill levels
        this.emit('systemMessage', parseSystemMessage(r));
        break;
      }
      case 0x45: { // ShortCutInit: complete replacement, heterogeneous rows.
        const count = r.readD();
        if (count < 0 || count * 16 > r.remaining())
          throw new RangeError('invalid ShortCutInit row count');
        const shortcuts = [], seen = new Set();
        let skipped = 0;
        for (let i = 0; i < count; i++) {
          const { row, invalid } = readShortcut(r);
          if (invalid) { skipped++; continue; }
          const position = row.page * 12 + row.slot;
          if (seen.has(position)) throw new RangeError('duplicate ShortCutInit position');
          seen.add(position); shortcuts.push(row);
        }
        if (r.remaining() !== 0) throw new RangeError('invalid ShortCutInit packet length');
        this.emit('shortcutInit', { shortcuts, skipped });
        break;
      }
      case 0x44: { // ShortCutRegister: one server-accepted row/update.
        const { row: shortcut, invalid } = readShortcut(r);
        if (invalid) throw new RangeError(invalid);
        if (r.remaining() !== 0) throw new RangeError('invalid ShortCutRegister packet length');
        this.emit('shortcutRegister', { shortcut });
        break;
      }
      case 0x46: { // Configured server adds an uninterpreted D after the slot.
        const position = readShortcutPosition(r.readD()), unknown = r.readD();
        if (r.remaining() !== 0) throw new RangeError('invalid ShortCutDelete packet length');
        this.emit('shortcutDelete', { ...position, unknown });
        break;
      }
      // --------------------------------------------------------- M4: skills & items
      case 0x58: { // SkillList: D count, per skill D passive, D level, D id, C disabled
        const count = r.readD();
        if (count < 0 || count * 13 !== r.remaining()) {
          throw new RangeError('invalid SkillList packet length');
        }
        const skills = [];
        for (let i = 0; i < count; i++) {
          const passive = r.readD();
          const level = r.readD();
          const id = r.readD();
          const disabled = r.readC();
          skills.push({ id, level, passive: passive === 1, disabled: disabled === 1 });
        }
        this.emit('skillList', skills);
        break;
      }
      case 0x86: // Ride: D objId, D isRiding, D mountType, D mountNpcId+1000000, [D x, D y, D z]
        this.emit('ride', parseRide(r));
        break;
      case 0x8a: // AcquireSkillList, distinct from the already learned SkillList.
        this.emit('acquireSkillList', readAcquireSkillList(r));
        break;
      case 0x8b: // AcquireSkillInfo, including every server item requirement.
        this.emit('acquireSkillInfo', readAcquireSkillInfo(r));
        break;
      case 0x8e: // AcquireSkillDone has no payload in this protocol.
        if (r.remaining() !== 0) throw new RangeError('invalid AcquireSkillDone packet length');
        this.emit('acquireSkillDone');
        break;
      case 0xd6:
        this.emit('recipeBook', readRecipeBook(r));
        break;
      case 0xd7:
        this.emit('recipeMakeInfo', readRecipeMakeInfo(r));
        break;
      case 0xe2:
        this.emit('hennaEquipList', readHennaList(r, false));
        break;
      case 0xe3:
        this.emit('hennaItemInfo', readHennaItemInfo(r));
        break;
      case 0xe4:
        this.emit('hennaInfo', readHennaInfo(r));
        break;
      case 0xe5:
        this.emit('hennaUnequipList', readHennaList(r, true));
        break;
      case 0xe6:
        this.emit('hennaUnequipInfo', readHennaItemInfo(r));
        break;
      case 0xec: { // ClientSetTime: D game minutes since midnight, D ratio (6)
        // Sent at EnterWorld and on each day<->night switch (server
        // GameTimeController); the client clock runs on its own in between.
        const minutes = r.readD();
        const ratio = r.readD();
        if (r.remaining() !== 0) throw new RangeError('invalid ClientSetTime packet length');
        this.emit('clientSetTime', { minutes, ratio });
        break;
      }
      case 0xf8: { // SSQInfo: H sky (256 normal, 257 Dusk, 258 Dawn)
        const value = r.readH();
        if (r.remaining() !== 0) throw new RangeError('invalid SSQInfo packet length');
        this.emit('ssqSky', { value });
        break;
      }
      case 0x48: { // MagicSkillUse (cast start)
        const casterId = r.readD();
        const targetId = r.readD();
        const skillId = r.readD();
        const level = r.readD();
        const hitTime = r.readD();
        const reuse = r.readD(); // reuse delay, milliseconds
        // server s2c/MagicSkillUse.java: caster x,y,z (last client position
        // for players, as in Attack), D 0, target x,y,z. Raw getZ(), no shift.
        const casterX = r.readD(); const casterY = r.readD(); const casterZ = r.readD();
        const success = r.readD();
        if (success === 1) r.readH();
        const targetX = r.readD(); const targetY = r.readD(); const targetZ = r.readD();
        this.emit('skillUse', {
          casterId, targetId, skillId, level, hitTime, reuse,
          casterX, casterY, casterZ, targetX, targetY, targetZ,
        });
        break;
      }
      case 0x76: { // MagicSkillLaunched
        const casterId = r.readD();
        const skillId = r.readD();
        const level = r.readD();
        const count = r.readD();
        const targetIds = [];
        // servidor writes a trailing 0 when there are no targets; servidor
        // MagicSkillLaunched writes nothing after count — reading it threw and
        // the launch was lost. Consume it only when present.
        if (count === 0 && r.buf.length - r.pos >= 4) r.readD();
        for (let i = 0; i < count; i++) targetIds.push(r.readD());
        this.emit('skillLaunch', { casterId, skillId, level, targetIds });
        break;
      }
      case 0x49: { // MagicSkillCanceled: D objectId.
        // The ONLY packet that says an in-flight cast died. server broadcasts it
        // from CreatureCast.stop() — the target was lost/out of range, the
        // caster was interrupted by damage, died, was silenced... Everything
        // else the client sees around an abort (bare ActionFailed) is also sent
        // for perfectly ordinary refusals, so nothing else can stand in for it.
        // Captured live in gateway/test/capture-skills.js (interrupt probe).
        this.emit('skillCancel', { casterId: r.readD() });
        break;
      }
      case 0x6d: { // SetupGauge: D color, D time, D maxTime (server s2c/SetupGauge.java
        // writes _time twice, so maxTime === time; colors 0 BLUE, 1 RED, 2 CYAN).
        // The cast/attack/breath/feed bar. For a cast server sends it ONLY when
        // hitTime > 410 (CreatureCast.doCast) — below that retail shows no bar
        // at all, which is why toggles and instant skills (hitTime 0) must not
        // draw one. Times are milliseconds.
        const color = r.readD();
        const time = r.readD();
        const maxTime = r.readD();
        this.emit('gauge', { color, time, maxTime });
        break;
      }
      case 0x1b: { // ItemList: H showWindow, H count, per item see parseItem*
        r.readH(); // showWindow
        const count = r.readH();
        const items = [];
        for (let i = 0; i < count; i++) items.push(parseItemEntry(r, false));
        this.emit('itemList', items);
        break;
      }
      case 0x11: { // BuyList (merchant shop): D money, D listId, H count,
        // per item: H type1, D objectId (0 in a shop), D itemId, D count,
        // H type2, H custom1, D bodyPart, H enchant, D 0, D price(taxed).
        // money is a long cut to 32 bits: unsigned keeps it positive to 4.29 bi.
        const money = r.readD() >>> 0;
        const listId = r.readD();
        const count = r.readH();
        const items = [];
        // BRProject counts sold-out limited products but does not write them (32 bytes each)
        for (let i = 0; i < count && r.remaining() >= 32; i++) {
          r.readH(); // type1
          r.readD(); // objectId
          const itemId = r.readD();
          const cnt = r.readD();
          r.readH(); r.readH(); // type2, 0
          r.readD(); // bodyPart
          r.readH(); r.readH(); r.readH(); // 0,0,0
          const price = r.readD();
          items.push({ itemId, count: cnt, price });
        }
        this.emit('buyList', { money, listId, items });
        break;
      }
      case 0x10: { // SellList (player sellables): D money, D 0, H count,
        // per item: H type1, D objectId, D itemId, D count, H type2,
        // H custom1, D bodyPart, H enchant, H custom2, H 0, D price(ref/2)
        const money = r.readD() >>> 0;
        r.readD(); // 0
        const count = r.readH();
        const items = [];
        for (let i = 0; i < count; i++) {
          r.readH(); // type1
          const objectId = r.readD();
          const itemId = r.readD();
          const cnt = r.readD();
          r.readH(); r.readH(); // type2, custom1
          r.readD(); // bodyPart
          const enchant = r.readH();
          r.readH(); r.readH(); // custom2, 0
          const price = r.readD();
          items.push({ objectId, itemId, count: cnt, price, enchant });
        }
        this.emit('sellList', { money, items });
        break;
      }
      case 0x41: // WarehouseDepositList (own inventory, deposit-eligible)
        this._parseWhList(r, 'whDepositList');
        break;
      case 0x42: // WarehouseWithdrawList (active warehouse contents)
        this._parseWhList(r, 'whWithdrawList');
        break;
      case 0xd0: { // MultiSellList: D listId, D page, D finished, D pageSize,
        // D count, per entry: D entryId, D 0, D 0, C stackable, H products,
        // H ingredients; per product: H itemId, D bodyPart, H type2, D count,
        // H enchant, D 0, D 0; per ingredient: H itemId, H type2, D count,
        // H enchant, D 0, D 0. Paginated (MultisellData.PAGE_SIZE = 40):
        // accumulate pages and emit the full list once `finished` arrives.
        const listId = r.readD();
        const page = r.readD();
        const finished = r.readD();
        r.readD(); // pageSize
        const count = r.readD();
        const entries = [];
        for (let i = 0; i < count; i++) {
          const entryId = r.readD();
          r.readD(); r.readD(); // C6 dwords
          const stackable = r.readC() === 1;
          const nProd = r.readH();
          const nIng = r.readH();
          const products = [];
          for (let j = 0; j < nProd; j++) {
            const itemId = r.readH();
            r.readD(); // bodyPart
            r.readH(); // type2
            const cnt = r.readD();
            const enchant = r.readH();
            r.readD(); r.readD(); // augment, mana left
            products.push({ itemId, count: cnt, enchant });
          }
          const ingredients = [];
          for (let j = 0; j < nIng; j++) {
            const itemId = r.readH();
            r.readH(); // type2
            const cnt = r.readD();
            const enchant = r.readH();
            r.readD(); r.readD(); // augment, mana left
            ingredients.push({ itemId, count: cnt, enchant });
          }
          entries.push({ entryId, stackable, products, ingredients });
        }
        if (page <= 1 || !this._multiSellBuf || this._multiSellBuf.listId !== listId)
          this._multiSellBuf = { listId, entries: [] };
        this._multiSellBuf.entries.push(...entries);
        if (finished === 1) {
          this.emit('multiSellList', { listId, items: this._multiSellBuf.entries });
          this._multiSellBuf = null;
        }
        break;
      }
      case 0x27: { // InventoryUpdate (player): H count, per item H change + entry
        const count = r.readH();
        const updated = [];
        for (let i = 0; i < count; i++) {
          const change = r.readH(); // ItemState ordinal: 0 unchanged, 1 added, 2 modified, 3 removed
          updated.push({ change, ...parseItemEntry(r, true) });
        }
        this.emit('invUpdate', updated);
        break;
      }
      case 0x0f: { // NpcHtmlMessage: D objectId, S html, D itemId (villager
        // dialogs, .menu, teleporters, shops)
        const objectId = r.readD();
        const html = r.readS();
        const itemId = r.remaining() >= 4 ? r.readD() : 0;
        this.emit('html', { objectId, html, itemId });
        break;
      }
      // --------------------------------------------------- M17: tutorial
      case 0xa0: { // TutorialShowHtml: S html (serverpackets/
        // TutorialShowHtml.java). Sent by the Tutorial feature script on a
        // new char's first EnterWorld (~10s timer) and on TE/QM/CE events.
        this.emit('tutorialHtml', r.readS());
        break;
      }
      case 0xa1: // TutorialShowQuestionMark: D markId — blink the "?" icon;
        // clicking it answers with RequestTutorialQuestionMark(0x7d).
        this.emit('tutorialQuestionMark', r.readD());
        break;
      case 0xa2: // TutorialEnableClientEvent: D eventId — arms client-side
        // reporting of a UI event (answered with 0x7e).
        this.emit('tutorialEvent', r.readD());
        break;
      case 0xa3: // TutorialCloseHtml: empty (STATIC_PACKET) — close the
        // tutorial window.
        this.emit('tutorialCloseHtml');
        break;
      case 0x25: // ActionFailed (no payload)
        this.emit('actionFailed');
        break;
      case 0x2d: { // SocialAction: D objectId, D actionId
        const id = r.readD();
        const actionId = r.readD();
        this.emit('socialAction', { id, actionId });
        break;
      }
      case 0x2e: { // Original ChangeMoveType: D objectId, D moveType, D Environment
        const id = r.readD();
        const running = r.readD();
        // Native OnChangeMoveType conditionally writes this signed value to
        // Pawn.Environment (+0x778). Preserve the input, not an inferred swim
        // flag or effective actor value: unchanged moveType skips that store.
        const environmentRaw = r.readD();
        this.emit('changeMove', { id, running, environmentRaw });
        break;
      }
      case 0x2f: { // ChangeWaitType: D objectId, D waitType (0 sit, 1 stand,
        // 2 start fake death, 3 stop fake death), D x,y,z
        const id = r.readD();
        const waitType = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        this.emit('changeWait', { id, waitType, x, y, z });
        break;
      }
      case 0x80: { // QuestList: H count, per quest D questId, D flags.
        // flags (QuestState.calculateFlags): while active =
        // ((1 << cond) - 1) | 0x80000000 — bit31 = started, low bits = cond.
        const count = r.readH();
        const quests = [];
        for (let i = 0; i < count; i++) quests.push({ id: r.readD(), flags: r.readD() });
        this.emit('questList', quests);
        break;
      }
      case 0x98: { // PlaySound: original dSdddddd (including the final delay).
        // Preserve every wire field. Original mode 0 uses the local pawn;
        // mode 1/2 are separate music/voice paths, not generic UI sounds.
        const soundType = r.readD();
        const sound = r.readS();
        const objectFlag = r.readD(); const objectId = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        const delay = r.readD();
        if (r.remaining() !== 0) throw new RangeError('invalid PlaySound packet length');
        this.emit('playSound', { soundType, sound, objectFlag, objectId, x, y, z, delay });
        break;
      }
      // ------------------------------------------------------ M9: party
      case 0x39: { // AskJoinParty (invite prompt): S requestorName, D lootRule
        const from = r.readS();
        const lootRule = r.readD();
        this.emit('partyAsk', { from, lootRule });
        break;
      }
      case 0x3a: { // JoinParty (result to requestor): D response
        this.emit('partyJoinResult', r.readD());
        break;
      }
      case 0x4e: { // PartySmallWindowAll: D leaderId, D lootRule, D count
        // (EXCLUDES the receiver), per member: D objectId, S name, D cp,
        // D maxCp, D hp, D maxHp, D mp, D maxMp, D level, D classId, D 0, D race
        const leaderId = r.readD();
        const lootRule = r.readD();
        const count = r.readD();
        const members = [];
        for (let i = 0; i < count; i++) members.push(parsePartyMember(r, true));
        this.emit('partyAll', { leaderId, lootRule, members });
        break;
      }
      case 0x4f: { // PartySmallWindowAdd: D leaderId, D lootRule, member
        // (same minus race: ends with D 0, D 0)
        const leaderId = r.readD();
        const lootRule = r.readD();
        const member = parsePartyMember(r, false);
        this.emit('partyAdd', { leaderId, lootRule, member });
        break;
      }
      case 0x50: // PartySmallWindowDeleteAll: empty
        this.emit('partyDeleteAll');
        break;
      case 0x51: { // PartySmallWindowDelete: D objectId, S name
        const id = r.readD();
        const name = r.readS();
        this.emit('partyDelete', { id, name });
        break;
      }
      case 0x52: { // PartySmallWindowUpdate (member status): D objectId,
        // S name, D cp, D maxCp, D hp, D maxHp, D mp, D maxMp, D level, D classId
        const id = r.readD();
        const name = r.readS();
        const cp = r.readD(); const maxCp = r.readD();
        const hp = r.readD(); const maxHp = r.readD();
        const mp = r.readD(); const maxMp = r.readD();
        const level = r.readD(); const classId = r.readD();
        this.emit('partyUpdate', { id, name, cp, maxCp, hp, maxHp, mp, maxMp, level, classId });
        break;
      }
      // ------------------------------------------------------ M14: clan
      case 0x32: { // AskJoinPledge (invite prompt): D requestorObjId, S pledgeName
        const fromId = r.readD();
        const clanName = r.readS();
        this.emit('clanAsk', { fromId, clanName });
        break;
      }
      case 0x33: { // JoinPledge (to the new member on accept): D clanId
        this.emit('clanJoined', r.readD());
        break;
      }
      case 0x53: { // PledgeShowMemberListAll: D subFlag, D clanId,
        // D pledgeType, S pledgeName, S leaderName, D crestId, D level,
        // D castleId, D clanHallId, D rank, D reputation, D dissolution,
        // D 0, D allyId, S allyName, D allyCrestId, D atWar, D count,
        // per member: S name, D level, D classId, D sex, D race,
        // D onlineObjId (0 = offline), D hasSponsor
        r.readD(); // subFlag (0 = main clan view)
        const clanId = r.readD();
        const pledgeType = r.readD();
        const name = r.readS();
        const leaderName = r.readS();
        const crestId = r.readD();
        const level = r.readD();
        r.readD(); r.readD(); r.readD(); // castle, hall, rank
        const reputation = r.readD(); // original PledgeInfo+0x74 / ClanNameValue
        r.readD(); r.readD(); // dissolution, 0
        const allyId = r.readD();
        const allyName = r.readS();
        r.readD(); // allyCrestId
        r.readD(); // atWar
        const count = r.readD();
        // Every member needs at least an empty UTF-16 name (2 bytes) plus
        // six int32 fields. Bound by this packet, not a gameplay clan cap.
        if (count < 0 || count * 26 > r.remaining())
          throw new RangeError('invalid PledgeShowMemberListAll member count');
        const members = [];
        for (let i = 0; i < count; i++) {
          members.push(parsePledgeMember(r));
          r.readD(); // hasSponsor
        }
        if (r.remaining() !== 0)
          throw new RangeError('invalid PledgeShowMemberListAll packet length');
        this.emit('clanAll', { clanId, pledgeType, name, leaderName, crestId, level, reputation, allyId, allyName, members });
        break;
      }
      case 0x54: { // PledgeShowMemberListUpdate (member login/status
        // refresh): S name, D level, D classId, D sex, D race,
        // D onlineObjId, D pledgeType, D hasSponsor
        const member = parsePledgeMember(r);
        member.pledgeType = r.readD();
        r.readD(); // hasSponsor
        this.emit('clanMemberUpdate', member);
        break;
      }
      case 0x55: { // PledgeShowMemberListAdd (a member joined): S name,
        // D level, D classId, D sex, D race, D onlineObjId, D pledgeType
        const member = parsePledgeMember(r);
        member.pledgeType = r.readD();
        this.emit('clanMemberAdd', member);
        break;
      }
      case 0x56: { // PledgeShowMemberListDelete: S name
        this.emit('clanMemberDelete', r.readS());
        break;
      }
      case 0x82: // PledgeShowMemberListDeleteAll: empty — you left / were
        // ousted / the clan was dissolved (STATIC_PACKET).
        this.emit('clanDeleteAll');
        break;
      case 0x83: { // PledgeInfo (answer to RequestPledgeInfo): D clanId,
        // S name, S allyName
        const id = r.readD();
        const name = r.readS();
        const allyName = r.readS();
        this.emit('clanPledgeInfo', { id, name, allyName });
        break;
      }
      case 0x88: { // PledgeShowInfoUpdate (broadcast on join/level/crest
        // changes): D clanId, D crestId, D level, D castleId, D clanHallId,
        // D rank, D reputation, D dissolution, D 0, D allyId, S allyName,
        // D allyCrestId, D atWar. NO clan name / leader name.
        const clanId = r.readD();
        const crestId = r.readD();
        const level = r.readD();
        r.readD(); r.readD(); r.readD(); // castle, hall, rank
        const reputation = r.readD(); // original seventh int32 / ClanNameValue
        r.readD(); r.readD(); // dissolution, 0
        const allyId = r.readD();
        const allyName = r.readS();
        r.readD(); // allyCrestId
        r.readD(); // atWar
        if (r.remaining() !== 0)
          throw new RangeError('invalid PledgeShowInfoUpdate packet length');
        this.emit('clanInfoUpdate', { clanId, crestId, level, reputation, allyId, allyName });
        break;
      }
      case 0x6c: { // PledgeCrest: D crestId, D length, B data (raw DDS —
        // CrestCache stores .dds files; 0 length when no crest)
        const crestId = r.readD();
        const length = r.readD();
        const data = length > 0 ? Buffer.from(r.readB(length)) : null;
        this.emit('clanCrest', { id: crestId, data });
        break;
      }
      case 0xcd: { // PledgeStatusChanged (rides RequestPledgeInfo answers):
        // D leaderId, D clanId, D crestId, D allyId, D allyCrestId, D 0, D 0
        const leaderId = r.readD();
        const clanId = r.readD();
        const crestId = r.readD();
        const allyId = r.readD();
        r.readD(); r.readD(); r.readD(); // allyCrestId, 0, 0
        this.emit('clanStatusChanged', { leaderId, clanId, crestId, allyId });
        break;
      }
      // ------------------------------------------------------ M12: trade
      case 0x5e: { // SendTradeRequest (ask prompt): D senderObjectId
        this.emit('tradeAsk', { fromId: r.readD() });
        break;
      }
      case 0x1e: { // TradeStart (session opens): D partnerObjectId, H count,
        // per item the shared trade entry (own tradable inventory snapshot)
        const partnerId = r.readD();
        const count = r.readH();
        const items = [];
        for (let i = 0; i < count; i++) items.push(parseTradeItem(r));
        this.emit('tradeStart', { partnerId, items });
        break;
      }
      case 0x20: { // TradeOwnAdd (own offer changed): H count(1), entries
        const count = r.readH();
        const items = [];
        for (let i = 0; i < count; i++) items.push(parseTradeItem(r));
        this.emit('tradeOwnAdd', items);
        break;
      }
      case 0x21: { // TradeOtherAdd (partner offer changed): same layout
        const count = r.readH();
        const items = [];
        for (let i = 0; i < count; i++) items.push(parseTradeItem(r));
        this.emit('tradeOtherAdd', items);
        break;
      }
      case 0x22: { // SendTradeDone (session closes): D value
        // 1 = exchange done, 0 = cancelled/failed
        this.emit('tradeEnd', { success: r.readD() === 1 });
        break;
      }
      case 0x75: // TradePressOwnOk: empty — you pressed confirm (phase 1)
        this.emit('tradePressOwnOk');
        break;
      case 0x7c: // TradePressOtherOk: empty — partner pressed confirm
        this.emit('tradePressOtherOk');
        break;
      // ------------------------------------------- M13: private stores
      case 0x9a: { // PrivateStoreManageListSell (own manage view):
        // D objectId, D packageSale, D adena, D sellableCount, per item
        // D type2, D objectId, D itemId, D count, H 0, H enchant, H 0,
        // D bodyPart, D price; then D storeCount + same + D referencePrice
        const objectId = r.readD();
        const packageSale = r.readD() === 1;
        const adena = r.readD();
        const sellableCount = r.readD();
        const sellables = [];
        for (let i = 0; i < sellableCount; i++) sellables.push(parseStoreSellEntry(r));
        const storeCount = r.readD();
        const items = [];
        for (let i = 0; i < storeCount; i++) {
          const it = parseStoreSellEntry(r);
          it.storePrice = r.readD(); // reference price
          items.push(it);
        }
        this.emit('storeManageSell', { objectId, packageSale, adena, sellables, items });
        break;
      }
      case 0x9b: { // PrivateStoreListSell (observer view of a sell-store):
        // D storePlayerId, D packageSale, D viewerAdena, D count, per item
        // same as manage entry + D price, D referencePrice
        const storeId = r.readD();
        const packageSale = r.readD() === 1;
        const adena = r.readD();
        const count = r.readD();
        const items = [];
        for (let i = 0; i < count; i++) {
          const it = parseStoreSellEntry(r);
          it.storePrice = r.readD(); // reference price
          items.push(it);
        }
        this.emit('storeListSell', { storeId, packageSale, adena, items });
        break;
      }
      case 0x9c: { // PrivateStoreMsgSell (store title): D objectId, S title
        const id = r.readD();
        const title = r.readS();
        this.emit('storeTitle', { id, type: 'sell', title });
        break;
      }
      case 0xb7: { // PrivateStoreManageListBuy (own manage view):
        // D objectId, D adena, D buyableCount, per item D itemId, H enchant,
        // D count, D referencePrice, H 0, D bodyPart, H type2; then D
        // storeCount, per item D itemId, H enchant, D quantity, D refPrice,
        // H 0, D bodyPart, H type2, D price, D refPrice
        const objectId = r.readD();
        const adena = r.readD();
        const buyableCount = r.readD();
        const buyables = [];
        for (let i = 0; i < buyableCount; i++) buyables.push(parseStoreBuyRefEntry(r));
        const storeCount = r.readD();
        const items = [];
        for (let i = 0; i < storeCount; i++) {
          const it = parseStoreBuyRefEntry(r);
          it.price = r.readD();
          it.storePrice = r.readD(); // reference price
          items.push(it);
        }
        this.emit('storeManageBuy', { objectId, adena, buyables, items });
        break;
      }
      case 0xb8: { // PrivateStoreListBuy (observer view of a buy-store):
        // D storePlayerId, D viewerAdena, D count, per item D objectId,
        // D itemId, H enchant, D count, D refPrice, H 0, D bodyPart,
        // H type2, D price, D quantity. objectIds are the VIEWER's own
        // items (getAvailableItems intersects with the viewer inventory).
        const storeId = r.readD();
        const adena = r.readD();
        const count = r.readD();
        const items = [];
        for (let i = 0; i < count; i++) {
          const objectId = r.readD();
          const itemId = r.readD();
          const enchant = r.readH();
          const cnt = r.readD();
          const storePrice = r.readD(); // reference price
          r.readH(); // 0
          const slot = r.readD(); // bodyPart
          r.readH(); // type2
          const price = r.readD();
          const quantity = r.readD();
          items.push({ objectId, itemId, enchant, count: cnt, price, quantity, storePrice, slot });
        }
        this.emit('storeListBuy', { storeId, adena, items });
        break;
      }
      case 0xb9: { // PrivateStoreMsgBuy (store title): D objectId, S title
        const id = r.readD();
        const title = r.readS();
        this.emit('storeTitle', { id, type: 'buy', title });
        break;
      }
      // -------------------------------------------- M10: buffs & cooldowns
      case 0x7f: { // AbnormalStatusUpdate: H count, per effect
        // D skillId, H level, D duration (seconds; -1 = toggle/infinite).
        // Built fresh with ALL current effects on every add/remove — i.e. a
        // FULL SNAPSHOT each time (EffectList.updateEffectIcons).
        const count = r.readH();
        const effects = [];
        for (let i = 0; i < count; i++) {
          const skillId = r.readD();
          const level = r.readH();
          const duration = r.readD();
          effects.push({ skillId, level, duration });
        }
        this.emit('abnormal', effects);
        break;
      }
      case 0xc1: { // SkillCoolTime: D count, per skill D skillId, D level,
        // D reuse/1000 (seconds), D remaining/1000 (seconds)
        const count = r.readD();
        const skills = [];
        for (let i = 0; i < count; i++) {
          const id = r.readD();
          const level = r.readD();
          const reuse = r.readD();
          const remaining = r.readD();
          skills.push({ id, level, reuse, remaining });
        }
        this.emit('coolTime', skills);
        break;
      }
      case 0x0b: { // SpawnItem (ground drop)
        const id = r.readD();
        const itemId = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        r.readD(); // stackable flag
        const count = r.readD();
        r.readD(); // 0
        this.emit('drop', { id, itemId, count, x, y, z, dropperId: null, thrown: false });
        break;
      }
      case 0x0c: { // DropItem (monster/player drop: thrown from the dropper)
        const dropperId = r.readD();
        const id = r.readD();
        const itemId = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        r.readD(); // stackable flag
        const count = r.readD();
        r.readD(); // 1
        this.emit('drop', { id, itemId, count, x, y, z, dropperId, thrown: true });
        break;
      }
      case 0x0d: { // GetItem: D player, D item object, D x, D y, D z
        const id = r.readD();
        const itemObjId = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        this.emit('getItem', { id, itemObjId, x, y, z });
        break;
      }
      case 0x03: // CharInfo (other player)
        this.emit('charInfo', parseCharInfo(r));
        break;
      case 0x16: // NpcInfo
        this.emit('npcInfo', parseNpcInfo(r));
        break;
      case 0x01: { // MoveToLocation
        const id = r.readD();
        const tx = r.readD(); const ty = r.readD(); const tz = r.readD();
        const cx = r.readD(); const cy = r.readD(); const cz = r.readD();
        this.emit('move', { id, tx, ty, tz, x: cx, y: cy, z: cz });
        break;
      }
      case 0x12: { // DeleteObject
        this.emit('delete', r.readD());
        break;
      }
      // ---------------------------------------------------------------
      // The five combat packets that used to fall through to packetLog.
      // MoveToPawn is the ONE that produced the "ghost NPC": PlayerAI's
      // thinkAttack answers an out-of-range AttackRequest with
      //   maybeMoveToPawn(target, physicalAttackRange, shift) -> MoveToPawn
      //   -> return;
      // and NOTHING else — no Attack, no ActionFailed, no SystemMessage.
      // Measured live (gateway/test/repro-ghost-pair.js, GW_TRACE=1): every
      // out-of-range swing is answered by exactly one 0x60 and nothing more,
      // and the same objectId answers normally once the character is walked
      // into melee range. Dropping 0x60 is therefore what turned "this mob is
      // too far away, your character is running to it" into total silence.
      case 0x60: { // MoveToPawn: D objectId, D targetId, D distance, D x, D y, D z
        const id = r.readD();
        const targetId = r.readD();
        const distance = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        this.emit('moveToPawn', { id, targetId, distance, x, y, z });
        break;
      }
      case 0x2a: { // TargetUnselected: D objectId (the CREATURE whose target
        // was cleared — TargetUnselected(Creature character) writes
        // character.getObjectId()), D x, D y, D z.
        const id = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        this.emit('targetUnselected', { id, x, y, z });
        break;
      }
      case 0x2b: { // AutoAttackStart: D objectId
        this.emit('autoAttack', { id: r.readD(), on: true });
        break;
      }
      case 0x2c: { // AutoAttackStop: D objectId
        this.emit('autoAttack', { id: r.readD(), on: false });
        break;
      }
      case 0xc5: // BRProject
      case 0xd4: { // FlyToLocation (server): D objectId, D dest x/y/z, D origin x/y/z, D FlyType
        if (r.remaining() !== 32) break; // 0xD4 is also Dice (six D) on both servers
        const id = r.readD();
        const tx = r.readD(); const ty = r.readD(); const tz = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        const flyType = r.readD(); // 0 THROW_UP, 1 THROW_HORIZONTAL, 2 DUMMY, 3 CHARGE, 4 NONE
        this.emit('flyTo', { id, tx, ty, tz, x, y, z, flyType });
        break;
      }
      case 0x47: { // StopMove: D objectId, D x, D y, D z, D heading
        const id = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        const heading = r.readD();
        this.emit('stopMove', { id, x, y, z, heading });
        break;
      }
      case 0x02: { // NpcSay (server s2c/NpcSay): D objectId, D chatType, D npcId+1000000, S x5
        // Fala de NPC/monstro (andarilhos, IAs que falam). O Interlude lê só a
        // primeira string; as outras 4 são parâmetros do NpcString.
        const objectId = r.readD();
        const chatType = r.readD();
        const npcId = r.readD() - 1000000;
        const text = r.remaining() > 1 ? r.readS() : '';
        if (text) this.emit('npcSay', { objectId, chatType, npcId, text });
        break;
      }
      case 0x4a: { // CreatureSay
        const objectId = r.readD();
        const channel = r.readD();
        if (r.remaining() === 8) {
          r.readD(); r.readD(); // sysString/sysMsg variant, not chat text
          break;
        }
        const name = r.readS();
        const text = r.readS();
        this.emit('say', { objectId, channel, name, text });
        break;
      }
      case 0x28: { // TeleportToLocation
        const id = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        r.readD(); // fast teleport flag
        this.emit('teleport', { id, x, y, z });
        break;
      }
      // ---- Vehicles (boats) — server s2c Vehicle*/GetOn/GetOff/*InVehicle ----
      case 0x59: { // VehicleInfo: D boatId, D x, D y, D z, D heading
        const boatId = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        const heading = r.readD();
        this.emit('vehicle', { kind: 'info', boatId, x, y, z, heading });
        break;
      }
      case 0x5a: { // VehicleDeparture: D boatId, D moveSpeed, D rotSpeed, D destX, D destY, D destZ
        const boatId = r.readD();
        const moveSpeed = r.readD(); const rotSpeed = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        this.emit('vehicle', { kind: 'departure', boatId, moveSpeed, rotSpeed, x, y, z });
        break;
      }
      case 0x5b: { // VehicleCheckLocation: D boatId, D x, D y, D z, D heading
        const boatId = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        const heading = r.readD();
        this.emit('vehicle', { kind: 'check', boatId, x, y, z, heading });
        break;
      }
      case 0x5c: { // GetOnVehicle: D charId, D boatId, D relX, D relY, D relZ
        const id = r.readD(); const boatId = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        this.emit('vehicle', { kind: 'getOn', id, boatId, x, y, z });
        break;
      }
      case 0x5d: { // GetOffVehicle: D charId, D boatId, D x, D y, D z (world)
        const id = r.readD(); const boatId = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        this.emit('vehicle', { kind: 'getOff', id, boatId, x, y, z });
        break;
      }
      case 0x71: { // MoveToLocationInVehicle: D charId, D boatId, D dest rel xyz, D origin rel xyz
        const id = r.readD(); const boatId = r.readD();
        const tx = r.readD(); const ty = r.readD(); const tz = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        this.emit('vehicle', { kind: 'move', id, boatId, tx, ty, tz, x, y, z });
        break;
      }
      case 0x72: { // StopMoveToLocationInVehicle: D charId, D boatId, D rel xyz, D heading
        const id = r.readD(); const boatId = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        const heading = r.readD();
        this.emit('vehicle', { kind: 'stop', id, boatId, x, y, z, heading });
        break;
      }
      case 0x73: { // ValidateLocationInVehicle: D charId, D boatId, D rel xyz, D heading
        const id = r.readD(); const boatId = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        const heading = r.readD();
        this.emit('vehicle', { kind: 'validate', id, boatId, x, y, z, heading });
        break;
      }
      case 0xba: { // VehicleStart: D boatId, D runState
        const boatId = r.readD();
        const runState = r.readD();
        this.emit('vehicle', { kind: 'start', boatId, runState });
        break;
      }
      // ---- Doors / siege objects / relation ----
      case 0x4c: { // DoorInfo. server: D objId, D doorId, D autoAttackable, D 1, D isClosed, D curHp, D maxHp, D showHp, D damage
        // BRProject: D objId, D doorId, D showHp, D 1, D isClosed, D maxHp, D curHp, D 0, D 0
        const objId = r.readD(); const doorId = r.readD();
        const autoAttackable = r.readD(); r.readD();
        const isClosed = r.readD();
        const hpA = r.readD(); const hpB = r.readD();
        const showHp = r.readD(); const damage = r.readD();
        // hp never exceeds maxHp, so the order comes from the values. A server door that
        // hides its hp is never attackable (DoorInstance.isInvul), so OR-ing is exact.
        this.emit('door', { kind: 'info', objId, doorId, autoAttackable, closed: isClosed !== 0,
          curHp: Math.min(hpA, hpB), maxHp: Math.max(hpA, hpB), showHp: showHp !== 0 || autoAttackable !== 0, damage });
        break;
      }
      case 0x4d: { // DoorStatusUpdate: D objId, D isClosed, D damage, D autoAttackable, D doorId, D maxHp, D curHp
        const objId = r.readD(); const isClosed = r.readD(); const damage = r.readD();
        const autoAttackable = r.readD(); const doorId = r.readD();
        const maxHp = r.readD(); const curHp = r.readD();
        this.emit('door', { kind: 'status', objId, doorId, autoAttackable, closed: isClosed !== 0, curHp, maxHp, damage });
        break;
      }
      case 0x99: { // StaticObject: D staticId, D objId
        const staticId = r.readD(); const objId = r.readD();
        this.emit('staticObject', { staticId, objId });
        break;
      }
      case 0xce: { // RelationChanged: D objId, D relation, D autoAttackable, D karma, D pvpFlag
        const id = r.readD(); const relation = r.readD(); const autoAttackable = r.readD();
        const karma = r.readD(); const pvpFlag = r.readD();
        this.emit('relation', { id, relation, autoAttackable: autoAttackable !== 0, karma, pvpFlag });
        break;
      }
      case 0x61: { // ValidateLocation
        const id = r.readD();
        const x = r.readD(); const y = r.readD(); const z = r.readD();
        const heading = r.readD();
        this.emit('validate', { id, x, y, z, heading });
        break;
      }
      // Extended server packets. server writes 0xFE followed by an H sub-opcode
      // (the client->server direction uses 0xD0 instead — they are NOT the
      // same number, which is the easiest way to get this wrong).
      case 0xfe: {
        const sub = r.readH();
        switch (sub) {
          case MARKET_EX_ID: // cliente market (server ExMarketData): S json
            this.emit('market', readMarketData(r));
            break;
          case 0x2e:
            this.emit('storageMaxCount', readStorageMaxCount(r));
            break;
          case 0x32: { // ExSetCompassZoneCode: D zone (12 peace, 11 siege, 14 pvp, 15 field...)
            this.emit('zone', { code: r.readD() });
            break;
          }
          case 0x1a: { // ExShowQuestMark: original signed D questId.
            if (r.remaining() !== 4) throw new RangeError('invalid ExShowQuestMark length');
            this.emit('questMark', { questId: r.readD() });
            break;
          }
          case 0x12: {   // ExAutoSoulShot: D itemId, D type (1 on / 0 off)
            const itemId = r.readD();
            const enabled = r.readD() === 1;
            this.emit('autoShot', { itemId, enabled });
            break;
          }
          case 0x38: { // ExShowScreenMessage: D type, D sysMsgId, D pos, D unk1, D size, D unk2, D unk3, D effect, D time, D unk4, S text
            const type = r.readD();
            const sysMsgId = r.readD();
            const position = r.readD();
            r.readD(); // unk1
            const size = r.readD();
            r.readD(); r.readD(); // unk2, unk3
            const effect = r.readD();
            const time = r.readD();
            r.readD(); // unk4
            const text = r.readS();
            this.emit('screenMessage', { type, sysMsgId, position, size, effect, time, text });
            break;
          }
          case 0x40: { // ExRedSky: D duration
            const duration = r.readD();
            this.emit('redSky', { duration });
            break;
          }
          case 0x4b: { // ExDuelAskStart: S requestor, D isPartyDuel
            const requestor = r.readS();
            const isPartyDuel = r.readD() === 1;
            this.emit('duelAsk', { requestor, isPartyDuel });
            break;
          }
          case 0x4c: { // ExDuelReady: D isPartyDuel
            const isPartyDuel = r.readD() === 1;
            this.emit('duelReady', { isPartyDuel });
            break;
          }
          case 0x4d: { // ExDuelStart: D isPartyDuel
            const isPartyDuel = r.readD() === 1;
            this.emit('duelStart', { isPartyDuel });
            break;
          }
          case 0x4e: { // ExDuelEnd: D isPartyDuel
            const isPartyDuel = r.readD() === 1;
            this.emit('duelEnd', { isPartyDuel });
            break;
          }
          case 0x4f: { // ExDuelUpdateUserInfo
            const name = r.readS();
            const objId = r.readD();
            const classId = r.readD();
            const level = r.readD();
            const curHp = r.readD();
            const maxHp = r.readD();
            const curMp = r.readD();
            const maxMp = r.readD();
            const curCp = r.readD();
            const maxCp = r.readD();
            this.emit('duelUpdateUserInfo', { name, objId, classId, level, curHp, maxHp, curMp, maxMp, curCp, maxCp });
            break;
          }
          default:
            this.packetLog.set(`fe:${sub}`, (this.packetLog.get(`fe:${sub}`) || 0) + 1);
            this.emit('packet', `fe:${sub}`);
        }
        break;
      }
      default:
        this.packetLog.set(op, (this.packetLog.get(op) || 0) + 1);
        this.emit('packet', op);
    }
  }

  /**
   * RequestAction (0x45)
   */
  requestAction() {
    return this.sendRequest('RequestAction', {});
  }

  /**
   * RequestActionList (0x45)
   */
  requestActionList() {
    return this.sendRequest('RequestActionList', {});
  }

  /**
   * RequestAddTradeItem (0x16)
   */
  requestAddTradeItem() {
    return this.sendRequest('RequestAddTradeItem', {});
  }

  /**
   * RequestAskJoinPartyRoom (0xd0)
   */
  requestAskJoinPartyRoom() {
    return this.sendRequest('RequestAskJoinPartyRoom', {});
  }

  /**
   * RequestAssist (0x04)
   */
  requestAssist() {
    return this.sendRequest('RequestAssist', {});
  }

  /**
   * RequestAssistFunction (0x04)
   */
  requestAssistFunction() {
    return this.sendRequest('RequestAssistFunction', {});
  }

  /**
   * RequestAttack (0x0a)
   */
  requestAttack() {
    return this.sendRequest('RequestAttack', {});
  }

  /**
   * RequestBBSBoard (0x22)
   */
  requestBBSBoard() {
    return this.sendRequest('RequestBBSBoard', {});
  }

  /**
   * RequestBanFromPartyRoom (0xd0)
   */
  requestBanFromPartyRoom() {
    return this.sendRequest('RequestBanFromPartyRoom', {});
  }

  /**
   * RequestBotCheck (0x21)
   */
  requestBotCheck() {
    return this.sendRequest('RequestBotCheck', {});
  }

  /**
   * RequestBuySeed (0xc4)
   */
  requestBuySeed() {
    return this.sendRequest('RequestBuySeed', {});
  }

  /**
   * RequestBypassToServer (0x21)
   */
  requestBypassToServer() {
    return this.sendRequest('RequestBypassToServer', {});
  }

  /**
   * RequestCastleSiegeAttackerList (0xa2)
   */
  requestCastleSiegeAttackerList() {
    return this.sendRequest('RequestCastleSiegeAttackerList', {});
  }

  /**
   * RequestCastleSiegeDefenderList (0xa3)
   */
  requestCastleSiegeDefenderList() {
    return this.sendRequest('RequestCastleSiegeDefenderList', {});
  }

  /**
   * RequestChangePetName (0x89)
   */
  requestChangePetName() {
    return this.sendRequest('RequestChangePetName', {});
  }

  /**
   * RequestClanAskJoin (0x24)
   */
  requestClanAskJoin() {
    return this.sendRequest('RequestClanAskJoin', {});
  }

  /**
   * RequestClanAssignPupil (0xd0)
   */
  requestClanAssignPupil() {
    return this.sendRequest('RequestClanAssignPupil', {});
  }

  /**
   * RequestClanAuth (0xd0)
   */
  requestClanAuth() {
    return this.sendRequest('RequestClanAuth', {});
  }

  /**
   * RequestClanChangeGrade (0xd0)
   */
  requestClanChangeGrade() {
    return this.sendRequest('RequestClanChangeGrade', {});
  }

  /**
   * RequestClanChangeNickName (0xd0)
   */
  requestClanChangeNickName() {
    return this.sendRequest('RequestClanChangeNickName', {});
  }

  /**
   * RequestClanDeclareWar (0xd0)
   */
  requestClanDeclareWar() {
    return this.sendRequest('RequestClanDeclareWar', {});
  }

  /**
   * RequestClanDeclareWarWidhClanName (0xd0)
   */
  requestClanDeclareWarWidhClanName() {
    return this.sendRequest('RequestClanDeclareWarWidhClanName', {});
  }

  /**
   * RequestClanDeletePupil (0xd0)
   */
  requestClanDeletePupil() {
    return this.sendRequest('RequestClanDeletePupil', {});
  }

  /**
   * RequestClanExpelMember (0x27)
   */
  requestClanExpelMember() {
    return this.sendRequest('RequestClanExpelMember', {});
  }

  /**
   * RequestClanGradeList (0xd0)
   */
  requestClanGradeList() {
    return this.sendRequest('RequestClanGradeList', {});
  }

  /**
   * RequestClanLeave (0x26)
   */
  requestClanLeave() {
    return this.sendRequest('RequestClanLeave', {});
  }

  /**
   * RequestClanMemberAuth (0xd0)
   */
  requestClanMemberAuth() {
    return this.sendRequest('RequestClanMemberAuth', {});
  }

  /**
   * RequestClanMemberInfo (0xd0)
   */
  requestClanMemberInfo() {
    return this.sendRequest('RequestClanMemberInfo', {});
  }

  /**
   * RequestClanRegisterCrest (0x68)
   */
  requestClanRegisterCrest() {
    return this.sendRequest('RequestClanRegisterCrest', {});
  }

  /**
   * RequestClanRegisterEmblem (0x68)
   */
  requestClanRegisterEmblem() {
    return this.sendRequest('RequestClanRegisterEmblem', {});
  }

  /**
   * RequestClanReorganizeMember (0xd0)
   */
  requestClanReorganizeMember() {
    return this.sendRequest('RequestClanReorganizeMember', {});
  }

  /**
   * RequestClanUnregisterCrest (0x68)
   */
  requestClanUnregisterCrest() {
    return this.sendRequest('RequestClanUnregisterCrest', {});
  }

  /**
   * RequestClanUnregisterEmblem (0x68)
   */
  requestClanUnregisterEmblem() {
    return this.sendRequest('RequestClanUnregisterEmblem', {});
  }

  /**
   * RequestClanWarList (0xd0)
   */
  requestClanWarList() {
    return this.sendRequest('RequestClanWarList', {});
  }

  /**
   * RequestClanWithdrawWar (0x51)
   */
  requestClanWithdrawWar() {
    return this.sendRequest('RequestClanWithdrawWar', {});
  }

  /**
   * RequestClanWithdrawWarWithClanName (0x51)
   */
  requestClanWithdrawWarWithClanName() {
    return this.sendRequest('RequestClanWithdrawWarWithClanName', {});
  }

  /**
   * RequestCommandChannelBanParty (0xd0)
   */
  requestCommandChannelBanParty() {
    return this.sendRequest('RequestCommandChannelBanParty', {});
  }

  /**
   * RequestCommandChannelInfo (0xd0)
   */
  requestCommandChannelInfo() {
    return this.sendRequest('RequestCommandChannelInfo', {});
  }

  /**
   * RequestCommandChannelPartyMembersInfo (0xd0)
   */
  requestCommandChannelPartyMembersInfo() {
    return this.sendRequest('RequestCommandChannelPartyMembersInfo', {});
  }

  /**
   * RequestCommandChannelWithdraw (0xd0)
   */
  requestCommandChannelWithdraw() {
    return this.sendRequest('RequestCommandChannelWithdraw', {});
  }

  /**
   * RequestConfirmCastleSiegeWaitingList (0xa5)
   */
  requestConfirmCastleSiegeWaitingList() {
    return this.sendRequest('RequestConfirmCastleSiegeWaitingList', {});
  }

  /**
   * RequestCrystallizeItem (0x72)
   */
  requestCrystallizeItem() {
    return this.sendRequest('RequestCrystallizeItem', {});
  }

  /**
   * RequestCursedWeaponList (0xd0)
   */
  requestCursedWeaponList() {
    return this.sendRequest('RequestCursedWeaponList', {});
  }

  /**
   * RequestCursedWeaponLocation (0xd0)
   */
  requestCursedWeaponLocation() {
    return this.sendRequest('RequestCursedWeaponLocation', {});
  }

  /**
   * RequestDeleteMacro (0xc2)
   */
  requestDeleteMacro() {
    return this.sendRequest('RequestDeleteMacro', {});
  }

  /**
   * RequestDestroyItem (0x59)
   */
  requestDestroyItem() {
    return this.sendRequest('RequestDestroyItem', {});
  }

  /**
   * RequestDestroyQuest (0x64)
   */
  requestDestroyQuest() {
    return this.sendRequest('RequestDestroyQuest', {});
  }

  /**
   * RequestDismissPartyRoom (0xd0)
   */
  requestDismissPartyRoom() {
    return this.sendRequest('RequestDismissPartyRoom', {});
  }

  /**
   * RequestDropItem (0x12)
   */
  requestDropItem() {
    return this.sendRequest('RequestDropItem', {});
  }

  /**
   * RequestDuelAnswerStart (0xd0)
   */
  requestDuelAnswerStart() {
    return this.sendRequest('RequestDuelAnswerStart', {});
  }

  /**
   * RequestEditClanAuth (0xd0)
   */
  requestEditClanAuth() {
    return this.sendRequest('RequestEditClanAuth', {});
  }

  /**
   * RequestEnchantItem (0x58)
   */
  requestEnchantItem() {
    return this.sendRequest('RequestEnchantItem', {});
  }

  /**
   * RequestExEnchantSkill (0xd0)
   */
  requestExEnchantSkill() {
    return this.sendRequest('RequestExEnchantSkill', {});
  }

  /**
   * RequestExEnchantSkillInfo (0xd0)
   */
  requestExEnchantSkillInfo() {
    return this.sendRequest('RequestExEnchantSkillInfo', {});
  }

  /**
   * RequestExit (0x21)
   */
  requestExit() {
    return this.sendRequest('RequestExit', {});
  }

  /**
   * RequestExitPartyMatchingWaitingRoom (0xd0)
   */
  requestExitPartyMatchingWaitingRoom() {
    return this.sendRequest('RequestExitPartyMatchingWaitingRoom', {});
  }

  /**
   * RequestFishRanking (0xd0)
   */
  requestFishRanking() {
    return this.sendRequest('RequestFishRanking', {});
  }

  /**
   * RequestGMCommand (0x6e)
   */
  requestGMCommand() {
    return this.sendRequest('RequestGMCommand', {});
  }

  /**
   * RequestGetItemFromPet (0x8c)
   */
  requestGetItemFromPet() {
    return this.sendRequest('RequestGetItemFromPet', {});
  }

  /**
   * RequestGiveItemToPet (0x8b)
   */
  requestGiveItemToPet() {
    return this.sendRequest('RequestGiveItemToPet', {});
  }

  /**
   * RequestHennaItemList (0xba)
   */
  requestHennaItemList() {
    return this.sendRequest('RequestHennaItemList', {});
  }

  /**
   * RequestHennaUnEquip (0x21)
   */
  requestHennaUnEquip() {
    return this.sendRequest('RequestHennaUnEquip', {});
  }

  /**
   * RequestHennaUnEquipInfo (0x21)
   */
  requestHennaUnEquipInfo() {
    return this.sendRequest('RequestHennaUnEquipInfo', {});
  }

  /**
   * RequestHennaUnEquipList (0x21)
   */
  requestHennaUnEquipList() {
    return this.sendRequest('RequestHennaUnEquipList', {});
  }

  /**
   * RequestInviteParty (0x29)
   */
  requestInviteParty() {
    return this.sendRequest('RequestInviteParty', {});
  }

  /**
   * RequestItemList (0x0f)
   */
  requestItemList() {
    return this.sendRequest('RequestItemList', {});
  }

  /**
   * RequestJoinCastleSiege (0xa4)
   */
  requestJoinCastleSiege() {
    return this.sendRequest('RequestJoinCastleSiege', {});
  }

  /**
   * RequestJoinPartyRoom (0xd0)
   */
  requestJoinPartyRoom() {
    return this.sendRequest('RequestJoinPartyRoom', {});
  }

  /**
   * RequestJoinPartyRoomAuto (0xd0)
   */
  requestJoinPartyRoomAuto() {
    return this.sendRequest('RequestJoinPartyRoomAuto', {});
  }

  /**
   * RequestMacroList (0xc1)
   */
  requestMacroList() {
    return this.sendRequest('RequestMacroList', {});
  }

  /**
   * RequestMakeMacro (0xc1)
   */
  requestMakeMacro() {
    return this.sendRequest('RequestMakeMacro', {});
  }

  /**
   * RequestManagePartyRoom (0x6f)
   */
  requestManagePartyRoom() {
    return this.sendRequest('RequestManagePartyRoom', {});
  }

  /**
   * RequestMultiSellChoose (0xa7)
   */
  requestMultiSellChoose() {
    return this.sendRequest('RequestMultiSellChoose', {});
  }

  /**
   * RequestNewInfo (0x21)
   */
  requestNewInfo() {
    return this.sendRequest('RequestNewInfo', {});
  }

  /**
   * RequestObserverModeEnd (0xd0)
   */
  requestObserverModeEnd() {
    return this.sendRequest('RequestObserverModeEnd', {});
  }

  /**
   * RequestOlympiadMatchList (0xd0)
   */
  requestOlympiadMatchList() {
    return this.sendRequest('RequestOlympiadMatchList', {});
  }

  /**
   * RequestOlympiadObserverEnd (0xd0)
   */
  requestOlympiadObserverEnd() {
    return this.sendRequest('RequestOlympiadObserverEnd', {});
  }

  /**
   * RequestOpenMinimap (0xcd)
   */
  requestOpenMinimap() {
    return this.sendRequest('RequestOpenMinimap', {});
  }

  /**
   * RequestOpenPartyMatch (0x70)
   */
  requestOpenPartyMatch() {
    return this.sendRequest('RequestOpenPartyMatch', {});
  }

  /**
   * RequestPCCafeCouponUse (0xd0)
   */
  requestPCCafeCouponUse() {
    return this.sendRequest('RequestPCCafeCouponUse', {});
  }

  /**
   * RequestPackageSend (0x9f)
   */
  requestPackageSend() {
    return this.sendRequest('RequestPackageSend', {});
  }

  /**
   * RequestPackageSendableItemList (0x9e)
   */
  requestPackageSendableItemList() {
    return this.sendRequest('RequestPackageSendableItemList', {});
  }

  /**
   * RequestPartyMatchWaitList (0xd0)
   */
  requestPartyMatchWaitList() {
    return this.sendRequest('RequestPartyMatchWaitList', {});
  }

  /**
   * RequestPartyMember (0x71)
   */
  requestPartyMember() {
    return this.sendRequest('RequestPartyMember', {});
  }

  /**
   * RequestPartyRoomList (0x70)
   */
  requestPartyRoomList() {
    return this.sendRequest('RequestPartyRoomList', {});
  }

  /**
   * RequestPartyRoomListLocal (0x70)
   */
  requestPartyRoomListLocal() {
    return this.sendRequest('RequestPartyRoomListLocal', {});
  }

  /**
   * RequestPetActionList (0x21)
   */
  requestPetActionList() {
    return this.sendRequest('RequestPetActionList', {});
  }

  /**
   * RequestPetInventoryItemList (0x8c)
   */
  requestPetInventoryItemList() {
    return this.sendRequest('RequestPetInventoryItemList', {});
  }

  /**
   * RequestPetUseItem (0x8a)
   */
  requestPetUseItem() {
    return this.sendRequest('RequestPetUseItem', {});
  }

  /**
   * RequestPetition (0x7f)
   */
  requestPetition() {
    return this.sendRequest('RequestPetition', {});
  }

  /**
   * RequestPetitionCancel (0x80)
   */
  requestPetitionCancel() {
    return this.sendRequest('RequestPetitionCancel', {});
  }

  /**
   * RequestPetitionFeedBack (0x21)
   */
  requestPetitionFeedBack() {
    return this.sendRequest('RequestPetitionFeedBack', {});
  }

  /**
   * RequestPinCheck (0x21)
   */
  requestPinCheck() {
    return this.sendRequest('RequestPinCheck', {});
  }

  /**
   * RequestPinCreate (0x21)
   */
  requestPinCreate() {
    return this.sendRequest('RequestPinCreate', {});
  }

  /**
   * RequestPreviewItem (0xc6)
   */
  requestPreviewItem() {
    return this.sendRequest('RequestPreviewItem', {});
  }

  /**
   * RequestProcureCrop (0xd0)
   */
  requestProcureCrop() {
    return this.sendRequest('RequestProcureCrop', {});
  }

  /**
   * RequestProcureCropList (0xd0)
   */
  requestProcureCropList() {
    return this.sendRequest('RequestProcureCropList', {});
  }

  /**
   * RequestQuestList (0x63)
   */
  requestQuestList() {
    return this.sendRequest('RequestQuestList', {});
  }

  /**
   * RequestQuit (0x21)
   */
  requestQuit() {
    return this.sendRequest('RequestQuit', {});
  }

  /**
   * RequestQuitPrivateShop (0x76)
   */
  requestQuitPrivateShop() {
    return this.sendRequest('RequestQuitPrivateShop', {});
  }

  /**
   * RequestRaidRecord (0xd0)
   */
  requestRaidRecord() {
    return this.sendRequest('RequestRaidRecord', {});
  }

  /**
   * RequestRecipeItemDelete (0x21)
   */
  requestRecipeItemDelete() {
    return this.sendRequest('RequestRecipeItemDelete', {});
  }

  /**
   * RequestRecipeItemMakeInfo (0xae)
   */
  requestRecipeItemMakeInfo() {
    return this.sendRequest('RequestRecipeItemMakeInfo', {});
  }

  /**
   * RequestRecipeItemMakeSelf (0xaf)
   */
  requestRecipeItemMakeSelf() {
    return this.sendRequest('RequestRecipeItemMakeSelf', {});
  }

  /**
   * RequestRecipeShopListSet (0xb2)
   */
  requestRecipeShopListSet() {
    return this.sendRequest('RequestRecipeShopListSet', {});
  }

  /**
   * RequestRecipeShopMakeDo (0x21)
   */
  requestRecipeShopMakeDo() {
    return this.sendRequest('RequestRecipeShopMakeDo', {});
  }

  /**
   * RequestRecipeShopMakeInfo (0xb5)
   */
  requestRecipeShopMakeInfo() {
    return this.sendRequest('RequestRecipeShopMakeInfo', {});
  }

  /**
   * RequestRecipeShopManageQuit (0xb3)
   */
  requestRecipeShopManageQuit() {
    return this.sendRequest('RequestRecipeShopManageQuit', {});
  }

  /**
   * RequestRecipeShopMessageSet (0xb1)
   */
  requestRecipeShopMessageSet() {
    return this.sendRequest('RequestRecipeShopMessageSet', {});
  }

  /**
   * RequestRecipeShopSellList (0xb2)
   */
  requestRecipeShopSellList() {
    return this.sendRequest('RequestRecipeShopSellList', {});
  }

  /**
   * RequestReduceBtn (0x21)
   */
  requestReduceBtn() {
    return this.sendRequest('RequestReduceBtn', {});
  }

  /**
   * RequestRefine (0xd0)
   */
  requestRefine() {
    return this.sendRequest('RequestRefine', {});
  }

  /**
   * RequestRefineCancel (0xd0)
   */
  requestRefineCancel() {
    return this.sendRequest('RequestRefineCancel', {});
  }

  /**
   * RequestSSQStatus (0xc7)
   */
  requestSSQStatus() {
    return this.sendRequest('RequestSSQStatus', {});
  }

  /**
   * RequestSelectedData (0x21)
   */
  requestSelectedData() {
    return this.sendRequest('RequestSelectedData', {});
  }

  /**
   * RequestSelfTarget (0x04)
   */
  requestSelfTarget() {
    return this.sendRequest('RequestSelfTarget', {});
  }

  /**
   * RequestSetCastleSiegeTime (0xa5)
   */
  requestSetCastleSiegeTime() {
    return this.sendRequest('RequestSetCastleSiegeTime', {});
  }

  /**
   * RequestSetCrop (0xd0)
   */
  requestSetCrop() {
    return this.sendRequest('RequestSetCrop', {});
  }

  /**
   * RequestSetSeed (0xd0)
   */
  requestSetSeed() {
    return this.sendRequest('RequestSetSeed', {});
  }

  /**
   * RequestSkillList (0x3f)
   */
  requestSkillList() {
    return this.sendRequest('RequestSkillList', {});
  }

  /**
   * RequestSnoopEnd (0x21)
   */
  requestSnoopEnd() {
    return this.sendRequest('RequestSnoopEnd', {});
  }

  /**
   * RequestString (0x21)
   */
  requestString() {
    return this.sendRequest('RequestString', {});
  }

  /**
   * RequestSummonedActionList (0x21)
   */
  requestSummonedActionList() {
    return this.sendRequest('RequestSummonedActionList', {});
  }

  /**
   * RequestTargetCancel (0x37)
   */
  requestTargetCancel() {
    return this.sendRequest('RequestTargetCancel', {});
  }

  /**
   * RequestTargetUser (0x04)
   */
  requestTargetUser() {
    return this.sendRequest('RequestTargetUser', {});
  }

  /**
   * RequestTradeDone (0x17)
   */
  requestTradeDone() {
    return this.sendRequest('RequestTradeDone', {});
  }

  /**
   * RequestUnequipItem (0x11)
   */
  requestUnequipItem() {
    return this.sendRequest('RequestUnequipItem', {});
  }

  /**
   * RequestUseItem (0x14)
   */
  requestUseItem() {
    return this.sendRequest('RequestUseItem', {});
  }

  /**
   * RequestUseMacro (0xc1)
   */
  requestUseMacro() {
    return this.sendRequest('RequestUseMacro', {});
  }

  /**
   * RequestWarehouseDeposit (0x21)
   */
  requestWarehouseDeposit() {
    return this.sendRequest('RequestWarehouseDeposit', {});
  }

  /**
   * RequestWarehouseWithdraw (0x32)
   */
  requestWarehouseWithdraw() {
    return this.sendRequest('RequestWarehouseWithdraw', {});
  }

  /**
   * RequestWithdrawPartyRoom (0xd0)
   */
  requestWithdrawPartyRoom() {
    return this.sendRequest('RequestWithdrawPartyRoom', {});
  }

  /**
   * RequestWriteHeroWords (0xd0)
   */
  requestWriteHeroWords() {
    return this.sendRequest('RequestWriteHeroWords', {});
  }

  /**
   * RequestSendProtocolVersion (0x00)
   */
  requestSendProtocolVersion() {
    return this.sendRequest('RequestSendProtocolVersion', {});
  }

  /**
   * RequestMoveBackwardToLocation (0x01)
   */
  requestMoveBackwardToLocation() {
    return this.sendRequest('RequestMoveBackwardToLocation', {});
  }

  /**
   * RequestEnterWorld (0x03)
   */
  requestEnterWorld() {
    return this.sendRequest('RequestEnterWorld', {});
  }

  /**
   * RequestAuthLogin (0x08)
   */
  requestAuthLogin() {
    return this.sendRequest('RequestAuthLogin', {});
  }

  /**
   * RequestLogout (0x09)
   */
  requestLogout() {
    return this.sendRequest('RequestLogout', {});
  }

  /**
   * RequestCharacterCreate (0x0b)
   */
  requestCharacterCreate() {
    return this.sendRequest('RequestCharacterCreate', {});
  }

  /**
   * RequestGameStart (0x0d)
   */
  requestGameStart() {
    return this.sendRequest('RequestGameStart', {});
  }

  /**
   * RequestNewCharacter (0x0e)
   */
  requestNewCharacter() {
    return this.sendRequest('RequestNewCharacter', {});
  }

  /**
   * RequestTradeRequest (0x15)
   */
  requestTradeRequest() {
    return this.sendRequest('RequestTradeRequest', {});
  }

  /**
   * RequestAnswerJoinPledge (0x25)
   */
  requestAnswerJoinPledge() {
    return this.sendRequest('RequestAnswerJoinPledge', {});
  }

  /**
   * RequestWithdrawPledge (0x26)
   */
  requestWithdrawPledge() {
    return this.sendRequest('RequestWithdrawPledge', {});
  }

  /**
   * RequestOustPartyMember (0x2c)
   */
  requestOustPartyMember() {
    return this.sendRequest('RequestOustPartyMember', {});
  }

  /**
   * RequestAnswerJoinParty (0x2a)
   */
  requestAnswerJoinParty() {
    return this.sendRequest('RequestAnswerJoinParty', {});
  }

  /**
   * RequestWithdrawParty (0x2b)
   */
  requestWithdrawParty() {
    return this.sendRequest('RequestWithdrawParty', {});
  }

  /**
   * RequestMagicSkillUse (0x2f)
   */
  requestMagicSkillUse() {
    return this.sendRequest('RequestMagicSkillUse', {});
  }

  /**
   * RequestAppearing (0x30)
   */
  requestAppearing() {
    return this.sendRequest('RequestAppearing', {});
  }

  /**
   * RequestShortCutReg (0x33)
   */
  requestShortCutReg() {
    return this.sendRequest('RequestShortCutReg', {});
  }

  /**
   * RequestShortCutDel (0x35)
   */
  requestShortCutDel() {
    return this.sendRequest('RequestShortCutDel', {});
  }

  /**
   * RequestTargetCancel (0x37)
   */
  requestTargetCancel() {
    return this.sendRequest('RequestTargetCancel', {});
  }

  /**
   * RequestPledgeMemberList (0x3c)
   */
  requestPledgeMemberList() {
    return this.sendRequest('RequestPledgeMemberList', {});
  }

  /**
   * RequestSkillList (0x3f)
   */
  requestSkillList() {
    return this.sendRequest('RequestSkillList', {});
  }

  /**
   * RequestGetOnVehicle (0x42)
   */
  requestGetOnVehicle() {
    return this.sendRequest('RequestGetOnVehicle', {});
  }

  /**
   * RequestGetOffVehicle (0x43)
   */
  requestGetOffVehicle() {
    return this.sendRequest('RequestGetOffVehicle', {});
  }

  /**
   * RequestRestart (0x46)
   */
  requestRestart() {
    return this.sendRequest('RequestRestart', {});
  }

  /**
   * RequestValidatePosition (0x48)
   */
  requestValidatePosition() {
    return this.sendRequest('RequestValidatePosition', {});
  }

  /**
   * RequestStartRotating (0x4a)
   */
  requestStartRotating() {
    return this.sendRequest('RequestStartRotating', {});
  }

  /**
   * RequestFinishRotating (0x4b)
   */
  requestFinishRotating() {
    return this.sendRequest('RequestFinishRotating', {});
  }

  /**
   * RequestStartPledgeWar (0x4d)
   */
  requestStartPledgeWar() {
    return this.sendRequest('RequestStartPledgeWar', {});
  }

  /**
   * RequestReplyStartPledgeWar (0x4e)
   */
  requestReplyStartPledgeWar() {
    return this.sendRequest('RequestReplyStartPledgeWar', {});
  }

  /**
   * RequestStopPledgeWar (0x4f)
   */
  requestStopPledgeWar() {
    return this.sendRequest('RequestStopPledgeWar', {});
  }

  /**
   * RequestReplyStopPledgeWar (0x50)
   */
  requestReplyStopPledgeWar() {
    return this.sendRequest('RequestReplyStopPledgeWar', {});
  }

  /**
   * RequestReplySurrenderPledgeWar (0x52)
   */
  requestReplySurrenderPledgeWar() {
    return this.sendRequest('RequestReplySurrenderPledgeWar', {});
  }

  /**
   * RequestSetPledgeCrest (0x53)
   */
  requestSetPledgeCrest() {
    return this.sendRequest('RequestSetPledgeCrest', {});
  }

  /**
   * RequestGiveNickName (0x55)
   */
  requestGiveNickName() {
    return this.sendRequest('RequestGiveNickName', {});
  }

  /**
   * RequestShowBoard (0x57)
   */
  requestShowBoard() {
    return this.sendRequest('RequestShowBoard', {});
  }

  /**
   * RequestSendBypassBuildCmd (0x5b)
   */
  requestSendBypassBuildCmd() {
    return this.sendRequest('RequestSendBypassBuildCmd', {});
  }

  /**
   * RequestMoveToLocationInVehicle (0x5c)
   */
  requestMoveToLocationInVehicle() {
    return this.sendRequest('RequestMoveToLocationInVehicle', {});
  }

  /**
   * RequestFriendInvite (0x5e)
   */
  requestFriendInvite() {
    return this.sendRequest('RequestFriendInvite', {});
  }

  /**
   * RequestAnswerFriendInvite (0x5f)
   */
  requestAnswerFriendInvite() {
    return this.sendRequest('RequestAnswerFriendInvite', {});
  }

  /**
   * RequestFriendList (0x60)
   */
  requestFriendList() {
    return this.sendRequest('RequestFriendList', {});
  }

  /**
   * RequestFriendDel (0x61)
   */
  requestFriendDel() {
    return this.sendRequest('RequestFriendDel', {});
  }

  /**
   * RequestPledgeInfo (0x66)
   */
  requestPledgeInfo() {
    return this.sendRequest('RequestPledgeInfo', {});
  }

  /**
   * RequestSurrenderPersonally (0x69)
   */
  requestSurrenderPersonally() {
    return this.sendRequest('RequestSurrenderPersonally', {});
  }

  /**
   * RequestGMCommand (0x6e)
   */
  requestGMCommand() {
    return this.sendRequest('RequestGMCommand', {});
  }

  /**
   * RequestListPartyWaiting (0x6f)
   */
  requestListPartyWaiting() {
    return this.sendRequest('RequestListPartyWaiting', {});
  }

  /**
   * RequestManagePartyRoom (0x70)
   */
  requestManagePartyRoom() {
    return this.sendRequest('RequestManagePartyRoom', {});
  }

  /**
   * RequestJoinPartyRoom (0x71)
   */
  requestJoinPartyRoom() {
    return this.sendRequest('RequestJoinPartyRoom', {});
  }

  /**
   * RequestCrystallizeItem (0x72)
   */
  requestCrystallizeItem() {
    return this.sendRequest('RequestCrystallizeItem', {});
  }

  /**
   * RequestSetPrivateStoreListSell (0x74)
   */
  requestSetPrivateStoreListSell() {
    return this.sendRequest('RequestSetPrivateStoreListSell', {});
  }

  /**
   * RequestTutorialLinkHtml (0x7b)
   */
  requestTutorialLinkHtml() {
    return this.sendRequest('RequestTutorialLinkHtml', {});
  }

  /**
   * RequestTutorialPassCmdToServer (0x7c)
   */
  requestTutorialPassCmdToServer() {
    return this.sendRequest('RequestTutorialPassCmdToServer', {});
  }

  /**
   * RequestTutorialQuestionMark (0x7d)
   */
  requestTutorialQuestionMark() {
    return this.sendRequest('RequestTutorialQuestionMark', {});
  }

  /**
   * RequestTutorialClientEvent (0x7e)
   */
  requestTutorialClientEvent() {
    return this.sendRequest('RequestTutorialClientEvent', {});
  }

  /**
   * RequestPetition (0x7f)
   */
  requestPetition() {
    return this.sendRequest('RequestPetition', {});
  }

  /**
   * RequestPetitionCancel (0x80)
   */
  requestPetitionCancel() {
    return this.sendRequest('RequestPetitionCancel', {});
  }

  /**
   * RequestGmList (0x81)
   */
  requestGmList() {
    return this.sendRequest('RequestGmList', {});
  }

  /**
   * RequestJoinAlly (0x82)
   */
  requestJoinAlly() {
    return this.sendRequest('RequestJoinAlly', {});
  }

  /**
   * RequestAnswerJoinAlly (0x83)
   */
  requestAnswerJoinAlly() {
    return this.sendRequest('RequestAnswerJoinAlly', {});
  }

  /**
   * RequestAllyLeave (0x84)
   */
  requestAllyLeave() {
    return this.sendRequest('RequestAllyLeave', {});
  }

  /**
   * RequestAllyDismiss (0x85)
   */
  requestAllyDismiss() {
    return this.sendRequest('RequestAllyDismiss', {});
  }

  /**
   * RequestDismissAlly (0x86)
   */
  requestDismissAlly() {
    return this.sendRequest('RequestDismissAlly', {});
  }

  /**
   * RequestSetAllyCrest (0x87)
   */
  requestSetAllyCrest() {
    return this.sendRequest('RequestSetAllyCrest', {});
  }

  /**
   * RequestAllyCrest (0x88)
   */
  requestAllyCrest() {
    return this.sendRequest('RequestAllyCrest', {});
  }

  /**
   * RequestChangePetName (0x89)
   */
  requestChangePetName() {
    return this.sendRequest('RequestChangePetName', {});
  }

  /**
   * RequestPetUseItem (0x8a)
   */
  requestPetUseItem() {
    return this.sendRequest('RequestPetUseItem', {});
  }

  /**
   * RequestGiveItemToPet (0x8b)
   */
  requestGiveItemToPet() {
    return this.sendRequest('RequestGiveItemToPet', {});
  }

  /**
   * RequestGetItemFromPet (0x8c)
   */
  requestGetItemFromPet() {
    return this.sendRequest('RequestGetItemFromPet', {});
  }

  /**
   * RequestAllyInfo (0x8e)
   */
  requestAllyInfo() {
    return this.sendRequest('RequestAllyInfo', {});
  }

  /**
   * RequestPetGetItem (0x8f)
   */
  requestPetGetItem() {
    return this.sendRequest('RequestPetGetItem', {});
  }

  /**
   * RequestSetPrivateStoreListBuy (0x91)
   */
  requestSetPrivateStoreListBuy() {
    return this.sendRequest('RequestSetPrivateStoreListBuy', {});
  }

  /**
   * RequestSetPrivateStoreMsgBuy (0x94)
   */
  requestSetPrivateStoreMsgBuy() {
    return this.sendRequest('RequestSetPrivateStoreMsgBuy', {});
  }

  /**
   * RequestSendTimeCheck (0x97)
   */
  requestSendTimeCheck() {
    return this.sendRequest('RequestSendTimeCheck', {});
  }

  /**
   * RequestPackageSendableItemList (0x9e)
   */
  requestPackageSendableItemList() {
    return this.sendRequest('RequestPackageSendableItemList', {});
  }

  /**
   * RequestPackageSend (0x9f)
   */
  requestPackageSend() {
    return this.sendRequest('RequestPackageSend', {});
  }

  /**
   * RequestBlock (0xa0)
   */
  requestBlock() {
    return this.sendRequest('RequestBlock', {});
  }

  /**
   * RequestSiegeAttackerList (0xa2)
   */
  requestSiegeAttackerList() {
    return this.sendRequest('RequestSiegeAttackerList', {});
  }

  /**
   * RequestSiegeDefenderList (0xa3)
   */
  requestSiegeDefenderList() {
    return this.sendRequest('RequestSiegeDefenderList', {});
  }

  /**
   * RequestJoinSiege (0xa4)
   */
  requestJoinSiege() {
    return this.sendRequest('RequestJoinSiege', {});
  }

  /**
   * RequestConfirmSiegeWaitingList (0xa5)
   */
  requestConfirmSiegeWaitingList() {
    return this.sendRequest('RequestConfirmSiegeWaitingList', {});
  }

  /**
   * RequestMultiSellChoose (0xa7)
   */
  requestMultiSellChoose() {
    return this.sendRequest('RequestMultiSellChoose', {});
  }

  /**
   * RequestUserCommand (0xaa)
   */
  requestUserCommand() {
    return this.sendRequest('RequestUserCommand', {});
  }

  /**
   * RequestSnoopQuit (0xab)
   */
  requestSnoopQuit() {
    return this.sendRequest('RequestSnoopQuit', {});
  }

  /**
   * RequestBuyProcure (0xc3)
   */
  requestBuyProcure() {
    return this.sendRequest('RequestBuyProcure', {});
  }

  /**
   * RequestBuySeed (0xc4)
   */
  requestBuySeed() {
    return this.sendRequest('RequestBuySeed', {});
  }

  /**
   * RequestDlgAnswer (0xc5)
   */
  requestDlgAnswer() {
    return this.sendRequest('RequestDlgAnswer', {});
  }

  /**
   * RequestPreviewItem (0xc6)
   */
  requestPreviewItem() {
    return this.sendRequest('RequestPreviewItem', {});
  }

  /**
   * RequestSSQStatus (0xc7)
   */
  requestSSQStatus() {
    return this.sendRequest('RequestSSQStatus', {});
  }

  /**
   * RequestPetitionVote (0xc8)
   */
  requestPetitionVote() {
    return this.sendRequest('RequestPetitionVote', {});
  }

  /**
   * RequestGameGuardReply (0xca)
   */
  requestGameGuardReply() {
    return this.sendRequest('RequestGameGuardReply', {});
  }

  /**
   * RequestShowMiniMap (0xcd)
   */
  requestShowMiniMap() {
    return this.sendRequest('RequestShowMiniMap', {});
  }

  /**
   * RequestRecordInfo (0xcf)
   */
  requestRecordInfo() {
    return this.sendRequest('RequestRecordInfo', {});
  }

  /**
   * RequestOustFromPartyRoom (0xd0)
   */
  requestOustFromPartyRoom() {
    return this.sendRequest('RequestOustFromPartyRoom', {});
  }

  /**
   * RequestDismissPartyRoom (0xd0)
   */
  requestDismissPartyRoom() {
    return this.sendRequest('RequestDismissPartyRoom', {});
  }

  /**
   * RequestAutoSoulShot (0xd0)
   */
  requestAutoSoulShot() {
    return this.sendRequest('RequestAutoSoulShot', {});
  }

  /**
   * RequestExEnchantSkillInfo (0xd0)
   */
  requestExEnchantSkillInfo() {
    return this.sendRequest('RequestExEnchantSkillInfo', {});
  }

  /**
   * RequestExEnchantSkill (0xd0)
   */
  requestExEnchantSkill() {
    return this.sendRequest('RequestExEnchantSkill', {});
  }

  /**
   * RequestManorList (0xd0)
   */
  requestManorList() {
    return this.sendRequest('RequestManorList', {});
  }

  /**
   * RequestProcureCropList (0xd0)
   */
  requestProcureCropList() {
    return this.sendRequest('RequestProcureCropList', {});
  }

  /**
   * RequestSetSeed (0xd0)
   */
  requestSetSeed() {
    return this.sendRequest('RequestSetSeed', {});
  }

  /**
   * RequestSetCrop (0xd0)
   */
  requestSetCrop() {
    return this.sendRequest('RequestSetCrop', {});
  }

  /**
   * RequestWriteHeroWords (0xd0)
   */
  requestWriteHeroWords() {
    return this.sendRequest('RequestWriteHeroWords', {});
  }

  /**
   * RequestExAskJoinMPCC (0xd0)
   */
  requestExAskJoinMPCC() {
    return this.sendRequest('RequestExAskJoinMPCC', {});
  }

  /**
   * RequestExAcceptJoinMPCC (0xd0)
   */
  requestExAcceptJoinMPCC() {
    return this.sendRequest('RequestExAcceptJoinMPCC', {});
  }

  /**
   * RequestExOustFromMPCC (0xd0)
   */
  requestExOustFromMPCC() {
    return this.sendRequest('RequestExOustFromMPCC', {});
  }

  /**
   * RequestExPledgeCrestLarge (0xd0)
   */
  requestExPledgeCrestLarge() {
    return this.sendRequest('RequestExPledgeCrestLarge', {});
  }

  /**
   * RequestExSetPledgeCrestLarge (0xd0)
   */
  requestExSetPledgeCrestLarge() {
    return this.sendRequest('RequestExSetPledgeCrestLarge', {});
  }

  /**
   * RequestOlympiadObserverEnd (0xd0)
   */
  requestOlympiadObserverEnd() {
    return this.sendRequest('RequestOlympiadObserverEnd', {});
  }

  /**
   * RequestOlympiadMatchList (0xd0)
   */
  requestOlympiadMatchList() {
    return this.sendRequest('RequestOlympiadMatchList', {});
  }

  /**
   * RequestAskJoinPartyRoom (0xd0)
   */
  requestAskJoinPartyRoom() {
    return this.sendRequest('RequestAskJoinPartyRoom', {});
  }

  /**
   * RequestAnswerJoinPartyRoom (0xd0)
   */
  requestAnswerJoinPartyRoom() {
    return this.sendRequest('RequestAnswerJoinPartyRoom', {});
  }

  /**
   * RequestListPartyMatchingWaitingRoom (0xd0)
   */
  requestListPartyMatchingWaitingRoom() {
    return this.sendRequest('RequestListPartyMatchingWaitingRoom', {});
  }

  /**
   * RequestExitPartyMatchingWaitingRoom (0xd0)
   */
  requestExitPartyMatchingWaitingRoom() {
    return this.sendRequest('RequestExitPartyMatchingWaitingRoom', {});
  }

  /**
   * RequestGetBossRecord (0xd0)
   */
  requestGetBossRecord() {
    return this.sendRequest('RequestGetBossRecord', {});
  }

  /**
   * RequestPledgeSetAcademyMaster (0xd0)
   */
  requestPledgeSetAcademyMaster() {
    return this.sendRequest('RequestPledgeSetAcademyMaster', {});
  }

  /**
   * RequestPledgePowerGradeList (0xd0)
   */
  requestPledgePowerGradeList() {
    return this.sendRequest('RequestPledgePowerGradeList', {});
  }

  /**
   * RequestPledgeMemberPowerInfo (0xd0)
   */
  requestPledgeMemberPowerInfo() {
    return this.sendRequest('RequestPledgeMemberPowerInfo', {});
  }

  /**
   * RequestPledgeSetMemberPowerGrade (0xd0)
   */
  requestPledgeSetMemberPowerGrade() {
    return this.sendRequest('RequestPledgeSetMemberPowerGrade', {});
  }

  /**
   * RequestPledgeMemberInfo (0xd0)
   */
  requestPledgeMemberInfo() {
    return this.sendRequest('RequestPledgeMemberInfo', {});
  }

  /**
   * RequestPledgeWarList (0xd0)
   */
  requestPledgeWarList() {
    return this.sendRequest('RequestPledgeWarList', {});
  }

  /**
   * RequestExFishRanking (0xd0)
   */
  requestExFishRanking() {
    return this.sendRequest('RequestExFishRanking', {});
  }

  /**
   * RequestPCCafeCouponUse (0xd0)
   */
  requestPCCafeCouponUse() {
    return this.sendRequest('RequestPCCafeCouponUse', {});
  }

  /**
   * RequestCursedWeaponList (0xd0)
   */
  requestCursedWeaponList() {
    return this.sendRequest('RequestCursedWeaponList', {});
  }

  /**
   * RequestCursedWeaponLocation (0xd0)
   */
  requestCursedWeaponLocation() {
    return this.sendRequest('RequestCursedWeaponLocation', {});
  }

  /**
   * RequestPledgeReorganizeMember (0xd0)
   */
  requestPledgeReorganizeMember() {
    return this.sendRequest('RequestPledgeReorganizeMember', {});
  }

  /**
   * RequestExMPCCShowPartyMembersInfo (0xd0)
   */
  requestExMPCCShowPartyMembersInfo() {
    return this.sendRequest('RequestExMPCCShowPartyMembersInfo', {});
  }

  /**
   * RequestDuelStart (0xd0)
   */
  requestDuelStart() {
    return this.sendRequest('RequestDuelStart', {});
  }

  /**
   * RequestDuelAnswerStart (0xd0)
   */
  requestDuelAnswerStart() {
    return this.sendRequest('RequestDuelAnswerStart', {});
  }

  /**
   * RequestConfirmTargetItem (0xd0)
   */
  requestConfirmTargetItem() {
    return this.sendRequest('RequestConfirmTargetItem', {});
  }

  /**
   * RequestConfirmRefinerItem (0xd0)
   */
  requestConfirmRefinerItem() {
    return this.sendRequest('RequestConfirmRefinerItem', {});
  }

  /**
   * RequestConfirmGemStone (0xd0)
   */
  requestConfirmGemStone() {
    return this.sendRequest('RequestConfirmGemStone', {});
  }

  /**
   * RequestRefine (0xd0)
   */
  requestRefine() {
    return this.sendRequest('RequestRefine', {});
  }

  /**
   * RequestRefineCancel (0xd0)
   */
  requestRefineCancel() {
    return this.sendRequest('RequestRefineCancel', {});
  }

  /**
   * RequestExMagicSkillUseGround (0xd0)
   */
  requestExMagicSkillUseGround() {
    return this.sendRequest('RequestExMagicSkillUseGround', {});
  }

  /**
   * RequestDuelSurrender (0xd0)
   */
  requestDuelSurrender() {
    return this.sendRequest('RequestDuelSurrender', {});
  }

  /**
   * RequestPledgePower (0xc0)
   */
  requestPledgePower() {
    return this.sendRequest('RequestPledgePower', {});
  }

  /**
   * RequestMakeMacro (0xc1)
   */
  requestMakeMacro() {
    return this.sendRequest('RequestMakeMacro', {});
  }

  /**
   * RequestDeleteMacro (0xc2)
   */
  requestDeleteMacro() {
    return this.sendRequest('RequestDeleteMacro', {});
  }

  /**
   * RequestHennaItemList (0xba)
   */
  requestHennaItemList() {
    return this.sendRequest('RequestHennaItemList', {});
  }

  /**
   * RequestExtendedCapabilities (0xfd)
   */
  requestExtendedCapabilities() {
    return this.sendRequest('RequestExtendedCapabilities', {});
  }

  /**
   * RequestExtendedRemoveBuff (0xfd)
   */
  requestExtendedRemoveBuff() {
    return this.sendRequest('RequestExtendedRemoveBuff', {});
  }

  /**
   * RequestExtendedItemLinkChat (0xfd)
   */
  requestExtendedItemLinkChat() {
    return this.sendRequest('RequestExtendedItemLinkChat', {});
  }

  /**
   * RequestExtendedCfpHello (0xfd)
   */
  requestExtendedCfpHello() {
    return this.sendRequest('RequestExtendedCfpHello', {});
  }

  /**
   * RequestExtendedCfpFingerprint (0xfd)
   */
  requestExtendedCfpFingerprint() {
    return this.sendRequest('RequestExtendedCfpFingerprint', {});
  }

  /**
   * RequestExtendedCfpProof (0xfd)
   */
  requestExtendedCfpProof() {
    return this.sendRequest('RequestExtendedCfpProof', {});
  }

  /**
   * RequestSendProtocolVersion (0x00)
   */
  requestSendProtocolVersion(_version) {
    return this.sendRequest('RequestSendProtocolVersion', {_version: _version});
  }

  /**
   * RequestMoveBackwardToLocation (0x01)
   */
  requestMoveBackwardToLocation(_x, _y, _z, _originX, _originY, _originZ) {
    return this.sendRequest('RequestMoveBackwardToLocation', {_x: _x, _y: _y, _z: _z, _originX: _originX, _originY: _originY, _originZ: _originZ});
  }

  /**
   * RequestEnterWorld (0x03)
   */
  requestEnterWorld() {
    return this.sendRequest('RequestEnterWorld', {});
  }

  /**
   * RequestAuthLogin (0x08)
   */
  requestAuthLogin(_account, _playOk2, _playOk1, _loginOk1, _loginOk2) {
    return this.sendRequest('RequestAuthLogin', {_account: _account, _playOk2: _playOk2, _playOk1: _playOk1, _loginOk1: _loginOk1, _loginOk2: _loginOk2});
  }

  /**
   * RequestLogout (0x09)
   */
  requestLogout() {
    return this.sendRequest('RequestLogout', {});
  }

  /**
   * RequestCharacterCreate (0x0B)
   */
  requestCharacterCreate(_name, _race, _sex, _classId, _str, _dex, _con, _int, _men, _wit, _hairStyle, _hairColor, _face) {
    return this.sendRequest('RequestCharacterCreate', {_name: _name, _race: _race, _sex: _sex, _classId: _classId, _str: _str, _dex: _dex, _con: _con, _int: _int, _men: _men, _wit: _wit, _hairStyle: _hairStyle, _hairColor: _hairColor, _face: _face});
  }

  /**
   * RequestGameStart (0x0D)
   */
  requestGameStart(_slot) {
    return this.sendRequest('RequestGameStart', {_slot: _slot});
  }

  /**
   * RequestNewCharacter (0x0E)
   */
  requestNewCharacter() {
    return this.sendRequest('RequestNewCharacter', {});
  }

  /**
   * RequestTradeRequest (0x15)
   */
  requestTradeRequest(_targetObjectId) {
    return this.sendRequest('RequestTradeRequest', {_targetObjectId: _targetObjectId});
  }

  /**
   * RequestAnswerJoinPledge (0x25)
   */
  requestAnswerJoinPledge(_response) {
    return this.sendRequest('RequestAnswerJoinPledge', {_response: _response});
  }

  /**
   * RequestWithdrawPledge (0x26)
   */
  requestWithdrawPledge() {
    return this.sendRequest('RequestWithdrawPledge', {});
  }

  /**
   * RequestOustPartyMember (0x2C)
   */
  requestOustPartyMember(_target) {
    return this.sendRequest('RequestOustPartyMember', {_target: _target});
  }

  /**
   * RequestAnswerJoinParty (0x2A)
   */
  requestAnswerJoinParty(_response) {
    return this.sendRequest('RequestAnswerJoinParty', {_response: _response});
  }

  /**
   * RequestWithdrawParty (0x2B)
   */
  requestWithdrawParty() {
    return this.sendRequest('RequestWithdrawParty', {});
  }

  /**
   * RequestMagicSkillUse (0x2F)
   */
  requestMagicSkillUse(_skillId, _ctrlPressed, _shiftPressed) {
    return this.sendRequest('RequestMagicSkillUse', {_skillId: _skillId, _ctrlPressed: _ctrlPressed, _shiftPressed: _shiftPressed});
  }

  /**
   * RequestAppearing (0x30)
   */
  requestAppearing() {
    return this.sendRequest('RequestAppearing', {});
  }

  /**
   * RequestShortCutReg (0x33)
   */
  requestShortCutReg(_type, _slot, _id, _characterType) {
    return this.sendRequest('RequestShortCutReg', {_type: _type, _slot: _slot, _id: _id, _characterType: _characterType});
  }

  /**
   * RequestShortCutDel (0x35)
   */
  requestShortCutDel(_slot) {
    return this.sendRequest('RequestShortCutDel', {_slot: _slot});
  }

  /**
   * RequestTargetCancel (0x37)
   */
  requestTargetCancel(_unselect) {
    return this.sendRequest('RequestTargetCancel', {_unselect: _unselect});
  }

  /**
   * RequestPledgeMemberList (0x3C)
   */
  requestPledgeMemberList() {
    return this.sendRequest('RequestPledgeMemberList', {});
  }

  /**
   * RequestSkillList (0x3F)
   */
  requestSkillList() {
    return this.sendRequest('RequestSkillList', {});
  }

  /**
   * RequestGetOnVehicle (0x42)
   */
  requestGetOnVehicle(_objectId) {
    return this.sendRequest('RequestGetOnVehicle', {_objectId: _objectId});
  }

  /**
   * RequestGetOffVehicle (0x43)
   */
  requestGetOffVehicle(_objectId) {
    return this.sendRequest('RequestGetOffVehicle', {_objectId: _objectId});
  }

  /**
   * RequestRestart (0x46)
   */
  requestRestart() {
    return this.sendRequest('RequestRestart', {});
  }

  /**
   * RequestValidatePosition (0x48)
   */
  requestValidatePosition(_x, _y, _z, _heading) {
    return this.sendRequest('RequestValidatePosition', {_x: _x, _y: _y, _z: _z, _heading: _heading});
  }

  /**
   * RequestStartRotating (0x4A)
   */
  requestStartRotating() {
    return this.sendRequest('RequestStartRotating', {});
  }

  /**
   * RequestFinishRotating (0x4B)
   */
  requestFinishRotating() {
    return this.sendRequest('RequestFinishRotating', {});
  }

  /**
   * RequestStartPledgeWar (0x4D)
   */
  requestStartPledgeWar() {
    return this.sendRequest('RequestStartPledgeWar', {});
  }

  /**
   * RequestReplyStartPledgeWar (0x4E)
   */
  requestReplyStartPledgeWar(_response) {
    return this.sendRequest('RequestReplyStartPledgeWar', {_response: _response});
  }

  /**
   * RequestStopPledgeWar (0x4F)
   */
  requestStopPledgeWar() {
    return this.sendRequest('RequestStopPledgeWar', {});
  }

  /**
   * RequestReplyStopPledgeWar (0x50)
   */
  requestReplyStopPledgeWar(_response) {
    return this.sendRequest('RequestReplyStopPledgeWar', {_response: _response});
  }

  /**
   * RequestReplySurrenderPledgeWar (0x52)
   */
  requestReplySurrenderPledgeWar(_response) {
    return this.sendRequest('RequestReplySurrenderPledgeWar', {_response: _response});
  }

  /**
   * RequestSetPledgeCrest (0x53)
   */
  requestSetPledgeCrest(_crestId) {
    return this.sendRequest('RequestSetPledgeCrest', {_crestId: _crestId});
  }

  /**
   * RequestGiveNickName (0x55)
   */
  requestGiveNickName(_name) {
    return this.sendRequest('RequestGiveNickName', {_name: _name});
  }

  /**
   * RequestShowBoard (0x57)
   */
  requestShowBoard() {
    return this.sendRequest('RequestShowBoard', {});
  }

  /**
   * RequestSendBypassBuildCmd (0x5B)
   */
  requestSendBypassBuildCmd(_command) {
    return this.sendRequest('RequestSendBypassBuildCmd', {_command: _command});
  }

  /**
   * RequestMoveToLocationInVehicle (0x5C)
   */
  requestMoveToLocationInVehicle(_x, _y, _z) {
    return this.sendRequest('RequestMoveToLocationInVehicle', {_x: _x, _y: _y, _z: _z});
  }

  /**
   * RequestFriendInvite (0x5E)
   */
  requestFriendInvite(_name) {
    return this.sendRequest('RequestFriendInvite', {_name: _name});
  }

  /**
   * RequestAnswerFriendInvite (0x5F)
   */
  requestAnswerFriendInvite(_response) {
    return this.sendRequest('RequestAnswerFriendInvite', {_response: _response});
  }

  /**
   * RequestFriendList (0x60)
   */
  requestFriendList() {
    return this.sendRequest('RequestFriendList', {});
  }

  /**
   * RequestFriendDel (0x61)
   */
  requestFriendDel(_name) {
    return this.sendRequest('RequestFriendDel', {_name: _name});
  }

  /**
   * RequestPledgeInfo (0x66)
   */
  requestPledgeInfo() {
    return this.sendRequest('RequestPledgeInfo', {});
  }

  /**
   * RequestSurrenderPersonally (0x69)
   */
  requestSurrenderPersonally() {
    return this.sendRequest('RequestSurrenderPersonally', {});
  }

  /**
   * RequestGMCommand (0x6E)
   */
  requestGMCommand(_targetName, _command) {
    return this.sendRequest('RequestGMCommand', {_targetName: _targetName, _command: _command});
  }

  /**
   * RequestListPartyWaiting (0x6F)
   */
  requestListPartyWaiting() {
    return this.sendRequest('RequestListPartyWaiting', {});
  }

  /**
   * RequestManagePartyRoom (0x70)
   */
  requestManagePartyRoom(_auto, _loc, _lvl) {
    return this.sendRequest('RequestManagePartyRoom', {_auto: _auto, _loc: _loc, _lvl: _lvl});
  }

  /**
   * RequestJoinPartyRoom (0x71)
   */
  requestJoinPartyRoom(_name) {
    return this.sendRequest('RequestJoinPartyRoom', {_name: _name});
  }

  /**
   * RequestCrystallizeItem (0x72)
   */
  requestCrystallizeItem(_objectId, _count) {
    return this.sendRequest('RequestCrystallizeItem', {_objectId: _objectId, _count: _count});
  }

  /**
   * RequestSetPrivateStoreListSell (0x74)
   */
  requestSetPrivateStoreListSell(_packageSale, _count, items) {
    return this.sendRequest('RequestSetPrivateStoreListSell', {_packageSale: _packageSale, _count: _count, items: items});
  }

  /**
   * RequestTutorialLinkHtml (0x7B)
   */
  requestTutorialLinkHtml(_command) {
    return this.sendRequest('RequestTutorialLinkHtml', {_command: _command});
  }

  /**
   * RequestTutorialPassCmdToServer (0x7C)
   */
  requestTutorialPassCmdToServer(_command) {
    return this.sendRequest('RequestTutorialPassCmdToServer', {_command: _command});
  }

  /**
   * RequestTutorialQuestionMark (0x7D)
   */
  requestTutorialQuestionMark(_markId) {
    return this.sendRequest('RequestTutorialQuestionMark', {_markId: _markId});
  }

  /**
   * RequestTutorialClientEvent (0x7E)
   */
  requestTutorialClientEvent(_eventId) {
    return this.sendRequest('RequestTutorialClientEvent', {_eventId: _eventId});
  }

  /**
   * RequestPetition (0x7F)
   */
  requestPetition(_content, _type) {
    return this.sendRequest('RequestPetition', {_content: _content, _type: _type});
  }

  /**
   * RequestPetitionCancel (0x80)
   */
  requestPetitionCancel() {
    return this.sendRequest('RequestPetitionCancel', {});
  }

  /**
   * RequestGmList (0x81)
   */
  requestGmList() {
    return this.sendRequest('RequestGmList', {});
  }

  /**
   * RequestJoinAlly (0x82)
   */
  requestJoinAlly() {
    return this.sendRequest('RequestJoinAlly', {});
  }

  /**
   * RequestAnswerJoinAlly (0x83)
   */
  requestAnswerJoinAlly(_response) {
    return this.sendRequest('RequestAnswerJoinAlly', {_response: _response});
  }

  /**
   * RequestAllyLeave (0x84)
   */
  requestAllyLeave() {
    return this.sendRequest('RequestAllyLeave', {});
  }

  /**
   * RequestAllyDismiss (0x85)
   */
  requestAllyDismiss() {
    return this.sendRequest('RequestAllyDismiss', {});
  }

  /**
   * RequestDismissAlly (0x86)
   */
  requestDismissAlly() {
    return this.sendRequest('RequestDismissAlly', {});
  }

  /**
   * RequestSetAllyCrest (0x87)
   */
  requestSetAllyCrest(_crestId) {
    return this.sendRequest('RequestSetAllyCrest', {_crestId: _crestId});
  }

  /**
   * RequestAllyCrest (0x88)
   */
  requestAllyCrest(_crestId) {
    return this.sendRequest('RequestAllyCrest', {_crestId: _crestId});
  }

  /**
   * RequestChangePetName (0x89)
   */
  requestChangePetName(_name) {
    return this.sendRequest('RequestChangePetName', {_name: _name});
  }

  /**
   * RequestPetUseItem (0x8A)
   */
  requestPetUseItem(_objectId) {
    return this.sendRequest('RequestPetUseItem', {_objectId: _objectId});
  }

  /**
   * RequestGiveItemToPet (0x8B)
   */
  requestGiveItemToPet(_objectId, _amount) {
    return this.sendRequest('RequestGiveItemToPet', {_objectId: _objectId, _amount: _amount});
  }

  /**
   * RequestGetItemFromPet (0x8C)
   */
  requestGetItemFromPet(_objectId, _amount, _unknown) {
    return this.sendRequest('RequestGetItemFromPet', {_objectId: _objectId, _amount: _amount, _unknown: _unknown});
  }

  /**
   * RequestAllyInfo (0x8E)
   */
  requestAllyInfo() {
    return this.sendRequest('RequestAllyInfo', {});
  }

  /**
   * RequestPetGetItem (0x8F)
   */
  requestPetGetItem(_objectId, _amount) {
    return this.sendRequest('RequestPetGetItem', {_objectId: _objectId, _amount: _amount});
  }

  /**
   * RequestSetPrivateStoreListBuy (0x91)
   */
  requestSetPrivateStoreListBuy(_count, items) {
    return this.sendRequest('RequestSetPrivateStoreListBuy', {_count: _count, items: items});
  }

  /**
   * RequestSetPrivateStoreMsgBuy (0x94)
   */
  requestSetPrivateStoreMsgBuy(_title) {
    return this.sendRequest('RequestSetPrivateStoreMsgBuy', {_title: _title});
  }

  /**
   * RequestSendTimeCheck (0x97)
   */
  requestSendTimeCheck() {
    return this.sendRequest('RequestSendTimeCheck', {});
  }

  /**
   * RequestPackageSendableItemList (0x9E)
   */
  requestPackageSendableItemList(_objectID) {
    return this.sendRequest('RequestPackageSendableItemList', {_objectID: _objectID});
  }

  /**
   * RequestPackageSend (0x9F)
   */
  requestPackageSend(_objectID, count, id, cnt) {
    return this.sendRequest('RequestPackageSend', {_objectID: _objectID, count: count, id: id, cnt: cnt});
  }

  /**
   * RequestBlock (0xA0)
   */
  requestBlock(_target) {
    return this.sendRequest('RequestBlock', {_target: _target});
  }

  /**
   * RequestSiegeAttackerList (0xA2)
   */
  requestSiegeAttackerList(_castleId) {
    return this.sendRequest('RequestSiegeAttackerList', {_castleId: _castleId});
  }

  /**
   * RequestSiegeDefenderList (0xA3)
   */
  requestSiegeDefenderList(_castleId) {
    return this.sendRequest('RequestSiegeDefenderList', {_castleId: _castleId});
  }

  /**
   * RequestJoinSiege (0xA4)
   */
  requestJoinSiege(_castleId, _isAttacker, _isJoining) {
    return this.sendRequest('RequestJoinSiege', {_castleId: _castleId, _isAttacker: _isAttacker, _isJoining: _isJoining});
  }

  /**
   * RequestConfirmSiegeWaitingList (0xA5)
   */
  requestConfirmSiegeWaitingList(_castleId, _clanId, _approved) {
    return this.sendRequest('RequestConfirmSiegeWaitingList', {_castleId: _castleId, _clanId: _clanId, _approved: _approved});
  }

  /**
   * RequestMultiSellChoose (0xA7)
   */
  requestMultiSellChoose(_listId, _entryId, _amount) {
    return this.sendRequest('RequestMultiSellChoose', {_listId: _listId, _entryId: _entryId, _amount: _amount});
  }

  /**
   * RequestUserCommand (0xAA)
   */
  requestUserCommand(_commandId) {
    return this.sendRequest('RequestUserCommand', {_commandId: _commandId});
  }

  /**
   * RequestSnoopQuit (0xAB)
   */
  requestSnoopQuit() {
    return this.sendRequest('RequestSnoopQuit', {});
  }

  /**
   * RequestBuyProcure (0xC3)
   */
  requestBuyProcure(_manorId, count, itemId, cnt) {
    return this.sendRequest('RequestBuyProcure', {_manorId: _manorId, count: count, itemId: itemId, cnt: cnt});
  }

  /**
   * RequestBuySeed (0xC4)
   */
  requestBuySeed(_manorId, count, itemId, cnt) {
    return this.sendRequest('RequestBuySeed', {_manorId: _manorId, count: count, itemId: itemId, cnt: cnt});
  }

  /**
   * RequestDlgAnswer (0xC5)
   */
  requestDlgAnswer(_npcId, _answer) {
    return this.sendRequest('RequestDlgAnswer', {_npcId: _npcId, _answer: _answer});
  }

  /**
   * RequestPreviewItem (0xC6)
   */
  requestPreviewItem(_unk, _listId, _count, arg3) {
    return this.sendRequest('RequestPreviewItem', {_unk: _unk, _listId: _listId, _count: _count, arg3: arg3});
  }

  /**
   * RequestSSQStatus (0xC7)
   */
  requestSSQStatus(_page) {
    return this.sendRequest('RequestSSQStatus', {_page: _page});
  }

  /**
   * RequestPetitionVote (0xC8)
   */
  requestPetitionVote(_petitionId, _type) {
    return this.sendRequest('RequestPetitionVote', {_petitionId: _petitionId, _type: _type});
  }

  /**
   * RequestGameGuardReply (0xCA)
   */
  requestGameGuardReply() {
    return this.sendRequest('RequestGameGuardReply', {});
  }

  /**
   * RequestShowMiniMap (0xCD)
   */
  requestShowMiniMap() {
    return this.sendRequest('RequestShowMiniMap', {});
  }

  /**
   * RequestRecordInfo (0xCF)
   */
  requestRecordInfo() {
    return this.sendRequest('RequestRecordInfo', {});
  }

  /**
   * RequestOustFromPartyRoom (0xD0)
   */
  requestOustFromPartyRoom(_charid) {
    return this.sendRequest('RequestOustFromPartyRoom', {_charid: _charid});
  }

  /**
   * RequestDismissPartyRoom (0xD0)
   */
  requestDismissPartyRoom(_roomid, _data2) {
    return this.sendRequest('RequestDismissPartyRoom', {_roomid: _roomid, _data2: _data2});
  }

  /**
   * RequestAutoSoulShot (0xD0)
   */
  requestAutoSoulShot(_itemId, _type) {
    return this.sendRequest('RequestAutoSoulShot', {_itemId: _itemId, _type: _type});
  }

  /**
   * RequestExEnchantSkillInfo (0xD0)
   */
  requestExEnchantSkillInfo(_skillId, _skillLevel) {
    return this.sendRequest('RequestExEnchantSkillInfo', {_skillId: _skillId, _skillLevel: _skillLevel});
  }

  /**
   * RequestExEnchantSkill (0xD0)
   */
  requestExEnchantSkill(_skillId, _skillLevel) {
    return this.sendRequest('RequestExEnchantSkill', {_skillId: _skillId, _skillLevel: _skillLevel});
  }

  /**
   * RequestManorList (0xD0)
   */
  requestManorList() {
    return this.sendRequest('RequestManorList', {});
  }

  /**
   * RequestProcureCropList (0xD0)
   */
  requestProcureCropList() {
    return this.sendRequest('RequestProcureCropList', {});
  }

  /**
   * RequestSetSeed (0xD0)
   */
  requestSetSeed(_manorId, count, itemId, sales, price) {
    return this.sendRequest('RequestSetSeed', {_manorId: _manorId, count: count, itemId: itemId, sales: sales, price: price});
  }

  /**
   * RequestSetCrop (0xD0)
   */
  requestSetCrop(_manorId, count, itemId, sales, price, _type) {
    return this.sendRequest('RequestSetCrop', {_manorId: _manorId, count: count, itemId: itemId, sales: sales, price: price, _type: _type});
  }

  /**
   * RequestWriteHeroWords (0xD0)
   */
  requestWriteHeroWords(_heroWords) {
    return this.sendRequest('RequestWriteHeroWords', {_heroWords: _heroWords});
  }

  /**
   * RequestExAskJoinMPCC (0xD0)
   */
  requestExAskJoinMPCC() {
    return this.sendRequest('RequestExAskJoinMPCC', {});
  }

  /**
   * RequestExAcceptJoinMPCC (0xD0)
   */
  requestExAcceptJoinMPCC(_name) {
    return this.sendRequest('RequestExAcceptJoinMPCC', {_name: _name});
  }

  /**
   * RequestExOustFromMPCC (0xD0)
   */
  requestExOustFromMPCC(_name) {
    return this.sendRequest('RequestExOustFromMPCC', {_name: _name});
  }

  /**
   * RequestExPledgeCrestLarge (0xD0)
   */
  requestExPledgeCrestLarge(_crestId) {
    return this.sendRequest('RequestExPledgeCrestLarge', {_crestId: _crestId});
  }

  /**
   * RequestExSetPledgeCrestLarge (0xD0)
   */
  requestExSetPledgeCrestLarge(_crestId) {
    return this.sendRequest('RequestExSetPledgeCrestLarge', {_crestId: _crestId});
  }

  /**
   * RequestOlympiadObserverEnd (0xD0)
   */
  requestOlympiadObserverEnd() {
    return this.sendRequest('RequestOlympiadObserverEnd', {});
  }

  /**
   * RequestOlympiadMatchList (0xD0)
   */
  requestOlympiadMatchList() {
    return this.sendRequest('RequestOlympiadMatchList', {});
  }

  /**
   * RequestAskJoinPartyRoom (0xD0)
   */
  requestAskJoinPartyRoom(_name) {
    return this.sendRequest('RequestAskJoinPartyRoom', {_name: _name});
  }

  /**
   * RequestAnswerJoinPartyRoom (0xD0)
   */
  requestAnswerJoinPartyRoom(_roomid, _response) {
    return this.sendRequest('RequestAnswerJoinPartyRoom', {_roomid: _roomid, _response: _response});
  }

  /**
   * RequestListPartyMatchingWaitingRoom (0xD0)
   */
  requestListPartyMatchingWaitingRoom(_page, _minlvl, _maxlvl, _mode) {
    return this.sendRequest('RequestListPartyMatchingWaitingRoom', {_page: _page, _minlvl: _minlvl, _maxlvl: _maxlvl, _mode: _mode});
  }

  /**
   * RequestExitPartyMatchingWaitingRoom (0xD0)
   */
  requestExitPartyMatchingWaitingRoom() {
    return this.sendRequest('RequestExitPartyMatchingWaitingRoom', {});
  }

  /**
   * RequestGetBossRecord (0xD0)
   */
  requestGetBossRecord(_bossId) {
    return this.sendRequest('RequestGetBossRecord', {_bossId: _bossId});
  }

  /**
   * RequestPledgeSetAcademyMaster (0xD0)
   */
  requestPledgeSetAcademyMaster(_set, _currPlayerName, _targetPlayerName) {
    return this.sendRequest('RequestPledgeSetAcademyMaster', {_set: _set, _currPlayerName: _currPlayerName, _targetPlayerName: _targetPlayerName});
  }

  /**
   * RequestPledgePowerGradeList (0xD0)
   */
  requestPledgePowerGradeList() {
    return this.sendRequest('RequestPledgePowerGradeList', {});
  }

  /**
   * RequestPledgeMemberPowerInfo (0xD0)
   */
  requestPledgeMemberPowerInfo(_pledgeType, _player) {
    return this.sendRequest('RequestPledgeMemberPowerInfo', {_pledgeType: _pledgeType, _player: _player});
  }

  /**
   * RequestPledgeSetMemberPowerGrade (0xD0)
   */
  requestPledgeSetMemberPowerGrade(_member, _powerGrade) {
    return this.sendRequest('RequestPledgeSetMemberPowerGrade', {_member: _member, _powerGrade: _powerGrade});
  }

  /**
   * RequestPledgeMemberInfo (0xD0)
   */
  requestPledgeMemberInfo(_pledgeType, _player) {
    return this.sendRequest('RequestPledgeMemberInfo', {_pledgeType: _pledgeType, _player: _player});
  }

  /**
   * RequestPledgeWarList (0xD0)
   */
  requestPledgeWarList(_page, _tab) {
    return this.sendRequest('RequestPledgeWarList', {_page: _page, _tab: _tab});
  }

  /**
   * RequestExFishRanking (0xD0)
   */
  requestExFishRanking() {
    return this.sendRequest('RequestExFishRanking', {});
  }

  /**
   * RequestPCCafeCouponUse (0xD0)
   */
  requestPCCafeCouponUse(_str) {
    return this.sendRequest('RequestPCCafeCouponUse', {_str: _str});
  }

  /**
   * RequestCursedWeaponList (0xD0)
   */
  requestCursedWeaponList() {
    return this.sendRequest('RequestCursedWeaponList', {});
  }

  /**
   * RequestCursedWeaponLocation (0xD0)
   */
  requestCursedWeaponLocation() {
    return this.sendRequest('RequestCursedWeaponLocation', {});
  }

  /**
   * RequestPledgeReorganizeMember (0xD0)
   */
  requestPledgeReorganizeMember(_isMemberSelected, _memberName, _newPledgeType, _selectedMember) {
    return this.sendRequest('RequestPledgeReorganizeMember', {_isMemberSelected: _isMemberSelected, _memberName: _memberName, _newPledgeType: _newPledgeType, _selectedMember: _selectedMember});
  }

  /**
   * RequestExMPCCShowPartyMembersInfo (0xD0)
   */
  requestExMPCCShowPartyMembersInfo(_partyLeaderId) {
    return this.sendRequest('RequestExMPCCShowPartyMembersInfo', {_partyLeaderId: _partyLeaderId});
  }

  /**
   * RequestDuelStart (0xD0)
   */
  requestDuelStart(_targetName) {
    return this.sendRequest('RequestDuelStart', {_targetName: _targetName});
  }

  /**
   * RequestDuelAnswerStart (0xD0)
   */
  requestDuelAnswerStart(_partyDuel, _unk1, _response) {
    return this.sendRequest('RequestDuelAnswerStart', {_partyDuel: _partyDuel, _unk1: _unk1, _response: _response});
  }

  /**
   * RequestConfirmTargetItem (0xD0)
   */
  requestConfirmTargetItem(_targetObjectId) {
    return this.sendRequest('RequestConfirmTargetItem', {_targetObjectId: _targetObjectId});
  }

  /**
   * RequestConfirmRefinerItem (0xD0)
   */
  requestConfirmRefinerItem(_targetObjectId) {
    return this.sendRequest('RequestConfirmRefinerItem', {_targetObjectId: _targetObjectId});
  }

  /**
   * RequestConfirmGemStone (0xD0)
   */
  requestConfirmGemStone(_gemStoneItemId, _gemStoneCount) {
    return this.sendRequest('RequestConfirmGemStone', {_gemStoneItemId: _gemStoneItemId, _gemStoneCount: _gemStoneCount});
  }

  /**
   * RequestRefine (0xD0)
   */
  requestRefine(_targetItemObjId, _refinerItemObjId, _gemStoneItemObjId, _gemStoneCount) {
    return this.sendRequest('RequestRefine', {_targetItemObjId: _targetItemObjId, _refinerItemObjId: _refinerItemObjId, _gemStoneItemObjId: _gemStoneItemObjId, _gemStoneCount: _gemStoneCount});
  }

  /**
   * RequestRefineCancel (0xD0)
   */
  requestRefineCancel(_targetItemObjId) {
    return this.sendRequest('RequestRefineCancel', {_targetItemObjId: _targetItemObjId});
  }

  /**
   * RequestExMagicSkillUseGround (0xD0)
   */
  requestExMagicSkillUseGround(_skillId, _x, _y, _z) {
    return this.sendRequest('RequestExMagicSkillUseGround', {_skillId: _skillId, _x: _x, _y: _y, _z: _z});
  }

  /**
   * RequestDuelSurrender (0xD0)
   */
  requestDuelSurrender() {
    return this.sendRequest('RequestDuelSurrender', {});
  }

  /**
   * RequestPledgePower (0xC0)
   */
  requestPledgePower() {
    return this.sendRequest('RequestPledgePower', {});
  }

  /**
   * RequestMakeMacro (0xC1)
   */
  requestMakeMacro(id, name, desc, acronym, icon, count, entry, type, d1, d2, command) {
    return this.sendRequest('RequestMakeMacro', {id: id, name: name, desc: desc, acronym: acronym, icon: icon, count: count, entry: entry, type: type, d1: d1, d2: d2, command: command});
  }

  /**
   * RequestDeleteMacro (0xC2)
   */
  requestDeleteMacro(_id) {
    return this.sendRequest('RequestDeleteMacro', {_id: _id});
  }

  /**
   * RequestHennaItemList (0xBA)
   */
  requestHennaItemList(_unknown) {
    return this.sendRequest('RequestHennaItemList', {_unknown: _unknown});
  }

  /**
   * RequestExtendedCapabilities (0xFD)
   */
  requestExtendedCapabilities(_subOpcode) {
    return this.sendRequest('RequestExtendedCapabilities', {_subOpcode: _subOpcode});
  }

  /**
   * RequestExtendedRemoveBuff (0xFD)
   */
  requestExtendedRemoveBuff(_subOpcode, _buffId) {
    return this.sendRequest('RequestExtendedRemoveBuff', {_subOpcode: _subOpcode, _buffId: _buffId});
  }

  /**
   * RequestExtendedItemLinkChat (0xFD)
   */
  requestExtendedItemLinkChat(_subOpcode, _itemId) {
    return this.sendRequest('RequestExtendedItemLinkChat', {_subOpcode: _subOpcode, _itemId: _itemId});
  }

  /**
   * RequestExtendedCfpHello (0xFD)
   */
  requestExtendedCfpHello(_subOpcode, _data) {
    return this.sendRequest('RequestExtendedCfpHello', {_subOpcode: _subOpcode, _data: _data});
  }

  /**
   * RequestExtendedCfpFingerprint (0xFD)
   */
  requestExtendedCfpFingerprint(_subOpcode, _data) {
    return this.sendRequest('RequestExtendedCfpFingerprint', {_subOpcode: _subOpcode, _data: _data});
  }

  /**
   * RequestExtendedCfpProof (0xFD)
   */
  requestExtendedCfpProof(_subOpcode, _data) {
    return this.sendRequest('RequestExtendedCfpProof', {_subOpcode: _subOpcode, _data: _data});
  }

  /**
   * RequestFermaUILua (0xFE)
   */
  requestFermaUILua(_packetId, _payload) {
    return this.sendRequest('RequestFermaUILua', {_packetId: _packetId, _payload: _payload});
  }

}

// The 17 paperdoll ITEM ids, in the order UserInfo.java / CharInfo.java write
// them (getItemIdFrom(Paperdoll.X), one writeD each):
//
//   0 HAIRALL  1 REAR   2 LEAR   3 NECK    4 RFINGER 5 LFINGER
//   6 HEAD     7 RHAND  8 LHAND  9 GLOVES 10 CHEST  11 LEGS
//  12 FEET    13 CLOAK 14 RHAND 15 HAIR   16 FACE
//
// RHAND appears TWICE — at 7 and again at 14. In retail the second one is the
// two-handed (LRHAND) slot, but server writes `Paperdoll.RHAND` for both, so the
// two values are identical for that configured writer. Verified
// live: equipping a Claymore (handness 2) sets index 7 exactly like a
// one-hander does. Whether a weapon is two-handed therefore cannot be derived
// here at all — it comes from weapongrp.json's `handness`, which the client
// already holds. Preserve both received words; an empty RHAND must not borrow
// an unrelated/unsupported RHAND2 value as a rendering fallback.
// CharInfo.java writes a DIFFERENT, shorter set for other players — 12 slots,
// not the same list truncated:
//
//   0 HAIRALL 1 HEAD  2 RHAND 3 LHAND 4 GLOVES 5 CHEST
//   6 LEGS    7 FEET  8 CLOAK 9 RHAND 10 HAIR  11 FACE
//
// So the right hand is index 7 in UserInfo and index 2 in CharInfo. Reading one
// layout with the other's indices yields a plausible-looking wrong item id,
// which is exactly the kind of bug that survives review — hence two tables.
const PAPERDOLL_USER = ['hairall', 'rear', 'lear', 'neck', 'rfinger', 'lfinger',
  'head', 'rhand', 'lhand', 'gloves', 'chest', 'legs', 'feet', 'cloak', 'rhand2', 'hair', 'face'];
const PAPERDOLL_CHAR = ['hairall', 'head', 'rhand', 'lhand', 'gloves', 'chest',
  'legs', 'feet', 'cloak', 'rhand2', 'hair', 'face'];
const PAPERDOLL_OBJECT_SLOTS = PAPERDOLL_USER;

function readPaperdollItems(r, slots = PAPERDOLL_USER) {
  // Keep all received item identities, including hair/head selection inputs.
  // Layouts differ; absent CharInfo jewelry fields must stay absent.
  return Object.fromEntries(slots.map(key => [key, r.readD()]));
}

function parseCharSelectInfo(r) {
  const size = r.readD();
  const chars = [];
  for (let i = 0; i < size; i++) {
    const name = r.readS();
    const charId = r.readD();
    r.readS(); // login name
    r.readD(); // session id
    r.readD(); // clan id
    r.readD(); // builder level
    const sex = r.readD();
    const race = r.readD();
    const baseClassId = r.readD();
    r.readD(); // active
    const x = r.readD(); const y = r.readD(); const z = r.readD();
    const curHp = Math.round(r.readF()); const curMp = Math.round(r.readF());
    const sp = r.readD();
    const exp = Number(r.readQ());
    const level = r.readD();
    const karma = r.readD();
    r.readD(); r.readD(); // pk, pvp
    for (let j = 0; j < 7; j++) r.readD();
    for (let j = 0; j < 17; j++) r.readD(); // paperdoll object ids
    const pd = []; // paperdoll item ids, Inventory.PAPERDOLL_ORDER layout
    for (let j = 0; j < 17; j++) pd.push(r.readD());
    const paperdoll = {
      head: pd[6], rhand: pd[7], lhand: pd[8], gloves: pd[9], chest: pd[10],
      legs: pd[11], feet: pd[12], lrhand: pd[14], hair: pd[15], face: pd[16],
    };
    const hairStyle = r.readD();
    const hairColor = r.readD();
    const face = r.readD();
    const maxHp = Math.round(r.readF()); const maxMp = Math.round(r.readF());
    const deleteTimer = r.readD(); // seconds until final deletion (0 = not pending, -1 = banned)
    const classId = r.readD();
    r.readD(); // auto-selected flag
    r.readC(); // enchant effect
    r.readD(); // augmentation
    chars.push({ slot: i, name, charId, race, sex, classId, baseClassId, level, hairStyle, hairColor, face, x, y, z,
      curHp, curMp, maxHp, maxMp, sp, exp, karma, paperdoll,
      deleteSeconds: Math.max(0, deleteTimer) });
  }
  return chars;
}

function parseCharInfo(r) {
  const x = r.readD(); const y = r.readD(); const z = r.readD();
  r.readD(); // boat object id
  const objectId = r.readD();
  const name = r.readS();
  const race = r.readD();
  const sex = r.readD();
  const classId = r.readD();
  const paperdoll = readPaperdollItems(r, PAPERDOLL_CHAR);
  for (let j = 0; j < 4; j++) r.readH();
  r.readD(); // rhand augmentation
  for (let j = 0; j < 12; j++) r.readH();
  r.readD(); // lhand augmentation
  for (let j = 0; j < 4; j++) r.readH();
  r.readD(); r.readD(); // pvp, karma
  const mAtkSpd = r.readD();
  const pAtkSpd = r.readD();
  const pvpFlag = r.readD(), karma = r.readD();
  // 8 speed fields (CharInfo.java): run, walk, swim, swim, run, walk, fly, fly.
  // The first two are the BASE speeds; only the multiplier below turns them
  // into what the server moves the character at.
  const runSpeed = r.readD();
  const walkSpeed = r.readD();
  for (let j = 0; j < 6; j++) r.readD(); // swim/fly pairs — unused on land
  // movement speed multiplier — same field, same meaning as in parseUserInfo:
  // CharInfo writes the BASE speeds and this multiplier separately, so a
  // remote player's drawn speed needs the product.
  const speedMul = r.readF();
  // CreatureStatus.getAttackSpeedMultiplier() — javadoc: "used by client to
  // set correct character/object attack speed", value 1.1 * pAtkSpd /
  // template basePAtkSpd. This is the swing-animation rate, and it was being
  // read and thrown away here.
  const atkSpdMul = r.readF();
  // Original original client stores these doubles into User +0x1cc/+0x1d0,
  // then OnCharInfo passes them to AActor::SetCollisionSize.
  const collisionRadius = r.readF();
  const collisionHeight = r.readF();
  const hairStyle = r.readD();
  const hairColor = r.readD();
  const face = r.readD();
  const title = r.readS();
  const clanId = r.readD(), crestId = r.readD(), allyId = r.readD(), allyCrestId = r.readD();
  r.readD(); // 0
  const waitType = r.readC();          // original 0 = sitting, 1 = standing
  const running = r.readC() === 1;    // CharInfo.java: isRunning()
  r.readC();                         // combat
  const dead = r.readC() !== 0;     // alikeDead
  r.readC();                         // invisible
  const mountType = r.readC();
  const operateType = r.readC();
  const cubicCount = r.readH();
  const cubics = [];
  for (let j = 0; j < cubicCount; j++) cubics.push(r.readH());
  r.readC(); // party match room
  const abnormal = r.readD() >>> 0; // AbnormalEffect.java mask (persistent visuals)
  r.readC(); // recom left
  r.readH(); // recom have
  const mountNpcId = rideNpcId(r.readD()); // CharInfo.java: mountNpcId + 1000000
  r.readD(); r.readD(); // maxCp, cp
  const enchant = r.readC(); // right-hand enchant effect (0 while mounted)
  const team = r.readC();    // 0 none, 1 blue (also spawn protection), 2 red
  r.readD(); // clan crest large
  r.readC(); // noble
  const hero = r.readC() !== 0; // CharInfo.java:193
  const isFishing = r.readC() !== 0;
  const bobber = { x: r.readD(), y: r.readD(), z: r.readD() };
  const nameColor = rgbFromWire(r.readD());
  const heading = r.readD();
  // pledgeClass, pledgeType, titleColor; the cursed weapon stage is not needed
  let titleColor = null;
  if (r.remaining() >= 12) {
    r.readD(); r.readD();
    titleColor = rgbFromWire(r.readD());
  }
  return { id: objectId, name, title, race, sex, classId, hairStyle, hairColor, face, x, y, z, heading, paperdoll,
           runSpeed, walkSpeed, pAtkSpd, mAtkSpd, speedMul, atkSpdMul, running,
           collisionRadius, collisionHeight, dead, waitType, operateType, mountType, mountNpcId, cubics, abnormal, hero,
           clanId, crestId, allyId, allyCrestId, fishing: isFishing ? bobber : null,
           nameColor, titleColor, karma, pvpFlag, enchant, team };
}

// Name/title colors travel as r | g << 8 | b << 16 (Appearance.java);
// the browser gets 0xRRGGBB.
function rgbFromWire(v) { return ((v & 0xff) << 16) | (v & 0xff00) | ((v >> 16) & 0xff); }

// Ride/CharInfo/UserInfo send mountNpcId + 1000000 (0 when not mounted).
function rideNpcId(raw) { return raw > 1000000 ? raw - 1000000 : 0; }

// Ride 0x86: D objId, D isRiding, D mountType, D mountNpcId+1000000. server adds D x, D y, D z.
function parseRide(r) {
  const id = r.readD();
  const riding = r.readD() !== 0;
  const mountType = r.readD();
  const npcId = rideNpcId(r.readD());
  const pos = r.remaining() >= 12 ? { x: r.readD(), y: r.readD(), z: r.readD() } : {};
  return { id, riding, mountType, npcId, ...pos };
}

function parseNpcInfo(r) {
  const objectId = r.readD();
  const npcId = r.readD() - 1000000;
  const isAttackable = r.readD();
  const x = r.readD(); const y = r.readD(); const z = r.readD();
  const heading = r.readD();
  r.readD(); // 0
  // AbstractNpcInfo.NpcInfo: mAtkSpd then pAtkSpd. pAtkSpd is the ONLY source
  // for a monster's attack cadence — Formulas.calculateTimeBetweenAttacks is
  // max(100, 500000 / pAtkSpd) — and it was being read and thrown away.
  const mAtkSpd = r.readD();
  const pAtkSpd = r.readD();
  // 8 speed fields: run, walk, then the swim and fly pairs. The first two are
  // what the client animates with — a hunting-zone wolf and a town guard move
  // at very different rates and the whole world reads as sluggish without them.
  const runSpeed = r.readD();
  const walkSpeed = r.readD();
  for (let j = 0; j < 6; j++) r.readD(); // swim/fly speeds — unused on land
  // Movement multiplier. The comment that used to sit here said "run/walk are
  // pre-scaled" — that is FALSE and was never checked: AbstractNpcInfo.NpcInfo
  // writes `creature.getStatus().getBaseRunSpeed()` / `getBaseWalkSpeed()`
  // (super's constructor) and this multiplier separately, exactly like
  // UserInfo. Every Creature carries FuncMoveSpeed, so an NPC's multiplier is
  // its own DEX_BONUS and is not 1 either.
  const speedMul = r.readF();
  // attack-speed multiplier = CreatureStatus.getAttackSpeedMultiplier(),
  // documented in server as the value "used by client to set correct
  // character/object attack speed" (see parseCharInfo).
  const atkSpdMul = r.readF();
  const collisionRadius = r.readF();
  const collisionHeight = r.readF();
  const rhand = r.readD(); const chest = r.readD(); const lhand = r.readD();
  // Original opcode 0x16 forwards this byte to Controller.WaitType (+0x435).
  // Preserve its raw value; the emulator's "name above" label is not proof
  // of the original client consumer. See the NPC animation evidence.
  const waitType = r.readC();
  const running = r.readC();
  const combat = r.readC(); // original state byte; preserve it for NPC animation selection
  const dead = r.readC() !== 0; // alikeDead
  const summonAnimationRaw = r.readC(); // original byte 29; no neutral-state inference
  const name = r.readS();
  const title = r.readS();
  // The original reader consumes three D words after the strings, then the
  // separate dddddccffdd extension. Keep the complete raw record, without
  // assigning source semantics from the emulator's field labels. Legacy
  // shortened packets remain usable, but cannot imply an all-zero tail.
  let npcInfoTail;
  if (r.remaining() >= 58) {
    npcInfoTail = {
      prefix: Array.from({ length: 3 }, () => r.readD()),
      extension: {
        dwords: Array.from({ length: 5 }, () => r.readD()),
        bytes: [r.readC(), r.readC()],
        doubles: [r.readF(), r.readF()],
        finalDwords: [r.readD(), r.readD()],
      },
    };
    // JSON cannot preserve NaN/Infinity: do not turn those wire values into
    // null and subsequently admit them as a received numeric source value.
    if (!npcInfoTail.extension.doubles.every(Number.isFinite)) {
      throw new RangeError('NpcInfo tail contains a non-finite wire double');
    }
  }
  // server NpcInfo has NO level field; when Config.ShowNpcLevel is on the
  // server prepends "Lv N" to the title (AbstractNpcInfo.java:106); BRProject's
  // ShowNpcTitleFormat writes "Lvl N".
  let level = null;
  const lvlMatch = /^Lvl? (\d+)/.exec(title);
  if (lvlMatch) level = Number(lvlMatch[1]);
  return { id: objectId, npcId, isAttackable, name, title, level, x, y, z, heading,
           runSpeed, walkSpeed, speedMul, running, waitType, combat, rhand, chest, lhand,
           pAtkSpd, mAtkSpd, atkSpdMul, collisionRadius, collisionHeight, dead,
           summonAnimationRaw, ...(npcInfoTail ? { npcInfoTail,
             // NpcInfo.java writes the abnormal mask first after the three D words
             abnormal: npcInfoTail.extension.dwords[0] >>> 0 } : {}) };
}

// Full UserInfo layout (serverpackets/UserInfo.java). Remember: writeF is an
// 8-byte double in server.
function parseUserInfo(r) {
  const x = r.readD(); const y = r.readD(); const z = r.readD();
  const heading = r.readD();
  const objectId = r.readD();
  const name = r.readS();
  const race = r.readD();
  const sex = r.readD();
  // The installed writer sends the base class here when a subclass is active.
  // Keep this existing appearance field separate from the current class below.
  const classId = r.readD();
  const level = r.readD();
  const exp = Number(r.readQ());
  const str = r.readD();
  const dex = r.readD();
  const con = r.readD();
  const int = r.readD();
  const wit = r.readD();
  const men = r.readD();
  const maxHp = r.readD();
  const hp = r.readD();
  const maxMp = r.readD();
  const mp = r.readD();
  const sp = r.readD();
  const currentWeight = r.readD();
  const maxLoad = r.readD(); // weight limit
  r.readD(); // weapon timer
  // Template bodyPart permits both ears/fingers; only these object identities
  // distinguish which copy is actually worn on each side (UserInfo.java).
  const paperdollObjectIds = Object.fromEntries(PAPERDOLL_OBJECT_SLOTS.map(key => [key, r.readD()]));
  const paperdoll = readPaperdollItems(r);
  for (let j = 0; j < 14; j++) r.readH();
  r.readD(); // rhand augmentation
  for (let j = 0; j < 12; j++) r.readH();
  r.readD(); // lhand augmentation
  for (let j = 0; j < 4; j++) r.readH();
  const pAtk = r.readD();
  const pAtkSpd = r.readD();
  const pDef = r.readD();
  const evasion = r.readD();
  const accuracy = r.readD();
  const critical = r.readD();
  const mAtk = r.readD();
  const mAtkSpd = r.readD();
  r.readD(); // pAtkSpd (again)
  const mDef = r.readD();
  const pvpFlag = r.readD();
  const karma = r.readD();
  const runSpeed = r.readD();
  const walkSpeed = r.readD();
  r.readD(); r.readD(); // swim speed x2
  r.readD(); r.readD(); // 0, 0
  r.readD(); r.readD(); // fly run/walk speed
  // MOVEMENT SPEED MULTIPLIER — the field the speeds above are NOT scaled by.
  // UserInfo.java writes getStatus().getBaseRunSpeed()/getBaseWalkSpeed() (the
  // raw template numbers) and then, four fields later,
  // getStatus().getMovementSpeedMultiplier(). What the server actually MOVES at
  // is CreatureMove.updatePosition's `passedDistance = getMoveSpeed() / 10` per
  // 100 ms tick, and getMoveSpeed() is calcStat(Stats.RUN_SPEED, base) — base
  // times exactly this multiplier (getMovementSpeedMultiplier() is defined as
  // getMoveSpeed() / getBaseMoveSpeed()). It is never 1 for a player: every
  // Creature carries FuncMoveSpeed (Creature.java addStatFunc), which
  // multiplies by Formulas.DEX_BONUS[DEX], and PlayerStatus.getMoveSpeed folds
  // the swamp, weight-penalty and armour-grade maluses in on top. Reading it
  // and dropping it made the browser draw movement permanently slow.
  const speedMul = r.readF();
  const atkSpdMul = r.readF();  // attack speed multiplier (see parseCharInfo)
  const collisionRadius = r.readF();
  const collisionHeight = r.readF();
  const hairStyle = r.readD();
  const hairColor = r.readD();
  const face = r.readD();
  const isGM = r.readD() !== 0;
  const title = r.readS();
  const clanId = r.readD(), crestId = r.readD(), allyId = r.readD(), allyCrestId = r.readD();
  r.readD(); // relation
  const mountType = r.readC();
  const operateType = r.readC(); // OperateType id (0 NONE, 1 SELL, 2 SELL_MANAGE, 3 BUY, 4 BUY_MANAGE, 8 PACKAGE_SELL)
  const crystallizeAbility = r.readC(); // native HasCrystallizeAbility reads this byte
  const pkKills = r.readD();
  const pvpKills = r.readD();
  const cubicCount = r.readH();
  const cubics = [];
  for (let j = 0; j < cubicCount; j++) cubics.push(r.readH());
  r.readC(); // party match room
  const abnormal = r.readD() >>> 0; // AbnormalEffect.java mask (persistent visuals)
  r.readC(); // 0
  const clanPrivileges = r.readD();
  const recomLeft = r.readH();
  const recomHave = r.readH();
  const mountNpcId = rideNpcId(r.readD()); // UserInfo.java: mountNpcId + 1000000
  r.readH(); // inventory limit
  const currentClassId = r.readD(); // UserInfo.java: getClassId().getId(), also on subclasses
  r.readD(); // 0
  const maxCp = r.readD();
  const cp = r.readD();
  // The walk/run STANCE lives here, near the tail. server sets it with
  // Player.setRunning(true) at world entry (Player.java restore), and
  // setRunning does NOT broadcast ChangeMoveType — so this field is the only
  // way the client can learn that a freshly-entered character is running.
  // Reading it means walking the rest of the packet; a short/odd tail must not
  // take the whole UserInfo down, hence the guard.
  let running = null;
  // Team ring (0 none, 1 blue, 2 red). server autofarm sets RED while active.
  let team = null;
  let hero, largeCrestId = 0, noble = false;
  let enchant = null, nameColor = null, titleColor = null;
  try {
    enchant = r.readC();                        // enchant effect
    team = r.readC();                           // team
    largeCrestId = r.readD();                   // clan crest large
    noble = r.readC() !== 0;
    hero = r.readC() !== 0;                     // UserInfo.java:239
    r.readC();                                  // fishing
    r.readD(); r.readD(); r.readD();            // fishing loc (writeLoc = x,y,z)
    nameColor = rgbFromWire(r.readD());         // name color
    running = r.readC() === 1;                  // UserInfo.java: isRunning()
  } catch {
    running = null;
  }
  // pledgeClass, pledgeType, titleColor; the cursed stage is not needed.
  if (running !== null && r.remaining() >= 12) {
    r.readD(); r.readD();
    titleColor = rgbFromWire(r.readD());
  }
  return {
    id: objectId, name, race, sex, classId, currentClassId, level, exp, sp, hp, maxHp, mp, maxMp, cp, maxCp, x, y, z, heading,
    str, dex, con, int, wit, men, currentWeight, maxLoad,
    pAtk, pAtkSpd, pDef, evasion, accuracy, critical, mAtk, mAtkSpd, mDef,
    karma, title, pkKills, pvpKills, recomLeft, recomHave,
    runSpeed, walkSpeed, speedMul, atkSpdMul, running, team, operateType, crystallizeAbility, paperdoll, paperdollObjectIds,
    collisionRadius, collisionHeight, hairStyle, hairColor, face, mountType, mountNpcId, cubics, abnormal, hero, isGM,
    clanId, crestId, allyId, allyCrestId, clanPrivileges, largeCrestId, noble,
    nameColor, titleColor, pvpFlag, enchant,
  };
}

const SHORTCUT_TYPES = [null, 'item', 'skill', 'action', 'macro', 'recipe'];
function validShortcutPosition(page, slot) {
  // Original ShortcutWnd.MAX_Page=10 and MAX_ShortcutPerPage=12.
  return Number.isInteger(page) && page >= 0 && page < 10
    && Number.isInteger(slot) && slot >= 0 && slot < 12;
}

function readShortcutPosition(index) {
  if (!Number.isInteger(index) || index < 0 || index >= 120)
    throw new RangeError('invalid shortcut position');
  return { page: Math.floor(index / 12), slot: index % 12 };
}

// Reads a whole row (layout of serverpackets/ShortCutInit.java) before judging
// it, so a bad one leaves the reader at the next row: {invalid} says why.
// A truncated row still throws from the reader.
function readShortcut(r) {
  const kind = r.readD(), index = r.readD(), id = r.readD();
  const extra = {};
  if (kind === 2) { extra.level = r.readD(); extra.skillFlag = r.readC(); }
  extra.characterType = r.readD();
  if (kind === 1) {
    extra.sharedReuseGroup = r.readD();
    extra.remainingReuseSeconds = r.readD(); extra.totalReuseSeconds = r.readD();
    // The server writes one augmentation D; native reads its two H halves.
    extra.augmentationId = r.readD() >>> 0;
  }
  if (index < 0 || index >= 120) return { invalid: 'invalid shortcut position' };
  if (kind < 1 || kind >= SHORTCUT_TYPES.length) return { invalid: 'unsupported shortcut type' };
  if (id < (kind === 3 ? 0 : 1)) return { invalid: 'invalid shortcut id' };
  return { row: { ...readShortcutPosition(index), type: SHORTCUT_TYPES[kind], id, ...extra } };
}

// SystemMessage decode (server s2c/SystemMessage.java writeImpl and
// s2c/SysMsgContainer.java IArgument.write): D smId, D paramCount, per param
// D type + payload. Every payload below mirrors the Java writer exactly:
// type 6 is addNumber(long) -> writeQ (8 bytes, e.g. damage of SM 36; BRProject
// addItemNumber writes a D instead, see parseSystemMessage), type 8
// is D,H,H, type 12 carries no payload. A Q that does not fit a safe JS
// integer is kept as a decimal string (BigInt does not survive JSON).
const readSafeQ = (r) => { const v = r.readQ(); const n = Number(v); return Number.isSafeInteger(n) ? n : v.toString(); };
const SM_TYPES = {
  0: (r) => r.readS(), // TEXT
  1: (r) => r.readD(), // NUMBER
  2: (r) => r.readD(), // NPC_NAME
  3: (r) => r.readD(), // ITEM_NAME
  4: (r) => ({ id: r.readD(), level: r.readD() }), // SKILL_NAME
  5: (r) => r.readD(), // CASTLE/FORT/RESIDENCE_NAME
  6: readSafeQ, // LONG (writeQ)
  7: (r) => { const x = r.readD(); const y = r.readD(); const z = r.readD(); return [x, y, z]; }, // ZONE_NAME (loc)
  8: (r) => ({ itemId: r.readD(), stat1: r.readH(), stat2: r.readH() }), // ITEM_NAME_WITH_AUGMENTATION
  9: (r) => r.readD(), // ELEMENT_NAME
  10: (r) => r.readD(), // INSTANCE_NAME
  11: (r) => r.readD(), // STATIC_OBJECT_NAME (door)
  12: () => null, // PLAYER_NAME: servidor writes no payload
  13: (r) => r.readD(), // SYSTEM_STRING
};

// Type 6 is Q on server and D on BRProject. Read it as Q; if that does not close
// the packet exactly, or yields a value outside int32 (a D read as Q swallows the
// next type word), use the D reading when it closes.
const fitsInt32 = (p) => p.type !== 6 || (typeof p.value === 'number' && p.value === (p.value | 0));
function parseSystemMessage(r) {
  const smId = r.readD();
  const count = r.readD();
  if (count < 0 || count * 4 > r.remaining()) throw new RangeError('invalid SystemMessage parameter count');
  const start = r.pos;
  let wide, failure;
  try { wide = readSystemMessageParams(r, count, SM_TYPES[6]); } catch (error) { failure = error; }
  if (wide && wide.every(fitsInt32)) return { id: smId, params: wide };
  r.pos = start;
  try {
    return { id: smId, params: readSystemMessageParams(r, count, (p) => p.readD()) };
  } catch {
    if (wide) return { id: smId, params: wide };
    throw failure;
  }
}

function readSystemMessageParams(r, count, readLong) {
  const params = [];
  for (let i = 0; i < count; i++) {
    const type = r.readD();
    if (!Object.hasOwn(SM_TYPES, type)) throw new RangeError('unsupported SystemMessage parameter type');
    let value;
    try { value = type === 6 ? readLong(r) : SM_TYPES[type](r); } catch { throw new RangeError('truncated SystemMessage parameter'); }
    params.push({ type, value });
  }
  if (r.remaining() !== 0) throw new RangeError('invalid SystemMessage packet length');
  return params;
}

// Shared item entry layout (ItemList / InventoryUpdate):
// H type1, D objectId, D itemId, D count, H type2, H customType1, H equipped,
// D bodyPart(=slot), H enchant, H customType2, D augmentation, D manaLeft.
function parseItemEntry(r) {
  r.readH(); // type1
  const objectId = r.readD();
  const itemId = r.readD();
  const count = r.readD();
  // type2 — Item.java: 0 WEAPON, 1 SHIELD_ARMOR, 2 ACCESSORY, 3 QUEST,
  // 4 MONEY, 5 OTHER. This is the ONLY in-protocol source of quest-ness: the
  // client's own etcitemgrp carries no such flag, so the inventory's quest tab
  // cannot be filled without it. It was being read and dropped.
  const type2 = r.readH();
  r.readH(); // custom type 1
  const equipped = r.readH();
  const slot = r.readD(); // body part
  const enchant = r.readH();
  r.readH(); // custom type 2
  const augmentation = r.readD();
  // getDisplayedManaLeft(): whole MINUTES left of a temporary (shadow) item,
  // -1 for any other.
  const mana = r.readD();
  return { objectId, itemId, count, type2, slot, equipped, enchant,
    augmented: augmentation !== 0, augmentation,
    ...(mana >= 0 ? { timeLeft: mana * 60 } : {}) };
}

// Shared trade item entry (TradeStart / TradeOwnAdd / TradeOtherAdd —
// serverpackets/TradeStart.java writeImpl): H type1, D objectId, D itemId,
// D count, H type2, H customType1, D bodyPart, H enchant, H customType2, H 0.
// (TradeItemUpdate/TradeUpdate 0x74 add a leading H available-flag and are
// not bridged — the trade window's own-inventory refresh.)
function parseTradeItem(r) {
  r.readH(); // type1
  const objectId = r.readD();
  const itemId = r.readD();
  const count = r.readD();
  r.readH(); // type2
  r.readH(); // custom type 1
  const slot = r.readD(); // body part
  const enchant = r.readH();
  r.readH(); // custom type 2
  r.readH(); // 0
  return { objectId, itemId, count, slot, enchant };
}

// Shared private-store sell entry (PrivateStoreManageListSell /
// PrivateStoreListSell): D type2, D objectId, D itemId, D count, H 0,
// H enchant, H 0, D bodyPart, D price. In the store-list variants a
// trailing D referencePrice follows (read by the caller).
function parseStoreSellEntry(r) {
  r.readD(); // type2
  const objectId = r.readD();
  const itemId = r.readD();
  const count = r.readD();
  r.readH(); // 0
  const enchant = r.readH();
  r.readH(); // 0
  const slot = r.readD(); // bodyPart
  const price = r.readD();
  return { objectId, itemId, count, enchant, price, slot };
}

// Shared private-store buy reference entry (PrivateStoreManageListBuy lists):
// D itemId, H enchant, D count, D referencePrice, H 0, D bodyPart, H type2.
// In the store-list variant a trailing D price + D referencePrice follows
// (read by the caller).
function parseStoreBuyRefEntry(r) {
  const itemId = r.readD();
  const enchant = r.readH();
  const count = r.readD();
  const storePrice = r.readD(); // reference price
  r.readH(); // 0
  const slot = r.readD(); // bodyPart
  r.readH(); // type2
  return { itemId, enchant, count, storePrice, slot };
}

// Party member entry shared by PartySmallWindowAll (withRace) and
// PartySmallWindowAdd (no race, two trailing zeros).
function parsePartyMember(r, withRace) {
  const id = r.readD();
  const name = r.readS();
  const cp = r.readD(); const maxCp = r.readD();
  const hp = r.readD(); const maxHp = r.readD();
  const mp = r.readD(); const maxMp = r.readD();
  const level = r.readD(); const classId = r.readD();
  r.readD(); // 0
  const race = withRace ? r.readD() : (r.readD(), null); // race or trailing 0
  return { id, name, cp, maxCp, hp, maxHp, mp, maxMp, level, classId, race };
}

// Pledge member entry shared by PledgeShowMemberListAll/Update/Add:
// S name, D level, D classId, D sex, D race, D onlineObjId (0 = offline —
// these packets never carry an offline member's objectId). Trailing
// pledgeType/hasSponsor dwords are read by the callers (they vary).
function parsePledgeMember(r) {
  const name = r.readS();
  const level = r.readD();
  const classId = r.readD();
  const sex = r.readD();
  const race = r.readD();
  const onlineId = r.readD();
  return { name, level, classId, sex, race, onlineId, online: onlineId !== 0 };
}

// Preserve original ShopWnd request rows, including an empty cart and repeated
// nonstackable class IDs. Exact positive signed DWORD row values match the
// configured RequestBuyItem/RequestSellItem readers; never coerce a different
// quantity onto the wire. The size bound is transport capacity, not a retail
// cart limit: uint16 frame length includes header + opcode + two DWORDs.
// Configured server inventory/batch limits remain server decisions.
function validShopRequest(listId, items, sell) {
  if (!Number.isInteger(listId) || listId < 0 || listId > 0x7fffffff
      || !Array.isArray(items) || 11 + items.length * (sell ? 12 : 8) > 0xffff) return false;
  const positiveDword = value => Number.isInteger(value) && value > 0 && value <= 0x7fffffff;
  for (const item of items) {
    if (!item || !positiveDword(item.itemId) || !positiveDword(item.count)
        || (sell && !positiveDword(item.objectId))) return false;
  }
  return true;
}

module.exports = { GameSession, parseCharSelectInfo };
