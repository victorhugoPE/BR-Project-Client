// Lineage II Interlude (Protocol 746) Canonical C2S Request* Packet Registry
// Generated directly from canonical client forensics (interface.u) and server packets.
// Provides strict serialization, parameter normalization, and binary payload generation.
'use strict';

const { PacketWriter } = require('./l2io.js');

/**
 * Specifications for the Request* action packets of Interlude C6.
 * Format: opcode (1 byte), extOpcode (2 bytes if opcode === 0xd0, else null), fields: [{name, type}]
 */
const REQUEST_CATALOG = Object.freeze({
  "RequestAcquireSkill": {
    ucName: "RequestAcquireSkill",
    serverPacket: "RequestAcquireSkill",
    opcode: 0x6c,
    extOpcode: null,
    fields: [{"name": "_skillId", "type": "D", "size": null}, {"name": "_skillLevel", "type": "D", "size": null}, {"name": "_skillType", "type": "D", "size": null}]
  },
  "RequestAcquireSkillInfo": {
    ucName: "RequestAcquireSkillInfo",
    serverPacket: "RequestAcquireSkillInfo",
    opcode: 0x6b,
    extOpcode: null,
    fields: [{"name": "_skillId", "type": "D", "size": null}, {"name": "_skillLevel", "type": "D", "size": null}, {"name": "_skillType", "type": "D", "size": null}]
  },
  "RequestAction": {
    ucName: "RequestAction",
    serverPacket: "RequestActionUse",
    opcode: 0x45,
    extOpcode: null,
    fields: [{"name": "_actionId", "type": "D", "size": null}, {"name": "_ctrlPressed", "type": "D", "size": null}, {"name": "_shiftPressed", "type": "C", "size": null}]
  },
  "RequestActionList": {
    ucName: "RequestActionList",
    serverPacket: "RequestActionUse",
    opcode: 0x45,
    extOpcode: null,
    fields: [{"name": "_actionId", "type": "D", "size": null}, {"name": "_ctrlPressed", "type": "D", "size": null}, {"name": "_shiftPressed", "type": "C", "size": null}]
  },
  "RequestAddTradeItem": {
    ucName: "RequestAddTradeItem",
    serverPacket: "AddTradeItem",
    opcode: 0x16,
    extOpcode: null,
    fields: [{"name": "_tradeId", "type": "D", "size": null}, {"name": "_objectId", "type": "D", "size": null}, {"name": "_count", "type": "D", "size": null}]
  },
  "RequestAskJoinPartyRoom": {
    ucName: "RequestAskJoinPartyRoom",
    serverPacket: "RequestAskJoinPartyRoom",
    opcode: 0xd0,
    extOpcode: 0x14,
    fields: [{"name": "_name", "type": "S", "size": null}]
  },
  "RequestAssist": {
    ucName: "RequestAssist",
    serverPacket: "Action",
    opcode: 0x04,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_originX", "type": "D", "size": null}, {"name": "_originY", "type": "D", "size": null}, {"name": "_originZ", "type": "D", "size": null}, {"name": "_isShiftAction", "type": "C", "size": null}]
  },
  "RequestAssistFunction": {
    ucName: "RequestAssistFunction",
    serverPacket: "Action",
    opcode: 0x04,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_originX", "type": "D", "size": null}, {"name": "_originY", "type": "D", "size": null}, {"name": "_originZ", "type": "D", "size": null}, {"name": "_isShiftAction", "type": "C", "size": null}]
  },
  "RequestAttack": {
    ucName: "RequestAttack",
    serverPacket: "AttackRequest",
    opcode: 0x0a,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_originX", "type": "D", "size": null}, {"name": "_originY", "type": "D", "size": null}, {"name": "_originZ", "type": "D", "size": null}, {"name": "_isShiftAction", "type": "C", "size": null}]
  },
  "RequestBBSBoard": {
    ucName: "RequestBBSBoard",
    serverPacket: "RequestBBSwrite",
    opcode: 0x22,
    extOpcode: null,
    fields: [{"name": "_url", "type": "S", "size": null}, {"name": "_arg1", "type": "S", "size": null}, {"name": "_arg2", "type": "S", "size": null}, {"name": "_arg3", "type": "S", "size": null}, {"name": "_arg4", "type": "S", "size": null}, {"name": "_arg5", "type": "S", "size": null}]
  },
  "RequestBanFromPartyRoom": {
    ucName: "RequestBanFromPartyRoom",
    serverPacket: "RequestOustFromPartyRoom",
    opcode: 0xd0,
    extOpcode: 0x01,
    fields: [{"name": "_charid", "type": "D", "size": null}]
  },
  "RequestBotCheck": {
    ucName: "RequestBotCheck",
    serverPacket: "RequestBypassToServer",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestBuyItem": {
    ucName: "RequestBuyItem",
    serverPacket: "RequestBuyItem",
    opcode: 0x1f,
    extOpcode: null,
    fields: [{"name": "_listId", "type": "D", "size": null}, {"name": "count", "type": "D", "size": null}, {"name": "itemId", "type": "D", "size": null}, {"name": "cnt", "type": "D", "size": null}]
  },
  "RequestBuySeed": {
    ucName: "RequestBuySeed",
    serverPacket: "RequestBuySeed",
    opcode: 0xc4,
    extOpcode: null,
    fields: [{"name": "_manorId", "type": "D", "size": null}, {"name": "count", "type": "D", "size": null}, {"name": "itemId", "type": "D", "size": null}, {"name": "cnt", "type": "D", "size": null}]
  },
  "RequestBypassToServer": {
    ucName: "RequestBypassToServer",
    serverPacket: "RequestBypassToServer",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestCastleSiegeAttackerList": {
    ucName: "RequestCastleSiegeAttackerList",
    serverPacket: "RequestSiegeAttackerList",
    opcode: 0xa2,
    extOpcode: null,
    fields: [{"name": "_castleId", "type": "D", "size": null}]
  },
  "RequestCastleSiegeDefenderList": {
    ucName: "RequestCastleSiegeDefenderList",
    serverPacket: "RequestSiegeDefenderList",
    opcode: 0xa3,
    extOpcode: null,
    fields: [{"name": "_castleId", "type": "D", "size": null}]
  },
  "RequestChangePetName": {
    ucName: "RequestChangePetName",
    serverPacket: "RequestChangePetName",
    opcode: 0x89,
    extOpcode: null,
    fields: [{"name": "_name", "type": "S", "size": null}]
  },
  "RequestClanAskJoin": {
    ucName: "RequestClanAskJoin",
    serverPacket: "RequestJoinPledge",
    opcode: 0x24,
    extOpcode: null,
    fields: [{"name": "_target", "type": "D", "size": null}, {"name": "pledgeType", "type": "D", "size": null}]
  },
  "RequestClanAssignPupil": {
    ucName: "RequestClanAssignPupil",
    serverPacket: "RequestPledgeSetAcademyMaster",
    opcode: 0xd0,
    extOpcode: 0x19,
    fields: [{"name": "_set", "type": "D", "size": null}, {"name": "_currPlayerName", "type": "S", "size": null}, {"name": "_targetPlayerName", "type": "S", "size": null}]
  },
  "RequestClanAuth": {
    ucName: "RequestClanAuth",
    serverPacket: "RequestPledgePowerGradeList",
    opcode: 0xd0,
    extOpcode: 0x1a,
    fields: []
  },
  "RequestClanChangeGrade": {
    ucName: "RequestClanChangeGrade",
    serverPacket: "RequestPledgeSetMemberPowerGrade",
    opcode: 0xd0,
    extOpcode: 0x1c,
    fields: [{"name": "_member", "type": "S", "size": null}, {"name": "_powerGrade", "type": "D", "size": null}]
  },
  "RequestClanChangeNickName": {
    ucName: "RequestClanChangeNickName",
    serverPacket: "RequestPledgeMemberInfo",
    opcode: 0xd0,
    extOpcode: 0x1d,
    fields: [{"name": "_pledgeType", "type": "D", "size": null}, {"name": "_player", "type": "S", "size": null}]
  },
  "RequestClanDeclareWar": {
    ucName: "RequestClanDeclareWar",
    serverPacket: "RequestPledgeWarList",
    opcode: 0xd0,
    extOpcode: 0x1e,
    fields: [{"name": "_page", "type": "D", "size": null}, {"name": "_tab", "type": "D", "size": null}]
  },
  "RequestClanDeclareWarWidhClanName": {
    ucName: "RequestClanDeclareWarWidhClanName",
    serverPacket: "RequestPledgeWarList",
    opcode: 0xd0,
    extOpcode: 0x1e,
    fields: [{"name": "_page", "type": "D", "size": null}, {"name": "_tab", "type": "D", "size": null}]
  },
  "RequestClanDeletePupil": {
    ucName: "RequestClanDeletePupil",
    serverPacket: "RequestPledgeSetAcademyMaster",
    opcode: 0xd0,
    extOpcode: 0x19,
    fields: [{"name": "_set", "type": "D", "size": null}, {"name": "_currPlayerName", "type": "S", "size": null}, {"name": "_targetPlayerName", "type": "S", "size": null}]
  },
  "RequestClanExpelMember": {
    ucName: "RequestClanExpelMember",
    serverPacket: "RequestOustPledgeMember",
    opcode: 0x27,
    extOpcode: null,
    fields: [{"name": "_target", "type": "S", "size": null}]
  },
  "RequestClanGradeList": {
    ucName: "RequestClanGradeList",
    serverPacket: "RequestPledgePowerGradeList",
    opcode: 0xd0,
    extOpcode: 0x1a,
    fields: []
  },
  "RequestClanLeave": {
    ucName: "RequestClanLeave",
    serverPacket: "RequestWithdrawPledge",
    opcode: 0x26,
    extOpcode: null,
    fields: []
  },
  "RequestClanMemberAuth": {
    ucName: "RequestClanMemberAuth",
    serverPacket: "RequestPledgeMemberPowerInfo",
    opcode: 0xd0,
    extOpcode: 0x1b,
    fields: [{"name": "_pledgeType", "type": "D", "size": null}, {"name": "_player", "type": "S", "size": null}]
  },
  "RequestClanMemberInfo": {
    ucName: "RequestClanMemberInfo",
    serverPacket: "RequestPledgeMemberInfo",
    opcode: 0xd0,
    extOpcode: 0x1d,
    fields: [{"name": "_pledgeType", "type": "D", "size": null}, {"name": "_player", "type": "S", "size": null}]
  },
  "RequestClanRegisterCrest": {
    ucName: "RequestClanRegisterCrest",
    serverPacket: "RequestPledgeCrest",
    opcode: 0x68,
    extOpcode: null,
    fields: [{"name": "_crestId", "type": "D", "size": null}]
  },
  "RequestClanRegisterEmblem": {
    ucName: "RequestClanRegisterEmblem",
    serverPacket: "RequestPledgeCrest",
    opcode: 0x68,
    extOpcode: null,
    fields: [{"name": "_crestId", "type": "D", "size": null}]
  },
  "RequestClanReorganizeMember": {
    ucName: "RequestClanReorganizeMember",
    serverPacket: "RequestPledgeReorganizeMember",
    opcode: 0xd0,
    extOpcode: 0x24,
    fields: [{"name": "_isMemberSelected", "type": "D", "size": null}, {"name": "_memberName", "type": "S", "size": null}, {"name": "_newPledgeType", "type": "D", "size": null}, {"name": "_selectedMember", "type": "S", "size": null}]
  },
  "RequestClanUnregisterCrest": {
    ucName: "RequestClanUnregisterCrest",
    serverPacket: "RequestPledgeCrest",
    opcode: 0x68,
    extOpcode: null,
    fields: [{"name": "_crestId", "type": "D", "size": null}]
  },
  "RequestClanUnregisterEmblem": {
    ucName: "RequestClanUnregisterEmblem",
    serverPacket: "RequestPledgeCrest",
    opcode: 0x68,
    extOpcode: null,
    fields: [{"name": "_crestId", "type": "D", "size": null}]
  },
  "RequestClanWarList": {
    ucName: "RequestClanWarList",
    serverPacket: "RequestPledgeWarList",
    opcode: 0xd0,
    extOpcode: 0x1e,
    fields: [{"name": "_page", "type": "D", "size": null}, {"name": "_tab", "type": "D", "size": null}]
  },
  "RequestClanWithdrawWar": {
    ucName: "RequestClanWithdrawWar",
    serverPacket: "RequestSurrenderPledgeWar",
    opcode: 0x51,
    extOpcode: null,
    fields: [{"name": "_pledgeName", "type": "S", "size": null}]
  },
  "RequestClanWithdrawWarWithClanName": {
    ucName: "RequestClanWithdrawWarWithClanName",
    serverPacket: "RequestSurrenderPledgeWar",
    opcode: 0x51,
    extOpcode: null,
    fields: [{"name": "_pledgeName", "type": "S", "size": null}]
  },
  "RequestCommandChannelBanParty": {
    ucName: "RequestCommandChannelBanParty",
    serverPacket: "RequestExOustFromMPCC",
    opcode: 0xd0,
    extOpcode: 0x0f,
    fields: [{"name": "_name", "type": "S", "size": null}]
  },
  "RequestCommandChannelInfo": {
    ucName: "RequestCommandChannelInfo",
    serverPacket: "RequestExMPCCShowPartyMembersInfo",
    opcode: 0xd0,
    extOpcode: 0x26,
    fields: [{"name": "_partyLeaderId", "type": "D", "size": null}]
  },
  "RequestCommandChannelPartyMembersInfo": {
    ucName: "RequestCommandChannelPartyMembersInfo",
    serverPacket: "RequestExMPCCShowPartyMembersInfo",
    opcode: 0xd0,
    extOpcode: 0x26,
    fields: [{"name": "_partyLeaderId", "type": "D", "size": null}]
  },
  "RequestCommandChannelWithdraw": {
    ucName: "RequestCommandChannelWithdraw",
    serverPacket: "RequestExOustFromMPCC",
    opcode: 0xd0,
    extOpcode: 0x0f,
    fields: [{"name": "_name", "type": "S", "size": null}]
  },
  "RequestConfirmCastleSiegeWaitingList": {
    ucName: "RequestConfirmCastleSiegeWaitingList",
    serverPacket: "RequestConfirmSiegeWaitingList",
    opcode: 0xa5,
    extOpcode: null,
    fields: [{"name": "_castleId", "type": "D", "size": null}, {"name": "_clanId", "type": "D", "size": null}, {"name": "_approved", "type": "D", "size": null}]
  },
  "RequestCrystallizeItem": {
    ucName: "RequestCrystallizeItem",
    serverPacket: "RequestCrystallizeItem",
    opcode: 0x72,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_count", "type": "D", "size": null}]
  },
  "RequestCursedWeaponList": {
    ucName: "RequestCursedWeaponList",
    serverPacket: "RequestCursedWeaponList",
    opcode: 0xd0,
    extOpcode: 0x22,
    fields: []
  },
  "RequestCursedWeaponLocation": {
    ucName: "RequestCursedWeaponLocation",
    serverPacket: "RequestCursedWeaponLocation",
    opcode: 0xd0,
    extOpcode: 0x23,
    fields: []
  },
  "RequestDeleteMacro": {
    ucName: "RequestDeleteMacro",
    serverPacket: "RequestDeleteMacro",
    opcode: 0xc2,
    extOpcode: null,
    fields: [{"name": "_id", "type": "D", "size": null}]
  },
  "RequestDestroyItem": {
    ucName: "RequestDestroyItem",
    serverPacket: "RequestDestroyItem",
    opcode: 0x59,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_count", "type": "D", "size": null}]
  },
  "RequestDestroyQuest": {
    ucName: "RequestDestroyQuest",
    serverPacket: "RequestQuestAbort",
    opcode: 0x64,
    extOpcode: null,
    fields: [{"name": "_questId", "type": "D", "size": null}]
  },
  "RequestDismissPartyRoom": {
    ucName: "RequestDismissPartyRoom",
    serverPacket: "RequestDismissPartyRoom",
    opcode: 0xd0,
    extOpcode: 0x02,
    fields: [{"name": "_roomid", "type": "D", "size": null}, {"name": "_data2", "type": "D", "size": null}]
  },
  "RequestDropItem": {
    ucName: "RequestDropItem",
    serverPacket: "RequestDropItem",
    opcode: 0x12,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_count", "type": "D", "size": null}, {"name": "_x", "type": "D", "size": null}, {"name": "_y", "type": "D", "size": null}, {"name": "_z", "type": "D", "size": null}]
  },
  "RequestDuelAnswerStart": {
    ucName: "RequestDuelAnswerStart",
    serverPacket: "RequestDuelAnswerStart",
    opcode: 0xd0,
    extOpcode: 0x28,
    fields: [{"name": "_partyDuel", "type": "D", "size": null}, {"name": "_unk1", "type": "D", "size": null}, {"name": "_response", "type": "D", "size": null}]
  },
  "RequestEditClanAuth": {
    ucName: "RequestEditClanAuth",
    serverPacket: "RequestPledgeSetMemberPowerGrade",
    opcode: 0xd0,
    extOpcode: 0x1c,
    fields: [{"name": "_member", "type": "S", "size": null}, {"name": "_powerGrade", "type": "D", "size": null}]
  },
  "RequestEnchantItem": {
    ucName: "RequestEnchantItem",
    serverPacket: "RequestEnchantItem",
    opcode: 0x58,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}]
  },
  "RequestExEnchantSkill": {
    ucName: "RequestExEnchantSkill",
    serverPacket: "RequestExEnchantSkill",
    opcode: 0xd0,
    extOpcode: 0x07,
    fields: [{"name": "_skillId", "type": "D", "size": null}, {"name": "_skillLevel", "type": "D", "size": null}]
  },
  "RequestExEnchantSkillInfo": {
    ucName: "RequestExEnchantSkillInfo",
    serverPacket: "RequestExEnchantSkillInfo",
    opcode: 0xd0,
    extOpcode: 0x06,
    fields: [{"name": "_skillId", "type": "D", "size": null}, {"name": "_skillLevel", "type": "D", "size": null}]
  },
  "RequestExit": {
    ucName: "RequestExit",
    serverPacket: "RequestBypassToServer",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestExitPartyMatchingWaitingRoom": {
    ucName: "RequestExitPartyMatchingWaitingRoom",
    serverPacket: "RequestExitPartyMatchingWaitingRoom",
    opcode: 0xd0,
    extOpcode: 0x17,
    fields: []
  },
  "RequestFishRanking": {
    ucName: "RequestFishRanking",
    serverPacket: "RequestExFishRanking",
    opcode: 0xd0,
    extOpcode: 0x1f,
    fields: []
  },
  "RequestGMCommand": {
    ucName: "RequestGMCommand",
    serverPacket: "RequestGMCommand",
    opcode: 0x6e,
    extOpcode: null,
    fields: [{"name": "_targetName", "type": "S", "size": null}, {"name": "_command", "type": "D", "size": null}]
  },
  "RequestGetItemFromPet": {
    ucName: "RequestGetItemFromPet",
    serverPacket: "RequestGetItemFromPet",
    opcode: 0x8c,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_amount", "type": "D", "size": null}, {"name": "_unknown", "type": "D", "size": null}]
  },
  "RequestGiveItemToPet": {
    ucName: "RequestGiveItemToPet",
    serverPacket: "RequestGiveItemToPet",
    opcode: 0x8b,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_amount", "type": "D", "size": null}]
  },
  "RequestHennaEquip": {
    ucName: "RequestHennaEquip",
    serverPacket: "RequestHennaEquip",
    opcode: 0xbc,
    extOpcode: null,
    fields: [{"name": "_symbolId", "type": "D", "size": null}]
  },
  "RequestHennaItemInfo": {
    ucName: "RequestHennaItemInfo",
    serverPacket: "RequestHennaItemInfo",
    opcode: 0xbb,
    extOpcode: null,
    fields: [{"name": "_symbolId", "type": "D", "size": null}]
  },
  "RequestHennaItemList": {
    ucName: "RequestHennaItemList",
    serverPacket: "RequestHennaList",
    opcode: 0xba,
    extOpcode: null,
    fields: [{"name": "_unknown", "type": "D", "size": null}]
  },
  "RequestHennaUnEquip": {
    ucName: "RequestHennaUnEquip",
    serverPacket: "RequestHennaUnequip",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "data", "type": "S", "size": null}]
  },
  "RequestHennaUnEquipInfo": {
    ucName: "RequestHennaUnEquipInfo",
    serverPacket: "RequestHennaUnequipInfo",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "data", "type": "S", "size": null}]
  },
  "RequestHennaUnEquipList": {
    ucName: "RequestHennaUnEquipList",
    serverPacket: "RequestHennaUnequipList",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "data", "type": "S", "size": null}]
  },
  "RequestInviteParty": {
    ucName: "RequestInviteParty",
    serverPacket: "RequestJoinParty",
    opcode: 0x29,
    extOpcode: null,
    fields: [{"name": "_name", "type": "S", "size": null}, {"name": "_itemDistribution", "type": "D", "size": null}]
  },
  "RequestItemList": {
    ucName: "RequestItemList",
    serverPacket: "RequestItemList",
    opcode: 0x0f,
    extOpcode: null,
    fields: []
  },
  "RequestJoinCastleSiege": {
    ucName: "RequestJoinCastleSiege",
    serverPacket: "RequestJoinSiege",
    opcode: 0xa4,
    extOpcode: null,
    fields: [{"name": "_castleId", "type": "D", "size": null}, {"name": "_isAttacker", "type": "D", "size": null}, {"name": "_isJoining", "type": "D", "size": null}]
  },
  "RequestJoinPartyRoom": {
    ucName: "RequestJoinPartyRoom",
    serverPacket: "RequestAskJoinPartyRoom",
    opcode: 0xd0,
    extOpcode: 0x14,
    fields: [{"name": "_roomId", "type": "D", "size": null}, {"name": "_bbs", "type": "D", "size": null}, {"name": "_levelMode", "type": "D", "size": null}]
  },
  "RequestJoinPartyRoomAuto": {
    ucName: "RequestJoinPartyRoomAuto",
    serverPacket: "RequestAskJoinPartyRoom",
    opcode: 0xd0,
    extOpcode: 0x14,
    fields: [{"name": "_name", "type": "S", "size": null}]
  },
  "RequestMacroList": {
    ucName: "RequestMacroList",
    serverPacket: "RequestMakeMacro",
    opcode: 0xc1,
    extOpcode: null,
    fields: [{"name": "id", "type": "D", "size": null}, {"name": "name", "type": "S", "size": null}, {"name": "desc", "type": "S", "size": null}, {"name": "acronym", "type": "S", "size": null}, {"name": "icon", "type": "C", "size": null}, {"name": "count", "type": "C", "size": null}, {"name": "entry", "type": "C", "size": null}, {"name": "type", "type": "C", "size": null}, {"name": "d1", "type": "D", "size": null}, {"name": "d2", "type": "C", "size": null}, {"name": "command", "type": "S", "size": null}]
  },
  "RequestMakeMacro": {
    ucName: "RequestMakeMacro",
    serverPacket: "RequestMakeMacro",
    opcode: 0xc1,
    extOpcode: null,
    fields: [{"name": "id", "type": "D", "size": null}, {"name": "name", "type": "S", "size": null}, {"name": "desc", "type": "S", "size": null}, {"name": "acronym", "type": "S", "size": null}, {"name": "icon", "type": "C", "size": null}, {"name": "count", "type": "C", "size": null}, {"name": "entry", "type": "C", "size": null}, {"name": "type", "type": "C", "size": null}, {"name": "d1", "type": "D", "size": null}, {"name": "d2", "type": "C", "size": null}, {"name": "command", "type": "S", "size": null}]
  },
  "RequestManagePartyRoom": {
    ucName: "RequestManagePartyRoom",
    serverPacket: "RequestPartyMatchConfig",
    opcode: 0x6f,
    extOpcode: null,
    fields: [{"name": "_roomId", "type": "D", "size": null}, {"name": "_maxMembers", "type": "D", "size": null}, {"name": "_minLvl", "type": "D", "size": null}, {"name": "_maxLvl", "type": "D", "size": null}, {"name": "_lootType", "type": "D", "size": null}, {"name": "_roomTitle", "type": "S", "size": null}]
  },
  "RequestMultiSellChoose": {
    ucName: "RequestMultiSellChoose",
    serverPacket: "MultiSellChoose",
    opcode: 0xa7,
    extOpcode: null,
    fields: [{"name": "_listId", "type": "D", "size": null}, {"name": "_entryId", "type": "D", "size": null}, {"name": "_amount", "type": "D", "size": null}]
  },
  "RequestNewInfo": {
    ucName: "RequestNewInfo",
    serverPacket: "RequestBypassToServer",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestObserverModeEnd": {
    ucName: "RequestObserverModeEnd",
    serverPacket: "RequestOlympiadObserverEnd",
    opcode: 0xd0,
    extOpcode: 0x12,
    fields: []
  },
  "RequestOlympiadMatchList": {
    ucName: "RequestOlympiadMatchList",
    serverPacket: "RequestOlympiadMatchList",
    opcode: 0xd0,
    extOpcode: 0x13,
    fields: []
  },
  "RequestOlympiadObserverEnd": {
    ucName: "RequestOlympiadObserverEnd",
    serverPacket: "RequestOlympiadObserverEnd",
    opcode: 0xd0,
    extOpcode: 0x12,
    fields: []
  },
  "RequestOpenMinimap": {
    ucName: "RequestOpenMinimap",
    serverPacket: "RequestShowMiniMap",
    opcode: 0xcd,
    extOpcode: null,
    fields: []
  },
  "RequestOpenPartyMatch": {
    ucName: "RequestOpenPartyMatch",
    serverPacket: "RequestPartyMatchList",
    opcode: 0x70,
    extOpcode: null,
    fields: [{"name": "_roomid", "type": "D", "size": null}, {"name": "_membersmax", "type": "D", "size": null}, {"name": "_lvlmin", "type": "D", "size": null}, {"name": "_lvlmax", "type": "D", "size": null}, {"name": "_loot", "type": "D", "size": null}, {"name": "_roomtitle", "type": "S", "size": null}]
  },
  "RequestPCCafeCouponUse": {
    ucName: "RequestPCCafeCouponUse",
    serverPacket: "RequestPCCafeCouponUse",
    opcode: 0xd0,
    extOpcode: 0x20,
    fields: [{"name": "_str", "type": "S", "size": null}]
  },
  "RequestPackageSend": {
    ucName: "RequestPackageSend",
    serverPacket: "RequestPackageSend",
    opcode: 0x9f,
    extOpcode: null,
    fields: [{"name": "_objectID", "type": "D", "size": null}, {"name": "count", "type": "D", "size": null}, {"name": "id", "type": "D", "size": null}, {"name": "cnt", "type": "D", "size": null}]
  },
  "RequestPackageSendableItemList": {
    ucName: "RequestPackageSendableItemList",
    serverPacket: "RequestPackageSendableItemList",
    opcode: 0x9e,
    extOpcode: null,
    fields: [{"name": "_objectID", "type": "D", "size": null}]
  },
  "RequestPartyMatchWaitList": {
    ucName: "RequestPartyMatchWaitList",
    serverPacket: "RequestListPartyMatchingWaitingRoom",
    opcode: 0xd0,
    extOpcode: 0x16,
    fields: [{"name": "_page", "type": "D", "size": null}, {"name": "_minlvl", "type": "D", "size": null}, {"name": "_maxlvl", "type": "D", "size": null}, {"name": "_mode", "type": "D", "size": null}]
  },
  "RequestPartyMember": {
    ucName: "RequestPartyMember",
    serverPacket: "RequestPartyMatchDetail",
    opcode: 0x71,
    extOpcode: null,
    fields: [{"name": "_roomId", "type": "D", "size": null}, {"name": "_bbs", "type": "D", "size": null}, {"name": "_levelMode", "type": "D", "size": null}]
  },
  "RequestPartyRoomList": {
    ucName: "RequestPartyRoomList",
    serverPacket: "RequestPartyMatchList",
    opcode: 0x70,
    extOpcode: null,
    fields: [{"name": "_roomid", "type": "D", "size": null}, {"name": "_membersmax", "type": "D", "size": null}, {"name": "_lvlmin", "type": "D", "size": null}, {"name": "_lvlmax", "type": "D", "size": null}, {"name": "_loot", "type": "D", "size": null}, {"name": "_roomtitle", "type": "S", "size": null}]
  },
  "RequestPartyRoomListLocal": {
    ucName: "RequestPartyRoomListLocal",
    serverPacket: "RequestPartyMatchList",
    opcode: 0x70,
    extOpcode: null,
    fields: [{"name": "_roomid", "type": "D", "size": null}, {"name": "_membersmax", "type": "D", "size": null}, {"name": "_lvlmin", "type": "D", "size": null}, {"name": "_lvlmax", "type": "D", "size": null}, {"name": "_loot", "type": "D", "size": null}, {"name": "_roomtitle", "type": "S", "size": null}]
  },
  "RequestPetActionList": {
    ucName: "RequestPetActionList",
    serverPacket: "RequestPetUseSkill",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "data", "type": "S", "size": null}]
  },
  "RequestPetInventoryItemList": {
    ucName: "RequestPetInventoryItemList",
    serverPacket: "RequestGetItemFromPet",
    opcode: 0x8c,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_amount", "type": "D", "size": null}, {"name": "_unknown", "type": "D", "size": null}]
  },
  "RequestPetUseItem": {
    ucName: "RequestPetUseItem",
    serverPacket: "RequestPetUseItem",
    opcode: 0x8a,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}]
  },
  "RequestPetition": {
    ucName: "RequestPetition",
    serverPacket: "RequestPetition",
    opcode: 0x7f,
    extOpcode: null,
    fields: [{"name": "_content", "type": "S", "size": null}, {"name": "_type", "type": "D", "size": null}]
  },
  "RequestPetitionCancel": {
    ucName: "RequestPetitionCancel",
    serverPacket: "RequestPetitionCancel",
    opcode: 0x80,
    extOpcode: null,
    fields: []
  },
  "RequestPetitionFeedBack": {
    ucName: "RequestPetitionFeedBack",
    serverPacket: "RequestBypassToServer",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestPinCheck": {
    ucName: "RequestPinCheck",
    serverPacket: "RequestBypassToServer",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestPinCreate": {
    ucName: "RequestPinCreate",
    serverPacket: "RequestBypassToServer",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestPreviewItem": {
    ucName: "RequestPreviewItem",
    serverPacket: "RequestPreviewItem",
    opcode: 0xc6,
    extOpcode: null,
    fields: [{"name": "_unk", "type": "D", "size": null}, {"name": "_listId", "type": "D", "size": null}, {"name": "_count", "type": "D", "size": null}, {"name": "arg3", "type": "D", "size": null}]
  },
  "RequestProcureCrop": {
    ucName: "RequestProcureCrop",
    serverPacket: "RequestProcureCropList",
    opcode: 0xd0,
    extOpcode: 0x09,
    fields: [{"name": "count", "type": "D", "size": null}, {"name": "objId", "type": "D", "size": null}, {"name": "itemId", "type": "D", "size": null}, {"name": "manorId", "type": "D", "size": null}, {"name": "cnt", "type": "D", "size": null}]
  },
  "RequestProcureCropList": {
    ucName: "RequestProcureCropList",
    serverPacket: "RequestProcureCropList",
    opcode: 0xd0,
    extOpcode: 0x09,
    fields: [{"name": "count", "type": "D", "size": null}, {"name": "objId", "type": "D", "size": null}, {"name": "itemId", "type": "D", "size": null}, {"name": "manorId", "type": "D", "size": null}, {"name": "cnt", "type": "D", "size": null}]
  },
  "RequestQuestList": {
    ucName: "RequestQuestList",
    serverPacket: "RequestQuestList",
    opcode: 0x63,
    extOpcode: null,
    fields: []
  },
  "RequestQuit": {
    ucName: "RequestQuit",
    serverPacket: "RequestBypassToServer",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestQuitPrivateShop": {
    ucName: "RequestQuitPrivateShop",
    serverPacket: "RequestPrivateStoreQuitSell",
    opcode: 0x76,
    extOpcode: null,
    fields: []
  },
  "RequestRaidRecord": {
    ucName: "RequestRaidRecord",
    serverPacket: "RequestGetBossRecord",
    opcode: 0xd0,
    extOpcode: 0x18,
    fields: [{"name": "_bossId", "type": "D", "size": null}]
  },
  "RequestRecipeBookOpen": {
    ucName: "RequestRecipeBookOpen",
    serverPacket: "RequestRecipeBookOpen",
    opcode: 0xac,
    extOpcode: null,
    fields: [{"name": "_isDwarven", "type": "D", "size": null}]
  },
  "RequestRecipeItemDelete": {
    ucName: "RequestRecipeItemDelete",
    serverPacket: "RequestRecipeItemDelete",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "data", "type": "S", "size": null}]
  },
  "RequestRecipeItemMakeInfo": {
    ucName: "RequestRecipeItemMakeInfo",
    serverPacket: "RequestRecipeItemMakeInfo",
    opcode: 0xae,
    extOpcode: null,
    fields: [{"name": "_id", "type": "D", "size": null}]
  },
  "RequestRecipeItemMakeSelf": {
    ucName: "RequestRecipeItemMakeSelf",
    serverPacket: "RequestRecipeItemMakeSelf",
    opcode: 0xaf,
    extOpcode: null,
    fields: [{"name": "_recipeId", "type": "D", "size": null}]
  },
  "RequestRecipeShopListSet": {
    ucName: "RequestRecipeShopListSet",
    serverPacket: "RequestRecipeShopListSet",
    opcode: 0xb2,
    extOpcode: null,
    fields: [{"name": "_count", "type": "D", "size": null}, {"name": "recipeID", "type": "D", "size": null}, {"name": "cost", "type": "D", "size": null}]
  },
  "RequestRecipeShopMakeDo": {
    ucName: "RequestRecipeShopMakeDo",
    serverPacket: "RequestRecipeShopMakeDo",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "data", "type": "S", "size": null}]
  },
  "RequestRecipeShopMakeInfo": {
    ucName: "RequestRecipeShopMakeInfo",
    serverPacket: "RequestRecipeShopMakeInfo",
    opcode: 0xb5,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_recipeId", "type": "D", "size": null}]
  },
  "RequestRecipeShopManageQuit": {
    ucName: "RequestRecipeShopManageQuit",
    serverPacket: "RequestRecipeShopManageQuit",
    opcode: 0xb3,
    extOpcode: null,
    fields: []
  },
  "RequestRecipeShopMessageSet": {
    ucName: "RequestRecipeShopMessageSet",
    serverPacket: "RequestRecipeShopMessageSet",
    opcode: 0xb1,
    extOpcode: null,
    fields: [{"name": "_name", "type": "S", "size": null}]
  },
  "RequestRecipeShopSellList": {
    ucName: "RequestRecipeShopSellList",
    serverPacket: "RequestRecipeShopListSet",
    opcode: 0xb2,
    extOpcode: null,
    fields: [{"name": "_count", "type": "D", "size": null}, {"name": "recipeID", "type": "D", "size": null}, {"name": "cost", "type": "D", "size": null}]
  },
  "RequestReduceBtn": {
    ucName: "RequestReduceBtn",
    serverPacket: "RequestBypassToServer",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestRefine": {
    ucName: "RequestRefine",
    serverPacket: "RequestRefine",
    opcode: 0xd0,
    extOpcode: 0x2c,
    fields: [{"name": "_targetItemObjId", "type": "D", "size": null}, {"name": "_refinerItemObjId", "type": "D", "size": null}, {"name": "_gemStoneItemObjId", "type": "D", "size": null}, {"name": "_gemStoneCount", "type": "D", "size": null}]
  },
  "RequestRefineCancel": {
    ucName: "RequestRefineCancel",
    serverPacket: "RequestRefineCancel",
    opcode: 0xd0,
    extOpcode: 0x2e,
    fields: [{"name": "_targetItemObjId", "type": "D", "size": null}]
  },
  "RequestRestartPoint": {
    ucName: "RequestRestartPoint",
    serverPacket: "RequestRestartPoint",
    opcode: 0x6d,
    extOpcode: null,
    fields: [{"name": "_requestType", "type": "D", "size": null}]
  },
  "RequestSSQStatus": {
    ucName: "RequestSSQStatus",
    serverPacket: "RequestSSQStatus",
    opcode: 0xc7,
    extOpcode: null,
    fields: [{"name": "_page", "type": "C", "size": null}]
  },
  "RequestSelectedData": {
    ucName: "RequestSelectedData",
    serverPacket: "RequestBypassToServer",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestSelfTarget": {
    ucName: "RequestSelfTarget",
    serverPacket: "Action",
    opcode: 0x04,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_originX", "type": "D", "size": null}, {"name": "_originY", "type": "D", "size": null}, {"name": "_originZ", "type": "D", "size": null}, {"name": "_isShiftAction", "type": "C", "size": null}]
  },
  "RequestSellItem": {
    ucName: "RequestSellItem",
    serverPacket: "RequestSellItem",
    opcode: 0x1e,
    extOpcode: null,
    fields: [{"name": "_listId", "type": "D", "size": null}, {"name": "count", "type": "D", "size": null}, {"name": "objectId", "type": "D", "size": null}, {"name": "itemId", "type": "D", "size": null}, {"name": "cnt", "type": "D", "size": null}]
  },
  "RequestSetCastleSiegeTime": {
    ucName: "RequestSetCastleSiegeTime",
    serverPacket: "RequestConfirmSiegeWaitingList",
    opcode: 0xa5,
    extOpcode: null,
    fields: [{"name": "_castleId", "type": "D", "size": null}, {"name": "_clanId", "type": "D", "size": null}, {"name": "_approved", "type": "D", "size": null}]
  },
  "RequestSetCrop": {
    ucName: "RequestSetCrop",
    serverPacket: "RequestSetCrop",
    opcode: 0xd0,
    extOpcode: 0x0b,
    fields: [{"name": "_manorId", "type": "D", "size": null}, {"name": "count", "type": "D", "size": null}, {"name": "itemId", "type": "D", "size": null}, {"name": "sales", "type": "D", "size": null}, {"name": "price", "type": "D", "size": null}, {"name": "type", "type": "C", "size": null}]
  },
  "RequestSetSeed": {
    ucName: "RequestSetSeed",
    serverPacket: "RequestSetSeed",
    opcode: 0xd0,
    extOpcode: 0x0a,
    fields: [{"name": "_manorId", "type": "D", "size": null}, {"name": "count", "type": "D", "size": null}, {"name": "itemId", "type": "D", "size": null}, {"name": "sales", "type": "D", "size": null}, {"name": "price", "type": "D", "size": null}]
  },
  "RequestSkillList": {
    ucName: "RequestSkillList",
    serverPacket: "RequestSkillList",
    opcode: 0x3f,
    extOpcode: null,
    fields: []
  },
  "RequestSnoopEnd": {
    ucName: "RequestSnoopEnd",
    serverPacket: "RequestBypassToServer",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestString": {
    ucName: "RequestString",
    serverPacket: "RequestBypassToServer",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestSummonedActionList": {
    ucName: "RequestSummonedActionList",
    serverPacket: "RequestPetUseSkill",
    opcode: 0x21,
    extOpcode: null,
    fields: [{"name": "data", "type": "S", "size": null}]
  },
  "RequestTargetCancel": {
    ucName: "RequestTargetCancel",
    serverPacket: "RequestTargetCanceld",
    opcode: 0x37,
    extOpcode: null,
    fields: [{"name": "_unselect", "type": "H", "size": null}]
  },
  "RequestTargetUser": {
    ucName: "RequestTargetUser",
    serverPacket: "Action",
    opcode: 0x04,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_originX", "type": "D", "size": null}, {"name": "_originY", "type": "D", "size": null}, {"name": "_originZ", "type": "D", "size": null}, {"name": "_isShiftAction", "type": "C", "size": null}]
  },
  "RequestTradeDone": {
    ucName: "RequestTradeDone",
    serverPacket: "TradeDone",
    opcode: 0x17,
    extOpcode: null,
    fields: [{"name": "_response", "type": "D", "size": null}]
  },
  "RequestUnequipItem": {
    ucName: "RequestUnequipItem",
    serverPacket: "RequestUnEquipItem",
    opcode: 0x11,
    extOpcode: null,
    fields: [{"name": "_slot", "type": "D", "size": null}]
  },
  "RequestUseItem": {
    ucName: "RequestUseItem",
    serverPacket: "UseItem",
    opcode: 0x14,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_ctrlPressed", "type": "D", "size": null}]
  },
  "RequestUseMacro": {
    ucName: "RequestUseMacro",
    serverPacket: "RequestMakeMacro",
    opcode: 0xc1,
    extOpcode: null,
    fields: [{"name": "id", "type": "D", "size": null}, {"name": "name", "type": "S", "size": null}, {"name": "desc", "type": "S", "size": null}, {"name": "acronym", "type": "S", "size": null}, {"name": "icon", "type": "C", "size": null}, {"name": "count", "type": "C", "size": null}, {"name": "entry", "type": "C", "size": null}, {"name": "type", "type": "C", "size": null}, {"name": "d1", "type": "D", "size": null}, {"name": "d2", "type": "C", "size": null}, {"name": "command", "type": "S", "size": null}]
  },
  "RequestWarehouseDeposit": {
    ucName: "RequestWarehouseDeposit",
    serverPacket: "SendWareHouseDepositList",
    opcode: 0x31,
    extOpcode: null,
    fields: [{"name": "count", "type": "D", "size": null}, {"name": "objId", "type": "D", "size": null}, {"name": "cnt", "type": "D", "size": null}]
  },
  "RequestWarehouseWithdraw": {
    ucName: "RequestWarehouseWithdraw",
    serverPacket: "SendWarehouseWithdrawList",
    opcode: 0x32,
    extOpcode: null,
    fields: [{"name": "count", "type": "D", "size": null}, {"name": "objId", "type": "D", "size": null}, {"name": "cnt", "type": "D", "size": null}]
  },
  "RequestWithdrawPartyRoom": {
    ucName: "RequestWithdrawPartyRoom",
    serverPacket: "RequestWithdrawPartyRoom",
    opcode: 0xd0,
    extOpcode: 0x03,
    fields: [{"name": "_roomid", "type": "D", "size": null}, {"name": "_unk1", "type": "D", "size": null}]
  },
  "RequestWriteHeroWords": {
    ucName: "RequestWriteHeroWords",
    serverPacket: "RequestWriteHeroWords",
    opcode: 0xd0,
    extOpcode: 0x0c,
    fields: [{"name": "_heroWords", "type": "S", "size": null}]
  },
  // ====================================================================
  // Pacotes C2S adicionados para alinhamento com o servidor BrProject
  // (servidor espera, cliente não enviava)
  // ====================================================================
  "RequestSendProtocolVersion": {
    ucName: "RequestSendProtocolVersion",
    serverPacket: "SendProtocolVersion",
    opcode: 0x00,
    extOpcode: null,
    fields: [{"name": "_version", "type": "D", "size": null}]
  },
  "RequestMoveBackwardToLocation": {
    ucName: "RequestMoveBackwardToLocation",
    serverPacket: "MoveBackwardToLocation",
    opcode: 0x01,
    extOpcode: null,
    fields: [{"name": "_x", "type": "D", "size": null}, {"name": "_y", "type": "D", "size": null}, {"name": "_z", "type": "D", "size": null}, {"name": "_originX", "type": "D", "size": null}, {"name": "_originY", "type": "D", "size": null}, {"name": "_originZ", "type": "D", "size": null}, {"name": "_moveMovement", "type": "D", "size": null}]
  },
  "RequestEnterWorld": {
    ucName: "RequestEnterWorld",
    serverPacket: "EnterWorld",
    opcode: 0x03,
    extOpcode: null,
    fields: []
  },
  "RequestAuthLogin": {
    ucName: "RequestAuthLogin",
    serverPacket: "AuthLogin",
    opcode: 0x08,
    extOpcode: null,
    fields: [{"name": "_account", "type": "S", "size": null}, {"name": "_playOk2", "type": "D", "size": null}, {"name": "_playOk1", "type": "D", "size": null}, {"name": "_loginOk1", "type": "D", "size": null}, {"name": "_loginOk2", "type": "D", "size": null}]
  },
  "RequestLogout": {
    ucName: "RequestLogout",
    serverPacket: "Logout",
    opcode: 0x09,
    extOpcode: null,
    fields: []
  },
  "RequestCharacterCreate": {
    ucName: "RequestCharacterCreate",
    serverPacket: "RequestCharacterCreate",
    opcode: 0x0b,
    extOpcode: null,
    fields: [{"name": "_name", "type": "S", "size": null}, {"name": "_race", "type": "D", "size": null}, {"name": "_sex", "type": "D", "size": null}, {"name": "_classId", "type": "D", "size": null}, {"name": "_str", "type": "D", "size": null}, {"name": "_dex", "type": "D", "size": null}, {"name": "_con", "type": "D", "size": null}, {"name": "_int", "type": "D", "size": null}, {"name": "_men", "type": "D", "size": null}, {"name": "_wit", "type": "D", "size": null}, {"name": "_hairStyle", "type": "D", "size": null}, {"name": "_hairColor", "type": "D", "size": null}, {"name": "_face", "type": "D", "size": null}]
  },
  "RequestCharacterDelete": {
    ucName: "RequestCharacterDelete",
    serverPacket: "RequestCharacterDelete",
    opcode: 0x0c,
    extOpcode: null,
    fields: [{"name": "_charId", "type": "D", "size": null}]
  },
  "RequestGameStart": {
    ucName: "RequestGameStart",
    serverPacket: "RequestGameStart",
    opcode: 0x0d,
    extOpcode: null,
    fields: [{"name": "_slot", "type": "D", "size": null}, {"name": "_unk1", "type": "H", "size": null}, {"name": "_unk2", "type": "D", "size": null}, {"name": "_unk3", "type": "D", "size": null}, {"name": "_unk4", "type": "D", "size": null}]
  },
  "RequestNewCharacter": {
    ucName: "RequestNewCharacter",
    serverPacket: "RequestNewCharacter",
    opcode: 0x0e,
    extOpcode: null,
    fields: []
  },
  "RequestTradeRequest": {
    ucName: "RequestTradeRequest",
    serverPacket: "TradeRequest",
    opcode: 0x15,
    extOpcode: null,
    fields: [{"name": "_targetObjectId", "type": "D", "size": null}]
  },
  "RequestAnswerJoinPledge": {
    ucName: "RequestAnswerJoinPledge",
    serverPacket: "RequestAnswerJoinPledge",
    opcode: 0x25,
    extOpcode: null,
    fields: [{"name": "_response", "type": "D", "size": null}]
  },
  "RequestWithdrawPledge": {
    ucName: "RequestWithdrawPledge",
    serverPacket: "RequestWithdrawPledge",
    opcode: 0x26,
    extOpcode: null,
    fields: []
  },
  "RequestOustPartyMember": {
    ucName: "RequestOustPartyMember",
    serverPacket: "RequestOustPartyMember",
    opcode: 0x2c,
    extOpcode: null,
    fields: [{"name": "_target", "type": "S", "size": null}]
  },
  "RequestAnswerJoinParty": {
    ucName: "RequestAnswerJoinParty",
    serverPacket: "RequestAnswerJoinParty",
    opcode: 0x2a,
    extOpcode: null,
    fields: [{"name": "_response", "type": "D", "size": null}]
  },
  "RequestWithdrawParty": {
    ucName: "RequestWithdrawParty",
    serverPacket: "RequestWithdrawParty",
    opcode: 0x2b,
    extOpcode: null,
    fields: []
  },
  "RequestMagicSkillUse": {
    ucName: "RequestMagicSkillUse",
    serverPacket: "RequestMagicSkillUse",
    opcode: 0x2f,
    extOpcode: null,
    fields: [{"name": "_skillId", "type": "D", "size": null}, {"name": "_ctrlPressed", "type": "D", "size": null}, {"name": "_shiftPressed", "type": "C", "size": null}]
  },
  "RequestAppearing": {
    ucName: "RequestAppearing",
    serverPacket: "Appearing",
    opcode: 0x30,
    extOpcode: null,
    fields: []
  },
  "RequestShortCutReg": {
    ucName: "RequestShortCutReg",
    serverPacket: "RequestShortcutReg",
    opcode: 0x33,
    extOpcode: null,
    fields: [{"name": "_type", "type": "D", "size": null}, {"name": "_slot", "type": "D", "size": null}, {"name": "_id", "type": "D", "size": null}, {"name": "_characterType", "type": "D", "size": null}]
  },
  "RequestShortCutDel": {
    ucName: "RequestShortCutDel",
    serverPacket: "RequestShortcutDel",
    opcode: 0x35,
    extOpcode: null,
    fields: [{"name": "_slot", "type": "D", "size": null}]
  },
  "RequestTargetCancel": {
    ucName: "RequestTargetCancel",
    serverPacket: "RequestTargetCancel",
    opcode: 0x37,
    extOpcode: null,
    fields: [{"name": "_unselect", "type": "H", "size": null}]
  },
  "RequestSay2": {
    ucName: "RequestSay2",
    serverPacket: "Say2",
    opcode: 0x38,
    extOpcode: null,
    fields: [{"name": "_text", "type": "S", "size": null}, {"name": "_type", "type": "D", "size": null}, {"name": "_target", "type": "S", "size": null}]
  },
  "RequestPledgeMemberList": {
    ucName: "RequestPledgeMemberList",
    serverPacket: "RequestPledgeMemberList",
    opcode: 0x3c,
    extOpcode: null,
    fields: []
  },
  "RequestSkillList": {
    ucName: "RequestSkillList",
    serverPacket: "RequestSkillList",
    opcode: 0x3f,
    extOpcode: null,
    fields: []
  },
  "RequestGetOnVehicle": {
    ucName: "RequestGetOnVehicle",
    serverPacket: "RequestGetOnVehicle",
    opcode: 0x42,
    extOpcode: null,
    fields: [{"name": "_boatId", "type": "D", "size": null}, {"name": "_x", "type": "D", "size": null}, {"name": "_y", "type": "D", "size": null}, {"name": "_z", "type": "D", "size": null}]
  },
  "RequestGetOffVehicle": {
    ucName: "RequestGetOffVehicle",
    serverPacket: "RequestGetOffVehicle",
    opcode: 0x43,
    extOpcode: null,
    fields: [{"name": "_boatId", "type": "D", "size": null}, {"name": "_x", "type": "D", "size": null}, {"name": "_y", "type": "D", "size": null}, {"name": "_z", "type": "D", "size": null}]
  },
  "RequestRestart": {
    ucName: "RequestRestart",
    serverPacket: "RequestRestart",
    opcode: 0x46,
    extOpcode: null,
    fields: []
  },
  "RequestValidatePosition": {
    ucName: "RequestValidatePosition",
    serverPacket: "ValidatePosition",
    opcode: 0x48,
    extOpcode: null,
    fields: [{"name": "_x", "type": "D", "size": null}, {"name": "_y", "type": "D", "size": null}, {"name": "_z", "type": "D", "size": null}, {"name": "_heading", "type": "D", "size": null}, {"name": "_data", "type": "D", "size": null}]
  },
  "RequestStartRotating": {
    ucName: "RequestStartRotating",
    serverPacket: "StartRotating",
    opcode: 0x4a,
    extOpcode: null,
    fields: [{"name": "_degree", "type": "D", "size": null}, {"name": "_side", "type": "D", "size": null}]
  },
  "RequestFinishRotating": {
    ucName: "RequestFinishRotating",
    serverPacket: "FinishRotating",
    opcode: 0x4b,
    extOpcode: null,
    fields: [{"name": "_degree", "type": "D", "size": null}, {"name": "_unknown", "type": "D", "size": null}]
  },
  "RequestStartPledgeWar": {
    ucName: "RequestStartPledgeWar",
    serverPacket: "RequestStartPledgeWar",
    opcode: 0x4d,
    extOpcode: null,
    fields: [{"name": "_pledgeName", "type": "S", "size": null}]
  },
  "RequestReplyStartPledgeWar": {
    ucName: "RequestReplyStartPledgeWar",
    serverPacket: "RequestReplyStartPledgeWar",
    opcode: 0x4e,
    extOpcode: null,
    fields: [{"name": "_response", "type": "D", "size": null}]
  },
  "RequestStopPledgeWar": {
    ucName: "RequestStopPledgeWar",
    serverPacket: "RequestStopPledgeWar",
    opcode: 0x4f,
    extOpcode: null,
    fields: [{"name": "_pledgeName", "type": "S", "size": null}]
  },
  "RequestReplyStopPledgeWar": {
    ucName: "RequestReplyStopPledgeWar",
    serverPacket: "RequestReplyStopPledgeWar",
    opcode: 0x50,
    extOpcode: null,
    fields: [{"name": "_response", "type": "D", "size": null}]
  },
  "RequestReplySurrenderPledgeWar": {
    ucName: "RequestReplySurrenderPledgeWar",
    serverPacket: "RequestReplySurrenderPledgeWar",
    opcode: 0x52,
    extOpcode: null,
    fields: [{"name": "_response", "type": "D", "size": null}]
  },
  "RequestSetPledgeCrest": {
    ucName: "RequestSetPledgeCrest",
    serverPacket: "RequestSetPledgeCrest",
    opcode: 0x53,
    extOpcode: null,
    fields: [{"name": "_length", "type": "D", "size": null}, {"name": "_data", "type": "B", "size": null}]
  },
  "RequestGiveNickName": {
    ucName: "RequestGiveNickName",
    serverPacket: "RequestGiveNickName",
    opcode: 0x55,
    extOpcode: null,
    fields: [{"name": "_name", "type": "S", "size": null}, {"name": "_title", "type": "S", "size": null}]
  },
  "RequestShowBoard": {
    ucName: "RequestShowBoard",
    serverPacket: "RequestShowBoard",
    opcode: 0x57,
    extOpcode: null,
    fields: [{"name": "_unknown", "type": "D", "size": null}]
  },
  "RequestSendBypassBuildCmd": {
    ucName: "RequestSendBypassBuildCmd",
    serverPacket: "SendBypassBuildCmd",
    opcode: 0x5b,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestMoveToLocationInVehicle": {
    ucName: "RequestMoveToLocationInVehicle",
    serverPacket: "RequestMoveToLocationInVehicle",
    opcode: 0x5c,
    extOpcode: null,
    fields: [{"name": "_boatId", "type": "D", "size": null}, {"name": "_x", "type": "D", "size": null}, {"name": "_y", "type": "D", "size": null}, {"name": "_z", "type": "D", "size": null}, {"name": "_ox", "type": "D", "size": null}, {"name": "_oy", "type": "D", "size": null}, {"name": "_oz", "type": "D", "size": null}]
  },
  "RequestCannotMoveAnymoreInVehicle": {
    ucName: "RequestCannotMoveAnymoreInVehicle",
    serverPacket: "CannotMoveAnymoreInVehicle",
    opcode: 0x5d,
    extOpcode: null,
    fields: [{"name": "_boatId", "type": "D", "size": null}, {"name": "_x", "type": "D", "size": null}, {"name": "_y", "type": "D", "size": null}, {"name": "_z", "type": "D", "size": null}, {"name": "_heading", "type": "D", "size": null}]
  },
  "RequestFriendInvite": {
    ucName: "RequestFriendInvite",
    serverPacket: "RequestFriendInvite",
    opcode: 0x5e,
    extOpcode: null,
    fields: [{"name": "_name", "type": "S", "size": null}]
  },
  "RequestAnswerFriendInvite": {
    ucName: "RequestAnswerFriendInvite",
    serverPacket: "RequestAnswerFriendInvite",
    opcode: 0x5f,
    extOpcode: null,
    fields: [{"name": "_response", "type": "D", "size": null}]
  },
  "RequestFriendList": {
    ucName: "RequestFriendList",
    serverPacket: "RequestFriendList",
    opcode: 0x60,
    extOpcode: null,
    fields: []
  },
  "RequestFriendDel": {
    ucName: "RequestFriendDel",
    serverPacket: "RequestFriendDel",
    opcode: 0x61,
    extOpcode: null,
    fields: [{"name": "_name", "type": "S", "size": null}]
  },
  "RequestCharacterRestore": {
    ucName: "RequestCharacterRestore",
    serverPacket: "CharacterRestore",
    opcode: 0x62,
    extOpcode: null,
    fields: [{"name": "_charId", "type": "D", "size": null}]
  },
  "RequestPledgeInfo": {
    ucName: "RequestPledgeInfo",
    serverPacket: "RequestPledgeInfo",
    opcode: 0x66,
    extOpcode: null,
    fields: [{"name": "_clanId", "type": "D", "size": null}]
  },
  "RequestSurrenderPersonally": {
    ucName: "RequestSurrenderPersonally",
    serverPacket: "RequestSurrenderPersonally",
    opcode: 0x69,
    extOpcode: null,
    fields: [{"name": "_pledgeName", "type": "S", "size": null}]
  },
  "RequestRestartPoint": {
    ucName: "RequestRestartPoint",
    serverPacket: "RequestRestartPoint",
    opcode: 0x6d,
    extOpcode: null,
    fields: [{"name": "_requestType", "type": "D", "size": null}]
  },
  "RequestGMCommand": {
    ucName: "RequestGMCommand",
    serverPacket: "RequestGMCommand",
    opcode: 0x6e,
    extOpcode: null,
    fields: [{"name": "_targetName", "type": "S", "size": null}, {"name": "_command", "type": "D", "size": null}]
  },
  "RequestListPartyWaiting": {
    ucName: "RequestListPartyWaiting",
    serverPacket: "RequestListPartyWaiting",
    opcode: 0x6f,
    extOpcode: null,
    fields: [{"name": "_auto", "type": "D", "size": null}, {"name": "_bbs", "type": "D", "size": null}, {"name": "_lvl", "type": "D", "size": null}]
  },
  "RequestManagePartyRoom": {
    ucName: "RequestManagePartyRoom",
    serverPacket: "RequestManagePartyRoom",
    opcode: 0x70,
    extOpcode: null,
    fields: [{"name": "_roomId", "type": "D", "size": null}, {"name": "_maxMembers", "type": "D", "size": null}, {"name": "_minLvl", "type": "D", "size": null}, {"name": "_maxLvl", "type": "D", "size": null}, {"name": "_lootType", "type": "D", "size": null}, {"name": "_roomTitle", "type": "S", "size": null}]
  },
  "RequestJoinPartyRoom": {
    ucName: "RequestJoinPartyRoom",
    serverPacket: "RequestJoinPartyRoom",
    opcode: 0x71,
    extOpcode: null,
    fields: [{"name": "_roomId", "type": "D", "size": null}, {"name": "_bbs", "type": "D", "size": null}, {"name": "_levelMode", "type": "D", "size": null}]
  },
  "RequestCrystallizeItem": {
    ucName: "RequestCrystallizeItem",
    serverPacket: "RequestCrystallizeItem",
    opcode: 0x72,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_count", "type": "D", "size": null}]
  },
  "RequestPrivateStoreManageSell": {
    ucName: "RequestPrivateStoreManageSell",
    serverPacket: "RequestPrivateStoreManageSell",
    opcode: 0x73,
    extOpcode: null,
    fields: []
  },
  "RequestSetPrivateStoreListSell": {
    ucName: "RequestSetPrivateStoreListSell",
    serverPacket: "SetPrivateStoreListSell",
    opcode: 0x74,
    extOpcode: null,
    fields: [{"name": "_packageSale", "type": "D", "size": null}, {"name": "_count", "type": "D", "size": null}, {"name": "_objectId", "type": "D", "size": null}, {"name": "_cnt", "type": "D", "size": null}, {"name": "_price", "type": "D", "size": null}]
  },
  "RequestPrivateStoreQuitSell": {
    ucName: "RequestPrivateStoreQuitSell",
    serverPacket: "RequestPrivateStoreQuitSell",
    opcode: 0x76,
    extOpcode: null,
    fields: []
  },
  "RequestPrivateStoreBuy": {
    ucName: "RequestPrivateStoreBuy",
    serverPacket: "RequestPrivateStoreBuy",
    opcode: 0x79,
    extOpcode: null,
    fields: [{"name": "_storeId", "type": "D", "size": null}, {"name": "_count", "type": "D", "size": null}, {"name": "_objectId", "type": "D", "size": null}, {"name": "_cnt", "type": "D", "size": null}, {"name": "_price", "type": "D", "size": null}]
  },
  "RequestTutorialLinkHtml": {
    ucName: "RequestTutorialLinkHtml",
    serverPacket: "RequestTutorialLinkHtml",
    opcode: 0x7b,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestTutorialPassCmdToServer": {
    ucName: "RequestTutorialPassCmdToServer",
    serverPacket: "RequestTutorialPassCmdToServer",
    opcode: 0x7c,
    extOpcode: null,
    fields: [{"name": "_command", "type": "S", "size": null}]
  },
  "RequestTutorialQuestionMark": {
    ucName: "RequestTutorialQuestionMark",
    serverPacket: "RequestTutorialQuestionMark",
    opcode: 0x7d,
    extOpcode: null,
    fields: [{"name": "_markId", "type": "D", "size": null}]
  },
  "RequestTutorialClientEvent": {
    ucName: "RequestTutorialClientEvent",
    serverPacket: "RequestTutorialClientEvent",
    opcode: 0x7e,
    extOpcode: null,
    fields: [{"name": "_eventId", "type": "D", "size": null}]
  },
  "RequestPetition": {
    ucName: "RequestPetition",
    serverPacket: "RequestPetition",
    opcode: 0x7f,
    extOpcode: null,
    fields: [{"name": "_content", "type": "S", "size": null}, {"name": "_type", "type": "D", "size": null}]
  },
  "RequestPetitionCancel": {
    ucName: "RequestPetitionCancel",
    serverPacket: "RequestPetitionCancel",
    opcode: 0x80,
    extOpcode: null,
    fields: []
  },
  "RequestGmList": {
    ucName: "RequestGmList",
    serverPacket: "RequestGmList",
    opcode: 0x81,
    extOpcode: null,
    fields: []
  },
  "RequestJoinAlly": {
    ucName: "RequestJoinAlly",
    serverPacket: "RequestJoinAlly",
    opcode: 0x82,
    extOpcode: null,
    fields: [{"name": "_targetId", "type": "D", "size": null}]
  },
  "RequestAnswerJoinAlly": {
    ucName: "RequestAnswerJoinAlly",
    serverPacket: "RequestAnswerJoinAlly",
    opcode: 0x83,
    extOpcode: null,
    fields: [{"name": "_response", "type": "D", "size": null}]
  },
  "RequestAllyLeave": {
    ucName: "RequestAllyLeave",
    serverPacket: "AllyLeave",
    opcode: 0x84,
    extOpcode: null,
    fields: []
  },
  "RequestAllyDismiss": {
    ucName: "RequestAllyDismiss",
    serverPacket: "AllyDismiss",
    opcode: 0x85,
    extOpcode: null,
    fields: [{"name": "_pledgeName", "type": "S", "size": null}]
  },
  "RequestDismissAlly": {
    ucName: "RequestDismissAlly",
    serverPacket: "RequestDismissAlly",
    opcode: 0x86,
    extOpcode: null,
    fields: []
  },
  "RequestSetAllyCrest": {
    ucName: "RequestSetAllyCrest",
    serverPacket: "RequestSetAllyCrest",
    opcode: 0x87,
    extOpcode: null,
    fields: [{"name": "_length", "type": "D", "size": null}, {"name": "_data", "type": "B", "size": null}]
  },
  "RequestAllyCrest": {
    ucName: "RequestAllyCrest",
    serverPacket: "RequestAllyCrest",
    opcode: 0x88,
    extOpcode: null,
    fields: [{"name": "_crestId", "type": "D", "size": null}]
  },
  "RequestChangePetName": {
    ucName: "RequestChangePetName",
    serverPacket: "RequestChangePetName",
    opcode: 0x89,
    extOpcode: null,
    fields: [{"name": "_name", "type": "S", "size": null}]
  },
  "RequestPetUseItem": {
    ucName: "RequestPetUseItem",
    serverPacket: "RequestPetUseItem",
    opcode: 0x8a,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}]
  },
  "RequestGiveItemToPet": {
    ucName: "RequestGiveItemToPet",
    serverPacket: "RequestGiveItemToPet",
    opcode: 0x8b,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_amount", "type": "D", "size": null}]
  },
  "RequestGetItemFromPet": {
    ucName: "RequestGetItemFromPet",
    serverPacket: "RequestGetItemFromPet",
    opcode: 0x8c,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}, {"name": "_amount", "type": "D", "size": null}, {"name": "_unknown", "type": "D", "size": null}]
  },
  "RequestAllyInfo": {
    ucName: "RequestAllyInfo",
    serverPacket: "RequestAllyInfo",
    opcode: 0x8e,
    extOpcode: null,
    fields: []
  },
  "RequestPetGetItem": {
    ucName: "RequestPetGetItem",
    serverPacket: "RequestPetGetItem",
    opcode: 0x8f,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}]
  },
  "RequestPrivateStoreManageBuy": {
    ucName: "RequestPrivateStoreManageBuy",
    serverPacket: "RequestPrivateStoreManageBuy",
    opcode: 0x90,
    extOpcode: null,
    fields: []
  },
  "RequestSetPrivateStoreListBuy": {
    ucName: "RequestSetPrivateStoreListBuy",
    serverPacket: "SetPrivateStoreListBuy",
    opcode: 0x91,
    extOpcode: null,
    fields: [{"name": "_count", "type": "D", "size": null}, {"name": "_itemId", "type": "D", "size": null}, {"name": "_enchant", "type": "H", "size": null}, {"name": "_unk", "type": "H", "size": null}, {"name": "_cnt", "type": "D", "size": null}, {"name": "_price", "type": "D", "size": null}]
  },
  "RequestPrivateStoreQuitBuy": {
    ucName: "RequestPrivateStoreQuitBuy",
    serverPacket: "RequestPrivateStoreQuitBuy",
    opcode: 0x93,
    extOpcode: null,
    fields: []
  },
  "RequestSetPrivateStoreMsgBuy": {
    ucName: "RequestSetPrivateStoreMsgBuy",
    serverPacket: "SetPrivateStoreMsgBuy",
    opcode: 0x94,
    extOpcode: null,
    fields: [{"name": "_title", "type": "S", "size": null}]
  },
  "RequestPrivateStoreSell": {
    ucName: "RequestPrivateStoreSell",
    serverPacket: "RequestPrivateStoreSell",
    opcode: 0x96,
    extOpcode: null,
    fields: [{"name": "_storeId", "type": "D", "size": null}, {"name": "_count", "type": "D", "size": null}, {"name": "_objectId", "type": "D", "size": null}, {"name": "_itemId", "type": "D", "size": null}, {"name": "_enchant", "type": "H", "size": null}, {"name": "_unk", "type": "H", "size": null}, {"name": "_cnt", "type": "D", "size": null}, {"name": "_price", "type": "D", "size": null}]
  },
  "RequestSendTimeCheck": {
    ucName: "RequestSendTimeCheck",
    serverPacket: "SendTimeCheck",
    opcode: 0x97,
    extOpcode: null,
    fields: [{"name": "_requestId", "type": "D", "size": null}, {"name": "_responseId", "type": "D", "size": null}]
  },
  "RequestPackageSendableItemList": {
    ucName: "RequestPackageSendableItemList",
    serverPacket: "RequestPackageSendableItemList",
    opcode: 0x9e,
    extOpcode: null,
    fields: [{"name": "_objectID", "type": "D", "size": null}]
  },
  "RequestPackageSend": {
    ucName: "RequestPackageSend",
    serverPacket: "RequestPackageSend",
    opcode: 0x9f,
    extOpcode: null,
    fields: [{"name": "_objectID", "type": "D", "size": null}, {"name": "count", "type": "D", "size": null}, {"name": "id", "type": "D", "size": null}, {"name": "cnt", "type": "D", "size": null}]
  },
  "RequestBlock": {
    ucName: "RequestBlock",
    serverPacket: "RequestBlock",
    opcode: 0xa0,
    extOpcode: null,
    fields: [{"name": "_type", "type": "D", "size": null}, {"name": "_targetName", "type": "S", "size": null}]
  },
  "RequestSiegeAttackerList": {
    ucName: "RequestSiegeAttackerList",
    serverPacket: "RequestSiegeAttackerList",
    opcode: 0xa2,
    extOpcode: null,
    fields: [{"name": "_castleId", "type": "D", "size": null}]
  },
  "RequestSiegeDefenderList": {
    ucName: "RequestSiegeDefenderList",
    serverPacket: "RequestSiegeDefenderList",
    opcode: 0xa3,
    extOpcode: null,
    fields: [{"name": "_castleId", "type": "D", "size": null}]
  },
  "RequestJoinSiege": {
    ucName: "RequestJoinSiege",
    serverPacket: "RequestJoinSiege",
    opcode: 0xa4,
    extOpcode: null,
    fields: [{"name": "_castleId", "type": "D", "size": null}, {"name": "_isAttacker", "type": "D", "size": null}, {"name": "_isJoining", "type": "D", "size": null}]
  },
  "RequestConfirmSiegeWaitingList": {
    ucName: "RequestConfirmSiegeWaitingList",
    serverPacket: "RequestConfirmSiegeWaitingList",
    opcode: 0xa5,
    extOpcode: null,
    fields: [{"name": "_castleId", "type": "D", "size": null}, {"name": "_clanId", "type": "D", "size": null}, {"name": "_approved", "type": "D", "size": null}]
  },
  "RequestMultiSellChoose": {
    ucName: "RequestMultiSellChoose",
    serverPacket: "MultiSellChoose",
    opcode: 0xa7,
    extOpcode: null,
    fields: [{"name": "_listId", "type": "D", "size": null}, {"name": "_entryId", "type": "D", "size": null}, {"name": "_amount", "type": "D", "size": null}]
  },
  "RequestUserCommand": {
    ucName: "RequestUserCommand",
    serverPacket: "RequestUserCommand",
    opcode: 0xaa,
    extOpcode: null,
    fields: [{"name": "_commandId", "type": "D", "size": null}]
  },
  "RequestSnoopQuit": {
    ucName: "RequestSnoopQuit",
    serverPacket: "SnoopQuit",
    opcode: 0xab,
    extOpcode: null,
    fields: [{"name": "_snoopId", "type": "D", "size": null}]
  },
  "RequestRecipeBookOpen": {
    ucName: "RequestRecipeBookOpen",
    serverPacket: "RequestRecipeBookOpen",
    opcode: 0xac,
    extOpcode: null,
    fields: [{"name": "_isDwarven", "type": "D", "size": null}]
  },
  "RequestRecipeBookDestroy": {
    ucName: "RequestRecipeBookDestroy",
    serverPacket: "RequestRecipeBookDestroy",
    opcode: 0xad,
    extOpcode: null,
    fields: [{"name": "_recipeId", "type": "D", "size": null}]
  },
  "RequestBuyProcure": {
    ucName: "RequestBuyProcure",
    serverPacket: "RequestBuyProcure",
    opcode: 0xc3,
    extOpcode: null,
    fields: [{"name": "_manorId", "type": "D", "size": null}, {"name": "count", "type": "D", "size": null}, {"name": "_unk", "type": "D", "size": null}, {"name": "itemId", "type": "D", "size": null}, {"name": "cnt", "type": "D", "size": null}]
  },
  "RequestBuySeed": {
    ucName: "RequestBuySeed",
    serverPacket: "RequestBuySeed",
    opcode: 0xc4,
    extOpcode: null,
    fields: [{"name": "_manorId", "type": "D", "size": null}, {"name": "count", "type": "D", "size": null}, {"name": "itemId", "type": "D", "size": null}, {"name": "cnt", "type": "D", "size": null}]
  },
  "RequestDlgAnswer": {
    ucName: "RequestDlgAnswer",
    serverPacket: "DlgAnswer",
    opcode: 0xc5,
    extOpcode: null,
    fields: [{"name": "_messageId", "type": "D", "size": null}, {"name": "_answer", "type": "D", "size": null}, {"name": "_requesterId", "type": "D", "size": null}]
  },
  "RequestPreviewItem": {
    ucName: "RequestPreviewItem",
    serverPacket: "RequestPreviewItem",
    opcode: 0xc6,
    extOpcode: null,
    fields: [{"name": "_unk", "type": "D", "size": null}, {"name": "_listId", "type": "D", "size": null}, {"name": "_count", "type": "D", "size": null}, {"name": "arg3", "type": "D", "size": null}]
  },
  "RequestSSQStatus": {
    ucName: "RequestSSQStatus",
    serverPacket: "RequestSSQStatus",
    opcode: 0xc7,
    extOpcode: null,
    fields: [{"name": "_page", "type": "C", "size": null}]
  },
  "RequestPetitionVote": {
    ucName: "RequestPetitionVote",
    serverPacket: "PetitionVote",
    opcode: 0xc8,
    extOpcode: null,
    fields: [{"name": "_unk", "type": "D", "size": null}, {"name": "_rate", "type": "D", "size": null}, {"name": "_feedback", "type": "S", "size": null}]
  },
  "RequestGameGuardReply": {
    ucName: "RequestGameGuardReply",
    serverPacket: "GameGuardReply",
    opcode: 0xca,
    extOpcode: null,
    fields: []
  },
  "RequestSendL2FriendSay": {
    ucName: "RequestSendL2FriendSay",
    serverPacket: "RequestSendL2FriendSay",
    opcode: 0xcc,
    extOpcode: null,
    fields: [{"name": "_message", "type": "S", "size": null}, {"name": "_recipient", "type": "S", "size": null}]
  },
  "RequestShowMiniMap": {
    ucName: "RequestShowMiniMap",
    serverPacket: "RequestShowMiniMap",
    opcode: 0xcd,
    extOpcode: null,
    fields: []
  },
  "RequestRecordInfo": {
    ucName: "RequestRecordInfo",
    serverPacket: "RequestRecordInfo",
    opcode: 0xcf,
    extOpcode: null,
    fields: []
  },
  // Extended 0xD0 sub-opcodes (Extended Packets)
  "RequestOustFromPartyRoom": {
    ucName: "RequestOustFromPartyRoom",
    serverPacket: "RequestOustFromPartyRoom",
    opcode: 0xd0,
    extOpcode: 0x01,
    fields: [{"name": "_charid", "type": "D", "size": null}]
  },
  "RequestDismissPartyRoom": {
    ucName: "RequestDismissPartyRoom",
    serverPacket: "RequestDismissPartyRoom",
    opcode: 0xd0,
    extOpcode: 0x02,
    fields: [{"name": "_roomid", "type": "D", "size": null}, {"name": "_data2", "type": "D", "size": null}]
  },
  "RequestAutoSoulShot": {
    ucName: "RequestAutoSoulShot",
    serverPacket: "RequestAutoSoulShot",
    opcode: 0xd0,
    extOpcode: 0x05,
    fields: [{"name": "_itemId", "type": "D", "size": null}, {"name": "_type", "type": "D", "size": null}]
  },
  "RequestExEnchantSkillInfo": {
    ucName: "RequestExEnchantSkillInfo",
    serverPacket: "RequestExEnchantSkillInfo",
    opcode: 0xd0,
    extOpcode: 0x06,
    fields: [{"name": "_skillId", "type": "D", "size": null}, {"name": "_skillLevel", "type": "D", "size": null}]
  },
  "RequestExEnchantSkill": {
    ucName: "RequestExEnchantSkill",
    serverPacket: "RequestExEnchantSkill",
    opcode: 0xd0,
    extOpcode: 0x07,
    fields: [{"name": "_skillId", "type": "D", "size": null}, {"name": "_skillLevel", "type": "D", "size": null}]
  },
  "RequestManorList": {
    ucName: "RequestManorList",
    serverPacket: "RequestManorList",
    opcode: 0xd0,
    extOpcode: 0x08,
    fields: []
  },
  "RequestProcureCropList": {
    ucName: "RequestProcureCropList",
    serverPacket: "RequestProcureCropList",
    opcode: 0xd0,
    extOpcode: 0x09,
    fields: [{"name": "count", "type": "D", "size": null}, {"name": "objId", "type": "D", "size": null}, {"name": "itemId", "type": "D", "size": null}, {"name": "manorId", "type": "D", "size": null}, {"name": "cnt", "type": "D", "size": null}]
  },
  "RequestSetSeed": {
    ucName: "RequestSetSeed",
    serverPacket: "RequestSetSeed",
    opcode: 0xd0,
    extOpcode: 0x0a,
    fields: [{"name": "_manorId", "type": "D", "size": null}, {"name": "count", "type": "D", "size": null}, {"name": "itemId", "type": "D", "size": null}, {"name": "sales", "type": "D", "size": null}, {"name": "price", "type": "D", "size": null}]
  },
  "RequestSetCrop": {
    ucName: "RequestSetCrop",
    serverPacket: "RequestSetCrop",
    opcode: 0xd0,
    extOpcode: 0x0b,
    fields: [{"name": "_manorId", "type": "D", "size": null}, {"name": "count", "type": "D", "size": null}, {"name": "itemId", "type": "D", "size": null}, {"name": "sales", "type": "D", "size": null}, {"name": "price", "type": "D", "size": null}, {"name": "_type", "type": "C", "size": null}]
  },
  "RequestWriteHeroWords": {
    ucName: "RequestWriteHeroWords",
    serverPacket: "RequestWriteHeroWords",
    opcode: 0xd0,
    extOpcode: 0x0c,
    fields: [{"name": "_heroWords", "type": "S", "size": null}]
  },
  "RequestExAskJoinMPCC": {
    ucName: "RequestExAskJoinMPCC",
    serverPacket: "RequestExAskJoinMPCC",
    opcode: 0xd0,
    extOpcode: 0x0d,
    fields: [{"name": "_name", "type": "S", "size": null}]
  },
  "RequestExAcceptJoinMPCC": {
    ucName: "RequestExAcceptJoinMPCC",
    serverPacket: "RequestExAcceptJoinMPCC",
    opcode: 0xd0,
    extOpcode: 0x0e,
    fields: [{"name": "_response", "type": "D", "size": null}]
  },
  "RequestExOustFromMPCC": {
    ucName: "RequestExOustFromMPCC",
    serverPacket: "RequestExOustFromMPCC",
    opcode: 0xd0,
    extOpcode: 0x0f,
    fields: [{"name": "_name", "type": "S", "size": null}]
  },
  "RequestExPledgeCrestLarge": {
    ucName: "RequestExPledgeCrestLarge",
    serverPacket: "RequestExPledgeCrestLarge",
    opcode: 0xd0,
    extOpcode: 0x10,
    fields: [{"name": "_crestId", "type": "D", "size": null}]
  },
  "RequestExSetPledgeCrestLarge": {
    ucName: "RequestExSetPledgeCrestLarge",
    serverPacket: "RequestExSetPledgeCrestLarge",
    opcode: 0xd0,
    extOpcode: 0x11,
    fields: [{"name": "_length", "type": "D", "size": null}, {"name": "_data", "type": "B", "size": null}]
  },
  "RequestOlympiadObserverEnd": {
    ucName: "RequestOlympiadObserverEnd",
    serverPacket: "RequestOlympiadObserverEnd",
    opcode: 0xd0,
    extOpcode: 0x12,
    fields: []
  },
  "RequestOlympiadMatchList": {
    ucName: "RequestOlympiadMatchList",
    serverPacket: "RequestOlympiadMatchList",
    opcode: 0xd0,
    extOpcode: 0x13,
    fields: []
  },
  "RequestAskJoinPartyRoom": {
    ucName: "RequestAskJoinPartyRoom",
    serverPacket: "RequestAskJoinPartyRoom",
    opcode: 0xd0,
    extOpcode: 0x14,
    fields: [{"name": "_name", "type": "S", "size": null}]
  },
  "RequestAnswerJoinPartyRoom": {
    ucName: "RequestAnswerJoinPartyRoom",
    serverPacket: "RequestAnswerJoinPartyRoom",
    opcode: 0xd0,
    extOpcode: 0x15,
    fields: [{"name": "_answer", "type": "D", "size": null}]
  },
  "RequestListPartyMatchingWaitingRoom": {
    ucName: "RequestListPartyMatchingWaitingRoom",
    serverPacket: "RequestListPartyMatchingWaitingRoom",
    opcode: 0xd0,
    extOpcode: 0x16,
    fields: [{"name": "_page", "type": "D", "size": null}, {"name": "_minlvl", "type": "D", "size": null}, {"name": "_maxlvl", "type": "D", "size": null}, {"name": "_mode", "type": "D", "size": null}]
  },
  "RequestExitPartyMatchingWaitingRoom": {
    ucName: "RequestExitPartyMatchingWaitingRoom",
    serverPacket: "RequestExitPartyMatchingWaitingRoom",
    opcode: 0xd0,
    extOpcode: 0x17,
    fields: []
  },
  "RequestGetBossRecord": {
    ucName: "RequestGetBossRecord",
    serverPacket: "RequestGetBossRecord",
    opcode: 0xd0,
    extOpcode: 0x18,
    fields: [{"name": "_bossId", "type": "D", "size": null}]
  },
  "RequestPledgeSetAcademyMaster": {
    ucName: "RequestPledgeSetAcademyMaster",
    serverPacket: "RequestPledgeSetAcademyMaster",
    opcode: 0xd0,
    extOpcode: 0x19,
    fields: [{"name": "_set", "type": "D", "size": null}, {"name": "_currPlayerName", "type": "S", "size": null}, {"name": "_targetPlayerName", "type": "S", "size": null}]
  },
  "RequestPledgePowerGradeList": {
    ucName: "RequestPledgePowerGradeList",
    serverPacket: "RequestPledgePowerGradeList",
    opcode: 0xd0,
    extOpcode: 0x1a,
    fields: []
  },
  "RequestPledgeMemberPowerInfo": {
    ucName: "RequestPledgeMemberPowerInfo",
    serverPacket: "RequestPledgeMemberPowerInfo",
    opcode: 0xd0,
    extOpcode: 0x1b,
    fields: [{"name": "_pledgeType", "type": "D", "size": null}, {"name": "_player", "type": "S", "size": null}]
  },
  "RequestPledgeSetMemberPowerGrade": {
    ucName: "RequestPledgeSetMemberPowerGrade",
    serverPacket: "RequestPledgeSetMemberPowerGrade",
    opcode: 0xd0,
    extOpcode: 0x1c,
    fields: [{"name": "_member", "type": "S", "size": null}, {"name": "_powerGrade", "type": "D", "size": null}]
  },
  "RequestPledgeMemberInfo": {
    ucName: "RequestPledgeMemberInfo",
    serverPacket: "RequestPledgeMemberInfo",
    opcode: 0xd0,
    extOpcode: 0x1d,
    fields: [{"name": "_pledgeType", "type": "D", "size": null}, {"name": "_player", "type": "S", "size": null}]
  },
  "RequestPledgeWarList": {
    ucName: "RequestPledgeWarList",
    serverPacket: "RequestPledgeWarList",
    opcode: 0xd0,
    extOpcode: 0x1e,
    fields: [{"name": "_page", "type": "D", "size": null}, {"name": "_tab", "type": "D", "size": null}]
  },
  "RequestExFishRanking": {
    ucName: "RequestExFishRanking",
    serverPacket: "RequestExFishRanking",
    opcode: 0xd0,
    extOpcode: 0x1f,
    fields: []
  },
  "RequestPCCafeCouponUse": {
    ucName: "RequestPCCafeCouponUse",
    serverPacket: "RequestPCCafeCouponUse",
    opcode: 0xd0,
    extOpcode: 0x20,
    fields: [{"name": "_str", "type": "S", "size": null}]
  },
  "RequestCursedWeaponList": {
    ucName: "RequestCursedWeaponList",
    serverPacket: "RequestCursedWeaponList",
    opcode: 0xd0,
    extOpcode: 0x22,
    fields: []
  },
  "RequestCursedWeaponLocation": {
    ucName: "RequestCursedWeaponLocation",
    serverPacket: "RequestCursedWeaponLocation",
    opcode: 0xd0,
    extOpcode: 0x23,
    fields: []
  },
  "RequestPledgeReorganizeMember": {
    ucName: "RequestPledgeReorganizeMember",
    serverPacket: "RequestPledgeReorganizeMember",
    opcode: 0xd0,
    extOpcode: 0x24,
    fields: [{"name": "_isMemberSelected", "type": "D", "size": null}, {"name": "_memberName", "type": "S", "size": null}, {"name": "_newPledgeType", "type": "D", "size": null}, {"name": "_selectedMember", "type": "S", "size": null}]
  },
  "RequestExMPCCShowPartyMembersInfo": {
    ucName: "RequestExMPCCShowPartyMembersInfo",
    serverPacket: "RequestExMPCCShowPartyMembersInfo",
    opcode: 0xd0,
    extOpcode: 0x26,
    fields: [{"name": "_partyLeaderId", "type": "D", "size": null}]
  },
  "RequestDuelStart": {
    ucName: "RequestDuelStart",
    serverPacket: "RequestDuelStart",
    opcode: 0xd0,
    extOpcode: 0x27,
    fields: [{"name": "_targetName", "type": "S", "size": null}, {"name": "_partyDuel", "type": "D", "size": null}]
  },
  "RequestDuelAnswerStart": {
    ucName: "RequestDuelAnswerStart",
    serverPacket: "RequestDuelAnswerStart",
    opcode: 0xd0,
    extOpcode: 0x28,
    fields: [{"name": "_partyDuel", "type": "D", "size": null}, {"name": "_unk1", "type": "D", "size": null}, {"name": "_response", "type": "D", "size": null}]
  },
  "RequestConfirmTargetItem": {
    ucName: "RequestConfirmTargetItem",
    serverPacket: "RequestConfirmTargetItem",
    opcode: 0xd0,
    extOpcode: 0x29,
    fields: [{"name": "_targetObjectId", "type": "D", "size": null}]
  },
  "RequestConfirmRefinerItem": {
    ucName: "RequestConfirmRefinerItem",
    serverPacket: "RequestConfirmRefinerItem",
    opcode: 0xd0,
    extOpcode: 0x2a,
    fields: [{"name": "_targetItemObjId", "type": "D", "size": null}, {"name": "_refinerItemObjId", "type": "D", "size": null}]
  },
  "RequestConfirmGemStone": {
    ucName: "RequestConfirmGemStone",
    serverPacket: "RequestConfirmGemStone",
    opcode: 0xd0,
    extOpcode: 0x2b,
    fields: [{"name": "_targetItemObjId", "type": "D", "size": null}, {"name": "_refinerItemObjId", "type": "D", "size": null}, {"name": "_gemStoneItemObjId", "type": "D", "size": null}, {"name": "_gemStoneCount", "type": "D", "size": null}]
  },
  "RequestRefine": {
    ucName: "RequestRefine",
    serverPacket: "RequestRefine",
    opcode: 0xd0,
    extOpcode: 0x2c,
    fields: [{"name": "_targetItemObjId", "type": "D", "size": null}, {"name": "_refinerItemObjId", "type": "D", "size": null}, {"name": "_gemStoneItemObjId", "type": "D", "size": null}, {"name": "_gemStoneCount", "type": "D", "size": null}]
  },
  "RequestRefineCancel": {
    ucName: "RequestRefineCancel",
    serverPacket: "RequestRefineCancel",
    opcode: 0xd0,
    extOpcode: 0x2e,
    fields: [{"name": "_targetItemObjId", "type": "D", "size": null}]
  },
  "RequestExMagicSkillUseGround": {
    ucName: "RequestExMagicSkillUseGround",
    serverPacket: "RequestExMagicSkillUseGround",
    opcode: 0xd0,
    extOpcode: 0x2f,
    fields: [{"name": "_x", "type": "D", "size": null}, {"name": "_y", "type": "D", "size": null}, {"name": "_z", "type": "D", "size": null}, {"name": "_skillId", "type": "D", "size": null}, {"name": "_ctrlPressed", "type": "D", "size": null}, {"name": "_shiftPressed", "type": "C", "size": null}]
  },
  "RequestDuelSurrender": {
    ucName: "RequestDuelSurrender",
    serverPacket: "RequestDuelSurrender",
    opcode: 0xd0,
    extOpcode: 0x30,
    fields: []
  },
  "RequestPledgePower": {
    ucName: "RequestPledgePower",
    serverPacket: "RequestPledgePower",
    opcode: 0xc0,
    extOpcode: null,
    fields: [{"name": "_rank", "type": "D", "size": null}, {"name": "_action", "type": "D", "size": null}, {"name": "_privs", "type": "D", "size": null}]
  },
  "RequestMakeMacro": {
    ucName: "RequestMakeMacro",
    serverPacket: "RequestMakeMacro",
    opcode: 0xc1,
    extOpcode: null,
    fields: [{"name": "id", "type": "D", "size": null}, {"name": "name", "type": "S", "size": null}, {"name": "desc", "type": "S", "size": null}, {"name": "acronym", "type": "S", "size": null}, {"name": "icon", "type": "C", "size": null}, {"name": "count", "type": "C", "size": null}, {"name": "entry", "type": "C", "size": null}, {"name": "type", "type": "C", "size": null}, {"name": "d1", "type": "D", "size": null}, {"name": "d2", "type": "C", "size": null}, {"name": "command", "type": "S", "size": null}]
  },
  "RequestDeleteMacro": {
    ucName: "RequestDeleteMacro",
    serverPacket: "RequestDeleteMacro",
    opcode: 0xc2,
    extOpcode: null,
    fields: [{"name": "_id", "type": "D", "size": null}]
  },
  "RequestHennaItemList": {
    ucName: "RequestHennaItemList",
    serverPacket: "RequestHennaList",
    opcode: 0xba,
    extOpcode: null,
    fields: [{"name": "_unknown", "type": "D", "size": null}]
  },
  "RequestHennaItemInfo": {
    ucName: "RequestHennaItemInfo",
    serverPacket: "RequestHennaItemInfo",
    opcode: 0xbb,
    extOpcode: null,
    fields: [{"name": "_symbolId", "type": "D", "size": null}]
  },
  "RequestHennaEquip": {
    ucName: "RequestHennaEquip",
    serverPacket: "RequestHennaEquip",
    opcode: 0xbc,
    extOpcode: null,
    fields: [{"name": "_symbolId", "type": "D", "size": null}]
  },
  "RequestHennaUnequipList": {
    ucName: "RequestHennaUnequipList",
    serverPacket: "RequestHennaUnequipList",
    opcode: 0xbd,
    extOpcode: null,
    fields: [{"name": "_unknown", "type": "D", "size": null}]
  },
  "RequestHennaUnequipInfo": {
    ucName: "RequestHennaUnequipInfo",
    serverPacket: "RequestHennaUnequipInfo",
    opcode: 0xbe,
    extOpcode: null,
    fields: [{"name": "_symbolId", "type": "D", "size": null}]
  },
  "RequestHennaUnequip": {
    ucName: "RequestHennaUnequip",
    serverPacket: "RequestHennaUnequip",
    opcode: 0xbf,
    extOpcode: null,
    fields: [{"name": "_symbolId", "type": "D", "size": null}]
  },
  "RequestExtendedCapabilities": {
    ucName: "RequestExtendedCapabilities",
    serverPacket: "ClientCapabilities",
    opcode: 0xfd,
    extOpcode: null,
    fields: [{"name": "_subOpcode", "type": "H", "size": null}]
  },
  "RequestExtendedRemoveBuff": {
    ucName: "RequestExtendedRemoveBuff",
    serverPacket: "RequestRemoveBuff",
    opcode: 0xfd,
    extOpcode: null,
    fields: [{"name": "_subOpcode", "type": "H", "size": null}, {"name": "_buffId", "type": "D", "size": null}]
  },
  "RequestExtendedItemLinkChat": {
    ucName: "RequestExtendedItemLinkChat",
    serverPacket: "RequestItemLinkChat",
    opcode: 0xfd,
    extOpcode: null,
    fields: [{"name": "_subOpcode", "type": "H", "size": null}, {"name": "_itemId", "type": "D", "size": null}]
  },
  "RequestExtendedCfpHello": {
    ucName: "RequestExtendedCfpHello",
    serverPacket: "ClientFingerprintHello",
    opcode: 0xfd,
    extOpcode: null,
    fields: [{"name": "_subOpcode", "type": "H", "size": null}, {"name": "_data", "type": "B", "size": null}]
  },
  "RequestExtendedCfpFingerprint": {
    ucName: "RequestExtendedCfpFingerprint",
    serverPacket: "ClientFingerprint",
    opcode: 0xfd,
    extOpcode: null,
    fields: [{"name": "_subOpcode", "type": "H", "size": null}, {"name": "_data", "type": "B", "size": null}]
  },
  "RequestExtendedCfpProof": {
    ucName: "RequestExtendedCfpProof",
    serverPacket: "ClientFingerprintProof",
    opcode: 0xfd,
    extOpcode: null,
    fields: [{"name": "_subOpcode", "type": "H", "size": null}, {"name": "_data", "type": "B", "size": null}]
  },
  "RequestFermaUILua": {
    ucName: "RequestFermaUILua",
    serverPacket: "FermaUI Lua",
    opcode: 0xfe,
    extOpcode: null,
    fields: [{"name": "_packetId", "type": "H", "size": null}, {"name": "_payload", "type": "B", "size": null}]
  },
  "RequestSendProtocolVersion": {
    ucName: "RequestSendProtocolVersion",
    serverPacket: "RequestSendProtocolVersion",
    opcode: 0x00,
    extOpcode: null,
    fields: [
      {name: "_version", type: "D"},
    ]
  },
  "RequestMoveBackwardToLocation": {
    ucName: "RequestMoveBackwardToLocation",
    serverPacket: "RequestMoveBackwardToLocation",
    opcode: 0x01,
    extOpcode: null,
    fields: [{"name": "_x", "type": "D", "size": null}, {"name": "_y", "type": "D", "size": null}, {"name": "_z", "type": "D", "size": null}, {"name": "_originX", "type": "D", "size": null}, {"name": "_originY", "type": "D", "size": null}, {"name": "_originZ", "type": "D", "size": null}, {"name": "_moveMovement", "type": "D", "size": null}]
  },
  "RequestEnterWorld": {
    ucName: "RequestEnterWorld",
    serverPacket: "RequestEnterWorld",
    opcode: 0x03,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestAuthLogin": {
    ucName: "RequestAuthLogin",
    serverPacket: "RequestAuthLogin",
    opcode: 0x08,
    extOpcode: null,
    fields: [
      {name: "_account", type: "S"},
      {name: "_playOk2", type: "D"},
      {name: "_playOk1", type: "D"},
      {name: "_loginOk1", type: "D"},
      {name: "_loginOk2", type: "D"},
    ]
  },
  "RequestLogout": {
    ucName: "RequestLogout",
    serverPacket: "RequestLogout",
    opcode: 0x09,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestCharacterCreate": {
    ucName: "RequestCharacterCreate",
    serverPacket: "RequestCharacterCreate",
    opcode: 0x0B,
    extOpcode: null,
    fields: [
      {name: "_name", type: "S"},
      {name: "_race", type: "D"},
      {name: "_sex", type: "D"},
      {name: "_classId", type: "D"},
      {name: "_str", type: "D"},
      {name: "_dex", type: "D"},
      {name: "_con", type: "D"},
      {name: "_int", type: "D"},
      {name: "_men", type: "D"},
      {name: "_wit", type: "D"},
      {name: "_hairStyle", type: "D"},
      {name: "_hairColor", type: "D"},
      {name: "_face", type: "D"},
    ]
  },
  "RequestCharacterDelete": {
    ucName: "RequestCharacterDelete",
    serverPacket: "RequestCharacterDelete",
    opcode: 0x0C,
    extOpcode: null,
    fields: [
      {name: "_charId", type: "D"},
    ]
  },
  "RequestGameStart": {
    ucName: "RequestGameStart",
    serverPacket: "RequestGameStart",
    opcode: 0x0D,
    extOpcode: null,
    fields: [{"name": "_slot", "type": "D", "size": null}, {"name": "_unk1", "type": "H", "size": null}, {"name": "_unk2", "type": "D", "size": null}, {"name": "_unk3", "type": "D", "size": null}, {"name": "_unk4", "type": "D", "size": null}]
  },
  "RequestNewCharacter": {
    ucName: "RequestNewCharacter",
    serverPacket: "RequestNewCharacter",
    opcode: 0x0E,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestTradeRequest": {
    ucName: "RequestTradeRequest",
    serverPacket: "RequestTradeRequest",
    opcode: 0x15,
    extOpcode: null,
    fields: [
      {name: "_targetObjectId", type: "D"},
    ]
  },
  "RequestAnswerJoinPledge": {
    ucName: "RequestAnswerJoinPledge",
    serverPacket: "RequestAnswerJoinPledge",
    opcode: 0x25,
    extOpcode: null,
    fields: [
      {name: "_response", type: "D"},
    ]
  },
  "RequestWithdrawPledge": {
    ucName: "RequestWithdrawPledge",
    serverPacket: "RequestWithdrawPledge",
    opcode: 0x26,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestOustPartyMember": {
    ucName: "RequestOustPartyMember",
    serverPacket: "RequestOustPartyMember",
    opcode: 0x2C,
    extOpcode: null,
    fields: [
      {name: "_target", type: "S"},
    ]
  },
  "RequestAnswerJoinParty": {
    ucName: "RequestAnswerJoinParty",
    serverPacket: "RequestAnswerJoinParty",
    opcode: 0x2A,
    extOpcode: null,
    fields: [
      {name: "_response", type: "D"},
    ]
  },
  "RequestWithdrawParty": {
    ucName: "RequestWithdrawParty",
    serverPacket: "RequestWithdrawParty",
    opcode: 0x2B,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestMagicSkillUse": {
    ucName: "RequestMagicSkillUse",
    serverPacket: "RequestMagicSkillUse",
    opcode: 0x2F,
    extOpcode: null,
    fields: [
      {name: "_skillId", type: "D"},
      {name: "_ctrlPressed", type: "D"},
      {name: "_shiftPressed", type: "C"},
    ]
  },
  "RequestAppearing": {
    ucName: "RequestAppearing",
    serverPacket: "RequestAppearing",
    opcode: 0x30,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestShortCutReg": {
    ucName: "RequestShortCutReg",
    serverPacket: "RequestShortCutReg",
    opcode: 0x33,
    extOpcode: null,
    fields: [
      {name: "_type", type: "D"},
      {name: "_slot", type: "D"},
      {name: "_id", type: "D"},
      {name: "_characterType", type: "D"},
    ]
  },
  "RequestShortCutDel": {
    ucName: "RequestShortCutDel",
    serverPacket: "RequestShortCutDel",
    opcode: 0x35,
    extOpcode: null,
    fields: [
      {name: "_slot", type: "D"},
    ]
  },
  "RequestTargetCancel": {
    ucName: "RequestTargetCancel",
    serverPacket: "RequestTargetCancel",
    opcode: 0x37,
    extOpcode: null,
    fields: [
      {name: "_unselect", type: "H"},
    ]
  },
  "RequestSay2": {
    ucName: "RequestSay2",
    serverPacket: "RequestSay2",
    opcode: 0x38,
    extOpcode: null,
    fields: [
      {name: "_text", type: "S"},
      {name: "_type", type: "D"},
      {name: "_target", type: "S"},
    ]
  },
  "RequestPledgeMemberList": {
    ucName: "RequestPledgeMemberList",
    serverPacket: "RequestPledgeMemberList",
    opcode: 0x3C,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestSkillList": {
    ucName: "RequestSkillList",
    serverPacket: "RequestSkillList",
    opcode: 0x3F,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestGetOnVehicle": {
    ucName: "RequestGetOnVehicle",
    serverPacket: "RequestGetOnVehicle",
    opcode: 0x42,
    extOpcode: null,
    fields: [
      {name: "_boatId", type: "D"},
      {name: "_x", type: "D"},
      {name: "_y", type: "D"},
      {name: "_z", type: "D"},
    ]
  },
  "RequestGetOffVehicle": {
    ucName: "RequestGetOffVehicle",
    serverPacket: "RequestGetOffVehicle",
    opcode: 0x43,
    extOpcode: null,
    fields: [
      {name: "_boatId", type: "D"},
      {name: "_x", type: "D"},
      {name: "_y", type: "D"},
      {name: "_z", type: "D"},
    ]
  },
  "RequestRestart": {
    ucName: "RequestRestart",
    serverPacket: "RequestRestart",
    opcode: 0x46,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestValidatePosition": {
    ucName: "RequestValidatePosition",
    serverPacket: "RequestValidatePosition",
    opcode: 0x48,
    extOpcode: null,
    fields: [{"name": "_x", "type": "D", "size": null}, {"name": "_y", "type": "D", "size": null}, {"name": "_z", "type": "D", "size": null}, {"name": "_heading", "type": "D", "size": null}, {"name": "_data", "type": "D", "size": null}]
  },
  "RequestStartRotating": {
    ucName: "RequestStartRotating",
    serverPacket: "RequestStartRotating",
    opcode: 0x4A,
    extOpcode: null,
    fields: [{"name": "_degree", "type": "D", "size": null}, {"name": "_side", "type": "D", "size": null}]
  },
  "RequestFinishRotating": {
    ucName: "RequestFinishRotating",
    serverPacket: "RequestFinishRotating",
    opcode: 0x4B,
    extOpcode: null,
    fields: [{"name": "_degree", "type": "D", "size": null}, {"name": "_unknown", "type": "D", "size": null}]
  },
  "RequestStartPledgeWar": {
    ucName: "RequestStartPledgeWar",
    serverPacket: "RequestStartPledgeWar",
    opcode: 0x4D,
    extOpcode: null,
    fields: [{"name": "_pledgeName", "type": "S", "size": null}]
  },
  "RequestReplyStartPledgeWar": {
    ucName: "RequestReplyStartPledgeWar",
    serverPacket: "RequestReplyStartPledgeWar",
    opcode: 0x4E,
    extOpcode: null,
    fields: [
      {name: "_response", type: "D"},
    ]
  },
  "RequestStopPledgeWar": {
    ucName: "RequestStopPledgeWar",
    serverPacket: "RequestStopPledgeWar",
    opcode: 0x4F,
    extOpcode: null,
    fields: [{"name": "_pledgeName", "type": "S", "size": null}]
  },
  "RequestReplyStopPledgeWar": {
    ucName: "RequestReplyStopPledgeWar",
    serverPacket: "RequestReplyStopPledgeWar",
    opcode: 0x50,
    extOpcode: null,
    fields: [
      {name: "_response", type: "D"},
    ]
  },
  "RequestReplySurrenderPledgeWar": {
    ucName: "RequestReplySurrenderPledgeWar",
    serverPacket: "RequestReplySurrenderPledgeWar",
    opcode: 0x52,
    extOpcode: null,
    fields: [
      {name: "_response", type: "D"},
    ]
  },
  "RequestSetPledgeCrest": {
    ucName: "RequestSetPledgeCrest",
    serverPacket: "RequestSetPledgeCrest",
    opcode: 0x53,
    extOpcode: null,
    fields: [{"name": "_length", "type": "D", "size": null}, {"name": "_data", "type": "B", "size": null}]
  },
  "RequestGiveNickName": {
    ucName: "RequestGiveNickName",
    serverPacket: "RequestGiveNickName",
    opcode: 0x55,
    extOpcode: null,
    fields: [{"name": "_name", "type": "S", "size": null}, {"name": "_title", "type": "S", "size": null}]
  },
  "RequestShowBoard": {
    ucName: "RequestShowBoard",
    serverPacket: "RequestShowBoard",
    opcode: 0x57,
    extOpcode: null,
    fields: [{"name": "_unknown", "type": "D", "size": null}]
  },
  "RequestSendBypassBuildCmd": {
    ucName: "RequestSendBypassBuildCmd",
    serverPacket: "RequestSendBypassBuildCmd",
    opcode: 0x5B,
    extOpcode: null,
    fields: [
      {name: "_command", type: "S"},
    ]
  },
  "RequestMoveToLocationInVehicle": {
    ucName: "RequestMoveToLocationInVehicle",
    serverPacket: "RequestMoveToLocationInVehicle",
    opcode: 0x5C,
    extOpcode: null,
    fields: [
      {name: "_boatId", type: "D"},
      {name: "_x", type: "D"},
      {name: "_y", type: "D"},
      {name: "_z", type: "D"},
      {name: "_ox", type: "D"},
      {name: "_oy", type: "D"},
      {name: "_oz", type: "D"},
    ]
  },
  "RequestCannotMoveAnymoreInVehicle": {
    ucName: "RequestCannotMoveAnymoreInVehicle",
    serverPacket: "RequestCannotMoveAnymoreInVehicle",
    opcode: 0x5D,
    extOpcode: null,
    fields: [
      {name: "_boatId", type: "D"},
      {name: "_x", type: "D"},
      {name: "_y", type: "D"},
      {name: "_z", type: "D"},
      {name: "_heading", type: "D"},
    ]
  },
  "RequestFriendInvite": {
    ucName: "RequestFriendInvite",
    serverPacket: "RequestFriendInvite",
    opcode: 0x5E,
    extOpcode: null,
    fields: [
      {name: "_name", type: "S"},
    ]
  },
  "RequestAnswerFriendInvite": {
    ucName: "RequestAnswerFriendInvite",
    serverPacket: "RequestAnswerFriendInvite",
    opcode: 0x5F,
    extOpcode: null,
    fields: [
      {name: "_response", type: "D"},
    ]
  },
  "RequestFriendList": {
    ucName: "RequestFriendList",
    serverPacket: "RequestFriendList",
    opcode: 0x60,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestFriendDel": {
    ucName: "RequestFriendDel",
    serverPacket: "RequestFriendDel",
    opcode: 0x61,
    extOpcode: null,
    fields: [
      {name: "_name", type: "S"},
    ]
  },
  "RequestCharacterRestore": {
    ucName: "RequestCharacterRestore",
    serverPacket: "RequestCharacterRestore",
    opcode: 0x62,
    extOpcode: null,
    fields: [
      {name: "_charId", type: "D"},
    ]
  },
  "RequestPledgeInfo": {
    ucName: "RequestPledgeInfo",
    serverPacket: "RequestPledgeInfo",
    opcode: 0x66,
    extOpcode: null,
    fields: [{"name": "_clanId", "type": "D", "size": null}]
  },
  "RequestSurrenderPersonally": {
    ucName: "RequestSurrenderPersonally",
    serverPacket: "RequestSurrenderPersonally",
    opcode: 0x69,
    extOpcode: null,
    fields: [{"name": "_pledgeName", "type": "S", "size": null}]
  },
  "RequestRestartPoint": {
    ucName: "RequestRestartPoint",
    serverPacket: "RequestRestartPoint",
    opcode: 0x6D,
    extOpcode: null,
    fields: [
      {name: "_requestType", type: "D"},
    ]
  },
  "RequestGMCommand": {
    ucName: "RequestGMCommand",
    serverPacket: "RequestGMCommand",
    opcode: 0x6E,
    extOpcode: null,
    fields: [
      {name: "_targetName", type: "S"},
      {name: "_command", type: "D"},
    ]
  },
  "RequestListPartyWaiting": {
    ucName: "RequestListPartyWaiting",
    serverPacket: "RequestListPartyWaiting",
    opcode: 0x6F,
    extOpcode: null,
    fields: [{"name": "_auto", "type": "D", "size": null}, {"name": "_bbs", "type": "D", "size": null}, {"name": "_lvl", "type": "D", "size": null}]
  },
  "RequestManagePartyRoom": {
    ucName: "RequestManagePartyRoom",
    serverPacket: "RequestManagePartyRoom",
    opcode: 0x70,
    extOpcode: null,
    fields: [{"name": "_roomId", "type": "D", "size": null}, {"name": "_maxMembers", "type": "D", "size": null}, {"name": "_minLvl", "type": "D", "size": null}, {"name": "_maxLvl", "type": "D", "size": null}, {"name": "_lootType", "type": "D", "size": null}, {"name": "_roomTitle", "type": "S", "size": null}]
  },
  "RequestJoinPartyRoom": {
    ucName: "RequestJoinPartyRoom",
    serverPacket: "RequestJoinPartyRoom",
    opcode: 0x71,
    extOpcode: null,
    fields: [{"name": "_roomId", "type": "D", "size": null}, {"name": "_bbs", "type": "D", "size": null}, {"name": "_levelMode", "type": "D", "size": null}]
  },
  "RequestCrystallizeItem": {
    ucName: "RequestCrystallizeItem",
    serverPacket: "RequestCrystallizeItem",
    opcode: 0x72,
    extOpcode: null,
    fields: [
      {name: "_objectId", type: "D"},
      {name: "_count", type: "D"},
    ]
  },
  "RequestPrivateStoreManageSell": {
    ucName: "RequestPrivateStoreManageSell",
    serverPacket: "RequestPrivateStoreManageSell",
    opcode: 0x73,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestSetPrivateStoreListSell": {
    ucName: "RequestSetPrivateStoreListSell",
    serverPacket: "RequestSetPrivateStoreListSell",
    opcode: 0x74,
    extOpcode: null,
    fields: [{"name": "_packageSale", "type": "D", "size": null}, {"name": "_count", "type": "D", "size": null}, {"name": "_objectId", "type": "D", "size": null}, {"name": "_cnt", "type": "D", "size": null}, {"name": "_price", "type": "D", "size": null}]
  },
  "RequestPrivateStoreQuitSell": {
    ucName: "RequestPrivateStoreQuitSell",
    serverPacket: "RequestPrivateStoreQuitSell",
    opcode: 0x76,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestPrivateStoreBuy": {
    ucName: "RequestPrivateStoreBuy",
    serverPacket: "RequestPrivateStoreBuy",
    opcode: 0x79,
    extOpcode: null,
    fields: [{"name": "_storeId", "type": "D", "size": null}, {"name": "_count", "type": "D", "size": null}, {"name": "_objectId", "type": "D", "size": null}, {"name": "_cnt", "type": "D", "size": null}, {"name": "_price", "type": "D", "size": null}]
  },
  "RequestTutorialLinkHtml": {
    ucName: "RequestTutorialLinkHtml",
    serverPacket: "RequestTutorialLinkHtml",
    opcode: 0x7B,
    extOpcode: null,
    fields: [
      {name: "_command", type: "S"},
    ]
  },
  "RequestTutorialPassCmdToServer": {
    ucName: "RequestTutorialPassCmdToServer",
    serverPacket: "RequestTutorialPassCmdToServer",
    opcode: 0x7C,
    extOpcode: null,
    fields: [
      {name: "_command", type: "S"},
    ]
  },
  "RequestTutorialQuestionMark": {
    ucName: "RequestTutorialQuestionMark",
    serverPacket: "RequestTutorialQuestionMark",
    opcode: 0x7D,
    extOpcode: null,
    fields: [
      {name: "_markId", type: "D"},
    ]
  },
  "RequestTutorialClientEvent": {
    ucName: "RequestTutorialClientEvent",
    serverPacket: "RequestTutorialClientEvent",
    opcode: 0x7E,
    extOpcode: null,
    fields: [
      {name: "_eventId", type: "D"},
    ]
  },
  "RequestPetition": {
    ucName: "RequestPetition",
    serverPacket: "RequestPetition",
    opcode: 0x7F,
    extOpcode: null,
    fields: [
      {name: "_content", type: "S"},
      {name: "_type", type: "D"},
    ]
  },
  "RequestPetitionCancel": {
    ucName: "RequestPetitionCancel",
    serverPacket: "RequestPetitionCancel",
    opcode: 0x80,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestGmList": {
    ucName: "RequestGmList",
    serverPacket: "RequestGmList",
    opcode: 0x81,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestJoinAlly": {
    ucName: "RequestJoinAlly",
    serverPacket: "RequestJoinAlly",
    opcode: 0x82,
    extOpcode: null,
    fields: [{"name": "_targetId", "type": "D", "size": null}]
  },
  "RequestAnswerJoinAlly": {
    ucName: "RequestAnswerJoinAlly",
    serverPacket: "RequestAnswerJoinAlly",
    opcode: 0x83,
    extOpcode: null,
    fields: [
      {name: "_response", type: "D"},
    ]
  },
  "RequestAllyLeave": {
    ucName: "RequestAllyLeave",
    serverPacket: "RequestAllyLeave",
    opcode: 0x84,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestAllyDismiss": {
    ucName: "RequestAllyDismiss",
    serverPacket: "RequestAllyDismiss",
    opcode: 0x85,
    extOpcode: null,
    fields: [{"name": "_pledgeName", "type": "S", "size": null}]
  },
  "RequestDismissAlly": {
    ucName: "RequestDismissAlly",
    serverPacket: "RequestDismissAlly",
    opcode: 0x86,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestSetAllyCrest": {
    ucName: "RequestSetAllyCrest",
    serverPacket: "RequestSetAllyCrest",
    opcode: 0x87,
    extOpcode: null,
    fields: [{"name": "_length", "type": "D", "size": null}, {"name": "_data", "type": "B", "size": null}]
  },
  "RequestAllyCrest": {
    ucName: "RequestAllyCrest",
    serverPacket: "RequestAllyCrest",
    opcode: 0x88,
    extOpcode: null,
    fields: [
      {name: "_crestId", type: "D"},
    ]
  },
  "RequestChangePetName": {
    ucName: "RequestChangePetName",
    serverPacket: "RequestChangePetName",
    opcode: 0x89,
    extOpcode: null,
    fields: [
      {name: "_name", type: "S"},
    ]
  },
  "RequestPetUseItem": {
    ucName: "RequestPetUseItem",
    serverPacket: "RequestPetUseItem",
    opcode: 0x8A,
    extOpcode: null,
    fields: [
      {name: "_objectId", type: "D"},
    ]
  },
  "RequestGiveItemToPet": {
    ucName: "RequestGiveItemToPet",
    serverPacket: "RequestGiveItemToPet",
    opcode: 0x8B,
    extOpcode: null,
    fields: [
      {name: "_objectId", type: "D"},
      {name: "_amount", type: "D"},
    ]
  },
  "RequestGetItemFromPet": {
    ucName: "RequestGetItemFromPet",
    serverPacket: "RequestGetItemFromPet",
    opcode: 0x8C,
    extOpcode: null,
    fields: [
      {name: "_objectId", type: "D"},
      {name: "_amount", type: "D"},
      {name: "_unknown", type: "D"},
    ]
  },
  "RequestAllyInfo": {
    ucName: "RequestAllyInfo",
    serverPacket: "RequestAllyInfo",
    opcode: 0x8E,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestPetGetItem": {
    ucName: "RequestPetGetItem",
    serverPacket: "RequestPetGetItem",
    opcode: 0x8F,
    extOpcode: null,
    fields: [{"name": "_objectId", "type": "D", "size": null}]
  },
  "RequestPrivateStoreManageBuy": {
    ucName: "RequestPrivateStoreManageBuy",
    serverPacket: "RequestPrivateStoreManageBuy",
    opcode: 0x90,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestSetPrivateStoreListBuy": {
    ucName: "RequestSetPrivateStoreListBuy",
    serverPacket: "RequestSetPrivateStoreListBuy",
    opcode: 0x91,
    extOpcode: null,
    fields: [{"name": "_count", "type": "D", "size": null}, {"name": "_itemId", "type": "D", "size": null}, {"name": "_enchant", "type": "H", "size": null}, {"name": "_unk", "type": "H", "size": null}, {"name": "_cnt", "type": "D", "size": null}, {"name": "_price", "type": "D", "size": null}]
  },
  "RequestPrivateStoreQuitBuy": {
    ucName: "RequestPrivateStoreQuitBuy",
    serverPacket: "RequestPrivateStoreQuitBuy",
    opcode: 0x93,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestSetPrivateStoreMsgBuy": {
    ucName: "RequestSetPrivateStoreMsgBuy",
    serverPacket: "RequestSetPrivateStoreMsgBuy",
    opcode: 0x94,
    extOpcode: null,
    fields: [
      {name: "_title", type: "S"},
    ]
  },
  "RequestPrivateStoreSell": {
    ucName: "RequestPrivateStoreSell",
    serverPacket: "RequestPrivateStoreSell",
    opcode: 0x96,
    extOpcode: null,
    fields: [{"name": "_storeId", "type": "D", "size": null}, {"name": "_count", "type": "D", "size": null}, {"name": "_objectId", "type": "D", "size": null}, {"name": "_itemId", "type": "D", "size": null}, {"name": "_enchant", "type": "H", "size": null}, {"name": "_unk", "type": "H", "size": null}, {"name": "_cnt", "type": "D", "size": null}, {"name": "_price", "type": "D", "size": null}]
  },
  "RequestSendTimeCheck": {
    ucName: "RequestSendTimeCheck",
    serverPacket: "RequestSendTimeCheck",
    opcode: 0x97,
    extOpcode: null,
    fields: [{"name": "_requestId", "type": "D", "size": null}, {"name": "_responseId", "type": "D", "size": null}]
  },
  "RequestPackageSendableItemList": {
    ucName: "RequestPackageSendableItemList",
    serverPacket: "RequestPackageSendableItemList",
    opcode: 0x9E,
    extOpcode: null,
    fields: [
      {name: "_objectID", type: "D"},
    ]
  },
  "RequestPackageSend": {
    ucName: "RequestPackageSend",
    serverPacket: "RequestPackageSend",
    opcode: 0x9F,
    extOpcode: null,
    fields: [
      {name: "_objectID", type: "D"},
      {name: "count", type: "D"},
      {name: "id", type: "D"},
      {name: "cnt", type: "D"},
    ]
  },
  "RequestBlock": {
    ucName: "RequestBlock",
    serverPacket: "RequestBlock",
    opcode: 0xA0,
    extOpcode: null,
    fields: [{"name": "_type", "type": "D", "size": null}, {"name": "_targetName", "type": "S", "size": null}]
  },
  "RequestSiegeAttackerList": {
    ucName: "RequestSiegeAttackerList",
    serverPacket: "RequestSiegeAttackerList",
    opcode: 0xA2,
    extOpcode: null,
    fields: [
      {name: "_castleId", type: "D"},
    ]
  },
  "RequestSiegeDefenderList": {
    ucName: "RequestSiegeDefenderList",
    serverPacket: "RequestSiegeDefenderList",
    opcode: 0xA3,
    extOpcode: null,
    fields: [
      {name: "_castleId", type: "D"},
    ]
  },
  "RequestJoinSiege": {
    ucName: "RequestJoinSiege",
    serverPacket: "RequestJoinSiege",
    opcode: 0xA4,
    extOpcode: null,
    fields: [
      {name: "_castleId", type: "D"},
      {name: "_isAttacker", type: "D"},
      {name: "_isJoining", type: "D"},
    ]
  },
  "RequestConfirmSiegeWaitingList": {
    ucName: "RequestConfirmSiegeWaitingList",
    serverPacket: "RequestConfirmSiegeWaitingList",
    opcode: 0xA5,
    extOpcode: null,
    fields: [
      {name: "_castleId", type: "D"},
      {name: "_clanId", type: "D"},
      {name: "_approved", type: "D"},
    ]
  },
  "RequestMultiSellChoose": {
    ucName: "RequestMultiSellChoose",
    serverPacket: "RequestMultiSellChoose",
    opcode: 0xA7,
    extOpcode: null,
    fields: [
      {name: "_listId", type: "D"},
      {name: "_entryId", type: "D"},
      {name: "_amount", type: "D"},
    ]
  },
  "RequestUserCommand": {
    ucName: "RequestUserCommand",
    serverPacket: "RequestUserCommand",
    opcode: 0xAA,
    extOpcode: null,
    fields: [
      {name: "_commandId", type: "D"},
    ]
  },
  "RequestSnoopQuit": {
    ucName: "RequestSnoopQuit",
    serverPacket: "RequestSnoopQuit",
    opcode: 0xAB,
    extOpcode: null,
    fields: [{"name": "_snoopId", "type": "D", "size": null}]
  },
  "RequestRecipeBookOpen": {
    ucName: "RequestRecipeBookOpen",
    serverPacket: "RequestRecipeBookOpen",
    opcode: 0xAC,
    extOpcode: null,
    fields: [
      {name: "_isDwarven", type: "D"},
    ]
  },
  "RequestRecipeBookDestroy": {
    ucName: "RequestRecipeBookDestroy",
    serverPacket: "RequestRecipeBookDestroy",
    opcode: 0xAD,
    extOpcode: null,
    fields: [
      {name: "_recipeId", type: "D"},
    ]
  },
  "RequestBuyProcure": {
    ucName: "RequestBuyProcure",
    serverPacket: "RequestBuyProcure",
    opcode: 0xC3,
    extOpcode: null,
    fields: [{"name": "_manorId", "type": "D", "size": null}, {"name": "count", "type": "D", "size": null}, {"name": "_unk", "type": "D", "size": null}, {"name": "itemId", "type": "D", "size": null}, {"name": "cnt", "type": "D", "size": null}]
  },
  "RequestBuySeed": {
    ucName: "RequestBuySeed",
    serverPacket: "RequestBuySeed",
    opcode: 0xC4,
    extOpcode: null,
    fields: [
      {name: "_manorId", type: "D"},
      {name: "count", type: "D"},
      {name: "itemId", type: "D"},
      {name: "cnt", type: "D"},
    ]
  },
  "RequestDlgAnswer": {
    ucName: "RequestDlgAnswer",
    serverPacket: "RequestDlgAnswer",
    opcode: 0xC5,
    extOpcode: null,
    fields: [{"name": "_messageId", "type": "D", "size": null}, {"name": "_answer", "type": "D", "size": null}, {"name": "_requesterId", "type": "D", "size": null}]
  },
  "RequestPreviewItem": {
    ucName: "RequestPreviewItem",
    serverPacket: "RequestPreviewItem",
    opcode: 0xC6,
    extOpcode: null,
    fields: [
      {name: "_unk", type: "D"},
      {name: "_listId", type: "D"},
      {name: "_count", type: "D"},
      {name: "arg3", type: "D"},
    ]
  },
  "RequestSSQStatus": {
    ucName: "RequestSSQStatus",
    serverPacket: "RequestSSQStatus",
    opcode: 0xC7,
    extOpcode: null,
    fields: [
      {name: "_page", type: "C"},
    ]
  },
  "RequestPetitionVote": {
    ucName: "RequestPetitionVote",
    serverPacket: "RequestPetitionVote",
    opcode: 0xC8,
    extOpcode: null,
    fields: [{"name": "_unk", "type": "D", "size": null}, {"name": "_rate", "type": "D", "size": null}, {"name": "_feedback", "type": "S", "size": null}]
  },
  "RequestGameGuardReply": {
    ucName: "RequestGameGuardReply",
    serverPacket: "RequestGameGuardReply",
    opcode: 0xCA,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestSendL2FriendSay": {
    ucName: "RequestSendL2FriendSay",
    serverPacket: "RequestSendL2FriendSay",
    opcode: 0xCC,
    extOpcode: null,
    fields: [{"name": "_message", "type": "S", "size": null}, {"name": "_recipient", "type": "S", "size": null}]
  },
  "RequestShowMiniMap": {
    ucName: "RequestShowMiniMap",
    serverPacket: "RequestShowMiniMap",
    opcode: 0xCD,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestRecordInfo": {
    ucName: "RequestRecordInfo",
    serverPacket: "RequestRecordInfo",
    opcode: 0xCF,
    extOpcode: null,
    fields: [
    ]
  },
  "RequestOustFromPartyRoom": {
    ucName: "RequestOustFromPartyRoom",
    serverPacket: "RequestOustFromPartyRoom",
    opcode: 0xD0,
    extOpcode: 0x01,
    fields: [
      {name: "_charid", type: "D"},
    ]
  },
  "RequestDismissPartyRoom": {
    ucName: "RequestDismissPartyRoom",
    serverPacket: "RequestDismissPartyRoom",
    opcode: 0xD0,
    extOpcode: 0x02,
    fields: [
      {name: "_roomid", type: "D"},
      {name: "_data2", type: "D"},
    ]
  },
  "RequestAutoSoulShot": {
    ucName: "RequestAutoSoulShot",
    serverPacket: "RequestAutoSoulShot",
    opcode: 0xD0,
    extOpcode: 0x05,
    fields: [
      {name: "_itemId", type: "D"},
      {name: "_type", type: "D"},
    ]
  },
  "RequestExEnchantSkillInfo": {
    ucName: "RequestExEnchantSkillInfo",
    serverPacket: "RequestExEnchantSkillInfo",
    opcode: 0xD0,
    extOpcode: 0x06,
    fields: [
      {name: "_skillId", type: "D"},
      {name: "_skillLevel", type: "D"},
    ]
  },
  "RequestExEnchantSkill": {
    ucName: "RequestExEnchantSkill",
    serverPacket: "RequestExEnchantSkill",
    opcode: 0xD0,
    extOpcode: 0x07,
    fields: [
      {name: "_skillId", type: "D"},
      {name: "_skillLevel", type: "D"},
    ]
  },
  "RequestManorList": {
    ucName: "RequestManorList",
    serverPacket: "RequestManorList",
    opcode: 0xD0,
    extOpcode: 0x08,
    fields: [
    ]
  },
  "RequestProcureCropList": {
    ucName: "RequestProcureCropList",
    serverPacket: "RequestProcureCropList",
    opcode: 0xD0,
    extOpcode: 0x09,
    fields: [{"name": "count", "type": "D", "size": null}, {"name": "objId", "type": "D", "size": null}, {"name": "itemId", "type": "D", "size": null}, {"name": "manorId", "type": "D", "size": null}, {"name": "cnt", "type": "D", "size": null}]
  },
  "RequestSetSeed": {
    ucName: "RequestSetSeed",
    serverPacket: "RequestSetSeed",
    opcode: 0xD0,
    extOpcode: 0x0A,
    fields: [
      {name: "_manorId", type: "D"},
      {name: "count", type: "D"},
      {name: "itemId", type: "D"},
      {name: "sales", type: "D"},
      {name: "price", type: "D"},
    ]
  },
  "RequestSetCrop": {
    ucName: "RequestSetCrop",
    serverPacket: "RequestSetCrop",
    opcode: 0xD0,
    extOpcode: 0x0B,
    fields: [
      {name: "_manorId", type: "D"},
      {name: "count", type: "D"},
      {name: "itemId", type: "D"},
      {name: "sales", type: "D"},
      {name: "price", type: "D"},
      {name: "_type", type: "C"},
    ]
  },
  "RequestWriteHeroWords": {
    ucName: "RequestWriteHeroWords",
    serverPacket: "RequestWriteHeroWords",
    opcode: 0xD0,
    extOpcode: 0x0C,
    fields: [
      {name: "_heroWords", type: "S"},
    ]
  },
  "RequestExAcceptJoinMPCC": {
    ucName: "RequestExAcceptJoinMPCC",
    serverPacket: "RequestExAcceptJoinMPCC",
    opcode: 0xD0,
    extOpcode: 0x0E,
    fields: [{"name": "_response", "type": "D", "size": null}]
  },
  "RequestExOustFromMPCC": {
    ucName: "RequestExOustFromMPCC",
    serverPacket: "RequestExOustFromMPCC",
    opcode: 0xD0,
    extOpcode: 0x0F,
    fields: [
      {name: "_name", type: "S"},
    ]
  },
  "RequestExPledgeCrestLarge": {
    ucName: "RequestExPledgeCrestLarge",
    serverPacket: "RequestExPledgeCrestLarge",
    opcode: 0xD0,
    extOpcode: 0x10,
    fields: [
      {name: "_crestId", type: "D"},
    ]
  },
  "RequestExSetPledgeCrestLarge": {
    ucName: "RequestExSetPledgeCrestLarge",
    serverPacket: "RequestExSetPledgeCrestLarge",
    opcode: 0xD0,
    extOpcode: 0x11,
    fields: [{"name": "_length", "type": "D", "size": null}, {"name": "_data", "type": "B", "size": null}]
  },
  "RequestOlympiadObserverEnd": {
    ucName: "RequestOlympiadObserverEnd",
    serverPacket: "RequestOlympiadObserverEnd",
    opcode: 0xD0,
    extOpcode: 0x12,
    fields: [
    ]
  },
  "RequestOlympiadMatchList": {
    ucName: "RequestOlympiadMatchList",
    serverPacket: "RequestOlympiadMatchList",
    opcode: 0xD0,
    extOpcode: 0x13,
    fields: [
    ]
  },
  "RequestAskJoinPartyRoom": {
    ucName: "RequestAskJoinPartyRoom",
    serverPacket: "RequestAskJoinPartyRoom",
    opcode: 0xD0,
    extOpcode: 0x14,
    fields: [
      {name: "_name", type: "S"},
    ]
  },
  "RequestAnswerJoinPartyRoom": {
    ucName: "RequestAnswerJoinPartyRoom",
    serverPacket: "RequestAnswerJoinPartyRoom",
    opcode: 0xD0,
    extOpcode: 0x15,
    fields: [{"name": "_answer", "type": "D", "size": null}]
  },
  "RequestListPartyMatchingWaitingRoom": {
    ucName: "RequestListPartyMatchingWaitingRoom",
    serverPacket: "RequestListPartyMatchingWaitingRoom",
    opcode: 0xD0,
    extOpcode: 0x16,
    fields: [
      {name: "_page", type: "D"},
      {name: "_minlvl", type: "D"},
      {name: "_maxlvl", type: "D"},
      {name: "_mode", type: "D"},
    ]
  },
  "RequestExitPartyMatchingWaitingRoom": {
    ucName: "RequestExitPartyMatchingWaitingRoom",
    serverPacket: "RequestExitPartyMatchingWaitingRoom",
    opcode: 0xD0,
    extOpcode: 0x17,
    fields: [
    ]
  },
  "RequestGetBossRecord": {
    ucName: "RequestGetBossRecord",
    serverPacket: "RequestGetBossRecord",
    opcode: 0xD0,
    extOpcode: 0x18,
    fields: [
      {name: "_bossId", type: "D"},
    ]
  },
  "RequestPledgeSetAcademyMaster": {
    ucName: "RequestPledgeSetAcademyMaster",
    serverPacket: "RequestPledgeSetAcademyMaster",
    opcode: 0xD0,
    extOpcode: 0x19,
    fields: [
      {name: "_set", type: "D"},
      {name: "_currPlayerName", type: "S"},
      {name: "_targetPlayerName", type: "S"},
    ]
  },
  "RequestPledgePowerGradeList": {
    ucName: "RequestPledgePowerGradeList",
    serverPacket: "RequestPledgePowerGradeList",
    opcode: 0xD0,
    extOpcode: 0x1A,
    fields: [
    ]
  },
  "RequestPledgeMemberPowerInfo": {
    ucName: "RequestPledgeMemberPowerInfo",
    serverPacket: "RequestPledgeMemberPowerInfo",
    opcode: 0xD0,
    extOpcode: 0x1B,
    fields: [
      {name: "_pledgeType", type: "D"},
      {name: "_player", type: "S"},
    ]
  },
  "RequestPledgeSetMemberPowerGrade": {
    ucName: "RequestPledgeSetMemberPowerGrade",
    serverPacket: "RequestPledgeSetMemberPowerGrade",
    opcode: 0xD0,
    extOpcode: 0x1C,
    fields: [
      {name: "_member", type: "S"},
      {name: "_powerGrade", type: "D"},
    ]
  },
  "RequestPledgeMemberInfo": {
    ucName: "RequestPledgeMemberInfo",
    serverPacket: "RequestPledgeMemberInfo",
    opcode: 0xD0,
    extOpcode: 0x1D,
    fields: [
      {name: "_pledgeType", type: "D"},
      {name: "_player", type: "S"},
    ]
  },
  "RequestPledgeWarList": {
    ucName: "RequestPledgeWarList",
    serverPacket: "RequestPledgeWarList",
    opcode: 0xD0,
    extOpcode: 0x1E,
    fields: [
      {name: "_page", type: "D"},
      {name: "_tab", type: "D"},
    ]
  },
  "RequestExFishRanking": {
    ucName: "RequestExFishRanking",
    serverPacket: "RequestExFishRanking",
    opcode: 0xD0,
    extOpcode: 0x1F,
    fields: [
    ]
  },
  "RequestPCCafeCouponUse": {
    ucName: "RequestPCCafeCouponUse",
    serverPacket: "RequestPCCafeCouponUse",
    opcode: 0xD0,
    extOpcode: 0x20,
    fields: [
      {name: "_str", type: "S"},
    ]
  },
  "RequestCursedWeaponList": {
    ucName: "RequestCursedWeaponList",
    serverPacket: "RequestCursedWeaponList",
    opcode: 0xD0,
    extOpcode: 0x22,
    fields: [
    ]
  },
  "RequestCursedWeaponLocation": {
    ucName: "RequestCursedWeaponLocation",
    serverPacket: "RequestCursedWeaponLocation",
    opcode: 0xD0,
    extOpcode: 0x23,
    fields: [
    ]
  },
  "RequestPledgeReorganizeMember": {
    ucName: "RequestPledgeReorganizeMember",
    serverPacket: "RequestPledgeReorganizeMember",
    opcode: 0xD0,
    extOpcode: 0x24,
    fields: [
      {name: "_isMemberSelected", type: "D"},
      {name: "_memberName", type: "S"},
      {name: "_newPledgeType", type: "D"},
      {name: "_selectedMember", type: "S"},
    ]
  },
  "RequestExMPCCShowPartyMembersInfo": {
    ucName: "RequestExMPCCShowPartyMembersInfo",
    serverPacket: "RequestExMPCCShowPartyMembersInfo",
    opcode: 0xD0,
    extOpcode: 0x26,
    fields: [
      {name: "_partyLeaderId", type: "D"},
    ]
  },
  "RequestDuelAnswerStart": {
    ucName: "RequestDuelAnswerStart",
    serverPacket: "RequestDuelAnswerStart",
    opcode: 0xD0,
    extOpcode: 0x28,
    fields: [
      {name: "_partyDuel", type: "D"},
      {name: "_unk1", type: "D"},
      {name: "_response", type: "D"},
    ]
  },
  "RequestConfirmTargetItem": {
    ucName: "RequestConfirmTargetItem",
    serverPacket: "RequestConfirmTargetItem",
    opcode: 0xD0,
    extOpcode: 0x29,
    fields: [
      {name: "_targetObjectId", type: "D"},
    ]
  },
  "RequestConfirmRefinerItem": {
    ucName: "RequestConfirmRefinerItem",
    serverPacket: "RequestConfirmRefinerItem",
    opcode: 0xD0,
    extOpcode: 0x2A,
    fields: [{"name": "_targetItemObjId", "type": "D", "size": null}, {"name": "_refinerItemObjId", "type": "D", "size": null}]
  },
  "RequestConfirmGemStone": {
    ucName: "RequestConfirmGemStone",
    serverPacket: "RequestConfirmGemStone",
    opcode: 0xD0,
    extOpcode: 0x2B,
    fields: [{"name": "_targetItemObjId", "type": "D", "size": null}, {"name": "_refinerItemObjId", "type": "D", "size": null}, {"name": "_gemStoneItemObjId", "type": "D", "size": null}, {"name": "_gemStoneCount", "type": "D", "size": null}]
  },
  "RequestRefine": {
    ucName: "RequestRefine",
    serverPacket: "RequestRefine",
    opcode: 0xD0,
    extOpcode: 0x2C,
    fields: [
      {name: "_targetItemObjId", type: "D"},
      {name: "_refinerItemObjId", type: "D"},
      {name: "_gemStoneItemObjId", type: "D"},
      {name: "_gemStoneCount", type: "D"},
    ]
  },
  "RequestRefineCancel": {
    ucName: "RequestRefineCancel",
    serverPacket: "RequestRefineCancel",
    opcode: 0xD0,
    extOpcode: 0x2E,
    fields: [
      {name: "_targetItemObjId", type: "D"},
    ]
  },
  "RequestExMagicSkillUseGround": {
    ucName: "RequestExMagicSkillUseGround",
    serverPacket: "RequestExMagicSkillUseGround",
    opcode: 0xD0,
    extOpcode: 0x2F,
    fields: [{"name": "_x", "type": "D", "size": null}, {"name": "_y", "type": "D", "size": null}, {"name": "_z", "type": "D", "size": null}, {"name": "_skillId", "type": "D", "size": null}, {"name": "_ctrlPressed", "type": "D", "size": null}, {"name": "_shiftPressed", "type": "C", "size": null}]
  },
  "RequestDuelSurrender": {
    ucName: "RequestDuelSurrender",
    serverPacket: "RequestDuelSurrender",
    opcode: 0xD0,
    extOpcode: 0x30,
    fields: [
    ]
  },
  "RequestPledgePower": {
    ucName: "RequestPledgePower",
    serverPacket: "RequestPledgePower",
    opcode: 0xC0,
    extOpcode: null,
    fields: [{"name": "_rank", "type": "D", "size": null}, {"name": "_action", "type": "D", "size": null}, {"name": "_privs", "type": "D", "size": null}]
  },
  "RequestMakeMacro": {
    ucName: "RequestMakeMacro",
    serverPacket: "RequestMakeMacro",
    opcode: 0xC1,
    extOpcode: null,
    fields: [
      {name: "id", type: "D"},
      {name: "name", type: "S"},
      {name: "desc", type: "S"},
      {name: "acronym", type: "S"},
      {name: "icon", type: "C"},
      {name: "count", type: "C"},
      {name: "entry", type: "C"},
      {name: "type", type: "C"},
      {name: "d1", type: "D"},
      {name: "d2", type: "C"},
      {name: "command", type: "S"},
    ]
  },
  "RequestDeleteMacro": {
    ucName: "RequestDeleteMacro",
    serverPacket: "RequestDeleteMacro",
    opcode: 0xC2,
    extOpcode: null,
    fields: [
      {name: "_id", type: "D"},
    ]
  },
  "RequestHennaItemList": {
    ucName: "RequestHennaItemList",
    serverPacket: "RequestHennaItemList",
    opcode: 0xBA,
    extOpcode: null,
    fields: [
      {name: "_unknown", type: "D"},
    ]
  },
  "RequestHennaItemInfo": {
    ucName: "RequestHennaItemInfo",
    serverPacket: "RequestHennaItemInfo",
    opcode: 0xBB,
    extOpcode: null,
    fields: [
      {name: "_symbolId", type: "D"},
    ]
  },
  "RequestHennaEquip": {
    ucName: "RequestHennaEquip",
    serverPacket: "RequestHennaEquip",
    opcode: 0xBC,
    extOpcode: null,
    fields: [
      {name: "_symbolId", type: "D"},
    ]
  },
  "RequestHennaUnequipList": {
    ucName: "RequestHennaUnequipList",
    serverPacket: "RequestHennaUnequipList",
    opcode: 0xBD,
    extOpcode: null,
    fields: [
      {name: "_unknown", type: "D"},
    ]
  },
  "RequestHennaUnequipInfo": {
    ucName: "RequestHennaUnequipInfo",
    serverPacket: "RequestHennaUnequipInfo",
    opcode: 0xBE,
    extOpcode: null,
    fields: [
      {name: "_symbolId", type: "D"},
    ]
  },
  "RequestHennaUnequip": {
    ucName: "RequestHennaUnequip",
    serverPacket: "RequestHennaUnequip",
    opcode: 0xBF,
    extOpcode: null,
    fields: [
      {name: "_symbolId", type: "D"},
    ]
  },
  "RequestExtendedCapabilities": {
    ucName: "RequestExtendedCapabilities",
    serverPacket: "RequestExtendedCapabilities",
    opcode: 0xFD,
    extOpcode: null,
    fields: [
      {name: "_subOpcode", type: "H"},
    ]
  },
  "RequestExtendedRemoveBuff": {
    ucName: "RequestExtendedRemoveBuff",
    serverPacket: "RequestExtendedRemoveBuff",
    opcode: 0xFD,
    extOpcode: null,
    fields: [
      {name: "_subOpcode", type: "H"},
      {name: "_buffId", type: "D"},
    ]
  },
  "RequestExtendedItemLinkChat": {
    ucName: "RequestExtendedItemLinkChat",
    serverPacket: "RequestExtendedItemLinkChat",
    opcode: 0xFD,
    extOpcode: null,
    fields: [
      {name: "_subOpcode", type: "H"},
      {name: "_itemId", type: "D"},
    ]
  },
  "RequestExtendedCfpHello": {
    ucName: "RequestExtendedCfpHello",
    serverPacket: "RequestExtendedCfpHello",
    opcode: 0xFD,
    extOpcode: null,
    fields: [
      {name: "_subOpcode", type: "H"},
      {name: "_data", type: "B"},
    ]
  },
  "RequestExtendedCfpFingerprint": {
    ucName: "RequestExtendedCfpFingerprint",
    serverPacket: "RequestExtendedCfpFingerprint",
    opcode: 0xFD,
    extOpcode: null,
    fields: [
      {name: "_subOpcode", type: "H"},
      {name: "_data", type: "B"},
    ]
  },
  "RequestExtendedCfpProof": {
    ucName: "RequestExtendedCfpProof",
    serverPacket: "RequestExtendedCfpProof",
    opcode: 0xFD,
    extOpcode: null,
    fields: [
      {name: "_subOpcode", type: "H"},
      {name: "_data", type: "B"},
    ]
  },
  "RequestFermaUILua": {
    ucName: "RequestFermaUILua",
    serverPacket: "RequestFermaUILua",
    opcode: 0xFE,
    extOpcode: null,
    fields: [
      {name: "_packetId", type: "H"},
      {name: "_payload", type: "B"},
    ]
  },


});

/**
 * Builds a raw Buffer for any Request* action packet.
 * @param {string} requestName Name of the request
 * @param {Object} [params={}] Key-value map of packet parameters
 * @returns {Buffer} Formatted binary packet payload ready for GameCrypt
 * @see {@link listRequests} for all available request names (now includes all server-expected C2S opcodes)
 */
function buildPacket(requestName, params = {}) {
  const spec = REQUEST_CATALOG[requestName];
  if (!spec) {
    throw new Error(`Unknown Request packet: "${requestName}". Must be one of the 141 canonical Request* packets.`);
  }

  const writer = new PacketWriter();
  writer.writeC(spec.opcode);
  if (spec.extOpcode !== null) {
    writer.writeH(spec.extOpcode);
  }

  for (let i = 0; i < spec.fields.length; i++) {
    const f = spec.fields[i];
    // Support access either by formal property name or positional index arg0, arg1, etc.
    let val = params[f.name];
    if (val === undefined) {
      val = params[`arg${i}`];
    }
    if (val === undefined && i === 0 && params.id !== undefined) {
      val = params.id;
    }
    if (val === undefined && params.value !== undefined && spec.fields.length === 1) {
      val = params.value;
    }

    switch (f.type) {
      case 'C': // Byte / unsigned 8-bit
        writer.writeC(typeof val === 'boolean' ? (val ? 1 : 0) : (val ? (Number(val) & 0xff) : 0));
        break;
      case 'H': // Short / unsigned 16-bit
        writer.writeH(val ? (Number(val) & 0xffff) : 0);
        break;
      case 'D': // Int / signed 32-bit
        writer.writeD(val ? (Number(val) | 0) : 0);
        break;
      case 'Q': // Long / 64-bit int
        writer.writeQ(val ? BigInt(val) : 0n);
        break;
      case 'F': // Double (8-byte float in server/mmocore)
        writer.writeF(val ? Number(val) : 0.0);
        break;
      case 'S': // UTF-16LE null-terminated string
        writer.writeS(val !== undefined && val !== null ? String(val) : '');
        break;
      case 'B': // Binary buffer
        if (Buffer.isBuffer(val)) {
          writer.writeB(val);
        } else if (f.size) {
          writer.writeB(Buffer.alloc(f.size));
        }
        break;
      default:
        writer.writeD(val ? (Number(val) | 0) : 0);
        break;
    }
  }

  return writer.build();
}

/**
 * Checks if a packet exists in the canonical 141 catalogue.
 * @param {string} name
 * @returns {boolean}
 */
function hasRequest(name) {
  return Object.prototype.hasOwnProperty.call(REQUEST_CATALOG, name);
}

/**
 * Returns array of all 141 canonical request names.
 * @returns {string[]}
 */
function listRequests() {
  return Object.keys(REQUEST_CATALOG);
}

module.exports = {
  REQUEST_CATALOG,
  buildPacket,
  hasRequest,
  listRequests
};
