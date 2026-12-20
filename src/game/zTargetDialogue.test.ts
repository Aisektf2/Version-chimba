import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DIALOGUE_BUBBLE_POP_SEC,
  DIALOGUE_TYPEWRITER_START_SEC,
  MAX_CONVERSATION_TURNS,
  NPC_ARC_REPLIES,
  NPC_TEMP_FIRST_NAMES,
  PLAYER_ARC_QUOTES,
  PLAYER_DISPLAY_NAME,
  Z_TARGET_BAD_QUOTES,
  Z_TARGET_GOOD_QUOTES,
  Z_TARGET_NPC_ANGRY_REPLIES,
  Z_TARGET_NPC_GOOD_REPLIES,
  Z_TARGET_NPC_HOSTILE_REPLIES,
  Z_TARGET_NPC_SAD_REPLIES,
  Z_TARGET_NPC_WALK_ANGRY_REPLIES,
  Z_TARGET_NPC_WALK_GOOD_REPLIES,
  applyNpcSocialReaction,
  buildTypewriterCache,
  canContinueNpcConversation,
  classifyConversationArc,
  computeDialogueBubbleReveal,
  createPlayerSpeechState,
  resetPlayerSpeechState,
  resolveNpcDisplayName,
  resolveNpcPersonality,
  resolveNpcSocialBubbleColors,
  resolvePlayerBubbleScreenPos,
  resolveZTargetDialogueButtons,
  stepPlayerSpeechState,
  triggerContextualZTargetDialogue,
  triggerZTargetDialogueChoice,
  type ZTargetDialogueChoice,
} from './zTargetDialogue';
import { metersXZToLatLng } from './geo';
import { stepPedestrians } from './physics';
import type { Pedestrian, PlayerState } from './types';

function makePed(id: string, x: number, z: number, heading = 0): Pedestrian {
  const ll = metersXZToLatLng(x, z);
  return {
    id,
    lat: ll.lat,
    lng: ll.lng,
    heading,
    speed: 1.65,
    walkSpeed: 1.65,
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
  };
}

function makePlayer(x: number, z: number): PlayerState {
  const ll = metersXZToLatLng(x, z);
  return {
    lat: ll.lat,
    lng: ll.lng,
    heading: 0,
    speed: 0,
    hp: 200,
    maxHp: 200,
    stamina: 100,
    cash: 250,
    wantedLevel: 0,
    wantedState: 'none',
    wantedTimer: 0,
    wantedEscaping: false,
    wantedEvadeProgress: 0,
    wantedCooldownLeft: 0,
    wantedSightLostTimer: 0,
    wantedDispatchLeft: 0,
    policeCatchupLeft: 0,
    crimeLat: null,
    crimeLng: null,
    crimeRadiusM: 0,
    bustedProgress: 0,
    vehicleId: null,
    walkPhase: 0,
    hitFlash: 0,
    equippedWeapon: 'unarmed',
  };
}

test('resolveZTargetDialogueButtons returns G/F on PC and matching face icons per gamepad profile', () => {
  const kbm = resolveZTargetDialogueButtons('kbm', 'playstation');
  assert.equal(kbm.good.label, 'G');
  assert.equal(kbm.bad.label, 'F');
  assert.equal(kbm.good.kind, 'key');
  assert.equal(kbm.bad.kind, 'key');

  const ps = resolveZTargetDialogueButtons('gamepad', 'playstation');
  assert.equal(ps.good.kind, 'triangle');
  assert.equal(ps.good.label, '△');
  assert.equal(ps.bad.kind, 'circle');
  assert.equal(ps.bad.label, '○');

  const xbox = resolveZTargetDialogueButtons('gamepad', 'xbox');
  assert.equal(xbox.good.kind, 'xbox-y');
  assert.equal(xbox.good.label, 'Y');
  assert.equal(xbox.bad.kind, 'xbox-b');
  assert.equal(xbox.bad.label, 'B');

  const sw = resolveZTargetDialogueButtons('gamepad', 'switch');
  assert.equal(sw.good.kind, 'switch-x');
  assert.equal(sw.good.label, 'X');
  assert.equal(sw.bad.kind, 'switch-a');
  assert.equal(sw.bad.label, 'A');
});

test('triggerZTargetDialogueChoice picks distinct good/bad quotes, tracks target, and expires cleanly', () => {
  const state = createPlayerSpeechState();
  assert.equal(state.active, false);

  const first = triggerZTargetDialogueChoice(state, 'good', 'ped-1', () => 0);
  assert.equal(state.active, true);
  assert.equal(state.choice, 'good');
  assert.equal(state.targetPedId, 'ped-1');
  assert.ok(Z_TARGET_GOOD_QUOTES.includes(first.playerText as (typeof Z_TARGET_GOOD_QUOTES)[number]));

  const second = triggerZTargetDialogueChoice(state, 'good', 'ped-1', () => 0);
  assert.notEqual(second.playerText, first.playerText, 'should avoid repeating the exact previous good quote');

  const bad = triggerZTargetDialogueChoice(state, 'bad', 'ped-2', () => 0.4);
  assert.equal(state.choice, 'bad');
  assert.equal(state.targetPedId, 'ped-2');
  assert.ok(Z_TARGET_BAD_QUOTES.includes(bad.playerText as (typeof Z_TARGET_BAD_QUOTES)[number]));

  assert.equal(stepPlayerSpeechState(state, 1.5), true);
  assert.equal(state.active, true);
  assert.equal(stepPlayerSpeechState(state, 3.0), false);
  assert.equal(state.active, false);
  assert.equal(state.text, '');
  assert.equal(state.choice, null);

  triggerZTargetDialogueChoice(state, 'good', 'ped-3', () => 0.2);
  resetPlayerSpeechState(state);
  assert.equal(state.active, false);
  assert.equal(state.timer, 0);
});

test('resolvePlayerBubbleScreenPos anchors to player shifted slightly right and stays strictly below target vertically', () => {
  // Player lower than target (normal over-the-shoulder Z-target framing)
  const normal = resolvePlayerBubbleScreenPos({
    playerScreenX: 460,
    playerScreenY: 430,
    targetScreenY: 280,
    vpW: 1280,
    vpH: 720,
    timer: 3.5,
    durationSec: 4.0,
  });
  assert.equal(normal.x, 536, 'bubble sits slightly to the right of player');
  assert.ok(normal.y > 280, 'bubble must be below target');
  assert.ok(normal.y >= 430, 'bubble anchors at/below player body point');
  assert.equal(normal.tailOffsetX, -76, 'tail points straight back to player center');
  assert.equal(normal.opacity, 1);

  // Camera dip edge case: player torso temporarily projects higher than target reticle
  const dipped = resolvePlayerBubbleScreenPos({
    playerScreenX: 440,
    playerScreenY: 250,
    targetScreenY: 310,
    vpW: 1280,
    vpH: 720,
    timer: 3.5,
    durationSec: 4.0,
  });
  assert.equal(dipped.x, 516, 'still tracks player horizontally with rightward offset');
  assert.ok(dipped.y >= 358, 'enforces below-target clearance even when player projects higher');
  assert.equal(dipped.tailOffsetX, -76, 'tail remains pointed at player');

  // Near left edge clamps bubble cleanly inside screen and shifts tail back toward player
  const edge = resolvePlayerBubbleScreenPos({
    playerScreenX: 40,
    playerScreenY: 450,
    targetScreenY: 290,
    vpW: 1280,
    vpH: 720,
    timer: 0.2,
    durationSec: 4.0,
  });
  assert.ok(edge.x >= 166);
  assert.ok(edge.tailOffsetX < 0, 'tail shifts left to keep pointing toward player');
  assert.ok(edge.opacity > 0 && edge.opacity < 1, 'fades smoothly near expiration');
});

test('applyNpcSocialReaction handles happy, angry, sad, and hostile moods accurately', () => {
  const ped = makePed('soc-1', 0, 0);
  ped.personality = 'sociable';

  const happy = applyNpcSocialReaction(ped, 'good', () => 0.2, () => 0.9);
  assert.equal(happy?.mood, 'happy');
  assert.equal(happy?.style, 'stop');
  assert.ok(Z_TARGET_NPC_GOOD_REPLIES.includes(happy!.reply as (typeof Z_TARGET_NPC_GOOD_REPLIES)[number]));
  assert.equal(ped.socialMood, 'happy');
  assert.equal(ped.state, 'walk');
  assert.equal(ped.speed, 0);
  assert.ok((ped.socialPauseTimer ?? 0) >= 4.0);

  const angry = applyNpcSocialReaction(ped, 'bad', () => 0.15, () => 0.9);
  assert.equal(angry?.mood, 'angry');
  assert.ok(Z_TARGET_NPC_ANGRY_REPLIES.includes(angry!.reply as (typeof Z_TARGET_NPC_ANGRY_REPLIES)[number]));
  assert.equal(ped.socialMood, 'angry');
  assert.equal(ped.state, 'walk');
  assert.ok((ped.socialPauseTimer ?? 0) >= 4.0);

  const sad = applyNpcSocialReaction(ped, 'bad', () => 0.55, () => 0.9);
  assert.equal(sad?.mood, 'sad');
  assert.ok(Z_TARGET_NPC_SAD_REPLIES.includes(sad!.reply as (typeof Z_TARGET_NPC_SAD_REPLIES)[number]));
  assert.equal(ped.socialMood, 'sad');
  assert.equal(ped.state, 'walk');
  assert.ok((ped.socialPauseTimer ?? 0) >= 4.0);

  const hostile = applyNpcSocialReaction(ped, 'bad', () => 0.88, () => 0.9);
  assert.equal(hostile?.mood, 'hostile');
  assert.ok(Z_TARGET_NPC_HOSTILE_REPLIES.includes(hostile!.reply as (typeof Z_TARGET_NPC_HOSTILE_REPLIES)[number]));
  assert.equal(ped.socialMood, 'hostile');
  assert.equal(ped.state, 'combat');
  assert.equal(ped.equippedWeapon, 'unarmed');
});

test('stepPedestrians stops paused NPC to face player, waits naturally before replying, and makes hostile NPC shout then punch', () => {
  const player = makePlayer(0, 10);
  // Paused sad NPC initially facing away should stop, wait silently during listening beat, then display reply
  const sadPed = makePed('sad-1', 3.0, 10, 0);
  sadPed.personality = 'sociable';
  const sadReaction = applyNpcSocialReaction(sadPed, 'bad', () => 0.55, () => 0.95);
  assert.equal(sadReaction?.style, 'stop');
  assert.equal(sadPed.dialogueText, null, 'reply should wait briefly before popping up');
  assert.ok((sadPed.pendingDialogueTimer ?? 0) >= 1.0, 'sad reaction has a natural pause beat');
  const startLat = sadPed.lat;
  const startLng = sadPed.lng;

  for (let i = 0; i < 12; i++) {
    stepPedestrians([sadPed], player, [], 0.05, i * 0.05, undefined, () => 0.5);
  }
  assert.equal(sadPed.dialogueText, null, 'NPC should still be listening at 0.6s');
  assert.equal(sadPed.lat, startLat, 'paused NPC must not walk away while listening');

  for (let i = 12; i < 40; i++) {
    stepPedestrians([sadPed], player, [], 0.05, i * 0.05, undefined, () => 0.5);
  }
  assert.equal(sadPed.dialogueText, sadReaction!.reply, 'NPC should display reply after natural delay');
  assert.equal(sadPed.lat, startLat, 'paused NPC must not walk away while replying');
  assert.equal(sadPed.lng, startLng, 'paused NPC must not walk away while replying');
  assert.ok(Math.abs(Math.cos(sadPed.heading) + 1) < 0.15, 'paused NPC should turn to look directly at the player');

  // Hostile NPC should glare/shout briefly, then rush toward player and land melee punches
  const hostilePed = makePed('hostile-1', 3.2, 10, 0);
  hostilePed.personality = 'hothead';
  applyNpcSocialReaction(hostilePed, 'bad', () => 0.9);
  let meleeHits = 0;
  for (let i = 0; i < 110; i++) {
    stepPedestrians(
      [hostilePed],
      player,
      [],
      0.05,
      i * 0.05,
      {
        onPedMeleeHitPlayer: () => {
          meleeHits++;
        },
      },
      () => 0.2
    );
  }
  assert.ok(meleeHits >= 1, 'hostile NPC should close distance and punch player after brief shout');
  assert.ok(player.hp < player.maxHp, 'melee punch should reduce player HP');
});

test('NPC personalities vary stop vs walk_glance replies and walking NPC keeps moving while glancing', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 80; i++) {
    seen.add(resolveNpcPersonality({ id: `citizen-${i}`, role: 'citizen' }));
  }
  assert.equal(seen.size, 4, 'citizens should span all 4 personality types');

  // Busy NPC keeps walking de reojo when greeted (roll 0.5 < 0.74)
  const busyPed = makePed('busy-1', 2.0, 10, 0);
  busyPed.personality = 'busy';
  const busyReact = applyNpcSocialReaction(busyPed, 'good', () => 0.5);
  assert.equal(busyReact?.style, 'walk_glance');
  assert.equal(busyPed.socialPauseTimer, 0, 'walk_glance NPC must NOT stop');
  assert.ok((busyPed.socialWalkGlanceTimer ?? 0) >= 4.0);
  assert.ok(
    Z_TARGET_NPC_WALK_GOOD_REPLIES.busy.includes(
      busyReact!.reply as (typeof Z_TARGET_NPC_WALK_GOOD_REPLIES.busy)[number]
    )
  );
  assert.ok((busyPed.socialWalkSpeedMult ?? 0) > 1.0, 'busy NPC walks briskly');

  // Step simulation: walk_glance NPC must keep moving forward while promoting typewriter reply
  const player = makePlayer(0, 10);
  const startLng = busyPed.lng;
  const startLat = busyPed.lat;
  for (let i = 0; i < 30; i++) {
    stepPedestrians([busyPed], player, [], 0.05, i * 0.05, undefined, () => 0.5);
  }
  const movedDist = Math.hypot(busyPed.lng - startLng, busyPed.lat - startLat);
  assert.ok(movedDist > 1e-6, 'walk_glance NPC must keep moving while replying');
  assert.equal(busyPed.dialogueText, busyReact!.reply);
  assert.equal(busyPed.dialogueTypewriter, true);

  // Reserved NPC often walks faster when insulted with angry/sad reply
  const resPed = makePed('res-1', 2.0, 10, 0);
  resPed.personality = 'reserved';
  const resReact = applyNpcSocialReaction(resPed, 'bad', () => 0.2, () => 0.5);
  assert.equal(resReact?.mood, 'angry');
  assert.equal(resReact?.style, 'walk_glance');
  assert.ok(
    Z_TARGET_NPC_WALK_ANGRY_REPLIES.reserved.includes(
      resReact!.reply as (typeof Z_TARGET_NPC_WALK_ANGRY_REPLIES.reserved)[number]
    )
  );
  assert.ok((resPed.socialWalkSpeedMult ?? 0) > 1.15);

  // Hothead turns hostile much more readily on insults (roll 0.52 >= 0.46 -> hostile)
  const hotPed = makePed('hot-1', 2.0, 10, 0);
  hotPed.personality = 'hothead';
  const hotReact = applyNpcSocialReaction(hotPed, 'bad', () => 0.52);
  assert.equal(hotReact?.mood, 'hostile');
  assert.equal(hotReact?.style, 'stop');
  assert.equal(hotPed.state, 'combat');

  // After socialWalkGlanceTimer runs out, style & speed multiplier clear cleanly
  for (let i = 0; i < 120; i++) {
    stepPedestrians([busyPed], player, [], 0.05, (i + 30) * 0.05, undefined, () => 0.5);
  }
  assert.equal(busyPed.socialWalkGlanceTimer, 0);
  assert.equal(busyPed.socialStyle, undefined);
  assert.equal(busyPed.socialWalkSpeedMult, undefined);
});

test('computeDialogueBubbleReveal animates bubble pop-in FIRST, then types letters with cursor and clean Unicode handling', () => {
  const sample = '¡Gracias, parce! Igual usted.';
  const cache = buildTypewriterCache(sample);

  // t = 0: bubble begins small, text MUST be empty, cursor hidden
  const t0 = computeDialogueBubbleReveal(sample, 0, 4.0, false, cache);
  assert.equal(t0.phase, 'popping');
  assert.equal(t0.isPopping, true);
  assert.equal(t0.isTyping, false);
  assert.equal(t0.visibleChars, 0);
  assert.equal(t0.visibleText, '');
  assert.equal(t0.showCursor, false);
  assert.ok(t0.bubbleScale < 0.7, 'bubble should start scaled down for pop-in');
  assert.ok(t0.bubbleOffsetY > 5, 'bubble should start slightly offset');

  // Mid pop-in: bubble is expanding/overshooting, text STILL empty
  const tPop = computeDialogueBubbleReveal(sample, DIALOGUE_BUBBLE_POP_SEC * 0.5, 3.86, false, cache);
  assert.equal(tPop.phase, 'popping');
  assert.equal(tPop.visibleChars, 0, 'letters must not start appearing while bubble pops in');
  assert.equal(tPop.visibleText, '');
  assert.ok(tPop.bubbleScale > t0.bubbleScale, 'bubble must grow during pop-in');

  // Shortly after typewriter start: bubble settled near 1.0, letters typing monotonically
  const tType1 = computeDialogueBubbleReveal(sample, DIALOGUE_TYPEWRITER_START_SEC + 0.14, 3.6, false, cache);
  const tType2 = computeDialogueBubbleReveal(sample, DIALOGUE_TYPEWRITER_START_SEC + 0.45, 3.3, false, cache);
  assert.equal(tType1.phase, 'typing');
  assert.equal(tType1.isTyping, true);
  assert.equal(tType1.showCursor, true);
  assert.ok(tType1.visibleChars > 0 && tType1.visibleChars < tType1.totalChars);
  assert.equal(tType1.visibleText, Array.from(sample).slice(0, tType1.visibleChars).join(''));
  assert.ok(tType2.visibleChars > tType1.visibleChars, 'visible character count must increase over time');
  assert.ok(Math.abs(tType2.bubbleScale - 1) < 0.02, 'bubble settles at scale 1 once pop finishes');

  // After typing finishes: full line visible, caret hidden
  const tDone = computeDialogueBubbleReveal(sample, 2.2, 1.8, false, cache);
  assert.equal(tDone.phase, 'complete');
  assert.equal(tDone.isComplete, true);
  assert.equal(tDone.visibleText, sample);
  assert.equal(tDone.visibleChars, tDone.totalChars);
  assert.equal(tDone.showCursor, false);
  assert.equal(tDone.opacity, 1);

  // Near expiration: gentle fade out + subtle shrink
  const tExit = computeDialogueBubbleReveal(sample, 3.85, 0.15, false, cache);
  assert.ok(tExit.opacity > 0 && tExit.opacity < 1);
  assert.ok(tExit.bubbleScale < 1 && tExit.bubbleScale > 0.92);

  // Reduced motion shows full text immediately at scale 1
  const tReduced = computeDialogueBubbleReveal(sample, 0.02, 3.98, true, cache);
  assert.equal(tReduced.phase, 'complete');
  assert.equal(tReduced.visibleText, sample);
  assert.equal(tReduced.bubbleScale, 1);
  assert.equal(tReduced.showCursor, false);

  // Punctuation pauses delay subsequent characters slightly compared to plain letters
  const plain = 'aaaaaaaaaaaaaaaaaaaa';
  const punct = 'a, a! a? a. a… aaaaa';
  const plainDone = buildTypewriterCache(plain).charTimes.at(-1)!;
  const punctDone = buildTypewriterCache(punct).charTimes.at(-1)!;
  assert.ok(punctDone > plainDone, 'punctuation should add natural pause beats');

  // Emoji / surrogate pair safety
  const withAccents = 'Uy… ¡qué energía!';
  const uReveal = computeDialogueBubbleReveal(withAccents, DIALOGUE_TYPEWRITER_START_SEC + 0.12, 3.5);
  assert.equal(uReveal.visibleText, Array.from(withAccents).slice(0, uReveal.visibleChars).join(''));
});

test('triggerZTargetDialogueChoice increments utteranceId and social replies enable typewriter progression', () => {
  const state = createPlayerSpeechState();
  assert.equal(state.utteranceId, 0);
  triggerZTargetDialogueChoice(state, 'good', 'ped-1', () => 0);
  assert.equal(state.utteranceId, 1);
  triggerZTargetDialogueChoice(state, 'bad', 'ped-1', () => 0.3);
  assert.equal(state.utteranceId, 2);

  const player = makePlayer(0, 10);
  const ped = makePed('soc-tw', 2.8, 10, 0);
  applyNpcSocialReaction(ped, 'good', () => 0.25);
  assert.equal(ped.pendingDialogueTypewriter, true);

  for (let i = 0; i < 30; i++) {
    stepPedestrians([ped], player, [], 0.05, i * 0.05, undefined, () => 0.5);
  }
  assert.equal(ped.dialogueTypewriter, true, 'promoted social reply must preserve typewriter flag');
  assert.ok((ped.dialogueSeq ?? 0) >= 1, 'dialogueSeq must increment when reply becomes active');
  assert.ok((ped.dialogueElapsedSec ?? 0) > 0, 'dialogueElapsedSec must advance while reply is visible');

  assert.equal(resolveNpcSocialBubbleColors('happy').accent, '#6ee7b7');
  assert.equal(resolveNpcSocialBubbleColors('sad').accent, '#7dd3fc');
  assert.equal(resolveNpcSocialBubbleColors('hostile').accent, '#fb7185');
  assert.equal(resolveNpcSocialBubbleColors('angry').accent, '#fbbf24');
});

test('classifyConversationArc maps all 30 possible 1..4-turn Good/Bad combinations cleanly', () => {
  assert.equal(MAX_CONVERSATION_TURNS, 4);
  assert.equal(classifyConversationArc(['good', 'good', 'good']), 'streak_good');
  assert.equal(classifyConversationArc(['bad', 'bad', 'bad']), 'streak_bad');
  assert.equal(classifyConversationArc(['good', 'bad', 'good']), 'whiplash_good');
  assert.equal(classifyConversationArc(['bad', 'good', 'bad']), 'whiplash_bad');
  assert.equal(classifyConversationArc(['good', 'bad']), 'betray_to_bad');
  assert.equal(classifyConversationArc(['bad', 'good']), 'redeem_to_good');
  assert.equal(classifyConversationArc(['good', 'good', 'bad']), 'late_betrayal');
  assert.equal(classifyConversationArc(['bad', 'bad', 'good']), 'late_apology');
  assert.equal(classifyConversationArc(['good', 'good', 'good', 'good']), 'finale_besties');
  assert.equal(classifyConversationArc(['bad', 'bad', 'bad', 'bad']), 'finale_brawl');
  assert.equal(classifyConversationArc(['good', 'bad', 'good', 'bad']), 'finale_chaos_bad');
  assert.equal(classifyConversationArc(['bad', 'good', 'bad', 'good']), 'finale_chaos_good');

  // Verify every single sequence of length 1..4 (2 + 4 + 8 + 16 = 30) resolves to non-empty quotes
  const choices: ZTargetDialogueChoice[] = ['good', 'bad'];
  const allSeqs: ZTargetDialogueChoice[][] = [];
  for (let len = 1; len <= 4; len++) {
    const count = 1 << len;
    for (let mask = 0; mask < count; mask++) {
      const seq: ZTargetDialogueChoice[] = [];
      for (let b = 0; b < len; b++) {
        seq.push(choices[(mask >> b) & 1]);
      }
      allSeqs.push(seq);
    }
  }
  assert.equal(allSeqs.length, 30);
  for (const seq of allSeqs) {
    const arc = classifyConversationArc(seq);
    assert.ok(PLAYER_ARC_QUOTES[arc].length >= 2, `missing player quotes for arc ${arc}`);
    assert.ok(NPC_ARC_REPLIES[arc].length >= 2, `missing NPC replies for arc ${arc}`);
  }
});

test('triggerContextualZTargetDialogue tracks 4-turn chains per NPC, caps at 4, closes on hostility, and resets cleanly', () => {
  const speech = createPlayerSpeechState();
  const pedA = makePed('conv-a', 2.5, 10, 0);
  pedA.personality = 'sociable';
  const pedB = makePed('conv-b', 4.5, 10, 0);
  pedB.personality = 'reserved';

  // Full G -> B -> G -> B rollercoaster on pedA (4 turns total: initial + 3 follow-ups)
  const t1 = triggerContextualZTargetDialogue(speech, 'good', pedA, () => 0.1, () => 0.9);
  assert.equal(t1?.arc, 'open_good');
  assert.equal(t1?.turnNumber, 1);
  assert.equal(t1?.closed, false);

  const t2 = triggerContextualZTargetDialogue(speech, 'bad', pedA, () => 0.5, () => 0.9);
  assert.equal(t2?.arc, 'betray_to_bad');
  assert.equal(t2?.turnNumber, 2);
  assert.equal(t2?.closed, false);
  assert.ok(NPC_ARC_REPLIES.betray_to_bad.includes(t2!.reaction.reply));

  // Separate pedB has its own independent history (starts at turn 1!)
  const b1 = triggerContextualZTargetDialogue(speech, 'good', pedB, () => 0.1, () => 0.9);
  assert.equal(b1?.turnNumber, 1);
  assert.equal(b1?.arc, 'open_good');
  assert.deepEqual(pedB.conversationHistory, ['good']);

  // Continue pedA cleanly at turn 3 and turn 4
  const t3 = triggerContextualZTargetDialogue(speech, 'good', pedA, () => 0.2, () => 0.9);
  assert.equal(t3?.arc, 'whiplash_good');
  assert.equal(t3?.turnNumber, 3);
  assert.equal(speech.turnNumber, 3);

  const t4 = triggerContextualZTargetDialogue(speech, 'bad', pedA, () => 0.8, () => 0.9);
  assert.equal(t4?.arc, 'finale_chaos_bad');
  assert.equal(t4?.turnNumber, 4);
  assert.equal(t4?.closed, true);
  assert.equal(canContinueNpcConversation(pedA), false);

  // 5th message must be rejected while conversation is closed
  const t5 = triggerContextualZTargetDialogue(speech, 'good', pedA, () => 0.1, () => 0.9);
  assert.equal(t5, null);

  // Hostile escalation closes conversation early on turn 2/3
  const pedHot = makePed('conv-hot', 3.0, 10, 0);
  pedHot.personality = 'hothead';
  triggerContextualZTargetDialogue(speech, 'bad', pedHot, () => 0.1, () => 0.9); // angry
  const hot2 = triggerContextualZTargetDialogue(speech, 'bad', pedHot, () => 0.1, () => 0.9); // hostile (0.1 < 0.55)
  assert.equal(hot2?.arc, 'escalate_bad');
  assert.equal(hot2?.reaction.mood, 'hostile');
  assert.equal(hot2?.closed, true);
  assert.equal(pedHot.state, 'combat');

  // Cooldown reset in stepPedestrians re-opens closed non-combat conversation
  const player = makePlayer(0, 10);
  pedA.state = 'walk';
  pedA.conversationCooldownTimer = 0.2;
  for (let i = 0; i < 6; i++) {
    stepPedestrians([pedA], player, [], 0.05, i * 0.05, undefined, () => 0.5);
  }
  assert.equal(pedA.conversationClosed, false);
  assert.deepEqual(pedA.conversationHistory, []);
  assert.equal(canContinueNpcConversation(pedA), true);

  // Idle reset clears unfinished history after player walks away
  pedB.dialogueText = null;
  pedB.pendingDialogueText = null;
  pedB.conversationIdleTimer = 0.15;
  for (let i = 0; i < 5; i++) {
    stepPedestrians([pedB], player, [], 0.05, i * 0.05, undefined, () => 0.5);
  }
  assert.deepEqual(pedB.conversationHistory, []);
});

test('PLAYER_DISPLAY_NAME is Juan Pablo and resolveNpcDisplayName returns clean names without mood labels', () => {
  assert.equal(PLAYER_DISPLAY_NAME, 'Juan Pablo');
  assert.equal(resolveNpcDisplayName({ id: 'cop-1', role: 'police' }), 'Policía');
  assert.equal(resolveNpcDisplayName({ id: 'vend-1', role: 'vendor' }), 'Vendedor');
  const citizenName = resolveNpcDisplayName({ id: 'cit-42', role: 'citizen' });
  assert.ok(NPC_TEMP_FIRST_NAMES.includes(citizenName as (typeof NPC_TEMP_FIRST_NAMES)[number]));
  assert.equal(resolveNpcDisplayName({ id: 'cit-42', role: 'citizen' }), citizenName);
  assert.equal(citizenName.includes('Enojado'), false);
  assert.equal(citizenName.includes('Triste'), false);
  assert.equal(citizenName.includes('Furioso'), false);
});

test('stopped NPC smoothly holds gaze, pivots, and ramps speed on both stop->walk_glance and natural pause expiry', () => {
  const player = makePlayer(0, 10);
  // Case 1: player says something bad (NPC gets angry and stops), then says something good (walk_glance)
  const ped = makePed('smooth-exit-1', 2.5, 10, Math.PI);
  ped.personality = 'busy';
  // Force 'bad' -> angry stop (roll < thresholds.angry, styleRng high -> stop)
  const badReact = applyNpcSocialReaction(ped, 'bad', () => 0.1, () => 0.99);
  assert.equal(badReact?.style, 'stop');
  assert.ok((ped.socialPauseTimer ?? 0) > 2.0);
  assert.equal(ped.speed, 0);

  // Now player says 'good' -> busy NPC wants 'walk_glance' (styleRng = 0.01 < walkProb)
  const goodReact = applyNpcSocialReaction(ped, 'good', () => 0.1, () => 0.01);
  assert.equal(goodReact?.style, 'walk_glance');
  assert.equal(ped.socialPauseTimer, 0);
  assert.ok((ped.socialResumeTimer ?? 0) > 0, 'must enter smooth resume transition instead of snapping');
  assert.equal(ped.speed, 0, 'must NOT snap straight to full walk speed on the frame after good reply');
  assert.ok((ped.socialWalkGlanceTimer ?? 0) > 3.0, 'must keep glancing back at player during departure');

  // Step simulation: verify speed ramps smoothly from 0 and finishes transition cleanly
  let maxSingleStepSpeedJump = 0;
  let prevSpd = 0;
  let sawTurning = false;
  let finished = false;
  for (let i = 0; i < 120; i++) {
    stepPedestrians([ped], player, [], 0.033, i * 0.033, undefined, () => 0.5);
    const jump = Math.abs(ped.speed - prevSpd);
    if (jump > maxSingleStepSpeedJump) maxSingleStepSpeedJump = jump;
    if (ped.socialBodyTurning || Math.abs(ped.socialTurnVel ?? 0) > 0.1) sawTurning = true;
    prevSpd = ped.speed;
    if ((ped.socialResumeTimer ?? 0) === 0 && i > 10) {
      finished = true;
      break;
    }
  }
  assert.ok(maxSingleStepSpeedJump < 0.3, `speed snapped too fast: ${maxSingleStepSpeedJump}`);
  assert.ok(sawTurning || ped.speed > 0.5, 'NPC should smoothly turn/accelerate into walk');
  assert.equal(finished, true, 'smooth resume transition must complete cleanly');
  assert.ok((ped.socialWalkGlanceTimer ?? 0) > 0, 'should still glance back briefly after turning');

  // Case 2: natural socialPauseTimer expiration also transitions smoothly into resume + lookback
  const ped2 = makePed('smooth-exit-2', 2.5, 10, Math.PI);
  ped2.personality = 'sociable';
  ped2.socialPauseTimer = 0.02;
  ped2.socialMood = 'happy';
  ped2.speed = 0;
  stepPedestrians([ped2], player, [], 0.05, 0.05, undefined, () => 0.5);
  assert.equal(ped2.socialPauseTimer, 0);
  assert.ok((ped2.socialResumeTimer ?? 0) > 0.8, 'natural pause expiry must enter smooth resume');
  assert.equal(ped2.speed, 0, 'natural pause expiry must NOT snap speed to full walk immediately');
  assert.ok((ped2.socialWalkGlanceTimer ?? 0) > 1.0, 'natural pause expiry must keep gaze briefly');
});
