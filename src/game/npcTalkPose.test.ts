import assert from 'node:assert/strict';
import test from 'node:test';
import { computeNpcTalkPoseInPlace, createNpcTalkPose } from './npcTalkPose';

test('computeNpcTalkPoseInPlace produces distinct mood-appropriate arm gestures and listening restraint', () => {
  const listen = createNpcTalkPose();
  const happy = createNpcTalkPose();
  const angry = createNpcTalkPose();
  const sad = createNpcTalkPose();
  const hostile = createNpcTalkPose();

  computeNpcTalkPoseInPlace('happy', 0.4, false, 0, listen);
  computeNpcTalkPoseInPlace('happy', 0.4, true, 0, happy);
  computeNpcTalkPoseInPlace('angry', 0.4, true, 0, angry);
  computeNpcTalkPoseInPlace('sad', 0.4, true, 0, sad);
  computeNpcTalkPoseInPlace('hostile', 0.4, true, 0, hostile);

  // Speaking raises arms noticeably more than listening beat
  assert.ok(happy.armLRotZ > listen.armLRotZ + 0.15, 'happy speaking gestures lift arms higher than listening');
  assert.ok(angry.armRRotZ > happy.armRRotZ, 'angry gesturing should be more forceful than happy');
  assert.ok(hostile.armLRotZ > 0.7 && hostile.armRRotZ > 0.7, 'hostile taunt raises both arms high');
  assert.ok(sad.headRotZ < -0.2, 'sad talking bows the head downward');
  assert.ok(sad.bodyRotZ < happy.bodyRotZ - 0.05, 'sad talking slouches torso more than happy');

  // Verify dynamic arm oscillation across time while speaking
  const sampleA = createNpcTalkPose();
  const sampleB = createNpcTalkPose();
  computeNpcTalkPoseInPlace('happy', 0.1, true, 0, sampleA);
  computeNpcTalkPoseInPlace('happy', 0.8, true, 0, sampleB);
  assert.ok(
    Math.abs(sampleA.armLRotZ - sampleB.armLRotZ) > 0.08,
    'arms should visibly animate while speaking'
  );
  assert.ok(
    Math.abs(sampleA.elbowLRotZ - sampleB.elbowLRotZ) > 0.05,
    'elbows should articulate naturally while speaking'
  );
});
