import * as THREE from 'three';
import {
  getTerrainSlopeXZInPlace,
  getWaterStateAtXZ,
  groundHeightAtXZ,
  latToZ,
  lngToX,
  surfaceHeightAtXZ,
} from '../game/geo';
import {
  computeDualHeadlightPosesInPlace,
  computeIndependentWheelAndChassisPoseInPlace,
  computeTaillightEmitterPosesInPlace,
  computeWheelVisualHubY,
  getVehicleChassisSpec,
  getVehicleHullBounds,
  type DualHeadlightEmitterSet,
  type IndependentVehiclePose,
  type TaillightEmitterSet,
} from '../game/vehicleSuspension';
import { normalizeAngle } from '../game/vehicleQueries';
import { classifySpectatorAnimMood } from '../game/npcFear';
import { MELEE_PUNCH_SWING_DURATION_SEC, type PlayerMeleeCombatState } from '../game/meleeCombat';
import {
  POLICE_ENTER_CLOSE_DUR_SEC,
  POLICE_ENTER_STEP_DUR_SEC,
  POLICE_EXIT_OPEN_DUR_SEC,
  POLICE_EXIT_STEP_DUR_SEC,
} from '../game/policeCrew';
import { resolvePedWalkSpeed, type CameraPreset, type GamePhase, type Pedestrian, type PlayerState, type Vehicle } from '../game/types';
import type { HijackSequenceState } from '../game/hijack';
import type { VehicleExitSequenceState } from '../game/vehicleExit';
import type { PoliceArrestSequenceState } from '../game/policeArrest';
import type { EffectiveRenderBudgets, GraphicsSettings } from '../game/graphicsSettings';
import type { ChaseCameraState } from '../game/camera';
import type { ThrowableKind } from '../game/molotov';
import {
  computeLocomotionGaitInPlace,
  type CharacterLocomotionHint,
  type LocomotionGaitOutput,
} from '../game/characterRunPose';
import {
  createLocomotionDynamicsState,
  resetLocomotionDynamicsState,
  stepLocomotionDynamics,
  type LocomotionDynamicsState,
} from '../game/locomotionDynamics';
import type { PaceHoldTransitionState } from '../game/locomotionTransition';
import { resolveNpcPersonality } from '../game/zTargetDialogue';
import { computeNpcTalkPoseInPlace, type NpcTalkPose } from '../game/npcTalkPose';
import {
  createNpcHeadLookState,
  resolveSocialWalkGlanceProfile,
  selectAmbientNpcLookTarget,
  stepNpcHeadLook,
  type AmbientNpcCandidate,
  type NpcHeadLookState,
} from '../game/npcHeadLook';
import {
  resetProceduralFootIKState,
  type ProceduralFootIKState,
} from '../game/proceduralFootIK';
import { computeVehiclePulloutSeatOffsetZ } from '../game/characterArrestPose';
import {
  applyCharacterAimPose,
  applyCharacterEuphoriaPose,
  applyCharacterExitPose,
  applyCharacterHijackPose,
  applyCharacterKnockdownPose,
  applyCharacterMolotovPose,
  applyCharacterPoliceArrestPose,
  applyCharacterPoliceDoorPose,
  applyCharacterRagdollPose,
  applyCharacterRunPose,
  applyCharacterSeatedPose,
  applyCharacterSwimPose,
  applyEjectedDriverPose,
  applyVehicleArrestContactIK,
  resetCharacterStandingPose,
  setCharacterLodAndShadow,
  setVehicleLodAndShadow,
  updateVehicleDamageVisuals,
  updateVehicleWindowVisuals,
  type CharacterRig,
  type VehicleRig,
} from './models3d';
import type { CharacterRigPool, VehicleRigPool } from './rigPool';
import type { ParticlePool3D } from './particles3d';
import {
  syncFrozenLightFromVector,
  syncFrozenLightPosition,
} from './lightTransform';

export interface WeaponVisualState {
  isAiming: boolean;
  activelyAiming: boolean;
  aimPitch: number;
  recoil01: number;
  muzzleFlashActive: boolean;
  molotovThrow01: number;
}

export interface JumpPoseScratch {
  verticalVel: number;
  verticalY: number;
  speed: number;
  leadSide: 1 | -1;
  landRecover01: number;
  landImpact: number;
}

export interface SceneSyncContext {
  // Renderer / scene / lights
  isSoftwareGl: boolean;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  headlightMainBeam: THREE.SpotLight;
  headlightMainTarget: THREE.Object3D;
  taillightLeft: THREE.SpotLight;
  taillightLeftTarget: THREE.Object3D;
  sirenLightRed: THREE.PointLight;
  particles3d: ParticlePool3D;

  // Rigs & pools
  playerRig: CharacterRig;
  ejectedNpcRig: CharacterRig;
  ejectedPoliceRig: CharacterRig;
  vehicleRigPool: VehicleRigPool;
  pedRigPool: CharacterRigPool;
  vehicleRigs: Map<string, VehicleRig>;
  pedRigs: Map<string, CharacterRig>;
  activeVehIds: Set<string>;
  activePedIds: Set<string>;

  // Pre-allocated math & pose scratch objects
  _entityFrustum: THREE.Frustum;
  _entityProjMat: THREE.Matrix4;
  _entitySphere: THREE.Sphere;
  _vehPoseScratch: IndependentVehiclePose;
  _vehCgVec: THREE.Vector3;
  _vehCgEuler: THREE.Euler;
  _hlDualScratch: DualHeadlightEmitterSet;
  _hlSrcWorld: THREE.Vector3;
  _hlMainWorld: THREE.Vector3;
  _tlPoseScratch: TaillightEmitterSet;
  _tlSrcWorld: THREE.Vector3;
  _tlTgtWorld: THREE.Vector3;
  _molotovFlameWorldPos: THREE.Vector3;
  _glowSlopeScratch: { pitch: number; roll: number };
  _meleeCombatState: PlayerMeleeCombatState;

  // Shared mutable scalar/ref outputs updated by syncEntitiesToScene
  heldMolotovFlamePos: THREE.Vector3 | null;
  tailSpotSmooth: number;
  useHeroShadow?: boolean;

  // Simulation refs
  hijackSeqRef: { current: HijackSequenceState | null };
  exitSeqRef: { current: VehicleExitSequenceState | null };
  policeArrestSeqRef: { current: PoliceArrestSequenceState | null };
  graphicsSettingsRef: { current: GraphicsSettings };
  budgetsRef: { current: EffectiveRenderBudgets };
  phaseRef: { current: GamePhase };
  cameraPresetRef: { current: CameraPreset };
  chaseCamStateRef: { current: ChaseCameraState };
  userOrbitOffsetRef: { current: number };
  headlightsManualRef: { current: boolean | null };
  playerRef: { current: PlayerState };
  vehiclesRef: { current: Vehicle[] };
  pedestriansRef: { current: Pedestrian[] };
  weaponVisualStateRef: { current: WeaponVisualState };

  // Module-level animation scratch buffers & helpers
  _playerGaitScratch: LocomotionGaitOutput;
  _playerLocoDyn: LocomotionDynamicsState;
  _playerPaceTransition: PaceHoldTransitionState;
  _npcTalkPoseScratch: NpcTalkPose;
  _playerLocomotionHint: CharacterLocomotionHint;
  _pedLocoDynMap: WeakMap<Pedestrian, LocomotionDynamicsState>;
  _pedHeadLookMap: WeakMap<Pedestrian, NpcHeadLookState>;
  _playerFootIK: ProceduralFootIKState;
  PED_FOOT_IK_DIST_SQ: number;
  _ambientNpcPool: AmbientNpcCandidate[];
  _playerJumpPoseScratch: JumpPoseScratch;
  updateCharacterFootIK: (
    rig: CharacterRig,
    ik: ProceduralFootIKState,
    dt: number,
    charX: number,
    charY: number,
    charZ: number,
    heading: number,
    speedHint?: number,
    walkPhase?: number
  ) => void;
  getOrCreatePedFootIK: (ped: Pedestrian) => ProceduralFootIKState;
  sampleGroundSlopeAlongHeading: (x: number, z: number, heading: number) => number;
  findVehicleById: (vehicles: ReadonlyArray<Vehicle>, id: string | null) => Vehicle | null;
  computeLiveCrosshairTarget: (
    pxWorld: number,
    pyShoulder: number,
    pzWorld: number,
    inVeh: boolean
  ) => unknown;
  applySolvedSeatedAimPose: (
    rig: CharacterRig,
    vehRig: VehicleRig,
    vehKind: Vehicle['kind'],
    steerAngle: number,
    fallbackYawLocal: number,
    fallbackPitch: number,
    recoil01: number,
    muzzleFlashActive: boolean,
    motoPose?: {
      leanRad: number;
      tuck01: number;
      wheelie01: number;
      stoppie01: number;
      speed: number;
      reversing: boolean;
      reversePaddlePhase: number;
    }
  ) => void;
  applySolvedStandingAimPose: (
    rig: CharacterRig,
    movingRatio: number,
    walkPhase: number,
    isAiming: boolean,
    recoil01: number,
    muzzleFlashActive: boolean,
    jumpY: number,
    runBlendOverride?: number,
    dynamics?: LocomotionDynamicsState,
    jumpPoseInput?: JumpPoseScratch,
    locomotionHint?: CharacterLocomotionHint,
    moveLocalFwd?: number,
    moveLocalRight?: number
  ) => void;
}

export function syncEntitiesToScene(
  ctx: SceneSyncContext,
  dt: number,
  timeSec: number,
  nightAmount: number,
  headlightsOn: boolean,
  prewarmAll = false,
  dynamicLodScale = 1.0,
  cachedSeatedVeh: Vehicle | null = null
): void {
  const {
    isSoftwareGl,
    scene,
    camera,
    headlightMainBeam,
    headlightMainTarget,
    taillightLeft,
    taillightLeftTarget,
    sirenLightRed,
    particles3d,
    playerRig,
    ejectedNpcRig,
    ejectedPoliceRig,
    vehicleRigPool,
    pedRigPool,
    vehicleRigs,
    pedRigs,
    activeVehIds,
    activePedIds,
    _entityFrustum,
    _entityProjMat,
    _entitySphere,
    _vehPoseScratch,
    _vehCgVec,
    _vehCgEuler,
    _hlDualScratch,
    _hlSrcWorld,
    _hlMainWorld,
    _tlPoseScratch,
    _tlSrcWorld,
    _tlTgtWorld,
    _molotovFlameWorldPos,
    _glowSlopeScratch,
    _meleeCombatState,
    hijackSeqRef,
    exitSeqRef,
    policeArrestSeqRef,
    graphicsSettingsRef,
    budgetsRef,
    phaseRef,
    cameraPresetRef,
    chaseCamStateRef,
    userOrbitOffsetRef,
    headlightsManualRef,
    playerRef,
    vehiclesRef,
    pedestriansRef,
    weaponVisualStateRef,
    _playerGaitScratch,
    _playerLocoDyn,
    _playerPaceTransition,
    _npcTalkPoseScratch,
    _playerLocomotionHint,
    _pedLocoDynMap,
    _pedHeadLookMap,
    _playerFootIK,
    PED_FOOT_IK_DIST_SQ,
    _ambientNpcPool,
    _playerJumpPoseScratch,
    updateCharacterFootIK,
    getOrCreatePedFootIK,
    sampleGroundSlopeAlongHeading,
    findVehicleById,
    computeLiveCrosshairTarget,
    applySolvedSeatedAimPose,
    applySolvedStandingAimPose,
  } = ctx;
  let { heldMolotovFlamePos, tailSpotSmooth } = ctx;

  const vehicles = vehiclesRef.current;
  const peds = pedestriansRef.current;
  const player = playerRef.current;
  const camX = camera.position.x;
  const camZ = camera.position.z;
  const gSettings = graphicsSettingsRef.current;
  const budgets = budgetsRef.current;
  const shadowsEnabled = budgets.shadowMapSize > 0;

  if (!prewarmAll) {
    _entityProjMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _entityFrustum.setFromProjectionMatrix(_entityProjMat);
  }

  const lodScale = Math.max(0.65, Math.min(1.05, dynamicLodScale));
  const VEH_CULL_DIST_SQ = budgets.vehicleCullDistM * budgets.vehicleCullDistM;
  const vehLod1Dist = budgets.vehicleLod1DistM * lodScale;
  const vehLod2Dist = budgets.vehicleLod2DistM * lodScale;
  const VEH_LOD1_DIST_SQ = vehLod1Dist * vehLod1Dist;
  const VEH_LOD2_DIST_SQ = vehLod2Dist * vehLod2Dist;
  const VEH_SHADOW_DIST_SQ = 36 * 36;
  const VEH_DETAIL_DIST_SQ = 70 * 70;
  const PED_CULL_DIST_SQ = budgets.pedCullDistM * budgets.pedCullDistM;
  const pedLod1Dist = budgets.pedLod1DistM * lodScale;
  const PED_LOD1_DIST_SQ = pedLod1Dist * pedLod1Dist;
  const PED_SHADOW_DIST_SQ = 22 * 22;
  const PED_ANIM_DIST_SQ = Math.min(78 * 78, PED_LOD1_DIST_SQ + 25 * 25);

  activeVehIds.clear();
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    activeVehIds.add(v.id);
    let rig = vehicleRigs.get(v.id);
    if (rig && rig.kind !== v.kind) {
      if (playerRig.root.parent === rig.driverSeatAnchor) {
        scene.add(playerRig.root);
      }
      vehicleRigs.delete(v.id);
      vehicleRigPool.release(rig);
      rig = undefined;
    }
    if (!rig) {
      rig = vehicleRigPool.acquire(v);
      vehicleRigs.set(v.id, rig);
      scene.add(rig.root);
    }

    const vx = lngToX(v.lng);
    const vz = latToZ(v.lat);
    const isPlayerVeh = v.occupiedBy === 'player';
    const dxCam = vx - camX;
    const dzCam = vz - camZ;
    const camDistSq = dxCam * dxCam + dzCam * dzCam;

    // Distance-cull far NPC vehicles hidden behind Caldas buildings & fog (bypassed during startup pre-warm)
    if (!prewarmAll && !isPlayerVeh && camDistSq > VEH_CULL_DIST_SQ) {
      if (rig.root.visible) rig.root.visible = false;
      continue;
    }

    const gy = groundHeightAtXZ(vx, vz);

    if (!prewarmAll && !isPlayerVeh) {
      _entitySphere.center.set(vx, gy + 1.1, vz);
      _entitySphere.radius = Math.max(2.6, v.lengthM * 0.78);
      if (!_entityFrustum.intersectsSphere(_entitySphere)) {
        if (rig.root.visible) rig.root.visible = false;
        continue;
      }
    }
    if (!rig.root.visible) rig.root.visible = true;

    const vehLod: 0 | 1 | 2 =
      !prewarmAll && !isPlayerVeh
        ? camDistSq > VEH_LOD2_DIST_SQ
          ? 2
          : camDistSq > VEH_LOD1_DIST_SQ
          ? 1
          : 0
        : 0;
    const useLod1 = vehLod > 0;
    setVehicleLodAndShadow(
      rig,
      vehLod,
      shadowsEnabled && vehLod === 0 && (isPlayerVeh || camDistSq < VEH_SHADOW_DIST_SQ)
    );

    let vehBaseY = gy + 0.14;
    let vehChassisY = 0;
    let vehChassisPitch = 0;
    let vehChassisRoll = 0;

    const vertY = v.verticalY ?? 0;
    const hull = getVehicleHullBounds(v.kind);
    const fallAng = v.kind === 'moto' ? (v.fallAngle ?? 0) : 0;
    const isMotoFallen = v.kind === 'moto' && (Boolean(v.fallen) || Math.abs(fallAng) > 0.01);
    const rawBodyPitch =
      v.bodyPitch !== undefined && Number.isFinite(v.bodyPitch) ? v.bodyPitch : 0;
    const rawBodyRoll =
      v.bodyRoll !== undefined && Number.isFinite(v.bodyRoll) ? v.bodyRoll : 0;
    const isCarTumblingOrFlipped =
      v.kind !== 'moto' &&
      (Boolean(v.fallen) ||
        Math.abs(rawBodyRoll) > 0.28 ||
        Math.abs(rawBodyPitch) > 0.30 ||
        Math.abs(v.rollVel ?? 0) > 1.2 ||
        Math.abs(v.pitchVel ?? 0) > 1.2);
    const isMotoAirFlip =
      v.kind === 'moto' &&
      (Math.abs(rawBodyPitch) > 0.45 || Math.abs(v.pitchVel ?? 0) > 1.35);

    if (vehLod === 2) {
      vehBaseY = surfaceHeightAtXZ(vx, vz);
      const rootWorldY =
        v.bodyY !== undefined && Number.isFinite(v.bodyY) ? v.bodyY : vehBaseY + vertY;
      rig.root.position.set(vx, rootWorldY, vz);
      rig.root.rotation.y = -v.heading;
      if (isCarTumblingOrFlipped) {
        _vehCgEuler.set(rawBodyRoll, 0, rawBodyPitch, 'XYZ');
        _vehCgVec.set(0, hull.cgY, 0).applyEuler(_vehCgEuler);
        rig.chassisPivot.position.set(-_vehCgVec.x, hull.cgY - _vehCgVec.y, -_vehCgVec.z);
        rig.chassisPivot.rotation.set(rawBodyRoll, 0, rawBodyPitch);
        rig.wheelsGroup.position.copy(rig.chassisPivot.position);
        rig.wheelsGroup.rotation.copy(rig.chassisPivot.rotation);
      } else {
        rig.chassisPivot.position.set(0, 0, 0);
        rig.chassisPivot.rotation.set(isMotoFallen ? fallAng : 0, 0, isMotoAirFlip ? rawBodyPitch : 0);
        rig.wheelsGroup.position.set(0, 0, 0);
        rig.wheelsGroup.rotation.set(0, 0, 0);
      }
      continue;
    }

    if (vehLod === 0 && (isPlayerVeh || camDistSq < VEH_DETAIL_DIST_SQ)) {
      // 2-Part Independent Wheel-Driven Vehicle Architecture:
      // Wheel ground samples drive continuous bodyY/bodyPitch/bodyRoll so crossing curbs & ramps
      // moves each axle organically, while overturned/airborne vehicles tumble around their 3D CG!
      const spec = getVehicleChassisSpec(v.kind);
      const pose = computeIndependentWheelAndChassisPoseInPlace(
        v.kind,
        vx,
        vz,
        v.heading,
        v.steerAngle,
        v.pitchImpulse,
        v.rollAngle ?? 0,
        v.suspOffset ?? 0,
        surfaceHeightAtXZ,
        _vehPoseScratch
      );
      vehBaseY = pose.baseY;
      const rootWorldY =
        v.bodyY !== undefined && Number.isFinite(v.bodyY) ? v.bodyY : vehBaseY + vertY;
      const heightAboveGround = Math.max(0, rootWorldY - vehBaseY);
      rig.root.position.set(vx, rootWorldY, vz);
      rig.root.rotation.y = -v.heading;

      // Keep contact shadow pinned strictly to ground surface even when launched high
      rig.shadowMesh.position.y = Math.max(vehBaseY - rootWorldY + 0.025, -14.0);
      const shScale = Math.max(0.45, 1 - heightAboveGround * 0.09);
      rig.shadowMesh.scale.set(v.lengthM * 1.18 * shScale, 1, v.widthM * 1.35 * shScale);

      // Kinetic chassis shudder on collision (pure physical game feel — zero white damage flash!)
      const shudder = v.impactShudder ?? 0;
      const shudderWave = shudder > 0.01 ? Math.sin(timeSec * 56) * shudder : 0;
      const shudderY = shudderWave * 0.022;
      const shudderPitch = shudderWave * 0.024;
      const shudderRoll = Math.cos(timeSec * 48) * shudder * 0.036;

      const maxPitch = v.kind === 'moto' ? 0.68 : 0.58;
      const maxRoll = v.kind === 'moto' ? 0.78 : 0.40;
      const physPitch = isCarTumblingOrFlipped || isMotoAirFlip
        ? rawBodyPitch + v.pitchImpulse * 0.3
        : v.bodyPitch !== undefined && Number.isFinite(v.bodyPitch)
        ? Math.max(-maxPitch, Math.min(maxPitch, v.bodyPitch + v.pitchImpulse + shudderPitch))
        : Math.max(-maxPitch, Math.min(maxPitch, pose.chassisPitch + shudderPitch));
      const physRoll = isCarTumblingOrFlipped
        ? rawBodyRoll + (v.rollAngle ?? 0) * 0.3
        : v.kind === 'moto'
        ? Math.max(-maxRoll, Math.min(maxRoll, (v.rollAngle ?? 0) + shudderRoll))
        : v.bodyRoll !== undefined && Number.isFinite(v.bodyRoll)
        ? Math.max(-maxRoll, Math.min(maxRoll, v.bodyRoll + (v.rollAngle ?? 0) + shudderRoll))
        : Math.max(-maxRoll, Math.min(maxRoll, pose.chassisRoll + shudderRoll));

      if (isCarTumblingOrFlipped) {
        // Dynamic 360° car rollover/tumble around CG: wheels remain bolted inside fenders
        _vehCgEuler.set(physRoll, 0, physPitch, 'XYZ');
        _vehCgVec.set(0, hull.cgY, 0).applyEuler(_vehCgEuler);
        rig.chassisPivot.position.set(-_vehCgVec.x, hull.cgY - _vehCgVec.y, -_vehCgVec.z);
        rig.chassisPivot.rotation.set(physRoll, 0, physPitch);
        rig.wheelsGroup.position.copy(rig.chassisPivot.position);
        rig.wheelsGroup.rotation.copy(rig.chassisPivot.rotation);
        for (let w = 0; w < rig.wheelHubs.length; w++) {
          const wm = spec.wheels[w];
          if (wm) rig.wheelHubs[w].position.set(wm.x, wm.radius, wm.z);
        }
      } else if (isMotoFallen) {
        if (isMotoAirFlip || heightAboveGround > 0.18) {
          _vehCgEuler.set(fallAng, 0, physPitch, 'XYZ');
          _vehCgVec.set(0, hull.cgY, 0).applyEuler(_vehCgEuler);
          rig.chassisPivot.position.set(-_vehCgVec.x, hull.cgY - _vehCgVec.y, -_vehCgVec.z);
          rig.chassisPivot.rotation.set(fallAng, 0, physPitch);
          rig.wheelsGroup.position.copy(rig.chassisPivot.position);
          rig.wheelsGroup.rotation.copy(rig.chassisPivot.rotation);
        } else {
          // Toppled motorcycle resting/sliding on asphalt side
          const fallLiftY = Math.abs(Math.sin(fallAng)) * 0.22;
          rig.chassisPivot.position.set(0, fallLiftY, 0);
          rig.chassisPivot.rotation.z = physPitch * 0.35;
          rig.chassisPivot.rotation.x = fallAng;
          rig.wheelsGroup.position.set(0, fallLiftY, 0);
          rig.wheelsGroup.rotation.x = fallAng;
          rig.wheelsGroup.rotation.z = physPitch * 0.25;
        }
        for (let w = 0; w < rig.wheelHubs.length; w++) {
          const wm = spec.wheels[w];
          if (wm) rig.wheelHubs[w].position.x = wm.x;
        }
      } else if (isMotoAirFlip) {
        _vehCgEuler.set(physRoll, 0, physPitch, 'XYZ');
        _vehCgVec.set(0, hull.cgY, 0).applyEuler(_vehCgEuler);
        rig.chassisPivot.position.set(-_vehCgVec.x, hull.cgY - _vehCgVec.y, -_vehCgVec.z);
        rig.chassisPivot.rotation.set(physRoll, 0, physPitch);
        rig.wheelsGroup.position.copy(rig.chassisPivot.position);
        rig.wheelsGroup.rotation.copy(rig.chassisPivot.rotation);
      } else {
        const targetChassisY = pose.chassisY + shudderY;
        if (dt > 0) {
          rig.chassisPivot.position.x = THREE.MathUtils.damp(
            rig.chassisPivot.position.x,
            0,
            18,
            dt
          );
          rig.chassisPivot.position.y = THREE.MathUtils.damp(
            rig.chassisPivot.position.y,
            targetChassisY,
            18,
            dt
          );
          rig.chassisPivot.position.z = THREE.MathUtils.damp(
            rig.chassisPivot.position.z,
            0,
            18,
            dt
          );
          rig.chassisPivot.rotation.z = THREE.MathUtils.damp(
            rig.chassisPivot.rotation.z,
            physPitch,
            16,
            dt
          );
          rig.chassisPivot.rotation.x = THREE.MathUtils.damp(
            rig.chassisPivot.rotation.x,
            physRoll,
            18,
            dt
          );
        } else {
          rig.chassisPivot.position.set(0, targetChassisY, 0);
          rig.chassisPivot.rotation.z = physPitch;
          rig.chassisPivot.rotation.x = physRoll;
        }
        if (v.kind === 'moto') {
          rig.wheelsGroup.position.set(0, 0, 0);
          rig.wheelsGroup.rotation.set(rig.chassisPivot.rotation.x, 0, 0);
        } else {
          rig.wheelsGroup.position.set(0, 0, 0);
          rig.wheelsGroup.rotation.set(0, 0, 0);
        }
      }

      const spinDelta = isMotoFallen || isCarTumblingOrFlipped ? 0 : (v.speed * dt) / rig.wheelRadius;
      const droops = v.wheelDroop;
      const isCrashingOrAirborne =
        (v.impactShudder ?? 0) >= 0.14 ||
        (v.impactStunTimer ?? 0) > 0.05 ||
        heightAboveGround >= 0.08 ||
        Math.abs(v.verticalVel ?? 0) >= 1.2 ||
        (v.groundedWheelCount !== undefined && v.groundedWheelCount === 0);

      for (let w = 0; w < rig.wheelHubs.length; w++) {
        const wp = pose.wheels[w];
        const wm = spec.wheels[w];
        const hub = rig.wheelHubs[w];
        const droopW = droops ? droops[w] : 0;

        if (isMotoFallen || isCarTumblingOrFlipped || isMotoAirFlip) {
          hub.position.set(wm.x, wm.radius, wm.z);
          hub.rotation.x = 0;
        } else {
          const exactLocalY = wp.worldY - rootWorldY;
          hub.position.x = wm.x;
          hub.position.y = computeWheelVisualHubY({
            wheelRadius: wm.radius,
            wheelX: wm.x,
            wheelZ: wm.z,
            exactLocalY,
            droop: droopW,
            chassisY: rig.chassisPivot.position.y,
            chassisPitch: rig.chassisPivot.rotation.z,
            chassisRoll: rig.chassisPivot.rotation.x,
            isMoto: v.kind === 'moto',
            isCrashingOrAirborne,
          });
          hub.rotation.x =
            v.kind !== 'moto' && (isCrashingOrAirborne || droopW > 0.002)
              ? rig.chassisPivot.rotation.x * 0.25
              : 0;
        }

        if (wp.steerYaw !== 0 || hub.rotation.y !== 0) {
          hub.rotation.y =
            dt > 0 ? THREE.MathUtils.damp(hub.rotation.y, wp.steerYaw, 14, dt) : wp.steerYaw;
        }
        if (spinDelta !== 0) {
          rig.wheels[w].rotation.z -= spinDelta;
        }
      }

      // Wheelie / Stoppie true-axle pivoting for motorcycles:
      // keeps the grounded tire flush on asphalt while the lifted tire tracks the fork/swingarm in lockstep!
      if (!isMotoFallen && !isMotoAirFlip && v.kind === 'moto' && rig.wheelHubs.length >= 2 && heightAboveGround < 0.08) {
        const motoPitch = v.motoPitchAngle ?? 0;
        const curTheta = rig.chassisPivot.rotation.z;
        const cosT = Math.cos(curTheta);
        const sinT = Math.sin(curTheta);
        const frontWm = spec.wheels[0];
        const rearWm = spec.wheels[1];
        const r = spec.wheelRadius;
        const frontHub = rig.wheelHubs[0];
        const rearHub = rig.wheelHubs[1];

        if (motoPitch > 0.035 && curTheta > 0.02) {
          const stuntT = Math.min(1, (motoPitch - 0.035) / 0.09);
          const rearGroundHubY = Math.max(0.06, pose.wheels[1].worldY - rootWorldY);
          const pivotShiftX = rearWm.x * (1 - cosT) + r * sinT;
          const pivotShiftY = rearGroundHubY - rearWm.x * sinT - r * cosT;
          const baseY = rig.chassisPivot.position.y;
          rig.chassisPivot.position.x = pivotShiftX * stuntT;
          rig.chassisPivot.position.y = baseY + (pivotShiftY - baseY) * stuntT;

          const frontForkX = rig.chassisPivot.position.x + frontWm.x * cosT - r * sinT;
          const frontForkY = rig.chassisPivot.position.y + frontWm.x * sinT + r * cosT;
          const baseFrontY = frontHub.position.y;
          frontHub.position.x = frontWm.x + (frontForkX - frontWm.x) * stuntT;
          frontHub.position.y = baseFrontY + (frontForkY - baseFrontY) * stuntT;
          rearHub.position.y = rearHub.position.y + (rearGroundHubY - rearHub.position.y) * stuntT;
        } else if (motoPitch < -0.035 && curTheta < -0.02) {
          const stuntT = Math.min(1, (-motoPitch - 0.035) / 0.09);
          const frontGroundHubY = Math.max(0.06, pose.wheels[0].worldY - rootWorldY);
          const pivotShiftX = frontWm.x * (1 - cosT) + r * sinT;
          const pivotShiftY = frontGroundHubY - frontWm.x * sinT - r * cosT;
          const baseY = rig.chassisPivot.position.y;
          rig.chassisPivot.position.x = pivotShiftX * stuntT;
          rig.chassisPivot.position.y = baseY + (pivotShiftY - baseY) * stuntT;

          const rearSwingX = rig.chassisPivot.position.x + rearWm.x * cosT - r * sinT;
          const rearSwingY = rig.chassisPivot.position.y + rearWm.x * sinT + r * cosT;
          const baseRearY = rearHub.position.y;
          rearHub.position.x = rearWm.x + (rearSwingX - rearWm.x) * stuntT;
          rearHub.position.y = baseRearY + (rearSwingY - baseRearY) * stuntT;
          frontHub.position.y = frontHub.position.y + (frontGroundHubY - frontHub.position.y) * stuntT;
        }
      }
      if (rig.motoForkPivot) {
        rig.motoForkPivot.rotation.y =
          dt > 0
            ? THREE.MathUtils.damp(rig.motoForkPivot.rotation.y, -v.steerAngle, 14, dt)
            : -v.steerAngle;
      }
      if (rig.steeringWheel) {
        rig.steeringWheel.rotation.x =
          dt > 0
            ? THREE.MathUtils.damp(rig.steeringWheel.rotation.x, v.steerAngle * 2.2, 14, dt)
            : v.steerAngle * 2.2;
      }

      vehChassisY = rig.chassisPivot.position.y;
      vehChassisPitch = rig.chassisPivot.rotation.z;
      vehChassisRoll = rig.chassisPivot.rotation.x;
    } else {
      vehBaseY = surfaceHeightAtXZ(vx, vz);
      const rootWorldY =
        v.bodyY !== undefined && Number.isFinite(v.bodyY) ? v.bodyY : vehBaseY + vertY;
      rig.root.position.set(vx, rootWorldY, vz);
      rig.root.rotation.y = -v.heading;
      rig.shadowMesh.position.y = Math.max(vehBaseY - rootWorldY + 0.025, -14.0);
      if (isCarTumblingOrFlipped) {
        _vehCgEuler.set(rawBodyRoll, 0, rawBodyPitch, 'XYZ');
        _vehCgVec.set(0, hull.cgY, 0).applyEuler(_vehCgEuler);
        rig.chassisPivot.position.set(-_vehCgVec.x, hull.cgY - _vehCgVec.y, -_vehCgVec.z);
        rig.chassisPivot.rotation.set(rawBodyRoll, 0, rawBodyPitch);
        rig.wheelsGroup.position.copy(rig.chassisPivot.position);
        rig.wheelsGroup.rotation.copy(rig.chassisPivot.rotation);
      } else if (isMotoFallen) {
        const fallLiftY = Math.abs(Math.sin(fallAng)) * 0.22;
        rig.chassisPivot.position.set(0, fallLiftY, 0);
        rig.chassisPivot.rotation.set(fallAng, 0, isMotoAirFlip ? rawBodyPitch : 0);
        rig.wheelsGroup.position.set(0, fallLiftY, 0);
        rig.wheelsGroup.rotation.set(fallAng, 0, isMotoAirFlip ? rawBodyPitch : 0);
      } else {
        rig.chassisPivot.position.set(0, 0, 0);
        rig.chassisPivot.rotation.set(0, 0, isMotoAirFlip ? rawBodyPitch : 0);
        rig.wheelsGroup.position.set(0, 0, 0);
        rig.wheelsGroup.rotation.set(0, 0, isMotoAirFlip ? rawBodyPitch : 0);
      }
    }

    const showNpcDriver =
      !useLod1 &&
      v.occupiedBy !== 'player' &&
      (v.kind === 'police'
        ? Boolean(v.driverDead) || (v.policeDriverPresent ?? (v.occupiedBy === 'npc'))
        : (v.occupiedBy === 'npc' || Boolean(v.driverDead)));
    if (rig.npcDriverSilhouette.visible !== showNpcDriver) {
      rig.npcDriverSilhouette.visible = showNpcDriver;
    }
    if (rig.npcPassengerSilhouette) {
      const showNpcPassenger =
        !useLod1 &&
        v.occupiedBy !== 'player' &&
        (v.policeCrewCount ?? 2) >= 2 &&
        (v.policePassengerPresent ?? (v.occupiedBy === 'npc'));
      if (rig.npcPassengerSilhouette.visible !== showNpcPassenger) {
        rig.npcPassengerSilhouette.visible = showNpcPassenger;
      }
    }
    if (showNpcDriver) {
      if (v.driverDead) {
        rig.npcDriverSilhouette.rotation.set(0.18, 0.14, -0.52);
        rig.npcDriverSilhouette.position.set(0.08, -0.10, -0.02);
      } else if (
        rig.npcDriverSilhouette.rotation.z !== 0 ||
        rig.npcDriverSilhouette.position.y !== 0
      ) {
        rig.npcDriverSilhouette.rotation.set(0, 0, 0);
        rig.npcDriverSilhouette.position.set(0, 0, 0);
      }
    }
    if (rig.driverDoorPivot) {
      rig.driverDoorPivot.rotation.y = useLod1 ? 0 : -(v.doorOpenAngle ?? 0);
    }
    if (rig.rightDoorPivot) {
      rig.rightDoorPivot.rotation.y = useLod1 ? 0 : (v.rightDoorOpenAngle ?? 0);
    }

    updateVehicleDamageVisuals(rig, v);
    updateVehicleWindowVisuals(rig, v);
    if (
      gSettings.particles &&
      (v.onFire || v.exploded || (v.hp > 0 && (v.hp < v.maxHp * 0.55 || v.waterDamaged))) &&
      phaseRef.current === 'playing'
    ) {
      v.smokeTimer -= dt;
      if (v.smokeTimer <= 0) {
        v.smokeTimer = v.onFire
          ? 0.045
          : v.waterDamaged
          ? 0.08
          : v.exploded
          ? 0.14
          : v.hp < v.maxHp * 0.25
          ? 0.07
          : 0.16;
        const hoodOff = v.kind === 'moto' ? 0.12 : v.lengthM * 0.34;
        const hoodX = vx + Math.cos(v.heading) * hoodOff;
        const hoodZ = vz + Math.sin(v.heading) * hoodOff;
        const wH = getWaterStateAtXZ(hoodX, hoodZ);
        const hoodBaseY = Math.max(
          surfaceHeightAtXZ(hoodX, hoodZ),
          wH.inWater ? wH.waterSurfaceY : -999
        );
        if (v.onFire) {
          particles3d.spawnAtXYZ(
            hoodX + (Math.random() - 0.5) * 0.6,
            hoodBaseY + 1.05,
            hoodZ + (Math.random() - 0.5) * 0.6,
            (Math.random() - 0.5) * 1.3,
            2.8 + Math.random() * 1.8,
            (Math.random() - 0.5) * 1.3,
            1.18,
            2.35,
            '#18181b',
            'smoke'
          );
        } else {
          particles3d.spawnAtXYZ(
            hoodX + (Math.random() - 0.5) * 0.35,
            hoodBaseY + 0.65,
            hoodZ + (Math.random() - 0.5) * 0.35,
            (Math.random() - 0.5) * 1.1,
            v.waterDamaged ? 2.2 + Math.random() * 1.2 : 1.6 + Math.random() * 1.0,
            (Math.random() - 0.5) * 1.1,
            v.waterDamaged ? 0.85 : 0.9,
            v.waterDamaged ? 1.55 : 1.45,
            v.waterDamaged
              ? '#e2e8f0'
              : v.exploded || v.hp < v.maxHp * 0.25
              ? '#27272a'
              : '#71717a',
            'smoke'
          );
        }
      }
    }
    if (
      gSettings.particles &&
      v.inWater &&
      Math.abs(v.speed) > 1.6 &&
      phaseRef.current === 'playing' &&
      Math.random() < dt * 16
    ) {
      const wV = getWaterStateAtXZ(vx, vz);
      if (wV.inWater) {
        const sideSign = Math.random() < 0.5 ? -1 : 1;
        const rx = -Math.sin(v.heading) * sideSign;
        const rz = Math.cos(v.heading) * sideSign;
        particles3d.spawnAtXYZ(
          vx + rx * (v.widthM * 0.45),
          wV.waterSurfaceY + 0.12,
          vz + rz * (v.widthM * 0.45),
          rx * (1.2 + Math.random() * 2.2),
          1.6 + Math.min(3.5, Math.abs(v.speed) * 0.22),
          rz * (1.2 + Math.random() * 2.2),
          0.45,
          0.85,
          Math.random() < 0.5 ? '#bae6fd' : '#f0f9ff',
          'spark'
        );
      }
    }

    const lightsActive =
      !v.waterDamaged &&
      ((isPlayerVeh ? Boolean(headlightsManualRef.current) : headlightsOn) || v.sirenOn);
    if (rig.lastLightsActive !== lightsActive) {
      rig.lastLightsActive = lightsActive;
      rig.headlightLenses.emissiveIntensity = lightsActive ? 2.8 : 0.35;
    }

    // Rear taillights: ALWAYS strictly deep crimson RED, hysteresis + smooth damping -> ZERO flickering!
    if (v.occupiedBy === 'npc' && v.hp > 0 && Math.abs(v.speed) < 0.35) {
      rig.stoppedNpcHold = 0.25;
    } else if (rig.stoppedNpcHold > 0) {
      rig.stoppedNpcHold = Math.max(0, rig.stoppedNpcHold - dt);
    }
    const isStoppedNpc = rig.stoppedNpcHold > 0;
    const targetTlLevel = v.braking || v.reversing || isStoppedNpc ? 2 : lightsActive ? 1 : 0;
    rig.tailSmoothIntensity =
      dt > 0
        ? THREE.MathUtils.damp(rig.tailSmoothIntensity, targetTlLevel, 16, dt)
        : targetTlLevel;
    const tlSmooth = rig.tailSmoothIntensity;

    // Quantize material update gently (0..40) so smooth fade has zero flicker & zero wasted GPU state churn
    const tlQuant = Math.round(tlSmooth * 20);
    if (rig.lastTaillightState !== tlQuant) {
      rig.lastTaillightState = tlQuant;
      const norm = tlSmooth * 0.5; // 0..1
      const rCol = Math.round(0x88 + norm * (0xc8 - 0x88));
      const rEm = Math.round(0x5c + norm * (0xe6 - 0x5c));
      rig.taillightMat.color.setRGB(rCol / 255, 0.02 * (1 - norm), 0.02 * (1 - norm));
      rig.taillightMat.emissive.setRGB(rEm / 255, 0, 0);
      rig.taillightMat.emissiveIntensity = 0.18 + norm * 1.04;
    }

    // Dual left/right strictly-rearward pure RED taillight asphalt reflection pools,
    // pitched/rolled to match exact road slope so they NEVER clip or flicker on Andean hills!
    const showGroundGlow =
      vehLod === 0 && tlSmooth > 0.08 && !isMotoFallen && (isPlayerVeh || camDistSq < VEH_DETAIL_DIST_SQ);
    if (showGroundGlow) {
      const tlSet = computeTaillightEmitterPosesInPlace(
        v.kind,
        vx,
        vz,
        vehBaseY,
        vehChassisY,
        v.heading,
        vehChassisPitch,
        vehChassisRoll,
        surfaceHeightAtXZ,
        _tlPoseScratch
      );
      const airGap = Math.max(0, rig.root.position.y - vehBaseY);
      const airFade = Math.max(0.22, 1 - airGap * 0.42);
      const brakeBlend = Math.max(0, Math.min(1, tlSmooth - 1));
      const runBlend = Math.max(0, Math.min(1, tlSmooth));
      const baseOp =
        runBlend * (0.065 + 0.21 * nightAmount) + brakeBlend * (0.12 + 0.055 * nightAmount);
      const wantGroundHex = brakeBlend > 0.35 ? 0xe80000 : 0xc80000;
      if (rig.lastTailGroundHex !== wantGroundHex) {
        rig.lastTailGroundHex = wantGroundHex;
        rig.taillightGroundMat.color.setHex(wantGroundHex);
      }
      const wantGroundOp = baseOp * airFade;
      if (Math.abs(rig.lastTailGroundOpacity - wantGroundOp) > 0.004) {
        rig.lastTailGroundOpacity = wantGroundOp;
        rig.taillightGroundMat.opacity = wantGroundOp;
      }
      const midEm = tlSet.emitters[0];
      getTerrainSlopeXZInPlace(midEm.groundX, midEm.groundZ, v.heading, _glowSlopeScratch);
      for (let g = 0; g < rig.taillightGroundGlows.length; g++) {
        const glow = rig.taillightGroundGlows[g];
        const em = tlSet.emitters[g < tlSet.count ? g : 0];
        if (!glow.visible) glow.visible = true;
        glow.position.y = Math.max(-2.5, Math.min(0.45, em.groundY - rig.root.position.y));
        glow.rotation.set(_glowSlopeScratch.roll, 0, _glowSlopeScratch.pitch);
      }
    } else if (rig.taillightGroundGlows.length > 0 && rig.taillightGroundGlows[0].visible) {
      for (let g = 0; g < rig.taillightGroundGlows.length; g++) {
        rig.taillightGroundGlows[g].visible = false;
      }
    }

    if (rig.sirenRedMat && rig.sirenBlueMat) {
      const sirenState = v.sirenOn ? (Math.sin(timeSec * 14) > 0 ? 1 : 2) : 0;
      if (rig.lastSirenState !== sirenState) {
        rig.lastSirenState = sirenState;
        rig.sirenRedMat.emissiveIntensity = sirenState === 1 ? 4.4 : 0.2;
        rig.sirenBlueMat.emissiveIntensity = sirenState === 2 ? 4.4 : 0.2;
      }
    }

    // Scorch exploded chassis dark, warm ember pulse while burning
    const emState = v.exploded ? 2 : v.onFire ? 3 : v.hp <= 0 ? 1 : 0;
    if (rig.lastEmissiveState !== emState || emState === 3) {
      rig.lastEmissiveState = emState;
      if (emState === 3) {
        const flicker = 0.25 + 0.2 * Math.sin(timeSec * 19 + i);
        rig.bodyMat.emissive.setHex(0x7c2d12);
        rig.bodyMat.emissiveIntensity = flicker;
      } else {
        rig.bodyMat.emissive.setHex(emState === 2 ? 0x18181b : emState === 1 ? 0x27272a : 0x000000);
        rig.bodyMat.emissiveIntensity = 0;
      }
    }
  }

  for (const [id, rig] of vehicleRigs) {
    if (!activeVehIds.has(id)) {
      if (playerRig.root.parent === rig.driverSeatAnchor) {
        scene.add(playerRig.root);
      }
      vehicleRigs.delete(id);
      vehicleRigPool.release(rig);
    }
  }

  const activeArrest = policeArrestSeqRef.current;
  const lookPlayerX = lngToX(player.lng);
  const lookPlayerZ = latToZ(player.lat);
  const lookPlayerEyeY = surfaceHeightAtXZ(lookPlayerX, lookPlayerZ) + (player.verticalY ?? 0) + 1.56;
  const lookPlayerAllowed = player.vehicleId === null && player.hp > 0;
  _ambientNpcPool.length = 0;
  if (!prewarmAll) {
    for (let ai = 0; ai < peds.length; ai++) {
      const ap = peds[ai];
      if (ap.state === 'ko') continue;
      const ax = lngToX(ap.lng);
      const az = latToZ(ap.lat);
      const adx = ax - camX;
      const adz = az - camZ;
      if (adx * adx + adz * adz > 42 * 42) continue;
      const ay = surfaceHeightAtXZ(ax, az) + (ap.verticalY ?? 0) + 1.56;
      _ambientNpcPool.push({ id: ap.id, x: ax, y: ay, z: az, isKo: false });
    }
  }

  activePedIds.clear();
  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    activePedIds.add(ped.id);
    let rig = pedRigs.get(ped.id);
    const wantPolice = ped.role === 'police';
    if (rig && rig.isPolice !== wantPolice) {
      pedRigs.delete(ped.id);
      pedRigPool.release(rig);
      rig = undefined;
    }
    if (!rig) {
      rig = pedRigPool.acquire({
        shirtColor: ped.shirtColor,
        hairColor: ped.hairColor,
        isPolice: wantPolice,
      });
      pedRigs.set(ped.id, rig);
      scene.add(rig.root);
    }

    const px = lngToX(ped.lng);
    const pz = latToZ(ped.lat);
    const dxCam = px - camX;
    const dzCam = pz - camZ;
    const camDistSq = dxCam * dxCam + dzCam * dzCam;

    if (!prewarmAll && camDistSq > PED_CULL_DIST_SQ) {
      if (rig.root.visible) rig.root.visible = false;
      continue;
    }

    const gy = groundHeightAtXZ(px, pz);

    if (!prewarmAll) {
      _entitySphere.center.set(px, gy + 1.0, pz);
      _entitySphere.radius = 1.6;
      if (!_entityFrustum.intersectsSphere(_entitySphere)) {
        if (rig.root.visible) rig.root.visible = false;
        continue;
      }
    }
    if (!rig.root.visible) rig.root.visible = true;

    const isArrestingCop = Boolean(activeArrest && activeArrest.officerId === ped.id);
    const isCombatCop = ped.role === 'police' && ped.state === 'combat';
    const pedLod1 =
      !prewarmAll &&
      camDistSq > PED_LOD1_DIST_SQ &&
      !isArrestingCop &&
      !(isCombatCop && camDistSq < 65 * 65);
    setCharacterLodAndShadow(
      rig,
      pedLod1 ? 1 : 0,
      shadowsEnabled && camDistSq < PED_SHADOW_DIST_SQ
    );

    if (ped.ragdoll && ped.ragdoll.phase !== 'none') {
      setCharacterLodAndShadow(rig, 0, shadowsEnabled && camDistSq < PED_SHADOW_DIST_SQ);
      applyCharacterRagdollPose(rig, ped.ragdoll);
    } else {
      const pSurfY = surfaceHeightAtXZ(px, pz);
      const pedVertY = ped.verticalY ?? 0;
      rig.root.position.set(px, pSurfY + pedVertY, pz);
      rig.root.rotation.y = -ped.heading;
      rig.elbowL.rotation.set(0, 0, 0);
      rig.elbowR.rotation.set(0, 0, 0);
      rig.kneeL.rotation.set(0, 0, 0);
      rig.kneeR.rotation.set(0, 0, 0);

      if (isArrestingCop && activeArrest) {
        setCharacterLodAndShadow(rig, 0, shadowsEnabled && camDistSq < PED_SHADOW_DIST_SQ);
        const arrestVehKind =
          activeArrest.vehicleId ? vehicleRigs.get(activeArrest.vehicleId)?.kind : undefined;
        applyCharacterPoliceArrestPose(
          rig,
          'officer',
          activeArrest.mode,
          activeArrest.phase,
          activeArrest.posePhase01,
          activeArrest.cuffsVisible,
          activeArrest.qteProgress,
          arrestVehKind
        );
      } else if (
        ped.role === 'police' &&
        ped.policeDoorPhase &&
        ped.policeDoorPhase !== 'none' &&
        ped.policeDoorPhase !== 'returning_walk'
      ) {
        setCharacterLodAndShadow(rig, 0, shadowsEnabled && camDistSq < PED_SHADOW_DIST_SQ);
        const dur =
          ped.policeDoorPhase === 'exiting_open'
            ? POLICE_EXIT_OPEN_DUR_SEC
            : ped.policeDoorPhase === 'exiting_step'
            ? POLICE_EXIT_STEP_DUR_SEC
            : ped.policeDoorPhase === 'entering_step'
            ? POLICE_ENTER_STEP_DUR_SEC
            : ped.policeDoorPhase === 'entering_close'
            ? POLICE_ENTER_CLOSE_DUR_SEC
            : 1;
        const p01 = Math.max(0, Math.min(1, (ped.policeDoorElapsed ?? 0) / dur));
        applyCharacterPoliceDoorPose(
          rig,
          ped.policeDoorPhase,
          p01,
          ped.sourceSeatSide ?? 'left'
        );
      } else if (ped.euphoria && ped.euphoria.phase !== 'none') {
        setCharacterLodAndShadow(rig, 0, shadowsEnabled && camDistSq < PED_SHADOW_DIST_SQ);
        applyCharacterEuphoriaPose(rig, ped.euphoria);
      } else if (ped.state === 'ko') {
        setCharacterLodAndShadow(rig, 0, shadowsEnabled && camDistSq < PED_SHADOW_DIST_SQ);
        const pedKnockMoving =
          pedVertY > 0.04 || Math.hypot(ped.knockVx ?? 0, ped.knockVz ?? 0) > 0.4;
        if (pedKnockMoving) {
          applyCharacterKnockdownPose(
            rig,
            ped.knockPitch ?? 0.65,
            ped.knockRoll ?? 0,
            timeSec * 12,
            pedVertY > 0.06,
            pedVertY
          );
        } else {
          rig.bodyPivot.rotation.set(0, 0, -Math.PI / 2);
          rig.bodyPivot.position.set(0, 0.24, 0);
          rig.headPivot.rotation.set(0.18, 0.25, 0.1);
          rig.legL.rotation.set(0.22, 0, 0.16);
          rig.legR.rotation.set(-0.18, 0, -0.18);
          rig.kneeL.rotation.set(0, 0, -0.35);
          rig.kneeR.rotation.set(0, 0, -0.18);
          rig.armL.rotation.set(0.45, 0, 0.55);
          rig.armR.rotation.set(-0.52, 0, 0.35);
          rig.elbowL.rotation.set(0, 0, 0.65);
          rig.elbowR.rotation.set(0, 0, 0.42);
        }
        if (rig.pistolGroup) rig.pistolGroup.visible = false;
        if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;
      } else if (isCombatCop) {
        rig.bodyPivot.position.set(0, 0, 0);
        rig.bodyPivot.rotation.set(0, 0, 0);
        rig.headPivot.rotation.set(0, 0, 0);
        const movingRatio = Math.min(1, (ped.combatMoveSpeed ?? 0) / 4.2);
        applyCharacterAimPose(
          rig,
          0,
          movingRatio,
          ped.walkPhase,
          ped.equippedWeapon === 'pistol',
          Math.min(1, (ped.recoilTimer ?? 0) / 0.18),
          (ped.muzzleFlashTimer ?? 0) > 0,
          0
        );
      } else if (ped.state === 'combat' && ped.equippedWeapon !== 'pistol') {
        if (rig.pistolGroup) rig.pistolGroup.visible = false;
        if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;
        const bMove = ped.combatMoveSpeed ?? 0;
        const punchRatio = Math.min(1, (ped.recoilTimer ?? 0) / 0.22);
        if ((ped.socialPauseTimer ?? 0) > 0 && punchRatio <= 0.05) {
          const pedSeed = (ped.id.charCodeAt(ped.id.length - 1) || 0) * 0.71;
          const isSpeaking = Boolean(ped.dialogueText) && (ped.pendingDialogueTimer ?? 0) <= 0;
          const tp = computeNpcTalkPoseInPlace(
            'hostile',
            timeSec,
            isSpeaking,
            pedSeed,
            _npcTalkPoseScratch
          );
          let hl = _pedHeadLookMap.get(ped);
          if (!hl) {
            hl = createNpcHeadLookState();
            _pedHeadLookMap.set(ped, hl);
          }
          stepNpcHeadLook(hl, {
            dt,
            pedHeading: ped.heading,
            pedX: px,
            pedHeadY: pSurfY + pedVertY + 1.56,
            pedZ: pz,
            target: { id: '__player__', x: lookPlayerX, y: lookPlayerEyeY, z: lookPlayerZ },
            isSocialFocus: true,
            bodyTurnVel: ped.socialTurnVel ?? 0,
          });
          const stepSin = Math.sin(hl.turnStepPhase) * hl.turnStepWeight;
          rig.bodyPivot.position.set(0, Math.abs(stepSin) * 0.028, 0);
          rig.bodyPivot.rotation.set(tp.bodyRotX, tp.bodyRotY + hl.torsoTwist, tp.bodyRotZ);
          rig.headPivot.rotation.set(
            tp.headRotX,
            tp.headRotY + hl.headYaw,
            tp.headRotZ + hl.headPitch * 0.7
          );
          rig.armL.rotation.set(tp.armLRotX, tp.armLRotY, tp.armLRotZ);
          rig.armR.rotation.set(tp.armRRotX, tp.armRRotY, tp.armRRotZ);
          rig.elbowL.rotation.set(0, 0, tp.elbowLRotZ);
          rig.elbowR.rotation.set(0, 0, tp.elbowRRotZ);
          if (pedVertY <= 0.08 && camDistSq < PED_FOOT_IK_DIST_SQ) {
            updateCharacterFootIK(rig, getOrCreatePedFootIK(ped), dt, px, pSurfY, pz, ped.heading, 0);
          } else {
            rig.legL.rotation.set(0, 0, 0.06 + stepSin * 0.16);
            rig.legR.rotation.set(0, 0, -0.06 - stepSin * 0.16);
            rig.kneeL.rotation.set(0, 0, -Math.max(0, stepSin) * 0.24);
            rig.kneeR.rotation.set(0, 0, -Math.max(0, -stepSin) * 0.24);
          }
        } else {
          if (bMove > 0.25) {
            applyCharacterRunPose(
              rig,
              ped.walkPhase,
              Math.min(0.95, bMove / 3.2),
              0.85,
              0,
              0,
              undefined,
              undefined
            );
          } else {
            rig.bodyPivot.position.set(0, 0, 0);
            rig.bodyPivot.rotation.set(0, 0, -0.05);
            rig.headPivot.rotation.set(0, 0, 0.04);
            rig.legL.rotation.set(0, 0, 0.08);
            rig.legR.rotation.set(0, 0, -0.08);
            rig.armL.rotation.set(0.28, 0, 0.36);
            rig.armR.rotation.set(-0.22, 0, 0.42);
            rig.elbowL.rotation.set(0, 0, 0.65);
            rig.elbowR.rotation.set(0, 0, 0.72);
          }
          if (punchRatio > 0.05) {
            rig.bodyPivot.rotation.y = 0.36 * punchRatio;
            rig.armR.rotation.set(0, -0.18 * punchRatio, Math.PI * 0.56);
            rig.elbowR.rotation.set(0, 0, 0.15 * (1 - punchRatio));
          }
          if (pedVertY <= 0.08 && camDistSq < PED_FOOT_IK_DIST_SQ) {
            updateCharacterFootIK(rig, getOrCreatePedFootIK(ped), dt, px, pSurfY, pz, ped.heading, bMove, ped.walkPhase);
          }
        }
      } else if ((ped.socialPauseTimer ?? 0) > 0) {
        if (rig.pistolGroup) rig.pistolGroup.visible = false;
        if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;
        const pedSeed = (ped.id.charCodeAt(ped.id.length - 1) || 0) * 0.71;
        const isSpeaking = Boolean(ped.dialogueText) && (ped.pendingDialogueTimer ?? 0) <= 0;
        const tp = computeNpcTalkPoseInPlace(
          ped.socialMood,
          timeSec,
          isSpeaking,
          pedSeed,
          _npcTalkPoseScratch
        );
        let hl = _pedHeadLookMap.get(ped);
        if (!hl) {
          hl = createNpcHeadLookState();
          _pedHeadLookMap.set(ped, hl);
        }
        stepNpcHeadLook(hl, {
          dt,
          pedHeading: ped.heading,
          pedX: px,
          pedHeadY: pSurfY + pedVertY + 1.56,
          pedZ: pz,
          target: { id: '__player__', x: lookPlayerX, y: lookPlayerEyeY, z: lookPlayerZ },
          isSocialFocus: true,
          bodyTurnVel: ped.socialTurnVel ?? 0,
        });
        const stepSin = Math.sin(hl.turnStepPhase) * hl.turnStepWeight;
        rig.bodyPivot.position.set(0, Math.abs(stepSin) * 0.026, 0);
        rig.bodyPivot.rotation.set(tp.bodyRotX, tp.bodyRotY + hl.torsoTwist, tp.bodyRotZ);
        rig.headPivot.rotation.set(
          tp.headRotX,
          tp.headRotY + hl.headYaw,
          tp.headRotZ + hl.headPitch * 0.7
        );
        rig.armL.rotation.set(tp.armLRotX, tp.armLRotY, tp.armLRotZ);
        rig.armR.rotation.set(tp.armRRotX, tp.armRRotY, tp.armRRotZ);
        rig.elbowL.rotation.set(0, 0, tp.elbowLRotZ);
        rig.elbowR.rotation.set(0, 0, tp.elbowRRotZ);
        if (pedVertY <= 0.08 && camDistSq < PED_FOOT_IK_DIST_SQ) {
          updateCharacterFootIK(rig, getOrCreatePedFootIK(ped), dt, px, pSurfY, pz, ped.heading, 0);
        } else {
          rig.legL.rotation.set(0, 0, 0.02 + stepSin * 0.14);
          rig.legR.rotation.set(0, 0, -0.02 - stepSin * 0.14);
          rig.kneeL.rotation.set(0, 0, -Math.max(0, stepSin) * 0.22);
          rig.kneeR.rotation.set(0, 0, -Math.max(0, -stepSin) * 0.22);
        }
      } else if ((ped.socialResumeTimer ?? 0) > 0 && !pedLod1 && camDistSq < PED_ANIM_DIST_SQ) {
        if (rig.pistolGroup) rig.pistolGroup.visible = false;
        if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;
        const pedSeed = (ped.id.charCodeAt(ped.id.length - 1) || 0) * 0.71;
        const isSpeaking = Boolean(ped.dialogueText) && (ped.pendingDialogueTimer ?? 0) <= 0;
        const tp = computeNpcTalkPoseInPlace(
          ped.socialMood,
          timeSec,
          isSpeaking,
          pedSeed,
          _npcTalkPoseScratch
        );
        const targetWalkSpd = Math.max(
          0.55,
          resolvePedWalkSpeed(ped) * (ped.socialWalkSpeedMult ?? 1)
        );
        const rawWalkBlend = Math.min(1, Math.max(0, ped.speed / (targetWalkSpd * 0.78)));
        const walkBlend = rawWalkBlend * rawWalkBlend * (3 - 2 * rawWalkBlend);
        const talkW = 1 - walkBlend;

        let pedDyn = _pedLocoDynMap.get(ped);
        if (!pedDyn) {
          pedDyn = createLocomotionDynamicsState();
          _pedLocoDynMap.set(ped, pedDyn);
        }
        stepLocomotionDynamics(pedDyn, {
          dt,
          speed: ped.speed,
          heading: ped.heading,
          walkPhase: ped.walkPhase,
          groundSlope: sampleGroundSlopeAlongHeading(px, pz, ped.heading),
          stamina01: 1.0,
          airborne: pedVertY > 0.08,
          seedOffset: pedSeed,
          turnAngleDiff: ped.turnAngleDiff ?? 0,
        });
        applyCharacterRunPose(
          rig,
          ped.walkPhase,
          Math.min(0.85, ped.speed / 3.4),
          0.0,
          0,
          0,
          undefined,
          pedDyn
        );

        const runPosY = rig.bodyPivot.position.y;
        const runBodyX = rig.bodyPivot.rotation.x;
        const runBodyY = rig.bodyPivot.rotation.y;
        const runBodyZ = rig.bodyPivot.rotation.z;
        const runHeadX = rig.headPivot.rotation.x;
        const runHeadY = rig.headPivot.rotation.y;
        const runHeadZ = rig.headPivot.rotation.z;
        const runArmLX = rig.armL.rotation.x;
        const runArmLY = rig.armL.rotation.y;
        const runArmLZ = rig.armL.rotation.z;
        const runArmRX = rig.armR.rotation.x;
        const runArmRY = rig.armR.rotation.y;
        const runArmRZ = rig.armR.rotation.z;
        const runElbowLZ = rig.elbowL.rotation.z;
        const runElbowRZ = rig.elbowR.rotation.z;

        let hl = _pedHeadLookMap.get(ped);
        if (!hl) {
          hl = createNpcHeadLookState();
          _pedHeadLookMap.set(ped, hl);
        }
        const personality = resolveNpcPersonality(ped);
        const glanceProfile = resolveSocialWalkGlanceProfile(
          personality,
          ped.socialMood,
          timeSec,
          pedSeed,
          isSpeaking
        );
        stepNpcHeadLook(hl, {
          dt,
          pedHeading: ped.heading,
          pedX: px,
          pedHeadY: pSurfY + pedVertY + 1.56,
          pedZ: pz,
          target: { id: '__player__', x: lookPlayerX, y: lookPlayerEyeY, z: lookPlayerZ },
          isSocialFocus: true,
          isWalkGlance: true,
          pitchBiasRad: glanceProfile.pitchBiasRad,
          headRateOverride: Math.max(6.2, glanceProfile.headRate),
          torsoTwistScale: Math.max(0.85, glanceProfile.torsoTwistScale),
          bodyTurnVel: ped.socialTurnVel ?? 0,
        });
        const stepSin = Math.sin(hl.turnStepPhase) * hl.turnStepWeight;

        rig.bodyPivot.position.set(
          0,
          Math.abs(stepSin) * 0.026 * talkW + runPosY * walkBlend,
          0
        );
        rig.bodyPivot.rotation.set(
          tp.bodyRotX * talkW + runBodyX * walkBlend,
          tp.bodyRotY * talkW + runBodyY * walkBlend + hl.torsoTwist,
          tp.bodyRotZ * talkW + runBodyZ * walkBlend
        );
        rig.headPivot.rotation.set(
          tp.headRotX * talkW + runHeadX * walkBlend,
          tp.headRotY * talkW + runHeadY * walkBlend + hl.headYaw,
          tp.headRotZ * talkW + runHeadZ * walkBlend + hl.headPitch * 0.72
        );
        rig.armL.rotation.set(
          tp.armLRotX * talkW + runArmLX * walkBlend,
          tp.armLRotY * talkW + runArmLY * walkBlend,
          tp.armLRotZ * talkW + runArmLZ * walkBlend
        );
        rig.armR.rotation.set(
          tp.armRRotX * talkW + runArmRX * walkBlend,
          tp.armRRotY * talkW + runArmRY * walkBlend,
          tp.armRRotZ * talkW + runArmRZ * walkBlend
        );
        rig.elbowL.rotation.set(0, 0, tp.elbowLRotZ * talkW + runElbowLZ * walkBlend);
        rig.elbowR.rotation.set(0, 0, tp.elbowRRotZ * talkW + runElbowRZ * walkBlend);

        if (pedVertY <= 0.08 && camDistSq < PED_FOOT_IK_DIST_SQ) {
          updateCharacterFootIK(
            rig,
            getOrCreatePedFootIK(ped),
            dt,
            px,
            pSurfY,
            pz,
            ped.heading,
            ped.speed,
            ped.walkPhase
          );
        } else {
          const pLegLZ = 0.02 + stepSin * 0.14;
          const pLegRZ = -0.02 - stepSin * 0.14;
          const pKneeLZ = -Math.max(0, stepSin) * 0.22;
          const pKneeRZ = -Math.max(0, -stepSin) * 0.22;
          rig.legL.rotation.set(0, 0, pLegLZ * talkW + rig.legL.rotation.z * walkBlend);
          rig.legR.rotation.set(0, 0, pLegRZ * talkW + rig.legR.rotation.z * walkBlend);
          rig.kneeL.rotation.set(0, 0, pKneeLZ * talkW + rig.kneeL.rotation.z * walkBlend);
          rig.kneeR.rotation.set(0, 0, pKneeRZ * talkW + rig.kneeR.rotation.z * walkBlend);
        }
      } else if (!pedLod1 && camDistSq < PED_ANIM_DIST_SQ) {
        if (rig.pistolGroup) rig.pistolGroup.visible = false;
        if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;
        rig.bodyPivot.position.set(0, 0, 0);
        rig.bodyPivot.rotation.set(0, 0, 0);
        rig.headPivot.rotation.set(0, 0, 0);
        const isFleeing = ped.state === 'flee';
        const isHiding = ped.fearState === 'hiding' && ped.speed < 0.3;
        const isSpectating =
          !isFleeing &&
          !isHiding &&
          ped.state === 'walk' &&
          (ped.spectateFightTimer ?? 0) > 0 &&
          ped.speed < 0.25;
        const pedSeed = (ped.id.charCodeAt(ped.id.length - 1) || 0) * 0.71;
        if (isHiding) {
          const tremble = Math.sin(timeSec * 14.0 + pedSeed) * 0.012;
          const peekYaw = Math.sin(timeSec * 2.1 + pedSeed * 1.7) * 0.42;
          rig.bodyPivot.position.set(tremble, -0.34, 0);
          rig.bodyPivot.rotation.set(0, 0, 0.32);
          rig.headPivot.rotation.set(0, peekYaw, 0.16);
          rig.legL.rotation.set(0, 0, 0.96);
          rig.legR.rotation.set(0, 0, 0.90);
          rig.kneeL.rotation.set(0, 0, -1.58);
          rig.kneeR.rotation.set(0, 0, -1.52);
          rig.armL.rotation.set(-0.34, 0.18, 1.32);
          rig.armR.rotation.set(0.34, -0.18, 1.28);
          rig.elbowL.rotation.set(0, 0, 1.25);
          rig.elbowR.rotation.set(0, 0, 1.22);
        } else if (isSpectating) {
          const breath = Math.sin(timeSec * 2.4 + pedSeed) * 0.014;
          const animMood = classifySpectatorAnimMood(ped.dialogueText, ped.spectateRole);
          if (animMood === 'shock') {
            // Hands jump up near face, leaning slightly back in surprise
            const tremble = Math.sin(timeSec * 12.0 + pedSeed) * 0.02;
            rig.bodyPivot.position.set(0, 0.02 + breath * 0.3, 0);
            rig.bodyPivot.rotation.set(0, tremble * 0.5, -0.11);
            rig.headPivot.rotation.set(0, tremble, -0.1);
            rig.legL.rotation.set(0, 0, -0.06);
            rig.legR.rotation.set(0, 0, 0.08);
            rig.kneeL.rotation.set(0, 0, -0.1);
            rig.kneeR.rotation.set(0, 0, -0.08);
            rig.armL.rotation.set(-0.32, 0.25, 1.52);
            rig.armR.rotation.set(0.32, -0.25, 1.48);
            rig.elbowL.rotation.set(0, 0, 1.42);
            rig.elbowR.rotation.set(0, 0, 1.4);
          } else if (animMood === 'cheer') {
            // Energetic fist-pumps and knees bouncing while egging the fight on
            const gesture = Math.sin(timeSec * 8.2 + pedSeed * 1.1);
            const pump = 0.5 + 0.5 * gesture;
            const bounce = Math.abs(gesture) * 0.032;
            rig.bodyPivot.position.set(0, bounce, 0);
            rig.bodyPivot.rotation.set(0, 0, 0.1 + breath);
            rig.headPivot.rotation.set(0, 0, -0.06 + gesture * 0.04);
            rig.legL.rotation.set(0, 0, 0.08);
            rig.legR.rotation.set(0, 0, -0.08);
            rig.kneeL.rotation.set(0, 0, -0.12 - bounce * 1.5);
            rig.kneeR.rotation.set(0, 0, -0.12 - bounce * 1.5);
            rig.armL.rotation.set(-0.24, 0.22, 0.78 + pump * 0.78);
            rig.armR.rotation.set(0.24, -0.22, 0.68 + (1 - pump) * 0.68);
            rig.elbowL.rotation.set(0, 0, 0.96);
            rig.elbowR.rotation.set(0, 0, 0.92);
          } else if (animMood === 'stop') {
            // Wide open calming hands pushing outward + gentle head shake ("sepárense")
            const wave = Math.sin(timeSec * 4.2 + pedSeed * 1.3);
            rig.bodyPivot.position.set(0, breath * 0.4, 0);
            rig.bodyPivot.rotation.set(0, wave * 0.08, 0.06 + breath);
            rig.headPivot.rotation.set(0, wave * 0.18, -0.02);
            rig.legL.rotation.set(0, 0, 0.06);
            rig.legR.rotation.set(0, 0, -0.04);
            rig.kneeL.rotation.set(0, 0, -0.06);
            rig.kneeR.rotation.set(0, 0, -0.06);
            rig.armL.rotation.set(-0.56, 0.34, 0.94 + wave * 0.18);
            rig.armR.rotation.set(0.56, -0.34, 0.94 - wave * 0.18);
            rig.elbowL.rotation.set(0, 0, 0.42);
            rig.elbowR.rotation.set(0, 0, 0.42);
          } else if (animMood === 'leave') {
            // Dismissive wave/shrug right before turning away to walk off
            const shrug = 0.5 + 0.5 * Math.sin(timeSec * 3.0 + pedSeed);
            rig.bodyPivot.position.set(0, breath * 0.3, 0);
            rig.bodyPivot.rotation.set(0, -0.08 + shrug * 0.16, -0.03);
            rig.headPivot.rotation.set(0, Math.sin(timeSec * 2.4 + pedSeed) * 0.14, 0.04);
            rig.legL.rotation.set(0, 0, 0.03);
            rig.legR.rotation.set(0, 0, -0.03);
            rig.kneeL.rotation.set(0, 0, -0.03);
            rig.kneeR.rotation.set(0, 0, -0.03);
            rig.armL.rotation.set(-0.28, 0.18, 0.58 + shrug * 0.24);
            rig.armR.rotation.set(0.28, -0.18, 0.36 + shrug * 0.18);
            rig.elbowL.rotation.set(0, 0, 1.05);
            rig.elbowR.rotation.set(0, 0, 0.78);
          } else {
            // Silent attentive watch posture between spoken lines
            const sway = Math.sin(timeSec * 1.6 + pedSeed) * 0.03;
            rig.bodyPivot.position.set(0, breath * 0.4, 0);
            rig.bodyPivot.rotation.set(0, sway, 0.05 + breath);
            rig.headPivot.rotation.set(0, sway * 0.5, -0.03);
            rig.legL.rotation.set(0, 0, 0.04);
            rig.legR.rotation.set(0, 0, -0.04);
            rig.kneeL.rotation.set(0, 0, -0.05);
            rig.kneeR.rotation.set(0, 0, -0.05);
            rig.armL.rotation.set(-0.22, 0.18, 0.34);
            rig.armR.rotation.set(0.22, -0.18, 0.32);
            rig.elbowL.rotation.set(0, 0, 0.88);
            rig.elbowR.rotation.set(0, 0, 0.84);
          }
        } else {
          let pedDyn = _pedLocoDynMap.get(ped);
          if (!pedDyn) {
            pedDyn = createLocomotionDynamicsState();
            _pedLocoDynMap.set(ped, pedDyn);
          }
          stepLocomotionDynamics(pedDyn, {
            dt,
            speed: ped.speed,
            heading: ped.heading,
            walkPhase: ped.walkPhase,
            groundSlope: sampleGroundSlopeAlongHeading(px, pz, ped.heading),
            stamina01: isFleeing ? 0.62 : 1.0,
            airborne: pedVertY > 0.08,
            seedOffset: pedSeed,
            turnAngleDiff: ped.turnAngleDiff ?? 0,
          });
          const walkMinRamp = Math.min(1, ped.speed / 1.08);
          applyCharacterRunPose(
            rig,
            ped.walkPhase,
            isFleeing ? 1.0 : Math.min(0.85, Math.max(0.32 * walkMinRamp, ped.speed / 3.4)),
            isFleeing ? 1.0 : 0.0,
            0,
            0,
            undefined,
            pedDyn
          );
          if (pedVertY <= 0.08 && camDistSq < PED_FOOT_IK_DIST_SQ) {
            updateCharacterFootIK(rig, getOrCreatePedFootIK(ped), dt, px, pSurfY, pz, ped.heading, ped.speed, ped.walkPhase);
          }
        }
        const isFocusingFightNow =
          !isFleeing &&
          !isHiding &&
          ped.state === 'walk' &&
          (ped.spectateFightTimer ?? 0) > 0;
        if (isFocusingFightNow) {
          let hl = _pedHeadLookMap.get(ped);
          if (!hl) {
            hl = createNpcHeadLookState();
            _pedHeadLookMap.set(ped, hl);
          }
          stepNpcHeadLook(hl, {
            dt,
            pedHeading: ped.heading,
            pedX: px,
            pedHeadY: pSurfY + pedVertY + 1.56,
            pedZ: pz,
            target: {
              id: '__fight__',
              x: ped.spectateFightX ?? lookPlayerX,
              y: pSurfY + 1.45,
              z: ped.spectateFightZ ?? lookPlayerZ,
            },
            isSocialFocus: true,
          });
          if (hl.weight > 0.004) {
            rig.bodyPivot.rotation.y += hl.torsoTwist * 0.75;
            rig.headPivot.rotation.y += hl.headYaw;
            rig.headPivot.rotation.z += hl.headPitch * 0.7;
          }
        } else if (!isFleeing && !isHiding && !isSpectating && ped.state === 'walk') {
          let hl = _pedHeadLookMap.get(ped);
          if (!hl) {
            hl = createNpcHeadLookState();
            _pedHeadLookMap.set(ped, hl);
          }
          const isWalkGlanceNow = (ped.socialWalkGlanceTimer ?? 0) > 0;
          if (isWalkGlanceNow) {
            const isSpeaking = Boolean(ped.dialogueText) && (ped.pendingDialogueTimer ?? 0) <= 0;
            const personality = resolveNpcPersonality(ped);
            const glanceProfile = resolveSocialWalkGlanceProfile(
              personality,
              ped.socialMood,
              timeSec,
              pedSeed,
              isSpeaking
            );
            stepNpcHeadLook(hl, {
              dt,
              pedHeading: ped.heading,
              pedX: px,
              pedHeadY: pSurfY + pedVertY + 1.56,
              pedZ: pz,
              target: glanceProfile.glancingNow
                ? { id: '__player__', x: lookPlayerX, y: lookPlayerEyeY, z: lookPlayerZ }
                : null,
              isSocialFocus: false,
              isWalkGlance: true,
              pitchBiasRad: glanceProfile.pitchBiasRad,
              headRateOverride: glanceProfile.headRate,
              torsoTwistScale: glanceProfile.torsoTwistScale,
            });
            if (hl.weight > 0.004) {
              rig.bodyPivot.rotation.y += hl.torsoTwist;
              rig.headPivot.rotation.y += hl.headYaw;
              rig.headPivot.rotation.z += hl.headPitch * 0.72;
            }
          } else {
            const lookTarget = selectAmbientNpcLookTarget(
              ped.id,
              ped.heading,
              px,
              pz,
              lookPlayerX,
              lookPlayerEyeY,
              lookPlayerZ,
              lookPlayerAllowed,
              _ambientNpcPool,
              hl.targetId
            );
            stepNpcHeadLook(hl, {
              dt,
              pedHeading: ped.heading,
              pedX: px,
              pedHeadY: pSurfY + pedVertY + 1.56,
              pedZ: pz,
              target: lookTarget,
              isSocialFocus: false,
            });
            if (hl.weight > 0.004) {
              rig.bodyPivot.rotation.y += hl.torsoTwist * 0.6;
              rig.headPivot.rotation.y += hl.headYaw;
              rig.headPivot.rotation.z += hl.headPitch * 0.55;
            }
          }
        }
      } else {
        if (rig.pistolGroup) rig.pistolGroup.visible = false;
        if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;
        rig.bodyPivot.position.set(0, 0, 0);
        rig.bodyPivot.rotation.set(0, 0, 0);
        rig.headPivot.rotation.set(0, 0, 0);
      }
    }

    if (rig.lastEmissiveActive) {
      rig.lastEmissiveActive = false;
      rig.shirtMat.emissive.setHex(0x000000);
      rig.shirtMat.emissiveIntensity = 0;
    }
  }

  for (const [id, rig] of pedRigs) {
    if (!activePedIds.has(id)) {
      pedRigs.delete(id);
      pedRigPool.release(rig);
    }
  }

  const activeSeatedVeh = cachedSeatedVeh ?? findVehicleById(vehicles, player.vehicleId);
  const activeSeatedRig = activeSeatedVeh ? vehicleRigs.get(activeSeatedVeh.id) ?? null : null;
  const activeHijack = hijackSeqRef.current;
  const activeExit = exitSeqRef.current;
  const wVis = weaponVisualStateRef.current;
  const playerHasPistol =
    (player.equippedWeapon ?? 'unarmed') === 'pistol' && !player.swimming;
  const playerThrowableKind: ThrowableKind | null =
    !activeSeatedVeh &&
    !activeArrest &&
    !activeHijack &&
    !activeExit &&
    !player.swimming
      ? player.equippedWeapon === 'molotov' && (player.molotovAmmo ?? 0) > 0
        ? 'molotov'
        : player.equippedWeapon === 'grenade' && (player.grenadeAmmo ?? 0) > 0
        ? 'grenade'
        : null
      : null;
  const playerAimActive = playerHasPistol && (wVis.isAiming || wVis.recoil01 > 0.02);
  heldMolotovFlamePos = null;

  if (playerHasPistol && wVis.activelyAiming) {
    const pxAim = lngToX(activeSeatedVeh ? activeSeatedVeh.lng : player.lng);
    const pzAim = latToZ(activeSeatedVeh ? activeSeatedVeh.lat : player.lat);
    const pyAim = surfaceHeightAtXZ(pxAim, pzAim) + (player.verticalY ?? 0) + (activeSeatedVeh ? 1.15 : 1.32);
    computeLiveCrosshairTarget(pxAim, pyAim, pzAim, Boolean(activeSeatedVeh));
  }

  if (playerRig.handcuffsGroup && (!activeArrest || !activeArrest.cuffsVisible)) {
    playerRig.handcuffsGroup.visible = false;
  }

  if (
    activeArrest &&
    activeArrest.mode === 'vehicle_pullout' &&
    (activeArrest.phase === 'open_door' ||
      activeArrest.phase === 'pull_out' ||
      activeArrest.phase === 'shove_escape')
  ) {
    const arrestRig = activeArrest.vehicleId ? vehicleRigs.get(activeArrest.vehicleId) ?? null : null;
    if (arrestRig) {
      if (playerRig.root.parent !== arrestRig.driverSeatAnchor) {
        arrestRig.driverSeatAnchor.add(playerRig.root);
      }
      // Strictly lock Y=0 inside driverSeatAnchor so player stays at EXACT driving height (zero seat sink!)
      const seatSlideZ = computeVehiclePulloutSeatOffsetZ(
        activeArrest.phase,
        activeArrest.posePhase01,
        activeArrest.qteProgress,
        arrestRig.kind
      );
      playerRig.root.position.set(0, 0, seatSlideZ);
      playerRig.root.rotation.set(0, 0, 0);
      playerRig.root.scale.set(1, 1, 1);
      setCharacterLodAndShadow(playerRig, 0, false);
      resetCharacterStandingPose(playerRig);
      applyCharacterPoliceArrestPose(
        playerRig,
        'player',
        activeArrest.mode,
        activeArrest.phase,
        activeArrest.posePhase01,
        activeArrest.cuffsVisible,
        activeArrest.qteProgress,
        arrestRig.kind
      );
      // Re-lock Y=0 after resetCharacterStandingPose/pose update
      playerRig.root.position.set(0, 0, seatSlideZ);
      // Real-time 2-bone arm IK contact coupling so hands physically grab & shove!
      const arrestCopRig = pedRigs.get(activeArrest.officerId) ?? null;
      const arrestCopPed = peds.find((p) => p.id === activeArrest.officerId) ?? null;
      const copInRagdoll = Boolean(
        arrestCopPed?.ragdoll && arrestCopPed.ragdoll.phase !== 'none'
      );
      if (arrestCopRig && !copInRagdoll) {
        arrestRig.root.updateMatrixWorld(true);
        applyVehicleArrestContactIK(
          arrestCopRig,
          playerRig,
          activeArrest.phase,
          activeArrest.posePhase01,
          activeArrest.qteProgress
        );
      }
      playerRig.root.visible = true;
    }
  } else if (activeSeatedVeh && activeSeatedRig) {
    if (playerRig.root.parent !== activeSeatedRig.driverSeatAnchor) {
      activeSeatedRig.driverSeatAnchor.add(playerRig.root);
    }
    setCharacterLodAndShadow(playerRig, 0, false);
    const seatedCamYaw = normalizeAngle(chaseCamStateRef.current.yaw + userOrbitOffsetRef.current);
    const fallbackYawLocal = normalizeAngle(seatedCamYaw - activeSeatedVeh.heading);
    const motoPoseArg =
      activeSeatedVeh.kind === 'moto'
        ? {
            leanRad: activeSeatedVeh.rollAngle ?? 0,
            tuck01: activeSeatedVeh.motoTuck ?? 0,
            wheelie01: activeSeatedVeh.motoWheelie ?? 0,
            stoppie01: activeSeatedVeh.motoStoppie ?? 0,
            speed: activeSeatedVeh.speed,
            reversing: Boolean(activeSeatedVeh.reversing),
            reversePaddlePhase: activeSeatedVeh.motoReversePaddlePhase ?? 0,
          }
        : undefined;
    if (playerAimActive) {
      applySolvedSeatedAimPose(
        playerRig,
        activeSeatedRig,
        activeSeatedVeh.kind,
        activeSeatedVeh.steerAngle,
        fallbackYawLocal,
        wVis.aimPitch,
        wVis.recoil01,
        wVis.muzzleFlashActive,
        motoPoseArg
      );
    } else {
      applyCharacterSeatedPose(
        playerRig,
        activeSeatedRig.kind,
        activeSeatedVeh.steerAngle,
        {
          hasPistol: playerHasPistol,
          isAiming: false,
          aimYawLocal: fallbackYawLocal,
          aimPitch: wVis.aimPitch,
          recoil01: wVis.recoil01,
          muzzleFlashActive: wVis.muzzleFlashActive,
        },
        motoPoseArg
      );
    }
    playerRig.root.visible = cameraPresetRef.current !== 'hood';
  } else if (activeHijack && activeHijack.playerAttachedToSeat) {
    const hijackRig = vehicleRigs.get(activeHijack.vehicleId) ?? null;
    if (hijackRig) {
      if (playerRig.root.parent !== hijackRig.driverSeatAnchor) {
        hijackRig.driverSeatAnchor.add(playerRig.root);
      }
      setCharacterLodAndShadow(playerRig, 0, false);
      applyCharacterSeatedPose(playerRig, hijackRig.kind, 0);
      playerRig.root.visible = true;
    }
  } else if (activeExit && activeExit.playerAttachedToSeat) {
    const exitRig = vehicleRigs.get(activeExit.vehicleId) ?? null;
    if (exitRig) {
      if (playerRig.root.parent !== exitRig.driverSeatAnchor) {
        exitRig.driverSeatAnchor.add(playerRig.root);
      }
      setCharacterLodAndShadow(playerRig, 0, false);
      resetCharacterStandingPose(playerRig);
      applyCharacterExitPose(
        playerRig,
        activeExit.pose,
        activeExit.posePhase01,
        exitRig.kind,
        activeExit.seatHeightOffsetM
      );
      playerRig.root.visible = true;
    }
  } else {
    if (playerRig.root.parent !== scene) {
      scene.add(playerRig.root);
    }
    setCharacterLodAndShadow(playerRig, 0, shadowsEnabled && !ctx.useHeroShadow);
    resetCharacterStandingPose(playerRig);
    playerRig.root.visible = true;

    const px = lngToX(player.lng);
    const pz = latToZ(player.lat);
    // Ground feet strictly flush on exact surfaceHeightAtXZ (road +0.08 or sidewalk +0.14)
    const pSurfY = surfaceHeightAtXZ(px, pz);
    const jumpY = activeArrest || activeHijack || activeExit ? 0 : (player.verticalY ?? 0);
    playerRig.root.position.set(px, pSurfY + jumpY, pz);
    playerRig.root.rotation.y = -player.heading;

    if (activeArrest) {
      applyCharacterPoliceArrestPose(
        playerRig,
        'player',
        activeArrest.mode,
        activeArrest.phase,
        activeArrest.posePhase01,
        activeArrest.cuffsVisible,
        activeArrest.qteProgress
      );
    } else if (activeHijack) {
      applyCharacterHijackPose(playerRig, activeHijack.pose, activeHijack.posePhase01);
    } else if (activeExit) {
      applyCharacterExitPose(
        playerRig,
        activeExit.pose,
        activeExit.posePhase01,
        activeExit.vehicleKind,
        activeExit.seatHeightOffsetM
      );
    } else if (player.ragdoll && player.ragdoll.phase !== 'none') {
      resetLocomotionDynamicsState(_playerLocoDyn);
      resetProceduralFootIKState(_playerFootIK);
      applyCharacterRagdollPose(playerRig, player.ragdoll);
    } else if (player.euphoria && player.euphoria.phase !== 'none') {
      resetLocomotionDynamicsState(_playerLocoDyn);
      resetProceduralFootIKState(_playerFootIK);
      applyCharacterEuphoriaPose(playerRig, player.euphoria);
    } else if ((player.knockTimer ?? 0) > 0) {
      resetLocomotionDynamicsState(_playerLocoDyn);
      resetProceduralFootIKState(_playerFootIK);
      applyCharacterKnockdownPose(
        playerRig,
        player.knockPitch ?? 0.55,
        player.knockRoll ?? 0,
        timeSec * 12,
        jumpY > 0.08,
        jumpY
      );
    } else if (player.swimming) {
      resetLocomotionDynamicsState(_playerLocoDyn);
      resetProceduralFootIKState(_playerFootIK);
      const movingRatio = Math.min(1, player.speed / 3.4);
      applyCharacterSwimPose(playerRig, player.swimPhase ?? 0, movingRatio, timeSec);
    } else {
      const gait = computeLocomotionGaitInPlace(player.speed, _playerGaitScratch);
      _playerLocomotionHint.anticipation01 = _playerPaceTransition.anticipation01;
      _playerLocomotionHint.drive01 = _playerPaceTransition.drive01;
      _playerJumpPoseScratch.verticalVel = player.verticalVel ?? 0;
      _playerJumpPoseScratch.verticalY = jumpY;
      _playerJumpPoseScratch.speed = player.speed;
      _playerJumpPoseScratch.leadSide = player.jumpLeadSide ?? -1;
      _playerJumpPoseScratch.landRecover01 = Math.min(1, (player.jumpLandTimer ?? 0) / 0.28);
      _playerJumpPoseScratch.landImpact = player.jumpLandImpact ?? 0;
      stepLocomotionDynamics(_playerLocoDyn, {
        dt,
        speed: player.speed,
        heading: player.heading,
        walkPhase: player.walkPhase,
        groundSlope: sampleGroundSlopeAlongHeading(px, pz, player.heading),
        stamina01: Math.max(0, Math.min(1, (player.stamina ?? 100) / 100)),
        airborne: jumpY > 0.05,
        anticipation01: _playerPaceTransition.anticipation01,
        drive01: _playerPaceTransition.drive01,
        turnAngleDiff: player.turnAngleDiff ?? 0,
      });
      document.body.dataset.locoSpeed = player.speed.toFixed(2);
      document.body.dataset.locoHeading = player.heading.toFixed(3);
      document.body.dataset.locoTurnRate = _playerLocoDyn.smoothTurnRate.toFixed(2);
      document.body.dataset.locoRunBlend = gait.runBlend.toFixed(3);
      document.body.dataset.locoRamp = _playerPaceTransition.paceRamp01.toFixed(3);
      document.body.dataset.locoAnticipation = _playerPaceTransition.anticipation01.toFixed(3);
      document.body.dataset.locoDrive = _playerPaceTransition.drive01.toFixed(3);

      const rawMoveFwd = player.moveLocalFwd;
      const rawMoveRight = player.moveLocalRight;
      const hasMoveDirVec =
        rawMoveFwd !== undefined &&
        rawMoveRight !== undefined &&
        Math.hypot(rawMoveFwd, rawMoveRight) > 0.05;
      const pMoveFwd = player.speed > 0.08 && hasMoveDirVec ? rawMoveFwd! : 1;
      const pMoveRight = player.speed > 0.08 && hasMoveDirVec ? rawMoveRight! : 0;
      const aimStrafing =
        player.speed > 0.08 && hasMoveDirVec && (pMoveFwd < 0.96 || Math.abs(pMoveRight) > 0.04);
      document.body.dataset.locoMoveFwd = pMoveFwd.toFixed(2);
      document.body.dataset.locoMoveRight = pMoveRight.toFixed(2);

      if (playerHasPistol) {
        if (playerAimActive) {
          applySolvedStandingAimPose(
            playerRig,
            gait.movingRatio,
            player.walkPhase,
            wVis.isAiming,
            wVis.recoil01,
            wVis.muzzleFlashActive,
            jumpY,
            gait.runBlend,
            _playerLocoDyn,
            _playerJumpPoseScratch,
            _playerLocomotionHint,
            pMoveFwd,
            pMoveRight
          );
        } else {
          applyCharacterAimPose(
            playerRig,
            wVis.aimPitch,
            gait.movingRatio,
            player.walkPhase,
            false,
            wVis.recoil01,
            wVis.muzzleFlashActive,
            jumpY,
            0,
            0,
            0,
            0,
            gait.runBlend,
            _playerLocoDyn,
            _playerJumpPoseScratch,
            _playerLocomotionHint,
            pMoveFwd,
            pMoveRight
          );
        }
      } else if (playerThrowableKind) {
        applyCharacterMolotovPose(
          playerRig,
          wVis.aimPitch,
          gait.movingRatio,
          player.walkPhase,
          wVis.activelyAiming,
          wVis.molotovThrow01,
          jumpY,
          timeSec,
          true,
          playerThrowableKind,
          gait.runBlend,
          _playerLocoDyn,
          _playerJumpPoseScratch,
          _playerLocomotionHint,
          pMoveFwd,
          pMoveRight
        );
      } else {
        applyCharacterRunPose(
          playerRig,
          player.walkPhase,
          gait.movingRatio,
          gait.runBlend,
          jumpY,
          wVis.recoil01,
          _playerJumpPoseScratch,
          _playerLocoDyn,
          _playerLocomotionHint,
          pMoveFwd,
          pMoveRight
        );
        // Basic unarmed Z-targeting melee pose overlay (guard, punch swing, boxing stance)
        if (!player.swimming && jumpY <= 0.04) {
          if (_meleeCombatState.swingTimer > 0) {
            const dur = _meleeCombatState.swingIsFinisher
              ? MELEE_PUNCH_SWING_DURATION_SEC + 0.06
              : MELEE_PUNCH_SWING_DURATION_SEC;
            const p01 = 1 - Math.max(0, Math.min(1, _meleeCombatState.swingTimer / dur));
            const ext = Math.sin(p01 * Math.PI);
            const leftLead = _meleeCombatState.swingSide === 'left';
            const twist = (leftLead ? -1 : 1) * ext * (_meleeCombatState.swingIsFinisher ? 0.42 : 0.28);
            playerRig.bodyPivot.rotation.y += twist;
            playerRig.bodyPivot.rotation.z += ext * 0.14;
            if (leftLead) {
              playerRig.armL.rotation.set(0.12, -0.08 * ext, 1.48 * ext + 0.35 * (1 - ext));
              playerRig.elbowL.rotation.set(0, 0, 0.12 + 0.6 * (1 - ext));
              playerRig.armR.rotation.set(0.22, -0.25, 1.02);
              playerRig.elbowR.rotation.set(0, 0, 1.38);
            } else {
              playerRig.armR.rotation.set(-0.12, 0.08 * ext, 1.54 * ext + 0.35 * (1 - ext));
              playerRig.elbowR.rotation.set(0, 0, 0.1 + 0.6 * (1 - ext));
              playerRig.armL.rotation.set(-0.22, 0.25, 1.02);
              playerRig.elbowL.rotation.set(0, 0, 1.38);
            }
          } else if (_meleeCombatState.isGuarding) {
            const guardBreath = Math.sin(timeSec * 3.8) * 0.025;
            playerRig.bodyPivot.rotation.z += 0.1 + guardBreath;
            playerRig.bodyPivot.position.y -= 0.06;
            playerRig.armL.rotation.set(-0.42, 0.32, 1.36);
            playerRig.armR.rotation.set(0.42, -0.32, 1.32);
            playerRig.elbowL.rotation.set(0, 0, 1.48);
            playerRig.elbowR.rotation.set(0, 0, 1.46);
          } else if (_meleeCombatState.inCombat) {
            playerRig.armL.rotation.set(-0.22, 0.2, 0.96);
            playerRig.armR.rotation.set(0.22, -0.2, 0.88);
            playerRig.elbowL.rotation.set(0, 0, 1.34);
            playerRig.elbowR.rotation.set(0, 0, 1.24);
          }
        }
      }

      // Physical environment-aware foot locking & 2-bone leg IK on real ground height
      // Skip IK override during dynamic lateral strafe/backpedal while aiming so directional leg motion stays vivid.
      const dynamicAimLegsActive =
        aimStrafing && (pMoveFwd < 0.82 || Math.abs(pMoveRight) > 0.25);
      if (jumpY <= 0.05 && !dynamicAimLegsActive) {
        updateCharacterFootIK(
          playerRig,
          _playerFootIK,
          dt,
          px,
          pSurfY,
          pz,
          player.moveHeading ?? player.heading,
          player.speed,
          player.walkPhase
        );
      } else {
        resetProceduralFootIKState(_playerFootIK);
      }
    }
    // Flush player world matrices before shadow pass so real-time shadow never lags 1 frame behind
    playerRig.root.updateMatrixWorld();
    if (
      playerThrowableKind === 'molotov' &&
      playerRig.molotovGroup?.visible &&
      playerRig.molotovFlameMesh
    ) {
      playerRig.molotovFlameMesh.getWorldPosition(_molotovFlameWorldPos);
      heldMolotovFlamePos = _molotovFlameWorldPos;
    }
  }

  const ejected = activeHijack?.ejectedDriver;
  if (ejected && ejected.active) {
    const showPolice = ejected.role === 'police';
    const showRig = showPolice ? ejectedPoliceRig : ejectedNpcRig;
    const hideRig = showPolice ? ejectedNpcRig : ejectedPoliceRig;
    if (hideRig.root.visible) hideRig.root.visible = false;
    showRig.root.visible = true;
    setCharacterLodAndShadow(showRig, 0, shadowsEnabled);
    if (!showPolice) {
      showRig.shirtMat.color.set(ejected.shirtColor);
    }
    const eSurfY = surfaceHeightAtXZ(ejected.x, ejected.z);
    showRig.root.position.set(ejected.x, eSurfY, ejected.z);
    showRig.root.rotation.y = -ejected.heading;
    applyEjectedDriverPose(showRig, ejected.pitchRad, ejected.flailPhase);
  } else {
    if (ejectedNpcRig.root.visible) ejectedNpcRig.root.visible = false;
    if (ejectedPoliceRig.root.visible) ejectedPoliceRig.root.visible = false;
  }

  const pHitOn = player.hitFlash > 0;
  if (playerRig.lastEmissiveActive !== pHitOn) {
    playerRig.lastEmissiveActive = pHitOn;
    playerRig.shirtMat.emissive.setHex(pHitOn ? 0xef4444 : 0x000000);
    playerRig.shirtMat.emissiveIntensity = pHitOn ? 0.8 : 0;
  }

  // -----------------------------------------------------------------------
  // UNIFIED COAXIAL HEADLIGHTS + DUAL LEFT & RIGHT REAR TAILLIGHT EMITTERS
  // -----------------------------------------------------------------------
  if (gSettings.dynamicLights && activeSeatedVeh && activeSeatedRig) {
    const ax = lngToX(activeSeatedVeh.lng);
    const az = latToZ(activeSeatedVeh.lat);
    const baseY = activeSeatedRig.root.position.y;
    const chassisY = activeSeatedRig.chassisPivot.position.y;
    const chassisPitch = activeSeatedRig.chassisPivot.rotation.z;
    const chassisRoll = activeSeatedRig.chassisPivot.rotation.x;

    const beamOn = headlightsManualRef.current && !activeSeatedVeh.waterDamaged;
    let seatedMatricesFresh = false;
    if (beamOn) {
      const isMoto = activeSeatedVeh.kind === 'moto';
      if (isMoto && activeSeatedRig.motoForkPivot) {
        if (headlightMainBeam.distance !== 22) headlightMainBeam.distance = 22;
        if (headlightMainBeam.angle !== 0.34) headlightMainBeam.angle = 0.34;
        if (headlightMainBeam.penumbra !== 0.68) headlightMainBeam.penumbra = 0.68;

        const lampRamp = headlightsOn
          ? 1
          : Math.min(1, Math.max(0, (nightAmount - 0.08) / 0.34));
        const motoPower = 6 + lampRamp * (46 + nightAmount * 76);

        activeSeatedRig.root.updateMatrixWorld(true);
        seatedMatricesFresh = true;
        // Anchor directly to the moto fork headlight lens so the beam pivots 1:1 with the handlebars
        _hlSrcWorld.set(0.20, 0.54, 0);
        activeSeatedRig.motoForkPivot.localToWorld(_hlSrcWorld);

        _hlMainWorld.set(10.0, -0.32, 0);
        activeSeatedRig.motoForkPivot.localToWorld(_hlMainWorld);
        const aheadGroundMain = surfaceHeightAtXZ(_hlMainWorld.x, _hlMainWorld.z);
        _hlMainWorld.y = Math.max(
          aheadGroundMain - 0.06,
          _hlMainWorld.y + (aheadGroundMain - baseY)
        );

        syncFrozenLightFromVector(headlightMainBeam, _hlSrcWorld);
        syncFrozenLightFromVector(headlightMainTarget, _hlMainWorld);
        headlightMainBeam.intensity = motoPower;
      } else {
        // Single wide combined farola SpotLight centered between the two farolas
        if (headlightMainBeam.distance !== 28) headlightMainBeam.distance = 28;
        if (headlightMainBeam.angle !== 0.58) headlightMainBeam.angle = 0.58;
        if (headlightMainBeam.penumbra !== 0.72) headlightMainBeam.penumbra = 0.72;

        const lampRamp = headlightsOn
          ? 1
          : Math.min(1, Math.max(0, (nightAmount - 0.08) / 0.34));
        const farolaPower = 8.0 + lampRamp * (92 + nightAmount * 140);

        const dualHl = computeDualHeadlightPosesInPlace(
          activeSeatedVeh.kind,
          ax,
          az,
          baseY,
          chassisY,
          activeSeatedVeh.heading,
          chassisPitch,
          chassisRoll,
          surfaceHeightAtXZ,
          _hlDualScratch,
          0,
          activeSeatedVeh.speed
        );
        const leftHl = dualHl.emitters[0];
        const rightHl = dualHl.emitters[1];

        syncFrozenLightPosition(
          headlightMainBeam,
          (leftHl.sourceX + rightHl.sourceX) * 0.5,
          (leftHl.sourceY + rightHl.sourceY) * 0.5,
          (leftHl.sourceZ + rightHl.sourceZ) * 0.5
        );
        syncFrozenLightPosition(
          headlightMainTarget,
          (leftHl.targetX + rightHl.targetX) * 0.5,
          (leftHl.targetY + rightHl.targetY) * 0.5,
          (leftHl.targetZ + rightHl.targetZ) * 0.5
        );
        headlightMainBeam.intensity = farolaPower;
      }
    } else {
      if (headlightMainBeam.intensity !== 0) headlightMainBeam.intensity = 0;
    }

    // Rear taillights: ALWAYS strictly RED, mounted cleanly outside rear exterior lenses
    // with smooth intensity damping -> ZERO 1-frame lag, ZERO cabin bleed, ZERO flicker!
    const reversing = Boolean(activeSeatedVeh.reversing);
    const braking = Boolean(activeSeatedVeh.braking);
    const tailRunning = nightAmount > 0.12 || headlightsOn || headlightsManualRef.current;
    const targetTailPower =
      braking || reversing
        ? 5.0 + 4.8 * nightAmount
        : tailRunning
        ? 2.2 + 2.8 * nightAmount
        : 0;
    tailSpotSmooth =
      dt > 0 ? THREE.MathUtils.damp(tailSpotSmooth, targetTailPower, 18, dt) : targetTailPower;

    if (tailSpotSmooth > 0.05) {
      if (!seatedMatricesFresh) {
        activeSeatedRig.root.updateMatrixWorld();
      }
      const tlSpec = getVehicleChassisSpec(activeSeatedVeh.kind);
      const tlColorHex = braking || reversing ? 0xf20000 : 0xdc0000;
      const rearLensOuterX =
        activeSeatedVeh.kind === 'chiva'
          ? -3.555
          : activeSeatedVeh.kind === 'suv'
          ? -2.335
          : activeSeatedVeh.kind === 'moto'
          ? -1.06
          : -2.205;
      const lampLocalX = Math.min(tlSpec.taillightX - 0.06, rearLensOuterX - 0.06);
      const targetLocalX = lampLocalX - 3.6;
      const targetLocalY = Math.max(0.05, tlSpec.taillightY - 0.58);

      _tlSrcWorld.set(lampLocalX, tlSpec.taillightY, 0);
      activeSeatedRig.chassisPivot.localToWorld(_tlSrcWorld);
      _tlTgtWorld.set(targetLocalX, targetLocalY, 0);
      activeSeatedRig.chassisPivot.localToWorld(_tlTgtWorld);

      taillightLeft.color.setHex(tlColorHex);
      syncFrozenLightFromVector(taillightLeft, _tlSrcWorld);
      syncFrozenLightFromVector(taillightLeftTarget, _tlTgtWorld);
      taillightLeft.intensity = tailSpotSmooth * (tlSpec.taillightCount === 1 ? 1.0 : 1.35);
    } else {
      if (taillightLeft.intensity !== 0) taillightLeft.intensity = 0;
    }
  } else {
    tailSpotSmooth = 0;
    if (headlightMainBeam.intensity !== 0) headlightMainBeam.intensity = 0;
    if (taillightLeft.intensity !== 0) taillightLeft.intensity = 0;
  }

  // Snap dynamic red/blue police strobe lights to the closest active siren patrol car
  let bestSirenVeh: Vehicle | null = null;
  let bestSirenDistSq = 90 * 90;
  const pX = lngToX(player.lng);
  const pZ = latToZ(player.lat);
  if (gSettings.dynamicLights) {
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (!v.sirenOn || v.hp <= 0) continue;
      const dx = lngToX(v.lng) - pX;
      const dz = latToZ(v.lat) - pZ;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestSirenDistSq) {
        bestSirenDistSq = dSq;
        bestSirenVeh = v;
      }
    }
  }
  if (gSettings.dynamicLights && bestSirenVeh) {
    const sx = lngToX(bestSirenVeh.lng);
    const sz = latToZ(bestSirenVeh.lat);
    const sy = groundHeightAtXZ(sx, sz) + 2.15;
    const flip = Math.sin(timeSec * 14) > 0;
    const strobePower = 10 + nightAmount * 18;
    const rx = flip ? sx - 0.35 : sx + 0.35;
    if (
      Math.abs(sirenLightRed.position.x - rx) > 0.005 ||
      Math.abs(sirenLightRed.position.y - sy) > 0.005 ||
      Math.abs(sirenLightRed.position.z - sz) > 0.005
    ) {
      syncFrozenLightPosition(sirenLightRed, rx, sy, sz);
    }
    const sirenHex = flip ? 0xef4444 : 0x3b82f6;
    if (sirenLightRed.color.getHex() !== sirenHex) {
      sirenLightRed.color.setHex(sirenHex);
    }
    if (sirenLightRed.intensity !== strobePower) sirenLightRed.intensity = strobePower;
  } else if (sirenLightRed.intensity !== 0) {
    sirenLightRed.intensity = 0;
  }

  ctx.heldMolotovFlamePos = heldMolotovFlamePos;
  ctx.tailSpotSmooth = tailSpotSmooth;
}
