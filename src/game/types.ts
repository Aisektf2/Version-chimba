import type { RadioHudState } from './radio';

export type GamepadProfile = 'xbox' | 'playstation' | 'switch' | 'generic';

export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';

export type WeatherType = 'clear' | 'rain' | 'storm' | 'fog' | 'night';

export type CameraPreset = 'chase' | 'far' | 'hood';

export type VehicleKind = 'taxi' | 'sedan' | 'suv' | 'police' | 'chiva' | 'moto';

export type DrivingSurface =
  | 'asphalt_smooth'
  | 'asphalt_urban'
  | 'asphalt_rough'
  | 'cobblestone'
  | 'grass'
  | 'offroad';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface UrbanBounds {
  north: number;
  south: number;
  west: number;
  east: number;
}

export interface RoadNode {
  id: string;
  lat: number;
  lng: number;
  neighbors: string[];
  roadName: string;
  isMain?: boolean;
}

export interface RoadSegment {
  id: string;
  aId: string;
  bId: string;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  widthM: number;
  roadClass: number; // 0=trunk, 1=primary/secondary, 2=tertiary, 3=residential, 4=service, 5=pedestrian
  isMain: boolean;
  roadName: string;
}

export type BuildingStyle = 'colonial' | 'brick' | 'modern' | 'church' | 'kiosk' | 'industrial' | 'hospital';

export interface BuildingFootprint {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  floors: number;
  rotationY: number;
  style: BuildingStyle;
  wallColor: string;
  roofColor: string;
  accentColor: string;
  name?: string;
  polygon?: ReadonlyArray<readonly [number, number]>;
}

export type StaticCollider =
  | {
      kind: 'box';
      id: string;
      x: number;
      z: number;
      halfW: number;
      halfD: number;
      height?: number;
    }
  | {
      kind: 'circle';
      id: string;
      x: number;
      z: number;
      radius: number;
      height?: number;
    }
  | {
      kind: 'poly';
      id: string;
      x: number;
      z: number;
      radius: number;
      pts: ReadonlyArray<readonly [number, number]>;
      height?: number;
    };

export interface CaldasPlace {
  id: string;
  name: string;
  lat: number;
  lng: number;
  address: string;
  category: string;
}

export type WantedState = 'none' | 'active' | 'passive';

export type WeaponId = 'unarmed' | 'pistol' | 'molotov' | 'grenade';

export type EuphoriaPhase = 'none' | 'stumble' | 'airborne' | 'tumble' | 'settled' | 'getup';

export type GunshotHitZone =
  | 'head'
  | 'chest'
  | 'abdomen'
  | 'shoulder_l'
  | 'shoulder_r'
  | 'pelvis'
  | 'leg_l'
  | 'leg_r'
  | 'general';

export type RagdollMuscleMode =
  | 'limp'
  | 'flail_back'
  | 'clutch_wound'
  | 'brace_fall'
  | 'stumble_collapse';

export interface EuphoriaBodyState {
  phase: EuphoriaPhase;
  /** Elapsed time in current phase (s) */
  phaseTime: number;
  /** Remaining duration before transitioning to getup (when alive) */
  holdTimer: number;
  /** World linear velocity (m/s) */
  vx: number;
  vz: number;
  /** Elevation above surfaceHeightAtXZ (m) & vertical velocity (m/s) */
  vertY: number;
  vertVel: number;
  /** Torso orientation relative to character root (radians): pitch (fwd/back Z-rot), roll (side X-rot), twist (Y-rot) */
  torsoPitch: number;
  torsoRoll: number;
  torsoTwist: number;
  torsoPitchVel: number;
  torsoRollVel: number;
  torsoTwistVel: number;
  /** Independent head/neck spring-damper orientation (whiplash + look-toward-ground reflex) */
  headPitch: number;
  headRoll: number;
  headYaw: number;
  headPitchVel: number;
  headRollVel: number;
  headYawVel: number;
  /** Articulated limb spring-damper angles (radians) */
  armLPitch: number;
  armLRoll: number;
  armRPitch: number;
  armRRoll: number;
  legLPitch: number;
  legLRoll: number;
  legRPitch: number;
  legRRoll: number;
  /** Optional yaw rotations so arms reach naturally across torso toward wounds */
  armLYaw?: number;
  armRYaw?: number;
  /** Articulated elbow (+Z bends forward/in) & knee (-Z bends backward) angles */
  elbowLBend?: number;
  elbowRBend?: number;
  kneeLBend?: number;
  kneeRBend?: number;
  /** Pelvis crouch/buckle drop in meters during gut shots, leg hits, or collapses */
  crouchDip?: number;
  /** Limb angular velocities for organic spring-damper trailing & bounce splay */
  armLPitchVel: number;
  armRPitchVel: number;
  legLPitchVel: number;
  legRPitchVel: number;
  /** Stumble active-balance metrics */
  stumblePhase: number;
  stumbleInstability: number;
  /** Reflexive bracing strength [0..1] while falling */
  braceAmount: number;
  /** Smooth 0 -> 1 stand-up animation progress */
  getupProgress: number;
  /** Dominant side of impact (-1 left, +1 right) */
  impactSide: -1 | 1;
  /** Whether character fell face-down (+1) or supine (-1) */
  fallForwardSign: -1 | 1;
  /** Struck anatomical zone driving procedural clutching, twisting, or leg buckling */
  hitZone?: GunshotHitZone;
  /** Strength of zone-specific wound reflex [0..1.4], decays smoothly over time */
  woundClutch?: number;
  /** Number of rapid hits taken during the active stagger sequence */
  consecutiveHits?: number;
  /** Time since last bullet jolt (s) for crisp impact-snap -> clutch -> recovery phasing */
  lastHitTime?: number;
  /** Per-hit procedural style variant (0..3) so arm/recoil reactions vary dynamically each shot */
  reactionVariant?: number;
  /** Deterministic/random seed [0..1) captured at impact for asymmetric limb variation */
  reactionSeed?: number;
}

export type RagdollPhase = 'none' | 'ragdoll' | 'getup';

/**
 * True 12-node 3D Position-Based Dynamics / Verlet articulated ragdoll skeleton:
 * 0: pelvis, 1: shoulderL, 2: shoulderR, 3: head,
 * 4: elbowL, 5: handL, 6: elbowR, 7: handR,
 * 8: kneeL, 9: footL, 10: kneeR, 11: footR.
 * Stored in flat Float32Arrays for zero-GC 60fps simulation.
 */
export interface RagdollState {
  phase: RagdollPhase;
  pos: Float32Array;
  prev: Float32Array;
  getupStartPos: Float32Array;
  phaseTime: number;
  holdTimer: number;
  sleepTimer: number;
  sleeping: boolean;
  alive: boolean;
  getupProgress: number;
  getupHeading: number;
  pelvisGroundY: number;
  pelvisHeightAboveGround: number;
  getupStartX?: number;
  getupStartZ?: number;
  getupTargetX?: number;
  getupTargetZ?: number;
  /** Peak collision normal speed (m/s) recorded on the most recent active Verlet step */
  pendingImpactSpeedMps?: number;
  /** Cooldown (s) preventing a single landing bounce from applying multi-frame impact damage */
  impactHurtCooldown?: number;
  /** Previous Verlet integration dt (s) so speed scales accurately across slow-mo transitions */
  prevStepDt?: number;
  /** Active-ragdoll Euphoria muscle tone [0..1] blending down smoothly to limp ragdoll */
  muscleStrength?: number;
  /** Exponential decay rate (1/s) of active muscle strength */
  muscleDecayRate?: number;
  /** Reflexive active-ragdoll motor pattern during collapse */
  muscleMode?: RagdollMuscleMode;
  /** Struck anatomical zone influencing clutching/bracing motors during collapse */
  muscleTargetZone?: GunshotHitZone;
  /** Dominant side of impact (-1 left, +1 right) for asymmetric bracing/flail */
  muscleSide?: -1 | 1;
}

export interface PlayerState {
  lat: number;
  lng: number;
  heading: number;
  speed: number;
  hp: number;
  maxHp: number;
  stamina: number;
  cash: number;
  wantedLevel: number;
  wantedState: WantedState;
  wantedTimer: number;
  wantedEscaping: boolean;
  wantedEvadeProgress: number;
  wantedCooldownLeft: number;
  wantedSightLostTimer: number;
  wantedDispatchLeft: number;
  policeCatchupLeft: number;
  crimeLat: number | null;
  crimeLng: number | null;
  crimeRadiusM: number;
  bustedProgress: number;
  bustedDone?: boolean;
  /** Cooldown (s) before any police officer may initiate another arrest attempt on the player */
  arrestGlobalCooldown?: number;
  vehicleId: string | null;
  walkPhase: number;
  hitFlash: number;
  verticalY?: number;
  verticalVel?: number;
  fallTime?: number;
  airVx?: number;
  airVz?: number;
  jumpLeadSide?: 1 | -1;
  jumpLandTimer?: number;
  jumpLandImpact?: number;
  knockTimer?: number;
  knockVx?: number;
  knockVz?: number;
  knockPitch?: number;
  knockRoll?: number;
  knockSpin?: number;
  euphoria?: EuphoriaBodyState;
  ragdoll?: RagdollState;
  equippedWeapon?: WeaponId;
  pistolAmmo?: number;
  pistolMagSize?: number;
  molotovAmmo?: number;
  molotovMaxAmmo?: number;
  grenadeAmmo?: number;
  grenadeMaxAmmo?: number;
  policeLethalAuthorized?: boolean;
  inWater?: boolean;
  swimming?: boolean;
  swimPhase?: number;
  waterDepth?: number;
  /** Vehicle ID the player just exited/bailed from (suppresses immediate self-door snap during grace) */
  exitGraceVehicleId?: string | null;
  exitGraceTimer?: number;
  /** True while holding defensive guard in unarmed Z-targeting melee combat */
  isGuarding?: boolean;
  /** Short counter-attack bonus window opened after blocking an incoming punch */
  meleeCounterTimer?: number;
  /** Current on-foot angular turning velocity (rad/s) for smooth acceleration/deceleration turns */
  turnVel?: number;
  /** Signed remaining angle (rad) between player heading and desired movement heading */
  turnAngleDiff?: number;
  /** World-space travel heading (rad) independent of aim heading while strafing/backpedaling */
  moveHeading?: number;
  /** Forward travel component relative to facing heading (-1 backward .. +1 forward) */
  moveLocalFwd?: number;
  /** Rightward travel component relative to facing heading (-1 left .. +1 right) */
  moveLocalRight?: number;
}

export interface Vehicle {
  id: string;
  kind: VehicleKind;
  name: string;
  lat: number;
  lng: number;
  heading: number;
  speed: number;
  lateralSpeed: number;
  steerAngle: number;
  pitchImpulse: number;
  rollAngle?: number;
  /** Motorcycle lean angular velocity (rad/s) for 2nd-order lean-in spring */
  motoLeanVel?: number;
  /** Motorcycle driving pitch offset (rad): >0 wheelie nose-up, <0 stoppie nose-down */
  motoPitchAngle?: number;
  /** Motorcycle pitch angular velocity (rad/s) */
  motoPitchVel?: number;
  /** Forward aero tuck blend [0..1] for reduced drag & higher top speed */
  motoTuck?: number;
  /** Active wheelie intensity [0..1] */
  motoWheelie?: number;
  /** Active stoppie intensity [0..1] */
  motoStoppie?: number;
  /** Continuous foot-paddle animation phase while reversing slowly on a bike */
  motoReversePaddlePhase?: number;
  suspOffset?: number;
  suspVel?: number;
  yawVel?: number;
  /** Continuous world elevation of wheel-driven chassis reference plane (m) */
  bodyY?: number;
  /** Continuous wheel-driven world pitch angle & velocity (rad, rad/s) */
  bodyPitch?: number;
  pitchVel?: number;
  /** Continuous wheel-driven world roll angle & velocity (rad, rad/s) */
  bodyRoll?: number;
  rollVel?: number;
  /** Internal 3D angular velocity state (rad/s in heading frame) during gimbal-free rollover */
  rollSpinX?: number;
  rollSpinY?: number;
  rollSpinZ?: number;
  rollSyncPitchVel?: number;
  rollSyncRollVel?: number;
  rollSyncYawVel?: number;
  /** Per-wheel vertical droop (0 = grounded, >0 = hanging below chassis in air) */
  wheelDroop?: [number, number, number, number];
  /** Number of tires currently within ground contact span */
  groundedWheelCount?: number;
  /** True on previous physics step if vehicle had zero ground contact while elevated */
  wasAirborne?: boolean;
  /** Internal hidden post-airborne window (s) for subtle wheel-down landing bias */
  airborneRollAssistTimer?: number;
  /** Cooldown (s) preventing one touchdown bounce from firing duplicate ground-slam FX */
  lastLandingCooldown?: number;
  /** Pending ground touchdown impact intensity [0..1] consumed by audio/particles/camera */
  pendingLandImpact?: number;
  pendingLandX?: number;
  pendingLandY?: number;
  pendingLandZ?: number;
  /** Transient tire traction loss timer after a heavy collision (s) */
  tractionLossTimer?: number;
  /** Kinetic chassis shudder amplitude after impact (decays smoothly, replaces white flash) */
  impactShudder?: number;
  verticalY?: number;
  verticalVel?: number;
  impactStunTimer?: number;
  fallen?: boolean;
  fallAngle?: number;
  fallSide?: -1 | 1;
  fallAngularVel?: number;
  /** True when an unmanned moving vehicle coasts naturally on momentum instead of applying parked brakes */
  coastingDriverless?: boolean;
  /** True when a motorcycle lost its active rider and undergoes physical balance-loss topple */
  motoUnbalanced?: boolean;
  /** True when an enclosed vehicle's NPC driver died in the seat (kept slumped until pulled out) */
  driverDead?: boolean;
  braking?: boolean;
  reversing?: boolean;
  handbraking?: boolean;
  /** Accumulated braking heat [0..1] from high-speed stops so hard stops carry realistic fade */
  brakeHeat?: number;
  /** Smoothly decaying rear-axle slip blend [0..1] after handbrake release for fluid drift exit */
  driftSlideBlend?: number;
  /** Locked turn side (+1 right, -1 left) of the current drift so counter-steer drifts straight instead of reversing turn */
  driftLockDir?: -1 | 0 | 1;
  /** Held slip angle (rad, positive) captured when counter-steering so the car drifts sideways in a straight line */
  driftHoldBeta?: number;
  /** Continuous duration (s) the handbrake has been held during the current engagement */
  handbrakeHoldTime?: number;
  /** Smoothed longitudinal acceleration (m/s^2) for weight transfer and camera lag */
  longAccel?: number;
  /** Whether vehicle tires/hull are submerged in Río Medellín */
  inWater?: boolean;
  /** Cumulative seconds spent with engine submerged in river water */
  waterSubmergeTime?: number;
  /** True once river water has flooded/disabled the engine */
  waterDamaged?: boolean;
  gear?: number;
  rpmNorm?: number;
  maxSpeed: number;
  accel: number;
  turnRate: number;
  lengthM: number;
  widthM: number;
  mass: number;
  hp: number;
  maxHp: number;
  onFire?: boolean;
  fireTimer?: number;
  exploded?: boolean;
  frontDamage: number;
  rearDamage: number;
  sideDamage: number;
  /** Accumulated left-side (-Z, driver door) impact severity [0..1] */
  leftSideDamage?: number;
  /** Accumulated right-side (+Z, passenger door) impact severity [0..1] */
  rightSideDamage?: number;
  /** Predefined GTA 3D-era damaged panel flags triggered only by strong impacts */
  hoodDamaged?: boolean;
  trunkDamaged?: boolean;
  leftDoorDamaged?: boolean;
  rightDoorDamaged?: boolean;
  /** Hinged hood angle (rad, 0 = latched, ~1.06 = open against windshield) & angular velocity */
  hoodAngle?: number;
  hoodVel?: number;
  /** True when the hood latch is released (from crash or gunfire) so air/gravity/bullets move it freely */
  hoodUnlatched?: boolean;
  /** Bullet-hit latch wear [0..1+] on hood before popping unlatched */
  hoodLatchWear?: number;
  /** Hinged trunk/tailgate angle (rad, 0 = latched, ~1.00 = open) & angular velocity */
  trunkAngle?: number;
  trunkVel?: number;
  /** True when the trunk latch is released (from crash or gunfire) so gravity/bumps/bullets move it freely */
  trunkUnlatched?: boolean;
  /** Bullet-hit latch wear [0..1+] on trunk before popping unlatched */
  trunkLatchWear?: number;
  smokeTimer: number;
  color: string;
  accentColor: string;
  occupiedBy: 'none' | 'npc' | 'player';
  /** True only for freshly spawned parked/empty vehicles that have not been unlocked or occupied yet */
  doorLocked?: boolean;
  /** True once any NPC or the player has occupied/used this vehicle (prevents force_door ever again) */
  wasEverOccupied?: boolean;
  driverHp?: number;
  sirenOn: boolean;
  hitFlash: number;
  doorOpenAngle?: number;
  /** Driver (-Z) door angular velocity (rad/s) */
  leftDoorVel?: number;
  /** True when the driver door latch is released/open so inertia, airflow & bullets swing it freely */
  leftDoorUnlatched?: boolean;
  /** True when the driver accelerated away before closing the door; closes once throttle is released */
  leftDoorClosePending?: boolean;
  /** Bullet-hit latch wear [0..1+] on driver door before popping open */
  leftDoorLatchWear?: number;
  /** Remaining delay before seated player reaches out to pull the door shut after releasing throttle (s) */
  driverDoorPullTimer?: number;
  /** Hinged front passenger (+Z) door angle (rad, 0 = shut, ~1.24 = open) */
  rightDoorOpenAngle?: number;
  /** Passenger (+Z) door angular velocity (rad/s) */
  rightDoorVel?: number;
  /** True when the passenger door latch is released/open so inertia, airflow & bullets swing it freely */
  rightDoorUnlatched?: boolean;
  /** Bullet-hit latch wear [0..1+] on passenger door before popping open */
  rightDoorLatchWear?: number;
  brokenWindows?: {
    front?: boolean;
    rear?: boolean;
    left?: boolean;
    right?: boolean;
  };
  aiTargetNodeId: string;
  aiPrevNodeId: string;
  aiWaitTimer: number;
  aiPursuitRole?: 'direct' | 'intercept_ahead' | 'flank_left' | 'flank_right' | 'rear_left' | 'rear_right';
  aiPursuitRouteIds?: string[];
  aiPursuitRouteTimer?: number;
  aiStuckTimer?: number;
  aiReverseTimer?: number;
  aiRecovering?: boolean;
  aiRecoveryRouteIds?: string[];
  aiRecoveryReplanTimer?: number;
  aiRecoveryGoalPrevNodeId?: string;
  aiRecoveryGoalTargetNodeId?: string;
  aiNeedsRecoveryAfterStun?: boolean;
  aiPanicTimer?: number;
  aiPoliceBoostTimer?: number;
  aiPoliceDisembarked?: boolean;
  /** Total front-seat officers assigned to a police car (2 normally, small chance of 1) */
  policeCrewCount?: 1 | 2;
  /** True while the driver-seat police officer is currently seated inside the car */
  policeDriverPresent?: boolean;
  /** True while the front passenger-seat police officer is currently seated inside the car */
  policePassengerPresent?: boolean;
  /** True while a patrol car holds position waiting for disembarked partner(s) to re-enter */
  policeWaitingForCrew?: boolean;
}

export interface Pedestrian {
  id: string;
  lat: number;
  lng: number;
  heading: number;
  /** Smoothed angular turning velocity (rad/s) for weighted NPC turns without instant snaps */
  turnVel?: number;
  /** Signed remaining angle (rad) to desired heading for head-before-torso turn anticipation */
  turnAngleDiff?: number;
  speed: number;
  /** Baseline normal walking speed (m/s) preserved across knockdowns, ragdolls, stumbles, and fleeing */
  walkSpeed?: number;
  shirtColor: string;
  hairColor: string;
  role: 'citizen' | 'vendor' | 'police';
  state: 'walk' | 'flee' | 'ko' | 'combat';
  koTimer: number;
  walkPhase: number;
  hitFlash: number;
  targetNodeId: string;
  prevNodeId?: string;
  sidewalkSide?: 1 | -1;
  isCrossing?: boolean;
  crossingCooldown?: number;
  waitAtSignal?: boolean;
  hp?: number;
  maxHp?: number;
  panicTimer?: number;
  panicOriginX?: number;
  panicOriginZ?: number;
  /** Structured fear/alarm state driving fleeing, cover-seeking, hiding, and scared dialogue */
  fearState?: 'none' | 'alerted' | 'fleeing' | 'hiding';
  fearReason?:
    | 'gunshot'
    | 'npc_gunshot'
    | 'reckless_driver'
    | 'npc_reckless_driver'
    | 'aimed_weapon'
    | 'witness_kill'
    | 'explosion'
    | 'violence';
  fearSourceIsNpc?: boolean;
  fearCoverX?: number;
  fearCoverZ?: number;
  fearHideTimer?: number;
  /** True when downed by unarmed punches (knockout, not lethal kill): wakes up, complains, and flees */
  knockedOutByMelee?: boolean;
  /** True if the player threw the first punch in the current fistfight; false if the NPC attacked first. */
  playerStartedFight?: boolean;
  /** Seconds remaining while a civilian bystander stops to watch a street fight or knockout */
  spectateFightTimer?: number;
  spectateFightX?: number;
  spectateFightZ?: number;
  /** Target point in the gathering ring around a street fight */
  spectateSpotX?: number;
  spectateSpotZ?: number;
  /** Seconds remaining while dispersing away from a finished fight */
  spectateDisperseTimer?: number;
  /** Spectator reaction attitude: break up the fight vs cheer it on */
  spectateRole?: 'stop' | 'cheer';
  equippedWeapon?: WeaponId;
  fireCooldown?: number;
  recoilTimer?: number;
  muzzleFlashTimer?: number;
  sourceVehicleId?: string;
  /** Which front seat/door a disembarked police officer belongs to */
  sourceSeatSide?: 'left' | 'right';
  /** Current animated police car door exit/cover/re-entry phase */
  policeDoorPhase?:
    | 'none'
    | 'exiting_open'
    | 'exiting_step'
    | 'cover'
    | 'returning_walk'
    | 'entering_step'
    | 'entering_close';
  policeDoorElapsed?: number;
  /** Brief grace timer preventing immediate re-grab after being shoved into ragdoll */
  policeArrestCooldown?: number;
  /** Cached A* vehicle-door pathfinding state reused from player vehicleApproach */
  arrestPathWaypoints?: Array<{ x: number; z: number }>;
  arrestPathIndex?: number;
  arrestPathGoalX?: number;
  arrestPathGoalZ?: number;
  arrestPathTimer?: number;
  arrestPathVehX?: number;
  arrestPathVehZ?: number;
  combatAggroTimer?: number;
  combatReactionTimer?: number;
  combatApproachSeen?: boolean;
  combatMoveSpeed?: number;
  verticalY?: number;
  verticalVel?: number;
  knockVx?: number;
  knockVz?: number;
  knockPitch?: number;
  knockRoll?: number;
  knockSpin?: number;
  euphoria?: EuphoriaBodyState;
  ragdoll?: RagdollState;
  dialogueText: string | null;
  calmQuote?: string | null;
  dialogueKind?: 'calm' | 'danger' | 'police';
  dialogueTimer: number;
  dialogueCooldown?: number;
  /** Elapsed seconds since the current dialogue line appeared (used for pop-in + typewriter) */
  dialogueElapsedSec?: number;
  /** Initial duration of the current dialogue line in seconds */
  dialogueDurationSec?: number;
  /** True when this dialogue bubble should play pop-in + typewriter reveal animation */
  dialogueTypewriter?: boolean;
  /** Monotonic sequence counter incremented whenever a pending reply activates */
  dialogueSeq?: number;
  /** Delayed reply shown after the NPC stops and turns to look at the player */
  pendingDialogueText?: string | null;
  pendingDialogueKind?: 'calm' | 'danger' | 'police';
  pendingDialogueTimer?: number;
  pendingDialogueDuration?: number;
  /** True when the queued reply comes from the La buena / La mala conversation system */
  pendingDialogueTypewriter?: boolean;
  /** Seconds remaining while NPC stops to look at the player and reply to dialogue */
  socialPauseTimer?: number;
  /** Seconds remaining while NPC keeps walking and glances sideways at the player during dialogue */
  socialWalkGlanceTimer?: number;
  /** Seconds remaining in smooth hold-gaze -> pivot legs -> ramp-to-walk exit transition */
  socialResumeTimer?: number;
  /** Initial duration (sec) of the active socialResumeTimer transition */
  socialResumeDuration?: number;
  /** Cached walking route heading (rad) to smoothly pivot toward during socialResumeTimer */
  socialResumeTargetHeading?: number;
  /** Current social reaction style chosen according to NPC personality */
  socialStyle?: 'stop' | 'walk_glance';
  /** Walk speed multiplier applied while replying on the move */
  socialWalkSpeedMult?: number;
  /** Stable personality archetype affecting whether NPC stops or replies walking de reojo */
  personality?: 'sociable' | 'busy' | 'reserved' | 'hothead';
  /** Current social mood triggered by player Z-target dialogue */
  socialMood?: 'happy' | 'angry' | 'sad' | 'hostile' | 'none';
  /** Ordered history of player dialogue choices ('good' | 'bad') for the active conversation */
  conversationHistory?: Array<'good' | 'bad'>;
  /** True once the 4-turn conversation reached its conclusion or escalated to combat */
  conversationClosed?: boolean;
  /** Cooldown before a closed conversation resets so the NPC can talk fresh again */
  conversationCooldownTimer?: number;
  /** Idle timer that resets an unfinished conversation if the player walks away */
  conversationIdleTimer?: number;
  /** True while the NPC body is smoothly turning in place after hitting head-yaw limit */
  socialBodyTurning?: boolean;
  /** Signed body turn-in-place angular velocity (rad/s) for foot-step sync */
  socialTurnVel?: number;
  gazeDwellSec?: number;
  aimPanicCooldown?: number;
  crossTimer?: number;
  waitSignalTimer?: number;
  stallCheckX?: number;
  stallCheckZ?: number;
  stallTimer?: number;
  steerPrefSign?: 1 | -1;
  bubbleScreenX?: number;
  bubbleScreenY?: number;
  bubbleSmoothTimer?: number;
}

export function isPedestrianEntity(entity: PlayerState | Pedestrian): entity is Pedestrian {
  return 'role' in entity;
}

export function resolvePedWalkSpeed(ped: Pick<Pedestrian, 'role' | 'walkSpeed'>): number {
  if (ped.walkSpeed !== undefined && Number.isFinite(ped.walkSpeed) && ped.walkSpeed > 0.1) {
    return ped.walkSpeed;
  }
  return ped.role === 'vendor' ? 0.55 : ped.role === 'police' ? 1.85 : 1.65;
}

export interface CustomWaypoint {
  lat: number;
  lng: number;
  label: string;
  routePath: LatLng[];
}

export interface WeatherState {
  current: WeatherType;
  next: WeatherType;
  blend: number;
  cycleTimer: number;
  lightningFlash: number;
  nextLightningDelay: number;
}

export interface InputSnapshot {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  analogMoveX?: number;
  analogMoveY?: number;
  sprintOrBrake: boolean;
  sprint?: boolean;
  /** Optional 0..1 continuous ramp blending walk base speed -> full sprint speed smoothly. */
  sprintRamp01?: number;
  fastWalk?: boolean;
  handbrake?: boolean;
  jumpJustPressed?: boolean;
  /** True when aiming a weapon or Z-targeting so player moves freely in 360° (strafe/backpedal) while upper body stays aimed */
  aiming?: boolean;
  interactJustPressed: boolean;
  honkJustPressed: boolean;
}

export interface VehicleBannerInfo {
  name: string;
  kind: VehicleKind;
  color: string;
  accentColor: string;
  maxSpeedKmh: number;
}

export interface ZoneBannerInfo {
  title: string;
  altitudeM: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  hp: number;
  maxHp: number;
  stamina: number;
  cash: number;
  wantedLevel: number;
  wantedState: WantedState;
  wantedDispatching?: boolean;
  wantedEscaping: boolean;
  wantedEvadeProgress: number;
  wantedCooldownLeft: number;
  bustedProgress: number;
  speedKmh: number;
  inVehicle: boolean;
  vehicleName: string;
  vehicleHp: number;
  vehicleMaxHp: number;
  vehicleGear?: number;
  vehicleRpmNorm?: number;
  vehicleBraking?: boolean;
  vehicleHandbraking?: boolean;
  vehicleDrifting?: boolean;
  vehicleWaterDamaged?: boolean;
  vehicleOnFire?: boolean;
  vehicleFireTimeLeft?: number;
  swimming?: boolean;
  isMoto?: boolean;
  motoWheelie?: boolean;
  motoStoppie?: boolean;
  motoTuck?: boolean;
  gamepadConnected?: boolean;
  gamepadProfile?: GamepadProfile;
  gamepadLabel?: string;
  nearbyVehicleName: string | null;
  customWaypoint: {
    label: string;
    distanceM: number;
  } | null;
  stolenVehiclesCount: number;
  weather: WeatherType;
  weatherLabel: string;
  sectorName: string;
  roadName: string;
  altitudeM: number;
  mapType: 'hybrid';
  cameraMode: CameraPreset;
  muted: boolean;
  placesLoadedCount: number;
  elapsedSec: number;
  endReason: 'wasted' | 'busted' | null;
  toastText: string | null;
  vehicleBanner: VehicleBannerInfo | null;
  zoneBanner: ZoneBannerInfo | null;
  equippedWeapon?: WeaponId;
  pistolAmmo?: number;
  pistolMagSize?: number;
  molotovAmmo?: number;
  molotovMaxAmmo?: number;
  grenadeAmmo?: number;
  grenadeMaxAmmo?: number;
  isReloading?: boolean;
  isAiming?: boolean;
  zTargetActive?: boolean;
  zTargetGuarding?: boolean;
  zTargetHistory?: Array<'good' | 'bad'>;
  zTargetClosed?: boolean;
  zTargetTurnsMax?: number;
  inputDevice?: 'kbm' | 'gamepad';
  crosshairSpread?: number;
  hitMarkerActive?: boolean;
  hitMarkerKill?: boolean;
  quickWeaponBadge?: {
    weapon: WeaponId;
    progress01: number;
  } | null;
  radio?: RadioHudState | null;
}
