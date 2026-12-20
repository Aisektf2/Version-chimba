import assert from 'node:assert/strict';
import test from 'node:test';
import { metersXZToLatLng } from './geo';
import {
  COVER_WALL_CLEARANCE_M,
  FIGHT_SPECTATE_MAX_SPECTATORS,
  FIGHT_SPECTATE_POST_KO_SEC,
  FIGHT_SPECTATE_RADIUS_M,
  FIGHT_SPECTATE_RING_MAX_M,
  FIGHT_SPECTATE_RING_MIN_M,
  FIGHT_SPECTATOR_CHEER_QUOTES,
  FIGHT_SPECTATOR_END_QUOTES,
  FIGHT_SPECTATOR_STOP_QUOTES,
  HIDE_SAFE_DISTANCE_M,
  HIDE_THREAT_REPANIC_DIST_M,
  MELEE_KO_LOSER_QUOTES,
  MELEE_KO_RECOVERY_HP,
  MELEE_KO_RECOVERY_MAX_SEC,
  MELEE_KO_RECOVERY_MIN_SEC,
  PLAYER_FEAR_BAD_QUOTES,
  PLAYER_FEAR_GOOD_QUOTES,
  classifySpectatorAnimMood,
  completeMeleeKnockoutRecovery,
  pickCoverSpotAwayFromThreat,
  pickMeleeKoRecoverySec,
  stepNpcFearTransition,
  triggerExplosionFear,
  triggerFightSpectators,
  triggerGunshotFear,
  triggerNpcFearOnPed,
} from './npcFear';
import { latToZ, lngToX } from './geo';
import {
  applyNpcSocialReaction,
  createPlayerSpeechState,
  triggerContextualZTargetDialogue,
} from './zTargetDialogue';
import { applyUnarmedMeleeAttack } from './weapons';
import { stepPedestrians } from './physics';
import { createInitialPlayer } from './worldInit';
import type { BuildingFootprint, Pedestrian } from './types';

function makePed(id: string, x: number, z: number, overrides: Partial<Pedestrian> = {}): Pedestrian {
  const ll = metersXZToLatLng(x, z);
  return {
    id,
    lat: ll.lat,
    lng: ll.lng,
    heading: 0,
    speed: 1.6,
    walkSpeed: 1.6,
    shirtColor: '#2563eb',
    hairColor: '#1f2937',
    role: 'citizen',
    state: 'walk',
    koTimer: 0,
    walkPhase: 0,
    hitFlash: 0,
    targetNodeId: 'plaza',
    dialogueText: null,
    dialogueTimer: 0,
    hp: 100,
    maxHp: 100,
    equippedWeapon: 'unarmed',
    ...overrides,
  };
}

const SAMPLE_BUILDINGS: BuildingFootprint[] = [
  {
    id: 'b_east',
    x: 16,
    z: 0,
    width: 8,
    depth: 10,
    height: 12,
    floors: 3,
    rotationY: 0,
    style: 'colonial',
    wallColor: '#cbd5e1',
    roofColor: '#94a3b8',
    accentColor: '#64748b',
  },
];

test('triggerGunshotFear alarms civilians differently for NPC vs player gunfire and ignores police/KO/shooter', () => {
  const civA = makePed('civA', 10, 0);
  const civB = makePed('civB', 14, 2);
  const shooter = makePed('shooter', 0, 0);
  const cop = makePed('cop', 5, 0, { role: 'police' });
  const koPed = makePed('ko', 4, 0, { state: 'ko', hp: 0 });
  const farCiv = makePed('far', 60, 0);

  const npcCount = triggerGunshotFear(0, 0, [civA, civB, shooter, cop, koPed, farCiv], {
    isNpcShooter: true,
    shooterPedId: 'shooter',
    buildings: SAMPLE_BUILDINGS,
    rng: () => 0.1,
  });

  assert.equal(npcCount, 2);
  assert.equal(civA.fearState, 'fleeing');
  assert.equal(civA.fearReason, 'npc_gunshot');
  assert.equal(civA.fearSourceIsNpc, true);
  assert.equal(civA.state, 'flee');
  assert.ok((civA.panicTimer ?? 0) >= 10);
  assert.equal(shooter.fearState, undefined);
  assert.equal(cop.fearState, undefined);
  assert.equal(koPed.fearState, undefined);
  assert.equal(farCiv.fearState, undefined);

  const playerVictim = makePed('victim', 8, 0);
  const pCount = triggerGunshotFear(0, 0, [playerVictim], {
    isNpcShooter: false,
    buildings: SAMPLE_BUILDINGS,
    rng: () => 0.2,
  });
  assert.equal(pCount, 1);
  assert.equal(playerVictim.fearReason, 'gunshot');
  assert.equal(playerVictim.fearSourceIsNpc, false);
});

test('pickCoverSpotAwayFromThreat chooses far side of building outside wall clearance', () => {
  const cover = pickCoverSpotAwayFromThreat(6, 0, 0, 0, SAMPLE_BUILDINGS);
  assert.ok(cover !== null);
  assert.equal(cover.buildingId, 'b_east');
  // Building centered at x=16 with width=8 ends at x=20; spot must be >= 20 + clearance
  assert.ok(
    cover.x >= 20 + COVER_WALL_CLEARANCE_M - 0.01,
    `expected cover behind building east face, got x=${cover.x}`
  );
  assert.ok(Math.abs(cover.z) < 0.01);
});

test('stepNpcFearTransition transitions fleeing -> hiding -> fleeing -> none cleanly', () => {
  const ped = makePed('runner', 22, 0, {
    state: 'flee',
    fearState: 'fleeing',
    fearReason: 'npc_gunshot',
    fearSourceIsNpc: true,
    fearCoverX: 22.5,
    fearCoverZ: 0,
    panicTimer: 8.0,
  });

  // Arrived at cover and safe distance -> hiding
  const toHide = stepNpcFearTransition(ped, 22, 0, 0, 0, 0.016, false);
  assert.equal(toHide, 'hiding');
  assert.equal(ped.fearState, 'hiding');
  assert.ok(Math.hypot(22, 0) >= HIDE_SAFE_DISTANCE_M);

  // Threat rushes right up to hiding spot -> re-panic and flee again
  const toFlee = stepNpcFearTransition(
    ped,
    22,
    0,
    22 - (HIDE_THREAT_REPANIC_DIST_M - 2),
    0,
    0.016,
    false
  );
  assert.equal(toFlee, 'fleeing');
  assert.equal(ped.fearState, 'fleeing');
  assert.equal(ped.fearCoverX, undefined);

  // Panic expires and threat is far/blocked -> calm (none)
  ped.panicTimer = 0;
  const toCalm = stepNpcFearTransition(ped, 22, 0, 0, 0, 0.016, true);
  assert.equal(toCalm, 'none');
  assert.equal(ped.fearState, 'none');
  assert.equal(ped.fearReason, undefined);
});

test('triggerNpcFearOnPed handles reckless NPC driver and clears social pause timers', () => {
  const ped = makePed('ped_drv', 5, 0, {
    socialPauseTimer: 3.5,
    socialResumeTimer: 1.2,
  });

  const ok = triggerNpcFearOnPed(ped, {
    reason: 'npc_reckless_driver',
    originX: 0,
    originZ: 0,
    sourceIsNpc: true,
    buildings: SAMPLE_BUILDINGS,
    rng: () => 0.3,
  });

  assert.equal(ok, true);
  assert.equal(ped.state, 'flee');
  assert.equal(ped.fearState, 'fleeing');
  assert.equal(ped.fearReason, 'npc_reckless_driver');
  assert.equal(ped.fearSourceIsNpc, true);
  assert.equal(ped.socialPauseTimer, 0);
  assert.equal(ped.socialResumeTimer, 0);
  assert.ok(ped.fearCoverX !== undefined && ped.fearCoverZ !== undefined);
});

test('triggerExplosionFear alarms nearby civilians within explosion radius', () => {
  const near = makePed('near', 25, 0);
  const far = makePed('far', 80, 0);
  const count = triggerExplosionFear(0, 0, [near, far], {
    buildings: SAMPLE_BUILDINGS,
    rng: () => 0.0,
  });
  assert.equal(count, 1);
  assert.equal(near.fearReason, 'explosion');
  assert.equal(near.fearState, 'fleeing');
  assert.equal(far.fearState, undefined);
});

test('La buena y La mala replies react to fear reason and NEVER stop NPC from running', () => {
  for (const choice of ['good', 'bad'] as const) {
    const ped = makePed(`scared_${choice}`, 6, 0);
    triggerNpcFearOnPed(ped, {
      reason: 'npc_gunshot',
      originX: 0,
      originZ: 0,
      sourceIsNpc: true,
      durationSec: 6.0,
      buildings: SAMPLE_BUILDINGS,
      rng: () => 0.25,
    });

    const speech = createPlayerSpeechState();
    const res = triggerContextualZTargetDialogue(speech, choice, ped, () => 0.25);
    assert.ok(res !== null);

    const expectedPlayerPool = choice === 'good' ? PLAYER_FEAR_GOOD_QUOTES : PLAYER_FEAR_BAD_QUOTES;
    assert.ok(
      (expectedPlayerPool as readonly string[]).includes(res.playerText),
      `expected fear prompt for ${choice}, got: ${res.playerText}`
    );
    assert.equal(ped.state, 'flee');
    assert.equal(ped.fearState, 'fleeing');
    assert.equal(ped.socialPauseTimer, 0);
    assert.equal(ped.socialResumeTimer, 0);
    assert.equal(ped.socialStyle, 'walk_glance');
    assert.ok((ped.panicTimer ?? 0) >= 4.5);
    assert.equal(res.reaction.mood, choice === 'good' ? 'sad' : 'angry');
  }

  // Direct applyNpcSocialReaction check for reckless NPC driver fear while hiding
  const hidingPed = makePed('hiding_drv', 22, 0, {
    state: 'flee',
    fearState: 'hiding',
    fearReason: 'npc_reckless_driver',
    fearSourceIsNpc: true,
    panicTimer: 3.0,
    speed: 0,
  });
  const reply = applyNpcSocialReaction(hidingPed, 'bad', () => 0.99);
  assert.ok(reply !== null);
  assert.equal(hidingPed.fearState, 'hiding');
  assert.equal(hidingPed.state, 'flee');
  assert.equal(hidingPed.socialPauseTimer, 0);
  assert.equal(hidingPed.panicTimer, 3.0);
  assert.ok(reply.reply.length > 0);
});

test('unarmed melee knockout lasts 1-2 minutes, gathers bystanders in a ring with stop/cheer lines, and triggers no panic', () => {
  assert.equal(pickMeleeKoRecoverySec(() => 0), MELEE_KO_RECOVERY_MIN_SEC);
  assert.equal(pickMeleeKoRecoverySec(() => 0.9999), MELEE_KO_RECOVERY_MAX_SEC);

  const player = createInitialPlayer();
  const pLL = metersXZToLatLng(0, 0);
  player.lat = pLL.lat;
  player.lng = pLL.lng;
  player.heading = 0;
  player.equippedWeapon = 'unarmed';

  const target = makePed('ko_target', 1.2, 0, { hp: 20 });
  const watcherA = makePed('watcher_a', 7.5, 2.0);
  const watcherB = makePed('watcher_b', 8.0, -3.0);
  const farPed = makePed('far_ped', 35, 0);

  const res = applyUnarmedMeleeAttack(player, [target, watcherA, watcherB, farPed], () => 0.5);
  assert.equal(res.hitPed?.id, 'ko_target');
  assert.equal(res.pedKilled, true);
  assert.equal(target.state, 'ko');
  assert.equal(target.knockedOutByMelee, true);
  assert.ok(
    target.koTimer >= MELEE_KO_RECOVERY_MIN_SEC && target.koTimer <= MELEE_KO_RECOVERY_MAX_SEC,
    `expected KO timer in 60-120s range, got ${target.koTimer}`
  );
  assert.equal(target.ragdoll?.alive, true);
  assert.ok((target.ragdoll?.holdTimer ?? 0) >= 59);

  // Bystanders gather around the fight — NO fear or flee!
  for (const w of [watcherA, watcherB]) {
    assert.equal(w.state, 'walk');
    assert.notEqual(w.fearState, 'fleeing');
    assert.equal(w.panicTimer ?? 0, 0);
    assert.ok((w.spectateFightTimer ?? 0) > 0);
    assert.ok((w.spectateFightTimer ?? 0) <= FIGHT_SPECTATE_POST_KO_SEC);
    assert.ok(w.spectateSpotX !== undefined && w.spectateSpotZ !== undefined);
    const ringDist = Math.hypot((w.spectateSpotX ?? 0) - 1.2, (w.spectateSpotZ ?? 0) - 0);
    assert.ok(
      ringDist >= FIGHT_SPECTATE_RING_MIN_M - 0.1 && ringDist <= FIGHT_SPECTATE_RING_MAX_M + 0.1,
      `expected ring spot around fight, got dist=${ringDist}`
    );
  }
  const lines = [watcherA.dialogueText, watcherB.dialogueText].filter((t): t is string => Boolean(t));
  assert.ok(lines.some((t) => (FIGHT_SPECTATOR_STOP_QUOTES as readonly string[]).includes(t)));
  assert.ok(lines.some((t) => (FIGHT_SPECTATOR_CHEER_QUOTES as readonly string[]).includes(t)));
  assert.equal(farPed.spectateFightTimer ?? 0, 0);
});

test('spectators walk up to gather around the fight, disperse shortly after KO, and KO victim later wakes up with loser quote', () => {
  const player = createInitialPlayer();
  const pLL = metersXZToLatLng(0, 0);
  player.lat = pLL.lat;
  player.lng = pLL.lng;
  player.heading = 0;

  const target = makePed('ko_revive', 2.0, 0, {
    state: 'ko',
    hp: 0,
    knockedOutByMelee: true,
    koTimer: 0.02,
  });
  const watcher = makePed('watcher', 9.0, 0, { heading: Math.PI });
  triggerFightSpectators(2.0, 0, [watcher], { isKnockout: true, rng: () => 0.2 });
  const initialDistToSpot = Math.hypot(
    lngToX(watcher.lng) - (watcher.spectateSpotX ?? 0),
    latToZ(watcher.lat) - (watcher.spectateSpotZ ?? 0)
  );

  // Step 20 frames (1.0s): spectator walks IN toward their ring spot
  for (let i = 0; i < 20; i++) {
    stepPedestrians([target, watcher], player, [], 0.05, i * 0.05, undefined, () => 0.15);
  }
  const afterGatherDist = Math.hypot(
    lngToX(watcher.lng) - (watcher.spectateSpotX ?? 0),
    latToZ(watcher.lat) - (watcher.spectateSpotZ ?? 0)
  );
  assert.ok(afterGatherDist < initialDistToSpot - 0.5, 'spectator must walk toward ring spot around fight');

  // Step until post-KO spectate timer expires and bystander begins dispersing outward
  for (let i = 20; i < 120; i++) {
    stepPedestrians([target, watcher], player, [], 0.05, i * 0.05, undefined, () => 0.15);
  }

  assert.equal(target.knockedOutByMelee, false);
  assert.ok((target.hp ?? 0) >= MELEE_KO_RECOVERY_HP);
  assert.equal(target.state, 'flee');
  assert.equal(target.fearState, 'fleeing');
  assert.ok(
    target.dialogueText !== null &&
      (MELEE_KO_LOSER_QUOTES as readonly string[]).includes(target.dialogueText),
    `expected sore-loser quote, got: ${target.dialogueText}`
  );

  assert.equal(watcher.state, 'walk');
  assert.equal(watcher.spectateFightTimer, 0);
  assert.ok((watcher.spectateDisperseTimer ?? 0) > 0, 'spectator must disperse shortly after KO');
});

test('completeMeleeKnockoutRecovery restores non-lethal HP and assigns loser dialogue', () => {
  const ped = makePed('recover_direct', 4, 0, {
    state: 'ko',
    hp: 0,
    knockedOutByMelee: true,
    koTimer: 0,
  });
  const ok = completeMeleeKnockoutRecovery(ped, 0, 0, SAMPLE_BUILDINGS, () => 0.4);
  assert.equal(ok, true);
  assert.equal(ped.knockedOutByMelee, false);
  assert.equal(ped.hp, MELEE_KO_RECOVERY_HP);
  assert.equal(ped.state, 'flee');
  assert.equal(ped.fearState, 'fleeing');
  assert.ok(
    ped.dialogueText !== null &&
      (MELEE_KO_LOSER_QUOTES as readonly string[]).includes(ped.dialogueText)
  );
});

test('fight spectators immediately drop typical calm phrases and focus on fight commentary', () => {
  const bystanderA = makePed('spec_calm_a', 5, 0, {
    calmQuote: '¡Qué calor tan bravo hoy!',
    dialogueText: '¡Qué calor tan bravo hoy!',
    dialogueKind: 'calm',
    dialogueTimer: 4.0,
    dialogueCooldown: 6.0,
    socialWalkGlanceTimer: 2.5,
    pendingDialogueText: '¿Todo bien?',
    pendingDialogueTimer: 1.0,
  });
  const bystanderB = makePed('spec_calm_b', -5, 1, {
    calmQuote: 'Voy corriendo al trabajo.',
    dialogueText: 'Voy corriendo al trabajo.',
    dialogueKind: 'calm',
    dialogueTimer: 3.5,
    dialogueCooldown: 5.0,
  });

  const count = triggerFightSpectators(0, 0, [bystanderA, bystanderB], {
    isKnockout: false,
    rng: () => 0.2,
  });
  assert.equal(count, 2);

  for (const b of [bystanderA, bystanderB]) {
    assert.ok((b.spectateFightTimer ?? 0) > 0);
    assert.equal(b.socialWalkGlanceTimer, 0);
    assert.equal(b.pendingDialogueText, null);
    assert.notEqual(b.dialogueText, b.calmQuote);
  }
  const spokeFightLines = [bystanderA, bystanderB].filter(
    (b) =>
      b.dialogueText &&
      ([...FIGHT_SPECTATOR_STOP_QUOTES, ...FIGHT_SPECTATOR_CHEER_QUOTES] as readonly string[]).includes(
        b.dialogueText
      )
  );
  assert.equal(spokeFightLines.length, 2);
});

test('spectator radius only recruits nearby witnesses, says end-of-fight quote before dispersing, and maps animation moods', () => {
  assert.ok(FIGHT_SPECTATE_RADIUS_M <= 10, `expected small radius <= 10m, got ${FIGHT_SPECTATE_RADIUS_M}`);

  // Build 8 nearby witnesses + 1 mid-far witness at 12m (must be ignored)
  const peds: Pedestrian[] = [];
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const dist = 3.5 + i * 0.5;
    peds.push(makePed(`near_${i}`, Math.cos(angle) * dist, Math.sin(angle) * dist));
  }
  const midFar = makePed('mid_far', 12, 0);
  peds.push(midFar);

  const gathered = triggerFightSpectators(0, 0, peds, { isKnockout: false, rng: () => 0.3 });
  assert.equal(gathered, FIGHT_SPECTATE_MAX_SPECTATORS);
  assert.equal(midFar.spectateFightTimer ?? 0, 0, 'NPC at 12m must NOT run over to watch');
  assert.equal(peds[7].spectateFightTimer ?? 0, 0, 'furthest witness past cap must NOT be recruited');
  assert.ok((peds[0].spectateFightTimer ?? 0) > 0, 'closest witness must be recruited');

  // Closing remark when fight ends before dispersing
  const player = createInitialPlayer();
  const origin = metersXZToLatLng(0, 0);
  player.lat = origin.lat;
  player.lng = origin.lng;
  const watcher = makePed('end_watcher', 4, 0, {
    spectateFightTimer: 0.02,
    spectateFightX: 0,
    spectateFightZ: 0,
    spectateSpotX: 4,
    spectateSpotZ: 0,
    spectateRole: 'stop',
    dialogueText: '¡Sepárense!',
    dialogueKind: 'calm',
    dialogueTimer: 1.5,
  });
  stepPedestrians([watcher], player, [], 0.05, 1.0, undefined, () => 0.25);
  assert.equal(watcher.spectateFightTimer, 0);
  assert.ok((watcher.spectateDisperseTimer ?? 0) > 0);
  assert.ok(
    watcher.dialogueText !== null &&
      (FIGHT_SPECTATOR_END_QUOTES as readonly string[]).includes(watcher.dialogueText),
    `expected end-of-fight quote before leaving, got: ${watcher.dialogueText}`
  );

  // Dialogue-to-animation mood classification
  assert.equal(classifySpectatorAnimMood('¡Sepárense!', 'stop'), 'stop');
  assert.equal(classifySpectatorAnimMood('¡Sí, dale más fuerte!', 'cheer'), 'cheer');
  assert.equal(classifySpectatorAnimMood('¡Uy, qué manotazo!', 'cheer'), 'shock');
  assert.equal(classifySpectatorAnimMood(FIGHT_SPECTATOR_END_QUOTES[0], 'stop'), 'leave');
  assert.equal(classifySpectatorAnimMood(null, 'stop'), 'watch');
});
