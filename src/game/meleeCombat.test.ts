import assert from 'node:assert/strict';
import test from 'node:test';
import { metersXZToLatLng } from './geo';
import {
  MELEE_BASE_DAMAGE,
  MELEE_COMBAT_STANCE_DURATION_SEC,
  MELEE_COMBO_RESET_SEC,
  MELEE_COUNTER_BONUS_DAMAGE,
  MELEE_COUNTER_WINDOW_SEC,
  MELEE_FINISHER_BONUS_DAMAGE,
  NPC_FIGHT_BACK_QUOTES,
  POLICE_FIGHT_WITNESS_RADIUS_M,
  canPoliceWitnessFight,
  createMeleeCombatState,
  enterMeleeCombatStance,
  registerPlayerPunch,
  resolveIncomingNpcMeleeHit,
  resolveZTargetCombatButtons,
  shouldCivilianFightBackOnPunch,
  stepMeleeCombatState,
} from './meleeCombat';
import { stepPedestrians } from './physics';
import { applyUnarmedMeleeAttack } from './weapons';
import { createInitialPlayer } from './worldInit';
import type { Pedestrian } from './types';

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

test('resolveZTargetCombatButtons returns exact PC, PlayStation, Xbox, and Switch prompts', () => {
  const kbm = resolveZTargetCombatButtons('kbm', 'xbox');
  assert.equal(kbm.punch.kind, 'key');
  assert.equal(kbm.punch.label, 'Clic izq.');
  assert.equal(kbm.block.kind, 'key');
  assert.equal(kbm.block.label, 'Espacio');

  const ps = resolveZTargetCombatButtons('gamepad', 'playstation');
  assert.equal(ps.punch.kind, 'square');
  assert.equal(ps.punch.label, '□');
  assert.equal(ps.block.kind, 'cross');
  assert.equal(ps.block.label, '✕');

  const xbox = resolveZTargetCombatButtons('gamepad', 'xbox');
  assert.equal(xbox.punch.kind, 'xbox-x');
  assert.equal(xbox.punch.label, 'X');
  assert.equal(xbox.block.kind, 'xbox-a');
  assert.equal(xbox.block.label, 'A');

  const sw = resolveZTargetCombatButtons('gamepad', 'switch');
  assert.equal(sw.punch.kind, 'switch-y');
  assert.equal(sw.punch.label, 'Y');
  assert.equal(sw.block.kind, 'switch-b');
  assert.equal(sw.block.label, 'B');
});

test('registerPlayerPunch advances 3-hit alternating combo and resets after timeout', () => {
  const s = createMeleeCombatState();

  const p1 = registerPlayerPunch(s);
  assert.equal(p1.comboStep, 1);
  assert.equal(p1.swingSide, 'left');
  assert.equal(p1.isFinisher, false);
  assert.equal(p1.damage, MELEE_BASE_DAMAGE);

  stepMeleeCombatState(s, 0.3, false);
  const p2 = registerPlayerPunch(s);
  assert.equal(p2.comboStep, 2);
  assert.equal(p2.swingSide, 'right');
  assert.equal(p2.isFinisher, false);
  assert.equal(p2.damage, MELEE_BASE_DAMAGE);

  stepMeleeCombatState(s, 0.3, false);
  const p3 = registerPlayerPunch(s);
  assert.equal(p3.comboStep, 3);
  assert.equal(p3.swingSide, 'right');
  assert.equal(p3.isFinisher, true);
  assert.equal(p3.damage, MELEE_BASE_DAMAGE + MELEE_FINISHER_BONUS_DAMAGE);
  assert.ok(p3.knockbackScale > 1.3);

  // Wrap around back to 1
  stepMeleeCombatState(s, 0.3, false);
  const p4 = registerPlayerPunch(s);
  assert.equal(p4.comboStep, 1);

  // Reset after comboResetTimer expires
  stepMeleeCombatState(s, MELEE_COMBO_RESET_SEC + 0.1, false);
  assert.equal(s.comboStep, 0);
  const pAfterReset = registerPlayerPunch(s);
  assert.equal(pAfterReset.comboStep, 1);
});

test('guard drops during punch swing, reduces incoming damage, and opens counter window', () => {
  const s = createMeleeCombatState();

  // Holding guard without swinging activates guard
  stepMeleeCombatState(s, 0.1, true);
  assert.equal(s.isGuarding, true);

  const blockedHit = resolveIncomingNpcMeleeHit(s, 8);
  assert.equal(blockedHit.blocked, true);
  assert.equal(blockedHit.damage, 2);
  assert.equal(blockedHit.counterOpened, true);
  assert.equal(s.counterWindowTimer, MELEE_COUNTER_WINDOW_SEC);

  // Counter punch consumes counter window and drops guard briefly during swing
  const counter = registerPlayerPunch(s);
  assert.equal(counter.isCounter, true);
  assert.equal(counter.damage, MELEE_BASE_DAMAGE + MELEE_COUNTER_BONUS_DAMAGE);
  assert.equal(s.counterWindowTimer, 0);
  assert.equal(s.isGuarding, false);

  // While swingTimer is active, holding guard does not re-enable immediately
  stepMeleeCombatState(s, 0.05, true);
  assert.equal(s.isGuarding, false);

  // Once swing ends, guard engages again
  stepMeleeCombatState(s, 0.4, true);
  assert.equal(s.isGuarding, true);

  // Unblocked hit deals full damage
  stepMeleeCombatState(s, 0.05, false);
  const rawHit = resolveIncomingNpcMeleeHit(s, 8);
  assert.equal(rawHit.blocked, false);
  assert.equal(rawHit.damage, 8);
  assert.equal(rawHit.counterOpened, false);
});

test('shouldCivilianFightBackOnPunch and applyUnarmedMeleeAttack let hotheads retaliate unarmed', () => {
  assert.equal(shouldCivilianFightBackOnPunch('hothead', () => 0.99), true);
  assert.equal(shouldCivilianFightBackOnPunch('reserved', () => 0.2), true);
  assert.equal(shouldCivilianFightBackOnPunch('reserved', () => 0.3), false);
  assert.equal(shouldCivilianFightBackOnPunch('sociable', () => 0.5), true);
  assert.equal(shouldCivilianFightBackOnPunch('sociable', () => 0.6), false);

  const player = createInitialPlayer();
  const ll = metersXZToLatLng(0, 0);
  player.lat = ll.lat;
  player.lng = ll.lng;
  player.heading = 0; // +X

  const hothead = makePed('hot_1', 1.4, 0, {
    personality: 'hothead',
    hp: 100,
    maxHp: 100,
  });

  const outcome = applyUnarmedMeleeAttack(player, [hothead], () => 0.25, hothead.id, 30, 1.2);
  assert.equal(outcome.hitPed?.id, 'hot_1');
  assert.equal(outcome.pedKilled, false);
  assert.equal(hothead.hp, 70);
  assert.equal(hothead.state, 'combat');
  assert.equal(hothead.equippedWeapon, 'unarmed');
  assert.ok((hothead.combatAggroTimer ?? 0) >= 20);
  assert.ok(NPC_FIGHT_BACK_QUOTES.includes(hothead.dialogueText as (typeof NPC_FIGHT_BACK_QUOTES)[number]));
});

test('stepPedestrians reduces NPC melee hit to chip damage and opens counter timer when player guards', () => {
  const player = createInitialPlayer();
  const origin = metersXZToLatLng(0, 0);
  player.lat = origin.lat;
  player.lng = origin.lng;
  player.hp = 100;
  player.isGuarding = true;
  player.meleeCounterTimer = 0;

  const fighter = makePed('fighter_1', 1.0, 0, {
    state: 'combat',
    equippedWeapon: 'unarmed',
    combatAggroTimer: 20,
    combatReactionTimer: 0,
    fireCooldown: 0,
    heading: Math.PI, // Facing player at -X
  });

  let observedBlocked: boolean | undefined;
  let observedDamage: number | undefined;
  stepPedestrians(
    [fighter],
    player,
    [],
    0.05,
    0,
    {
      onPedMeleeHitPlayer: (ev) => {
        observedBlocked = ev.blocked;
        observedDamage = ev.damage;
      },
    },
    () => 0.5
  );

  assert.equal(observedBlocked, true);
  assert.equal(observedDamage, 2);
  assert.equal(player.hp, 98);
  assert.equal(player.meleeCounterTimer, MELEE_COUNTER_WINDOW_SEC);
});

test('melee combat stance stays inactive while passively aiming and activates only when combat begins', () => {
  const s = createMeleeCombatState();
  assert.equal(s.inCombat, false);
  assert.equal(s.combatStanceTimer, 0);

  // Passive stepping with no punch and non-hostile target keeps arms relaxed
  stepMeleeCombatState(s, 1.0, false, false);
  assert.equal(s.inCombat, false);

  // Player throwing a punch starts combat mode
  registerPlayerPunch(s);
  assert.equal(s.inCombat, true);
  assert.equal(s.combatStanceTimer, MELEE_COMBAT_STANCE_DURATION_SEC);

  // Cooling down with no hostile target returns to relaxed stance
  stepMeleeCombatState(s, MELEE_COMBAT_STANCE_DURATION_SEC + 0.1, false, false);
  assert.equal(s.inCombat, false);

  // Taking an NPC punch also starts combat mode
  resolveIncomingNpcMeleeHit(s, 8);
  assert.equal(s.inCombat, true);

  // Targeting an active unarmed fighter keeps combat mode engaged
  stepMeleeCombatState(s, MELEE_COMBAT_STANCE_DURATION_SEC + 5, false, true);
  assert.equal(s.inCombat, true);

  // After losing hostile target, remaining timer cools down cleanly
  stepMeleeCombatState(s, MELEE_COMBAT_STANCE_DURATION_SEC + 0.1, false, false);
  assert.equal(s.inCombat, false);

  // Explicit helper enters combat for requested duration and expires cleanly
  enterMeleeCombatStance(s, 3);
  assert.equal(s.inCombat, true);
  stepMeleeCombatState(s, 3.1, false, false);
  assert.equal(s.inCombat, false);

  // Stopping aim immediately exits combat mode and drops guard even with active timer/hostile target
  registerPlayerPunch(s);
  assert.equal(s.inCombat, true);
  stepMeleeCombatState(s, 0.016, true, true, false);
  assert.equal(s.inCombat, false);
  assert.equal(s.combatStanceTimer, 0);
  assert.equal(s.isGuarding, false);
});

test('angry unarmed NPC keeps fighting to the end without timing out or disengaging past 26m', () => {
  const player = createInitialPlayer();
  const origin = metersXZToLatLng(0, 0);
  player.lat = origin.lat;
  player.lng = origin.lng;
  player.hp = 100;

  const angryNpc = makePed('angry_relentless', 32, 0, {
    state: 'combat',
    equippedWeapon: 'unarmed',
    combatAggroTimer: 1.0,
    combatReactionTimer: 0,
    socialMood: 'hostile',
    playerStartedFight: false,
  });

  // Step 4 seconds (past the 1.0s combatAggroTimer) and starting 32m away (past old 26m quit limit)
  for (let i = 0; i < 80; i++) {
    stepPedestrians([angryNpc], player, [], 0.05, i * 0.05, undefined, () => 0.5);
  }
  assert.equal(angryNpc.state, 'combat', 'angry unarmed NPC must keep chasing/fighting until KO or player defeated');
  assert.equal(angryNpc.combatAggroTimer, 1.0, 'unarmed melee aggro timer must not expire');
});

test('police only react to fistfights started by the player when an officer is close enough to witness', () => {
  // Pure proximity check
  const farCop = makePed('cop_far', POLICE_FIGHT_WITNESS_RADIUS_M + 10, 0, { role: 'police' });
  const nearCop = makePed('cop_near', 5, 0, { role: 'police' });
  assert.equal(canPoliceWitnessFight(0, 0, [farCop]), false);
  assert.equal(canPoliceWitnessFight(0, 0, [nearCop]), true);

  // Case 1: Player starts fight with NO police nearby -> NO wanted level
  const p1 = createInitialPlayer();
  const o = metersXZToLatLng(0, 0);
  p1.lat = o.lat;
  p1.lng = o.lng;
  p1.heading = 0;
  p1.wantedLevel = 0;
  const civ1 = makePed('civ_alone', 1.2, 0, { hp: 100 });
  const r1 = applyUnarmedMeleeAttack(p1, [civ1, farCop], () => 0.2);
  assert.equal(civ1.playerStartedFight, true);
  assert.equal(r1.wantedTriggered, false);
  assert.equal(p1.wantedLevel, 0);

  // Case 2: NPC started the fight first (self-defense) with police RIGHT NEXT TO THEM -> NO wanted level
  const p2 = createInitialPlayer();
  p2.lat = o.lat;
  p2.lng = o.lng;
  p2.heading = 0;
  p2.wantedLevel = 0;
  const attacker = makePed('npc_started', 1.2, 0, {
    state: 'combat',
    equippedWeapon: 'unarmed',
    playerStartedFight: false,
    hp: 100,
  });
  const r2 = applyUnarmedMeleeAttack(p2, [attacker, nearCop], () => 0.2);
  assert.equal(attacker.playerStartedFight, false);
  assert.equal(r2.wantedTriggered, false);
  assert.equal(p2.wantedLevel, 0);

  // Case 3: Player starts fight with police RIGHT NEXT TO THEM -> wanted level triggered
  const p3 = createInitialPlayer();
  p3.lat = o.lat;
  p3.lng = o.lng;
  p3.heading = 0;
  p3.wantedLevel = 0;
  const victim = makePed('civ_witnessed', 1.2, 0, { hp: 100 });
  const r3 = applyUnarmedMeleeAttack(p3, [victim, nearCop], () => 0.2);
  assert.equal(victim.playerStartedFight, true);
  assert.equal(r3.wantedTriggered, true);
  assert.ok(p3.wantedLevel >= 1);
});

