'use strict';
// request-registry.js against BRProject: opcode from GamePacketHandler.java, field
// types from each clientpackets readImpl (a loop counts as header + one row; C=1,
// H=2, D=4, S=string, B=bytes). Only the optional extension (FD/FE) entries are not here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { REQUEST_CATALOG, buildPacket, listRequests } = require('../src/request-registry.js');

const EXPECTED = `
6C RequestAcquireSkill DDD
6B RequestAcquireSkillInfo DDD
45 RequestAction DDC
45 RequestActionList DDC
16 RequestAddTradeItem DDD
D0:14 RequestAskJoinPartyRoom S
04 RequestAssist DDDDC
04 RequestAssistFunction DDDDC
0A RequestAttack DDDDC
22 RequestBBSBoard SSSSSS
D0:01 RequestBanFromPartyRoom D
21 RequestBotCheck S
1F RequestBuyItem DDDD
C4 RequestBuySeed DDDD
21 RequestBypassToServer S
A2 RequestCastleSiegeAttackerList D
A3 RequestCastleSiegeDefenderList D
89 RequestChangePetName S
24 RequestClanAskJoin DD
D0:19 RequestClanAssignPupil DSS
D0:1A RequestClanAuth
D0:1C RequestClanChangeGrade SD
D0:1D RequestClanChangeNickName DS
D0:1E RequestClanDeclareWar DD
D0:1E RequestClanDeclareWarWidhClanName DD
D0:19 RequestClanDeletePupil DSS
27 RequestClanExpelMember S
D0:1A RequestClanGradeList
26 RequestClanLeave
D0:1B RequestClanMemberAuth DS
D0:1D RequestClanMemberInfo DS
68 RequestClanRegisterCrest D
68 RequestClanRegisterEmblem D
D0:24 RequestClanReorganizeMember DSDS
68 RequestClanUnregisterCrest D
68 RequestClanUnregisterEmblem D
D0:1E RequestClanWarList DD
51 RequestClanWithdrawWar S
51 RequestClanWithdrawWarWithClanName S
D0:0F RequestCommandChannelBanParty S
D0:26 RequestCommandChannelInfo D
D0:26 RequestCommandChannelPartyMembersInfo D
D0:0F RequestCommandChannelWithdraw S
A5 RequestConfirmCastleSiegeWaitingList DDD
72 RequestCrystallizeItem DD
D0:22 RequestCursedWeaponList
D0:23 RequestCursedWeaponLocation
C2 RequestDeleteMacro D
59 RequestDestroyItem DD
64 RequestDestroyQuest D
D0:02 RequestDismissPartyRoom DD
12 RequestDropItem DDDDD
D0:28 RequestDuelAnswerStart DDD
D0:1C RequestEditClanAuth SD
58 RequestEnchantItem D
D0:07 RequestExEnchantSkill DD
D0:06 RequestExEnchantSkillInfo DD
21 RequestExit S
D0:17 RequestExitPartyMatchingWaitingRoom
D0:1F RequestFishRanking
6E RequestGMCommand SD
8C RequestGetItemFromPet DDD
8B RequestGiveItemToPet DD
BC RequestHennaEquip D
BB RequestHennaItemInfo D
BA RequestHennaItemList D
21 RequestHennaUnEquip S
21 RequestHennaUnEquipInfo S
21 RequestHennaUnEquipList S
29 RequestInviteParty SD
0F RequestItemList
A4 RequestJoinCastleSiege DDD
71 RequestJoinPartyRoom DDD
D0:14 RequestJoinPartyRoomAuto S
C1 RequestMacroList DSSSCCCCDCS
C1 RequestMakeMacro DSSSCCCCDCS
70 RequestManagePartyRoom DDDDDS
A7 RequestMultiSellChoose DDD
21 RequestNewInfo S
D0:12 RequestObserverModeEnd
D0:13 RequestOlympiadMatchList
D0:12 RequestOlympiadObserverEnd
CD RequestOpenMinimap
70 RequestOpenPartyMatch DDDDDS
D0:20 RequestPCCafeCouponUse S
9F RequestPackageSend DDDD
9E RequestPackageSendableItemList D
D0:16 RequestPartyMatchWaitList DDDD
71 RequestPartyMember DDD
70 RequestPartyRoomList DDDDDS
70 RequestPartyRoomListLocal DDDDDS
21 RequestPetActionList S
8C RequestPetInventoryItemList DDD
8A RequestPetUseItem D
7F RequestPetition SD
80 RequestPetitionCancel
21 RequestPetitionFeedBack S
21 RequestPinCheck S
21 RequestPinCreate S
C6 RequestPreviewItem DDDD
D0:09 RequestProcureCrop DDDDD
D0:09 RequestProcureCropList DDDDD
63 RequestQuestList
21 RequestQuit S
76 RequestQuitPrivateShop
D0:18 RequestRaidRecord D
AC RequestRecipeBookOpen D
21 RequestRecipeItemDelete S
AE RequestRecipeItemMakeInfo D
AF RequestRecipeItemMakeSelf D
B2 RequestRecipeShopListSet DDD
21 RequestRecipeShopMakeDo S
B5 RequestRecipeShopMakeInfo DD
B3 RequestRecipeShopManageQuit
B1 RequestRecipeShopMessageSet S
B2 RequestRecipeShopSellList DDD
21 RequestReduceBtn S
D0:2C RequestRefine DDDD
D0:2E RequestRefineCancel D
6D RequestRestartPoint D
C7 RequestSSQStatus C
21 RequestSelectedData S
04 RequestSelfTarget DDDDC
1E RequestSellItem DDDDD
A5 RequestSetCastleSiegeTime DDD
D0:0B RequestSetCrop DDDDDC
D0:0A RequestSetSeed DDDDD
3F RequestSkillList
21 RequestSnoopEnd S
21 RequestString S
21 RequestSummonedActionList S
37 RequestTargetCancel H
04 RequestTargetUser DDDDC
17 RequestTradeDone D
11 RequestUnequipItem D
14 RequestUseItem DD
C1 RequestUseMacro DSSSCCCCDCS
31 RequestWarehouseDeposit DDD
32 RequestWarehouseWithdraw DDD
D0:03 RequestWithdrawPartyRoom DD
D0:0C RequestWriteHeroWords S
00 RequestSendProtocolVersion D
01 RequestMoveBackwardToLocation DDDDDDD
03 RequestEnterWorld
08 RequestAuthLogin SDDDD
09 RequestLogout
0B RequestCharacterCreate SDDDDDDDDDDDD
0C RequestCharacterDelete D
0D RequestGameStart DHDDD
0E RequestNewCharacter
15 RequestTradeRequest D
25 RequestAnswerJoinPledge D
26 RequestWithdrawPledge
2C RequestOustPartyMember S
2A RequestAnswerJoinParty D
2B RequestWithdrawParty
2F RequestMagicSkillUse DDC
30 RequestAppearing
33 RequestShortCutReg DDDD
35 RequestShortCutDel D
38 RequestSay2 SDS
3C RequestPledgeMemberList
42 RequestGetOnVehicle DDDD
43 RequestGetOffVehicle DDDD
46 RequestRestart
48 RequestValidatePosition DDDDD
4A RequestStartRotating DD
4B RequestFinishRotating DD
4D RequestStartPledgeWar S
4E RequestReplyStartPledgeWar D
4F RequestStopPledgeWar S
50 RequestReplyStopPledgeWar D
52 RequestReplySurrenderPledgeWar D
53 RequestSetPledgeCrest DB
55 RequestGiveNickName SS
57 RequestShowBoard D
5B RequestSendBypassBuildCmd S
5C RequestMoveToLocationInVehicle DDDDDDD
5D RequestCannotMoveAnymoreInVehicle DDDDD
5E RequestFriendInvite S
5F RequestAnswerFriendInvite D
60 RequestFriendList
61 RequestFriendDel S
62 RequestCharacterRestore D
66 RequestPledgeInfo D
69 RequestSurrenderPersonally S
6F RequestListPartyWaiting DDD
73 RequestPrivateStoreManageSell
74 RequestSetPrivateStoreListSell DDDDD
76 RequestPrivateStoreQuitSell
79 RequestPrivateStoreBuy DDDDD
7B RequestTutorialLinkHtml S
7C RequestTutorialPassCmdToServer S
7D RequestTutorialQuestionMark D
7E RequestTutorialClientEvent D
81 RequestGmList
82 RequestJoinAlly D
83 RequestAnswerJoinAlly D
84 RequestAllyLeave
85 RequestAllyDismiss S
86 RequestDismissAlly
87 RequestSetAllyCrest DB
88 RequestAllyCrest D
8E RequestAllyInfo
8F RequestPetGetItem D
90 RequestPrivateStoreManageBuy
91 RequestSetPrivateStoreListBuy DDHHDD
93 RequestPrivateStoreQuitBuy
94 RequestSetPrivateStoreMsgBuy S
96 RequestPrivateStoreSell DDDDHHDD
97 RequestSendTimeCheck DD
A0 RequestBlock DS
A2 RequestSiegeAttackerList D
A3 RequestSiegeDefenderList D
A4 RequestJoinSiege DDD
A5 RequestConfirmSiegeWaitingList DDD
AA RequestUserCommand D
AB RequestSnoopQuit D
AD RequestRecipeBookDestroy D
C3 RequestBuyProcure DDDDD
C5 RequestDlgAnswer DDD
C8 RequestPetitionVote DDS
CA RequestGameGuardReply
CC RequestSendL2FriendSay SS
CD RequestShowMiniMap
CF RequestRecordInfo
D0:01 RequestOustFromPartyRoom D
D0:05 RequestAutoSoulShot DD
D0:08 RequestManorList
D0:0D RequestExAskJoinMPCC S
D0:0E RequestExAcceptJoinMPCC D
D0:0F RequestExOustFromMPCC S
D0:10 RequestExPledgeCrestLarge D
D0:11 RequestExSetPledgeCrestLarge DB
D0:15 RequestAnswerJoinPartyRoom D
D0:16 RequestListPartyMatchingWaitingRoom DDDD
D0:18 RequestGetBossRecord D
D0:19 RequestPledgeSetAcademyMaster DSS
D0:1A RequestPledgePowerGradeList
D0:1B RequestPledgeMemberPowerInfo DS
D0:1C RequestPledgeSetMemberPowerGrade SD
D0:1D RequestPledgeMemberInfo DS
D0:1E RequestPledgeWarList DD
D0:1F RequestExFishRanking
D0:24 RequestPledgeReorganizeMember DSDS
D0:26 RequestExMPCCShowPartyMembersInfo D
D0:27 RequestDuelStart SD
D0:29 RequestConfirmTargetItem D
D0:2A RequestConfirmRefinerItem DD
D0:2B RequestConfirmGemStone DDDD
D0:2F RequestExMagicSkillUseGround DDDDDC
D0:30 RequestDuelSurrender
C0 RequestPledgePower DDD
BD RequestHennaUnequipList D
BE RequestHennaUnequipInfo D
BF RequestHennaUnequip D
`.trim().split('\n');

const hex = n => n.toString(16).toUpperCase().padStart(2, '0');
const describe = (name, s) => [hex(s.opcode) + (s.extOpcode === null ? '' : `:${hex(s.extOpcode)}`),
  name, s.fields.map(f => f.type).join('')].join(' ').trim();

test('every entry the server reads has its opcode and field sequence', () => {
  const actual = listRequests().filter(n => ![0xfd, 0xfe].includes(REQUEST_CATALOG[n].opcode))
    .map(n => describe(n, REQUEST_CATALOG[n]));
  assert.deepEqual(actual.sort(), [...EXPECTED].sort());
});

test('fields go out in the order readImpl reads them', () => {
  const bytes = (name, params) => buildPacket(name, params).toString('hex');
  assert.equal(bytes('RequestExMagicSkillUseGround', { _x: 1, _y: 2, _z: 3, _skillId: 4, _ctrlPressed: 1, _shiftPressed: 1 }),
    'd02f00' + '01000000020000000300000004000000' + '01000000' + '01');
  assert.equal(bytes('RequestWarehouseDeposit', { count: 1, objId: 2, cnt: 3 }), '31' + '010000000200000003000000');
  assert.equal(bytes('RequestBlock', { _type: 1, _targetName: 'A' }), 'a001000000' + '41000000');
  assert.equal(bytes('RequestSetPledgeCrest', { _length: 2, _data: Buffer.from([7, 8]) }), '53' + '02000000' + '0708');
  assert.equal(bytes('RequestSendL2FriendSay', { _message: 'A', _recipient: 'B' }), 'cc' + '41000000' + '42000000');
});
