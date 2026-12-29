// world-events.js — server messages about who is around: spawn, move, chat, sounds
// Part of the client's glue (see main.js). Owns app.worldEvents: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { l2ToThree, L2_TO_M } from '../coords.js';
import { serverZToFloorZ } from '../geodata.js';
import { applyRide } from '../mount.js';
import { createSysMsgFloats, gainFloats } from '../combat-sysmsg-floats.js';
import { skillMeta, itemMeta, itemInfo, sysMsgMeta, renderSysMsg, sysMsgColor } from '../gamedata.js';
import { audio } from '../audio.js';
import { presentSysMsg } from '../sysmsg-presenter.js';
import { sharedDialogBox } from '../ui/dialogbox.js';
import { gameSound } from '../gamesound.js';
import { Drops } from '../drops.js';
import { StaticObjects } from '../static-objects.js';
import { setRelation, forgetRelation } from '../relation-icons.js';

export function createWorldEvents(app) {
  const sysMsgPopupOwner = {};

  // Put OUR character at a position the SERVER stated (L2 units). Shared by the
  // three ops that do that — teleport, the ValidateLocation correction, and the
  // >5 m snap on a move order — because they all hit the same defect, which is
  // about ORDER, not about movement:
  //
  //   A Terrain/Geodata query for a point that is NOT on the queried tile does
  //   not fail. Terrain._sampleBilinear clamps fx/fy into [0, gridSize-1] and
  //   Geodata._layersAt clamps cx/cy into [0, cells-1], so both answer
  //   confidently with the tile's EDGE cell.
  //
  //   MEASURED 2026-08-09 in the live client: standing on 17_25 and asking
  //   heightRouter for the Giran plaza point (three.js 820, -1480 = L2 82000,
  //   148000) returns -46.843 m — the same value with the server's own z
  //   (-34.64) passed as the hint and with no hint at all. The right answer, on
  //   22_22, is -34.96 m.
  //
  //   That it really is the EDGE and not some constant was checked separately,
  //   because three different source tiles happened to answer the same -46.843:
  //   on 17_24, points 200 000 units off each side answer west -46.653,
  //   east -46.273, north -46.653, south/north-east -46.843, and the tile's own
  //   raw heightmap corners are nw -4665.35, ne -4684.35, se -4684.35. Each
  //   direction returns the corner it clamps to, to three decimals.
  //
  //   And that wrong height is PERMANENT. Feed -46.843 back into the router on
  //   22_22 and it returns -46.843, 30 iterations running: the walking rule
  //   (MAX_STEP_UP = 64 L2 units, geodata.js) sees every layer as a wall from
  //   1188 units below, heightAt returns z itself, and anchoredHeightAt maps
  //   that back to exactly z. So a single height resolved against the wrong
  //   tile survives the scene switch, survives walking, and only a page reload
  //   clears it — because a reload re-resolves against the SERVER's z on the
  //   CORRECT tile (the enterWorld handler above). That is the owner's report:
  //   "when teleporting it teleports below map to broken textures, i refresh
  //   and its fine in place."
  //
  // So: never ask a tile about a point it does not cover. When nothing loaded
  // covers the point, the server's own z IS the ground statement — it comes
  // from server GeoEngine and enterWorld already trusts it — and the scene switch
  // is queued WITH that z, so the re-resolution after the load starts from the
  // server's value instead of from a foreign tile's edge.
  // teleport: the destination tile always loads as the new center (curtain is
  // already up), never answered from a neighbour mesh.
  function placeSelfAtServerPos(l2x, l2y, l2z, { teleport = false } = {}) {
    // The server states head-shifted Z (floor + ClientZShift); the layer lookup
    // and the drawn feet want the floor (single conversion point: geodata.js).
    const p = l2ToThree(l2x || 0, l2y || 0, serverZToFloorZ(l2z || 0));
    const pos = app.world.character.group.position;
    pos.x = p.x;
    pos.z = p.z;
    const tName = app.connection.tileNameFor(l2x || 0, l2y || 0);
    // The router can answer for the center tile and for any loaded neighbour
    // (heightRouter routes through NeighborTiles.entryAt); anything else is a
    // clamped edge lie.
    if (tName === app.world.currentTile || (!teleport && app.world.neighbors && app.world.neighbors.entryAt(p.x, p.z))) {
      pos.y = app.world.heightRouter.heightAtWorld(p.x, p.z, p.y) ?? p.y;
      return;
    }
    pos.y = p.y;                       // the server's z, unmodified
    if (teleport) {
      app.world.pendingSceneSwitch = { tile: tName, hintY: p.y, teleport: true };
    } else if (app.world.availableScenes.includes(tName) && app.sceneLoad.canAutomaticallyLoadScene(tName)) {
      // Queue it through the SAME deferred slot the boundary watcher uses, so
      // there is exactly one place a scene switch starts and no second
      // loadScene can race one already in flight.
      app.world.pendingSceneSwitch = { tile: tName, hintY: p.y };
    } else if (!app.world.sceneLoading) app.sceneLoad.showBlockedSceneRetry(tName);
  }

  function packetAudioFrame() {
    if (!app.session.online || !app.world.net.connected || app.session.selfId == null || !app.session.selfServerPosition || app.entry.ccOverlay || app.entry.csOverlay) return null;
    // EnterWorld establishes the logical self pawn before browser map/model
    // loading completes. Use that packet's actual position until this entry's
    // rendered pose is adopted; never borrow a previous scene/model's pose.
    // This is browser asset-readiness handling, not a native loading-order claim.
    const p = app.world.character?.group.position;
    const location = p && app.session.selfPlacementGeneration === app.session.worldEntryGeneration && !app.world.sceneLoading && !app.session.characterLoading
      ? [Math.fround(p.x / L2_TO_M), Math.fround(-p.z / L2_TO_M), Math.fround(p.y / L2_TO_M)]
      : [app.session.selfServerPosition.x, app.session.selfServerPosition.y, app.session.selfServerPosition.z].map(Math.fround);
    return { owner: app.session.selfId, epoch: `${app.session.onlineGeneration}:${app.session.worldEntryGeneration}`,
      location, viewTargetLocation: location, audioLocation: location };
  }

  Object.assign(app.worldEvents, {
    placeSelfAtServerPos, packetAudioFrame,
  });

  return {
    start() {
      app.world.net.on('addPlayer', (msg) => {
        if (typeof app.assets.worldStore !== 'undefined') app.assets.worldStore.handlePacket(msg);
        // contract ambiguity: server may also announce our own char via addPlayer
        if (app.session.selfName && msg.name === app.session.selfName) { app.session.selfId = msg.id; return; }
        app.world.entities.addPlayer(msg, app.world.heightRouter);
      });
      // Ride (0x86): mount / dismount broadcast (UGameEngine::OnRide). Our own state
      // is kept so a model reload replays it; everyone else rides through entities.
      app.world.net.on('ride', (msg) => {
        if (msg.id === app.session.selfId) {
          app.world.selfRiderState = { ...app.world.selfRiderState, mountType: msg.riding ? msg.mountType : 0,
            mountNpcId: msg.riding ? msg.npcId : 0 };
          if (app.world.character) applyRide(app.world.character, msg);
          return;
        }
        app.world.entities.setRide(msg);
      });
      app.world.net.on('addNpc', (msg) => {
        if (typeof app.assets.worldStore !== 'undefined') app.assets.worldStore.handlePacket(msg);
        // Resolução instantânea e síncrona do nome do monstro (zero delay)
        const cached = app.session._cachedNpcNames?.[String(msg.npcId)];
        if (cached) {
          const row = cached;
          const name = Array.isArray(row) ? row[0] : row;
          const rgba = Array.isArray(row) ? row[1] : null;
          const color = rgba && rgba.length >= 6 ? `#${rgba.slice(0, 6).toLowerCase()}` : null;
          msg.name = msg.name || name;
          if (color) msg.color = color;
        }
        app.world.entities.addNpc(msg, app.world.heightRouter);
        if (app.combat.combat.targetId === msg.id) app.combatEvents.refreshTargetFromEntity(msg.id);
        if (msg.abnormal !== undefined) app.world.entities.getEntity(msg.id)?.setAbnormalStatus?.(msg.abnormal);
        // bind this entity to its creature's sound bank and warm the buffers now —
        // the first blow must not wait on a fetch. Boot does not await the
        // bindings: an NPC that arrives first binds once they are in.
        if (gameSound.ready) gameSound.trackNpc(msg.id, msg.npcId);
        else {
          const session = app.session.onlineGeneration;
          void app.world.gameSoundLoad.then(() => {
            if (session === app.session.onlineGeneration && app.world.entities.has(msg.id)) gameSound.trackNpc(msg.id, msg.npcId);
          });
        }
        // fallback assíncrono caso o cache ainda estivesse em carregamento no primeiro milissegundo
        if (!cached) {
          app.connection.npcNames().then(map => {
            const row = map[String(msg.npcId)];
            if (!row) return;
            const name = Array.isArray(row) ? row[0] : row;
            const rgba = Array.isArray(row) ? row[1] : null;
            const color = rgba && rgba.length >= 6 ? `#${rgba.slice(0, 6).toLowerCase()}` : null;
            app.world.entities.setNpcName(msg.id, msg.name || name, color);
            if (app.combat.combat.targetId === msg.id) app.combatEvents.refreshTargetFromEntity(msg.id);
          });
        }
      });
      // Ground drops (server SpawnItem/DropItem): nameplate + marker via
      // entities.addDrop; clicking one sends target{id} (clickEntity), which the
      // server routes to pickup. Despawn rides the shared 'remove' op.
      app.world.net.on('addDrop', (msg) => {
        if (typeof app.assets.worldStore !== 'undefined') app.assets.worldStore.handlePacket(msg);
        // the dropper's centre is read NOW: a dying monster can be gone by the time
        // the item name resolves
        const dropperPos = msg.thrown && msg.dropperId != null ? app.combat.skillFx.centreOf(msg.dropperId) : null;
        itemMeta().then(meta => {
          const drop = app.world.entities.addDrop(msg, itemInfo(meta, msg.itemId).name, app.world.heightRouter);
          if (!drop) return;
          // UGameEngine::OnDropItem: throw flight, e_u056_* and the item's
          // drop_sound (drops.js arrive / drop-arrival.js); SpawnItem plays nothing
          Drops.arrive(drop, { thrown: !!msg.thrown, dropperPos }, {
            playEffect: (cls, pos) => app.combat.skillFx.groundEffect(cls, pos),
            playSound: (ref, pos) => audio.playAt(ref, pos, { volume: 250, radius: 30 }),
          });
        });
      });
      // GetItem (0x0d): UGameEngine::OnGetItem turns the picker toward the item and
      // plays its PicItem animation (tween 0.1); the item's DeleteObject follows.
      app.world.net.on('getItem', (msg) => {
        const actor = msg.id === app.session.selfId ? app.world.character : app.world.entities.getEntity(msg.id);
        if (!actor || actor.dead || typeof actor.oneShot !== 'function') return;
        const item = app.world.entities.getEntity(msg.itemObjId);
        if (item?.group && actor.group) {
          const dx = item.group.position.x - actor.group.position.x;
          const dz = item.group.position.z - actor.group.position.z;
          if (dx || dz) actor.desiredYaw = Math.atan2(dx, dz);
        }
        actor.oneShot('picItem', 0.1);
      });

      // MoveToLocation — a walk ORDER: a destination (tx,ty,tz) AND the mover's
      // current server position (x,y,z). The two used to arrive as one field pair
      // (destination only), shared with teleports and position corrections; they are
      // now three separate ops because they mean three different things.
      app.world.net.on('move', (msg) => {
        if (typeof app.assets.worldStore !== 'undefined') app.assets.worldStore.handlePacket(msg);
        if (msg.id === app.session.selfId && app.world.character) {
          app.combat.cameraInspection?.record('move', { origin: [msg.x, msg.y, msg.z],
            destination: [msg.tx, msg.ty, msg.tz] });
          app.navigation.rememberServerPosition(msg);
          // Server-driven: server broadcasts one MoveToLocation per path segment
          // (GeoMove.buildGeoPath), to the mover too. Each one REPLACES the current
          // segment; the local pawn does not pathfind. If the server position
          // disagrees by > SELF_SNAP_M, snap to it; otherwise just walk to the new
          // segment end (the server-stated origin is the honest drift measure, the
          // destination is not a position).
          app.navigation.noteSelfSegment(msg);
          const p = l2ToThree(msg.tx || 0, msg.ty || 0, msg.tz || 0);
          const here = (msg.x != null && msg.y != null && msg.z != null)
            ? l2ToThree(msg.x, msg.y, msg.z) : null;
          const d = (here || p).distanceTo(app.world.character.group.position);
          if (here && d > app.navigation.SELF_SNAP_M) {
            // The snap uses the server's z as the layer hint; a large snap can cross
            // a tile. See placeSelfAtServerPos.
            app.navigation.linkCounters.selfSnaps++;
            placeSelfAtServerPos(msg.x, msg.y, msg.z);
          } else if (!here && d > app.navigation.SELF_SNAP_M) {
            app.navigation.linkCounters.selfSnaps++;
            app.world.character.group.position.copy(p);
          }
          // Final = the server's walk ends at this segment's end: the segment reaches
          // the click goal (exact stop on the marker), or the server shortened the
          // destination ON this line (the goal lies straight past the segment end, so
          // no further corner can follow). Other segments keep their velocity.
          app.world.character.setTarget(p, { final: app.navigation.selfSegmentIsFinal(msg) });
          // AController::AddMoveTo (L2Unity PawnMotion.cs:67-90): retail never moves
          // self; it walks at speed + corr for T = origin->dest / speed so the drawn
          // pawn arrives when the server does (Character.update consumes it).
          let corr = 0, T = 0;
          if (here) {
            const legM = Math.hypot(p.x - here.x, p.z - here.z);
            const speed = app.world.character.moveAnim === 'run' ? app.world.character.runSpeed : app.world.character.walkSpeed;
            if (speed > 0 && legM > 0) {
              const cur = app.world.character.group.position;
              T = legM / speed;
              corr = Math.min(Math.max((Math.hypot(p.x - cur.x, p.z - cur.z) - legM) / T, -0.5 * speed),
                app.navigation.SELF_CORR_MAX_FRAC * speed);
            }
          }
          app.world.character._speedCorr = corr;
          app.world.character._speedCorrLeft = T;
          return;
        }
        app.world.entities.move(msg, app.world.heightRouter);
      });
      // TeleportToLocation — NOT a walk order. Collapsing it into `move` made a
      // teleport arriving mid-walk into a destination the character WALKED to;
      // measured live (verify-movement.js C1/C2), the server sends 0x28 and the
      // character is at the point on the next position sample, 2121 units from where
      // it had been walking.
      app.world.net.on('teleport', (msg) => {
        if (typeof app.assets.worldStore !== 'undefined') app.assets.worldStore.handlePacket(msg);
        if (msg.id === app.session.selfId && app.world.character) {
          const prevServer = app.session.selfServerPosition;
          app.navigation.cancelFineNavigation('teleport');
          app.navigation.rememberServerPosition(msg);
          app.navigation.moveQueue.length = 0;         // legs in flight are for the old location
          app.movement.pendingGoal = null;
          app.movement.wasdLeg = null;
          app.world.character.clearTarget();
          app.navigation.resetSelfSpeedCorr();
          // Another tile: the curtain goes up in THIS frame (4.4, B6), even when
          // a neighbour mesh covers the destination.
          const crossing = app.streaming.beginTeleport(msg, prevServer);
          // A teleport is the one op that routinely lands on a tile that is not
          // loaded, so the placement goes through the shared server-position rule.
          placeSelfAtServerPos(msg.x, msg.y, msg.z, { teleport: crossing });
          // Retail draws no destination marker (see js/markprojector.js); the
          // ?markprojector=authored reconstruction is hidden explicitly.
          app.navigation.hideClickMark();
          return;
        }
        app.world.entities.place(msg, app.world.heightRouter);
      });
      // ValidateLocation — a position correction, again with no destination. servidor
      // sends it to the client whose ValidatePosition desynced, on knockback
      // (Pdam/InstantJump/EffectThrowUp) and for a newly targeted creature.
      app.world.net.on('validate', (msg) => {
        if (typeof app.assets.worldStore !== 'undefined') app.assets.worldStore.handlePacket(msg);
        const p = l2ToThree(msg.x || 0, msg.y || 0, msg.z || 0);
        if (msg.id === app.session.selfId && app.world.character) {
          app.navigation.rememberServerPosition(msg);
          // The server's statement for the local pawn is the truth: snap when the
          // discrepancy is large, otherwise leave the smooth walk alone.
          if (p.distanceTo(app.world.character.group.position) > app.navigation.SELF_SNAP_M) {
            app.navigation.linkCounters.selfSnaps++;
            placeSelfAtServerPos(msg.x, msg.y, msg.z);
            app.navigation.resetSelfSpeedCorr();
            // The walk target is deliberately KEPT: ValidateLocation states a
            // position and says nothing about movement, and server does not stop the
            // character when it sends one. Clearing it would leave the drawn body
            // standing while the server walked on, with no later packet to correct
            // it; keeping it can only overshoot, which the next MoveToLocation
            // fixes. (Self ValidateLocation is rare today — the gateway sends no
            // ValidatePosition, see gameclient.validatePosition — so this is the
            // conservative choice, not a measured one.)
          }
          return;
        }
        app.world.entities.validate(msg, app.world.heightRouter);
      });
      // StopMove for a REMOTE pawn: snap only a gross error, then stop (entities.js).
      app.world.net.on('stopMove', (msg) => {
        if (msg.id === app.session.selfId) return;
        app.world.entities.stopRemote(msg, app.world.heightRouter);
      });
      // Boats: VehicleInfo 0x59 / Departure 0x5A / CheckLocation 0x5B / Start 0xBA and
      // the rider packets (GetOn 0x5C, GetOff 0x5D, Move 0x71, Stop 0x72, Validate 0x73).
      app.world.net.on('vehicleInfo', (msg) => app.world.vehicles.info(msg));
      app.world.net.on('vehicleDeparture', (msg) => app.world.vehicles.departure(msg));
      app.world.net.on('vehicleCheck', (msg) => app.world.vehicles.check(msg));
      app.world.net.on('vehicleStart', (msg) => app.world.vehicles.start(msg));
      app.world.net.on('vehicleGetOn', (msg) => app.world.vehiclePassengers.getOn(msg));
      app.world.net.on('vehicleGetOff', (msg) => app.world.vehiclePassengers.getOff(msg));
      app.world.net.on('vehicleMove', (msg) => app.world.vehiclePassengers.move(msg));
      app.world.net.on('vehicleStop', (msg) => app.world.vehiclePassengers.stop(msg));
      app.world.net.on('vehicleValidate', (msg) => app.world.vehiclePassengers.validate(msg));
      app.world.net.on('doorInfo', (msg) => app.world.doors.info(msg));
      app.world.net.on('doorStatus', (msg) => app.world.doors.status(msg));
      app.world.net.on('staticObject', (msg) => StaticObjects.set(msg.objId, msg.staticId));
      // RelationChanged 0xCE: nameplate.js reads it for the siege/war icons
      app.world.net.on('relationChanged', (msg) => setRelation(msg.id, msg.relation));
      app.world.net.on('remove', (msg) => {
        forgetRelation(msg.id);
        if (app.world.vehicles.has(msg.id)) { app.world.vehiclePassengers.boatRemoved(msg.id); app.world.vehicles.remove(msg.id); return; }
        app.world.vehiclePassengers.entityRemoved(msg.id);
      });
      app.world.net.on('remove', (msg) => {
        if (typeof app.assets.worldStore !== 'undefined') app.assets.worldStore.handlePacket(msg);
        if (app.combat.combat.targetId === msg.id) app.combat.combat.clearTarget();
        app.world.entities.remove(msg.id);
        gameSound.forget(msg.id);
      });
      app.world.net.on('chat', (msg) => {
        // Fala de NPC/monstro (NpcSay): o pacote não traz o nome, só o objectId.
        if (msg.npc && !msg.from) msg.from = app.world.entities.getEntity(msg.objectId)?.name || 'NPC';
        app.ui.chat.addChat(msg.from ?? '?', msg.channel, msg.text ?? '', msg.target);

        // Se for mensagem privada recebida (canal 2), toca o som canônico de whisper
        if (msg.channel === 2 && !String(msg.from).startsWith('->')) {
          audio.play2D('interfacesound.char_whisper', { volume: 220 });
        }

        // Se for chat geral (0) ou shout (1), projeta o balão de fala 3D sobre o personagem
        if ((msg.channel === 0 || msg.channel === 1) && app.ui.chatBubbleHUD) {
          const isSelf = msg.from === app.session.selfName;
          const headPosFn = isSelf ? () => app.combat.entityHeadPos(app.session.selfId) : () => app.combat.entityHeadPos(msg.objectId || msg.id);
          const channelColor = msg.channel === 1 ? '#FF7200' : '#DCDCDC';
          app.ui.chatBubbleHUD.show(isSelf ? app.session.selfId : (msg.objectId || msg.id || msg.from), msg.text, headPosFn, channelColor);
        }
      });
      app.world.net.on('playSound', packet => {
        const result = audio.playPacketSound(packet, packetAudioFrame());
        if (result.status === 'unsupported') {
          console.warn('[audio] unported PlaySound:', result.reason, packet.soundType, packet.sound);
        }
      });
      app.world.net.on('sysMsg', (msg) => {
        // Retain the existing server bar compatibility for 27 CASTING_INTERRUPTED
        // and 748 DIST_TOO_FAR_CASTING_STOPPED. Dispatch at receipt, before text
        // loading. This is not proof of the original client's native gauge rule;
        // 748 also has non-casting senders in servidor and carries no caster ID.
        if (msg.id === 27 || msg.id === 748) app.combat.skillBar.cancelCast();
        if (msg.id === 779) app.confirms.cancelRestart();   // zona sem reinício
        // EXP/SP gained, over our own head (owner, 2026-12-22).
        const gains = gainFloats(msg.id, msg.params || []);
        const gainPos = gains.length ? app.combat.entityHeadPos(app.session.selfId) : null;
        if (gainPos) app.combat.combat.gain(gainPos, gains);
        // Damage floats from the blow's SystemMessages (SM 44/1280 crit, 35 hit, 36 received,
        // 139/158 resist, 1996 block).
        const floatEvent = (app.combat.combat.sysFloats ??= createSysMsgFloats()).onSysMsg(msg.id, msg.params || []);
        if (floatEvent && app.combat.combat.enabledFloats !== false) {
          // Skill hits go on the last skill's target (recent self cast/launch); plain
          // auto-hits go on the combat target; received damage goes on ourselves.
          const skill = app.combat.combat.lastSelfSkill;
          const skillTarget = skill && performance.now() - skill.t < 3000 ? skill.targetId : null;
          const targetId = floatEvent.kind === 'recv' ? app.session.selfId : (skillTarget ?? app.combat.combat.targetId);
          const pos = targetId != null ? app.combat.entityHeadPos(targetId) : null;
          if (pos) app.combat.combat.damage(pos, { damage: floatEvent.value, kind: floatEvent.kind });
        }
        // Preserve wire parameter types and exact skill levels. Plain numbers must
        // not become skill/item names merely because of a guessed message category.
        const session = app.session.onlineGeneration;
        Promise.all([sysMsgMeta(), skillMeta(), itemMeta(), app.connection.npcNames()]).then(([meta, skills, items, names]) => {
          if (!app.session.online || session !== app.session.onlineGeneration) return;
          const text = renderSysMsg(meta, msg.id, msg.params || [], skills, msg.typedParams, items, names);
          presentSysMsg(meta?.[String(msg.id)], {
            chat: () => app.ui.chat.addSysMsg(text, msg.id, msg.params || [], sysMsgColor(meta, msg.id)),
            popup: () => sharedDialogBox(document.body)
              .request({ type: 'notice', message: text, owner: sysMsgPopupOwner })
              .catch(err => console.warn('[sysMsg] popup failed:', err.message)),
            sound: ref => audio.play2D(ref, { bus: 'ui' }),
            voice: name => audio.playInterfaceVoice(name),
            // text: OnScrMsg; font/animation/background are not mapped by the HUD yet.
            screen: s => app.ui.screenMessageHUD?.show({ text: s.text || text, time: s.timeMs || undefined }),
          });
        });
      });

      // --- Canonical original HUD & Screen Events ---------------------------------
      app.world.net.on('screenMessage', (msg) => {
        app.ui.screenMessageHUD?.show(msg);
      });
      // 0xEC / 0xF8 (gateway bridge): applied only in the tab's 'Servidor' mode.
      app.world.net.on('clientSetTime', (msg) => app.view.atmosphere.onServerTime(msg));
      app.world.net.on('ssqSky', (msg) => app.view.atmosphere.onSsqSky(msg));
      app.world.net.on('redSky', ({ duration = 10 }) => {
        if (app.view.worldLight?.setSunColor) {
          app.view.worldLight.setSunColor(0xff2222);
          setTimeout(() => app.view.worldLight.setSunColor(0xffffff), Math.max(2000, duration * 1000));
        }
      });
    },
  };
}
