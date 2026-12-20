import * as THREE from 'three';
import { hudStore, INITIAL_HUD, hudSnapshotsEqual } from '../game/hudStore';
import { syncEntitiesToScene as syncEntitiesToSceneImpl, type SceneSyncContext } from '../game3d/sceneSync';
import { InputController } from './inputController';
import { createOutdoorEnvironmentCubemaps } from '../game3d/environmentCubemap3d';
import { GameAudio, computeSirenSpatialMix } from '../game/audio';
import {
  CALDAS_BUILDINGS,
  CALDAS_CENTER,
  CALDAS_OFFLINE_PLACES,
  CALDAS_URBAN_BOUNDS,
  elevationMetersAtXZ,
  findNearestRoadNode,
  findShortestRoadPath,
  getRoadNameAtXZ,
  getSectorName,
  getSurfaceAtXZ,
  getTerrainSlopeXZInPlace,
  getWaterStateAtXZ,
  groundHeightAtXZ,
  haversineMeters,
  isLineBlockedByBuildingXZ,
  latLngToMetersXZ,
  latToZ,
  lngToX,
  metersXZToLatLng,
  queryStaticCollidersNear,
  surfaceHeightAtXZ,
  xToLng,
  zToLat,
} from '../game/geo';
import {
  computeDualHeadlightPosesInPlace,
  computeIndependentWheelAndChassisPoseInPlace,
  computeTaillightEmitterPosesInPlace,
  computeWheelVisualHubY,
  createDualHeadlightEmitterSetScratch,
  createIndependentVehiclePoseScratch,
  createTaillightEmitterSetScratch,
  getVehicleChassisSpec,
  getVehicleHullBounds,
} from '../game/vehicleSuspension';
import { GPS_ARRIVAL_RADIUS_M, updateGpsRouteProgress } from '../game/gps';
import {
  exitVehicle,
  findNearestStealableVehicle,
  findOutOfViewPoliceSpawn,
  normalizeAngle,
  pushPointOutOfWorld,
  resolveCollisions,
  stepPedestrians,
  stepPlayerOnFoot,
  stepPoliceDisembark,
  stepPolicePursuitAndEscape,
  stepTrafficAI,
  stepVehiclePhysics,
  stepWantedDecay,
} from '../game/physics';
import {
  createSpeechBubblePool,
  selectVisibleSpeechBubbles,
  setPedReactionDialogue,
  triggerAimedWeaponPanic,
  type SpeechBubbleCandidate,
} from '../game/pedDialogue';
import {
  classifySpectatorAnimMood,
  triggerExplosionFear,
  triggerFightSpectators,
  triggerGunshotFear,
} from '../game/npcFear';
import {
  createMeleeCombatState,
  enterMeleeCombatStance,
  MELEE_PUNCH_SWING_DURATION_SEC,
  registerPlayerPunch,
  stepMeleeCombatState,
} from '../game/meleeCombat';
import { triggerMotoCrashEjection } from '../game/vehicleImpactPhysics';
import { computeGamepadMotoPitchInput } from '../game/motoPhysics';
import { triggerRagdoll } from '../game/ragdollPhysics';
import {
  createInitialTrafficSignalPoles,
  stepTrafficSignalPoles,
  stepVehicleTrafficPoleCollisions,
  type TrafficSignalPole,
} from '../game/trafficSignalPoles';
import {
  startHijackSequence,
  stepHijackSequence,
  type HijackSequenceState,
} from '../game/hijack';
import {
  canPlayerBoardVehicle,
  startVehicleApproach,
  stepVehicleApproach,
  type VehicleApproachState,
} from '../game/vehicleApproach';
import {
  resetVehiclePanelDamage,
  resolveVehicleDoorCollisions,
  stepVehicleDoorPhysics,
  stepVehicleHoodTrunkPhysics,
} from '../game/vehiclePanelDamage';
import {
  startVehicleExit,
  stepVehicleExitSequence,
  type VehicleExitSequenceState,
} from '../game/vehicleExit';
import {
  findArrestingOfficerInReach,
  registerArrestQtePress,
  startPoliceArrestSequence,
  stepPlayerArrestCooldown,
  stepPoliceArrestSequence,
  ARREST_QTE_DURATION_SEC,
  type PoliceArrestSequenceState,
} from '../game/policeArrest';
import {
  POLICE_ENTER_CLOSE_DUR_SEC,
  POLICE_ENTER_STEP_DUR_SEC,
  POLICE_EXIT_OPEN_DUR_SEC,
  POLICE_EXIT_STEP_DUR_SEC,
  rollPoliceCrewCount,
} from '../game/policeCrew';
import {
  stepBurningVehicles,
  VEHICLE_FIRE_DURATION_SEC,
} from '../game/vehicleFireExplosion';
import { getActiveOutskirtsRamps, regenerateActiveOutskirtsRamps } from '../game/ramps';
import type {
  CaldasPlace,
  CameraPreset,
  CustomWaypoint,
  DrivingSurface,
  GamePhase,
  HudSnapshot,
  InputSnapshot,
  LatLng,
  Pedestrian,
  PlayerState,
  Vehicle,
  VehicleBannerInfo,
  WeaponId,
  WeatherState,
  WeatherType,
  ZoneBannerInfo,
} from '../game/types';
import { createInitialWeather, cycleWeather, getWeatherModifiers, stepWeather, WEATHER_LABELS } from '../game/weather';
import {
  createInitialPedestrians,
  createInitialPlayer,
  createInitialVehicles,
  PLAYER_MAX_HP,
  VEHICLE_SPECS,
} from '../game/worldInit';
import {
  createChaseCameraState,
  createExplosionCameraFeedback,
  stepChaseCamera,
  stepExplosionCameraFeedback,
  triggerExplosionCameraFeedback,
  type ChaseCameraState,
  type ExplosionCameraFeedbackState,
} from '../game/camera';
import {
  computeVehicleSurfaceRumble,
  createGamepadEdgeTracker,
  decodeGamepad,
  detectGamepadProfile,
  getGamepadDisplayName,
  getGamepadInputLabel,
  isGamepadInputEdge,
  isGamepadInputHeld,
  isGamepadLiveInput,
  selectActiveGamepad,
  shouldAllowGamepadRumble,
  stepGamepadEdges,
  triggerGamepadRumble,
  type GamepadProfile,
} from '../game/gamepad';
import {
  clearGamepadMenuFocus,
  createGamepadMenuRepeater,
  dispatchGamepadMenuEvent,
  ensureDefaultGamepadFocus,
  stepGamepadMenuNav,
} from '../game/gamepadMenu';
import {
  GRENADE_INITIAL_AMMO,
  GRENADE_MAX_AMMO,
  GRENADE_THROW_COOLDOWN_SEC,
  MOLOTOV_INITIAL_AMMO,
  MOLOTOV_MAX_AMMO,
  MOLOTOV_THROW_COOLDOWN_SEC,
  computeMolotovThrowLaunch,
  createMolotovArcPreviewScratch,
  sampleMolotovTrajectoryArcInPlace,
  spawnMolotovProjectile,
  stepMolotovSystem,
  type MolotovArcPreview,
  type MolotovFireZone,
  type MolotovProjectile,
  type ThrowableKind,
} from '../game/molotov';
import {
  PISTOL_COOLDOWN_SEC,
  PISTOL_MAG_SIZE,
  PISTOL_MAX_RANGE_M,
  PISTOL_RELOAD_SEC,
  QUICK_WEAPON_BADGE_SEC,
  applyUnarmedMeleeAttack,
  applyWeaponShotImpact,
  castWeaponRay,
  computeGameplayTimeScale,
  cycleNextWeapon,
  isThrowableWeapon,
  resolveHipFireShot,
  selectWeaponFromWheelVector,
  toggleThrowableWeapon,
  type ScreenCameraBasis,
} from '../game/weapons';
import {
  computeLocomotionGaitInPlace,
  createLocomotionGaitScratch,
  type CharacterLocomotionHint,
} from '../game/characterRunPose';
import {
  createLocomotionDynamicsState,
  resetLocomotionDynamicsState,
  stepLocomotionDynamics,
  type LocomotionDynamicsState,
} from '../game/locomotionDynamics';
import {
  createPaceHoldTransitionState,
  stepPaceHoldTransition,
} from '../game/locomotionTransition';
import {
  clampPlayerFromZTargetNpc,
  createZTargetCameraState,
  resetZTargetCameraState,
  resolveZTargetUnoccludedCameraPos,
  smoothstep01,
  stepZTargetCinematicTracker,
} from '../game/zTargetCamera';
import {
  MAX_CONVERSATION_TURNS,
  PLAYER_DISPLAY_NAME,
  buildTypewriterCache,
  computeDialogueBubbleReveal,
  createPlayerSpeechState,
  resetPlayerSpeechState,
  resolveNpcDisplayName,
  resolveNpcPersonality,
  resolvePlayerBubbleScreenPos,
  stepPlayerSpeechState,
  triggerContextualZTargetDialogue,
  triggerZTargetDialogueChoice,
  type TypewriterCache,
  type ZTargetDialogueChoice,
} from '../game/zTargetDialogue';
import { computeNpcTalkPoseInPlace, createNpcTalkPose } from '../game/npcTalkPose';
import {
  createNpcHeadLookState,
  resolveSocialWalkGlanceProfile,
  selectAmbientNpcLookTarget,
  stepNpcHeadLook,
  type AmbientNpcCandidate,
  type NpcHeadLookState,
} from '../game/npcHeadLook';
import {
  createProceduralFootIKState,
  resetProceduralFootIKState,
  stepProceduralFootIK,
  type ProceduralFootIKState,
} from '../game/proceduralFootIK';
import { resolvePedWalkSpeed } from '../game/types';
import { computeVehiclePulloutSeatOffsetZ } from '../game/characterArrestPose';
import { resolveArrestQtePrompt, type ArrestQteIconId, type KbmInputKind } from '../game/arrestQtePrompt';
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
  createCharacterGroup,
  resetCharacterStandingPose,
  setCharacterLodAndShadow,
  setVehicleLodAndShadow,
  updateVehicleDamageVisuals,
  updateVehicleWindowVisuals,
  type CharacterRig,
  type VehicleRig,
} from '../game3d/models3d';
import { computeCharacterAimAnglesFromLocalTargetInPlace } from '../game/aiming';
import {
  computeZTargetLookPoint,
  createAutoAimState,
  stepAutoAim,
} from '../game/autoAim';
import {
  CharacterRigPool,
  VehicleRigPool,
  disposeActiveCharacterRig,
  disposeActiveVehicleRig,
} from '../game3d/rigPool';
import { detectTextureCompressionCaps } from '../game3d/textureCompression';
import {
  computeEffectiveBudgets,
  getDefaultGraphicsSettings,
  loadGraphicsSettings,
  saveGraphicsSettings,
  type EffectiveRenderBudgets,
  type GraphicsSettings,
  type PerformanceTelemetry,
} from '../game/graphicsSettings';
import {
  formatPcBindingLabel,
  getDefaultAudioSettings,
  getDefaultDisplaySettings,
  getDefaultGamepadControls,
  getDefaultPcControls,
  loadAudioSettings,
  loadDisplaySettings,
  loadGamepadControls,
  loadPcControls,
  resolveOutputViewport,
  saveAudioSettings,
  saveDisplaySettings,
  saveGamepadControls,
  savePcControls,
  type AudioSettings,
  type DisplaySettings,
  type GamepadControlsSettings,
  type PcActionId,
  type PcControlsSettings,
} from '../game/settings';
import { syncWorldPopulationBubble } from '../game/populationStreaming';
import { createBulletDecalPool3D, type BulletDecalPool3D } from '../game3d/bulletDecals3d';
import { DynamicLightPool3D } from '../game3d/dynamicLights3d';
import { FireFx3D } from '../game3d/fireFx3d';
import { ParticlePool3D } from '../game3d/particles3d';
import { createPostProcessPipeline } from '../game3d/postProcess3d';
import { PuddleField3D } from '../game3d/puddles3d';
import { createWeather3DRig, type Weather3DRig } from '../game3d/weather3d';
import {
  createHeroShadowProjector,
  type HeroShadowProjector,
} from '../game3d/heroShadow3d';
import { createCaldasWorldProps3D, type WorldProps3D } from '../game3d/worldProps3d';
import {
  computePuddleSplashParams,
  getInitialWetnessForWeather,
  stepPuddleWetness,
} from '../game/puddles';
import type { CaldasrottenMinimapLiveState } from '../components/CaldasrottenMinimap';

import {
  exitNoclipSafely,
  isDevMenuToggleKey,
  spawnDevPedestriansInFront,
  spawnDevVehicleInFront,
  stepNoclipMovement,
  type DevPedRoleOption,
  type DevTeleportSpot,
} from '../game/devTools';
import {
  clampWheelVectorRadial,
  createRadioHoldState,
  getStationWheelAngleRad,
  RADIO_HOLD_THRESHOLD_SEC,
  RADIO_OFF_STATION_ID,
  selectStationFromWheelVector,
  stepRadioHold,
  stepRadioWheelStationByOffset,
  stepWheelPointerDelta,
  type RadioWheelUiState,
} from '../game/radio';
import { RadioPlayer } from '../game/radioPlayer';


export interface MutableRef<T> {
  current: T;
}

export interface GameEngineCallbacks {
  onGraphicsSettingsInit: (settings: GraphicsSettings) => void;
  speechBubbleRefs: MutableRef<(HTMLDivElement | null)[]>;
  speechBoxRefs: MutableRef<(HTMLDivElement | null)[]>;
  speechTailRefs: MutableRef<(HTMLDivElement | null)[]>;
  speechSizerRefs: MutableRef<(HTMLSpanElement | null)[]>;
  speechMsgWrapRefs: MutableRef<(HTMLSpanElement | null)[]>;
  speechTextRefs: MutableRef<(HTMLSpanElement | null)[]>;
  speechCaretRefs: MutableRef<(HTMLSpanElement | null)[]>;
  speechRoleRefs: MutableRef<(HTMLSpanElement | null)[]>;
  zTargetActiveRef: MutableRef<boolean>;
  zTargetLockedPedIdRef: MutableRef<string | null>;
  zTargetDofElRef: MutableRef<HTMLDivElement | null>;
  zTargetDofMaskKeyRef: MutableRef<string>;
  zTargetDofActiveRef: MutableRef<boolean>;
  zTargetDofHideTimerRef: MutableRef<number | null>;
  playerBubbleElRef: MutableRef<HTMLDivElement | null>;
  playerBubbleBoxRef: MutableRef<HTMLDivElement | null>;
  playerBubbleTagRef: MutableRef<HTMLSpanElement | null>;
  playerBubbleSizerRef: MutableRef<HTMLSpanElement | null>;
  playerBubbleTextRef: MutableRef<HTMLSpanElement | null>;
  playerBubbleCaretRef: MutableRef<HTMLSpanElement | null>;
  playerBubbleTailRef: MutableRef<HTMLDivElement | null>;
  playerTypewriterCacheRef: MutableRef<TypewriterCache | null>;
  playerLastUtteranceIdRef: MutableRef<number>;
  npcTypewriterCachesRef: MutableRef<(TypewriterCache | null)[]>;
  npcLastBubbleKeysRef: MutableRef<string[]>;
  setMapModalOpen: (open: boolean) => void;
  setSettingsModalOpen: (open: boolean) => void;
  setPerfTelemetry: (t: PerformanceTelemetry) => void;
  setCustomWaypointUi: (w: CustomWaypoint | null) => void;
  mapModalOpenRef: MutableRef<boolean>;
  settingsModalOpenRef: MutableRef<boolean>;
  devMenuOpenRef: MutableRef<boolean>;
  settingsCapturingRef: MutableRef<boolean>;
  noclipRef: MutableRef<boolean>;
  noclipSpeedRef: MutableRef<number>;
  godModeRef: MutableRef<boolean>;
  weatherRigRef: MutableRef<Weather3DRig | null>;
  dynamicLightPool3dRef: MutableRef<DynamicLightPool3D | null>;
  fireFx3dRef: MutableRef<FireFx3D | null>;
  molotovProjectilesRef: MutableRef<MolotovProjectile[]>;
  molotovZonesRef: MutableRef<MolotovFireZone[]>;
  molotovArcScratchRef: MutableRef<MolotovArcPreview>;
  molotovAimPreviewActiveRef: MutableRef<boolean>;
  hijackSeqRef: MutableRef<HijackSequenceState | null>;
  vehicleApproachRef: MutableRef<VehicleApproachState | null>;
  exitSeqRef: MutableRef<VehicleExitSequenceState | null>;
  policeArrestSeqRef: MutableRef<PoliceArrestSequenceState | null>;
  arrestQteElRef: MutableRef<HTMLDivElement | null>;
  arrestQteRingRef: MutableRef<SVGCircleElement | null>;
  arrestQteTimeRingRef: MutableRef<SVGCircleElement | null>;
  arrestQteKeyRef: MutableRef<HTMLSpanElement | null>;
  arrestQteLabelRef: MutableRef<HTMLSpanElement | null>;
  arrestQteTimeRef: MutableRef<HTMLSpanElement | null>;
  arrestQteIconRefs: MutableRef<Partial<Record<ArrestQteIconId, HTMLSpanElement | null>>>;
  arrestQteLastIconRef: MutableRef<ArrestQteIconId | null>;
  arrestQteBounceRef: MutableRef<number>;
  lastKbmKindRef: MutableRef<KbmInputKind>;
  graphicsSettingsRef: MutableRef<GraphicsSettings>;
  displaySettingsRef?: MutableRef<DisplaySettings>;
  pcControlsRef: MutableRef<PcControlsSettings>;
  gamepadControlsRef: MutableRef<GamepadControlsSettings>;
  budgetsRef: MutableRef<EffectiveRenderBudgets>;
  isSoftwareGlRef: MutableRef<boolean>;
  perfTelemetryRef: MutableRef<PerformanceTelemetry>;
  streamIdCounterRef: MutableRef<{ vehicle: number; ped: number }>;
  lastStreamRef: MutableRef<{ x: number; z: number; timer: number; densityKey: string }>;
  phaseRef: MutableRef<GamePhase>;
  cameraPresetRef: MutableRef<CameraPreset>;
  chaseCamStateRef: MutableRef<ChaseCameraState>;
  userOrbitOffsetRef: MutableRef<number>;
  cameraPitchRef: MutableRef<number>;
  cameraZoomOffsetRef: MutableRef<number>;
  orbitIdleTimeRef: MutableRef<number>;
  lookBehindRef: MutableRef<boolean>;
  headlightsManualRef: MutableRef<boolean>;
  steerInputRef: MutableRef<number>;
  throttleInputRef: MutableRef<number>;
  draggingLookRef: MutableRef<{ active: boolean; lastX: number; lastY: number; movedDist: number }>;
  mouseAimMovedRef: MutableRef<number>;
  playerRef: MutableRef<PlayerState>;
  vehiclesRef: MutableRef<Vehicle[]>;
  pedestriansRef: MutableRef<Pedestrian[]>;
  trafficSignalPolesRef: MutableRef<TrafficSignalPole[]>;
  customWaypointRef: MutableRef<CustomWaypoint | null>;
  placesRef: MutableRef<CaldasPlace[]>;
  minimapLiveRef: MutableRef<CaldasrottenMinimapLiveState>;
  weatherRef: MutableRef<WeatherState>;
  audioRef: MutableRef<GameAudio>;
  radioPlayerRef: MutableRef<RadioPlayer>;
  worldPropsRef: MutableRef<WorldProps3D | null>;
  maxAnisotropyRef: MutableRef<number>;
  particles3dRef: MutableRef<ParticlePool3D | null>;
  puddleField3dRef: MutableRef<PuddleField3D | null>;
  puddleWetnessRef: MutableRef<number>;
  lastRainAmountRef: MutableRef<number>;
  footSplashCooldownRef: MutableRef<number>;
  puddleAudioCooldownRef: MutableRef<number>;
  wheelSplashCooldownsRef: MutableRef<number[]>;
  npcSplashCooldownsRef: MutableRef<Map<string, number>>;
  bulletDecals3dRef: MutableRef<BulletDecalPool3D | null>;
  wheelLastPointerRef: MutableRef<{ active: boolean; x: number; y: number }>;
  radioWheelSyncedRef: MutableRef<{ selectedStationId: string; dxQ: number; dyQ: number; sig: string }>;
  topThrowableRef: MutableRef<ThrowableKind>;
  setWeaponWheelUi: (u: {
    open: boolean;
    selected: WeaponId;
    topSlotWeapon: ThrowableKind;
    dx: number;
    dy: number;
    ammo: number;
    magSize: number;
    molotovAmmo: number;
    molotovMaxAmmo: number;
    grenadeAmmo: number;
    grenadeMaxAmmo: number;
  } | ((prev: {
    open: boolean;
    selected: WeaponId;
    topSlotWeapon: ThrowableKind;
    dx: number;
    dy: number;
    ammo: number;
    magSize: number;
    molotovAmmo: number;
    molotovMaxAmmo: number;
    grenadeAmmo: number;
    grenadeMaxAmmo: number;
  }) => {
    open: boolean;
    selected: WeaponId;
    topSlotWeapon: ThrowableKind;
    dx: number;
    dy: number;
    ammo: number;
    magSize: number;
    molotovAmmo: number;
    molotovMaxAmmo: number;
    grenadeAmmo: number;
    grenadeMaxAmmo: number;
  })) => void;
  weaponWheelRef: MutableRef<any>;
  setRadioWheelUi: (u: RadioWheelUiState | ((prev: RadioWheelUiState) => RadioWheelUiState)) => void;
  radioWheelRef: MutableRef<any>;
  mouseButtonsHeldRef: MutableRef<Record<number, boolean>>;
  mouseButtonJustPressedRef: MutableRef<Record<number, boolean>>;
  reloadRequestedRef: MutableRef<boolean>;
  quickWeaponBadgeRef: MutableRef<{ weapon: WeaponId; timer: number } | null>;
  weaponVisualStateRef: MutableRef<any>;
  traumaRef: MutableRef<number>;
  explosionCamRef: MutableRef<ExplosionCameraFeedbackState>;
  elapsedSecRef: MutableRef<number>;
  stolenCountRef: MutableRef<number>;
  endReasonRef: MutableRef<'busted' | 'wasted' | null>;
  toastRef: MutableRef<{ text: string; timer: number } | null>;
  vehicleBannerRef: MutableRef<{ info: VehicleBannerInfo; timer: number } | null>;
  zoneBannerRef: MutableRef<{ info: ZoneBannerInfo; timer: number } | null>;
  lastSectorRef: MutableRef<string>;
  nextPoliceSpawnIdRef: MutableRef<number>;
  keysHeldRef: MutableRef<Record<string, boolean>>;
  justPressedRef: MutableRef<{
    interact: boolean;
    honk: boolean;
    jump: boolean;
    dialogueGood: boolean;
    dialogueBad: boolean;
  }>;
  gamepadIndexRef: MutableRef<number | null>;
  gamepadEdgeTrackerRef: MutableRef<ReturnType<typeof createGamepadEdgeTracker>>;
  gamepadMenuRepeaterRef: MutableRef<ReturnType<typeof createGamepadMenuRepeater>>;
  gamepadStatusRef: MutableRef<{ connected: boolean; profile: GamepadProfile; label: string }>;
  prevDriveSurfaceRef: MutableRef<DrivingSurface | null>;
  driveDistTraveledRef: MutableRef<number>;
  lastSurfaceRumbleMsRef: MutableRef<number>;
  crashRumbleUntilMsRef: MutableRef<number>;
  activeInputDeviceRef: MutableRef<'kbm' | 'gamepad'>;
  lastRumbleDeviceRef: MutableRef<'kbm' | 'gamepad'>;
  forceHudSyncRef: MutableRef<boolean>;
  showToast: (text: string, durationSec?: number) => void;
  syncBodyState: (phase: GamePhase) => void;
  resetWorld: (phase: GamePhase) => void;
  startGame: () => void;
  togglePause: () => void;
  handleCycleCamera: () => void;
  handleOpenMap: () => void;
  triggerQuickWeaponCycle: () => void;
  switchTopThrowable: () => void;
  inputControllerRef: MutableRef<InputController | null>;
  actionsRef: MutableRef<any>;
}

interface EngineMutableState {
  activeEnvIsNight: boolean;
  heldMolotovFlamePos: THREE.Vector3 | null;
  tailSpotSmooth: number;
  zTargetLockedNow: boolean;
  vpW: number;
  vpH: number;
  _bubbleVpW: number;
  _bubbleVpH: number;
  lastGeoNameX: number;
  lastGeoNameZ: number;
  cachedSectorName: string;
  cachedRoadName: string;
  frameId: number;
  disposed: boolean;
  lastTime: number;
  simTimeSec: number;
  hudSyncAcc: number;
  telemetrySyncAcc: number;
  fpsEma: number;
  dynamicLodScale: number;
  lastAppliedSettingsKey: string;
  lastCommittedHud: HudSnapshot;
  weaponCooldown: number;
  molotovCooldown: number;
  molotovThrowAnimTimer: number;
  reloadTimer: number;
  recoilTimer: number;
  muzzleFlashTimer: number;
  aimHoldTimer: number;
  crosshairSpread: number;
  hitMarkerTimer: number;
  hitMarkerKill: boolean;
  isAimingNow: boolean;
  unarmedZTargetNow: boolean;
  onFootMoveFwdNow: number;
  zTargetWorldX: number;
  zTargetWorldY: number;
  zTargetWorldZ: number;
  zTargetLookBlend: number;
  lastZLookX: number;
  lastZLookY: number;
  lastZLookZ: number;
  hasLastZLook: boolean;
  gunLockBlend: number;
  gunLockedTargetId: string | null;
  gunStartDirX: number;
  gunStartDirY: number;
  gunStartDirZ: number;
  gunRenderedDirX: number;
  gunRenderedDirY: number;
  gunRenderedDirZ: number;
  hasGunRenderedDir: boolean;
  aimedPedIdNow: string | null;
  prevGpTriggerFire: boolean;
  prevGpWheelHeld: boolean;
  gpRadioDoubleTapOriginId: string | null;
  settingsChangedThisFrame: boolean;
  proximityCheckAcc: number;
  cachedNearbyVehicle: ReturnType<typeof findNearestStealableVehicle>;
  cachedNearbyPhase: GamePhase | '';
  cachedNearbyVehId: string | null;
  lastShadowRefreshTime: number;
  lastShadowFocusX: number;
  lastShadowFocusZ: number;
  lastShadowSunX: number;
  lastShadowSunZ: number;
}

interface FrameState {
  now: number;
  gSettings: GraphicsSettings;
  budgets: EffectiveRenderBudgets;
  rawDt: number;
  dt: number;
  timeSec: number;
  phase: GamePhase;
  player: PlayerState;
  vehicles: Vehicle[];
  peds: Pedestrian[];
  weather: WeatherState;
  interactEdge: boolean;
  honkEdge: boolean;
  jumpEdge: boolean;
  dialogueGoodEdge: boolean;
  dialogueBadEdge: boolean;
  gpB: GamepadControlsSettings['bindings'];
  gp: ReturnType<typeof decodeGamepad>;
  gpEdges: ReturnType<typeof stepGamepadEdges>;
  rumbleAllowed: boolean;
  inMenuContext: boolean;
  gpUsingLook: boolean;
  inVehicleNow: boolean;
  wMods: ReturnType<typeof getWeatherModifiers>;
  frameSimDt: number;
  audioShouldPlay: boolean;
  audioHasEngine: boolean;
  audioSpeed: number;
  audioSirenSpatial: ReturnType<typeof computeSirenSpatialMix>;
  audioSimDt: number;
  audioRpmNorm: number;
  audioSkidIntensity: number;
  audioIsMoto: boolean;
  cachedSeated: Vehicle | null;
  nearbyVehicle: ReturnType<typeof findNearestStealableVehicle>;
  chunkStats: ReturnType<WorldProps3D['updateWorldStreaming']>;
  ppOut: ReturnType<ReturnType<typeof createPostProcessPipeline>['render']>;
}

const EMPTY_ROUTE: LatLng[] = [];
const _playerGaitScratch = createLocomotionGaitScratch();
const _playerLocoDyn = createLocomotionDynamicsState();
const _playerPaceTransition = createPaceHoldTransitionState();
const _zTargetCamState = createZTargetCameraState();
const _playerSpeechState = createPlayerSpeechState();
const _npcTalkPoseScratch = createNpcTalkPose();
const _playerLocomotionHint: CharacterLocomotionHint = {
  anticipation01: 0,
  drive01: 0,
};
const _pedLocoDynMap = new WeakMap<Pedestrian, LocomotionDynamicsState>();
const _pedHeadLookMap = new WeakMap<Pedestrian, NpcHeadLookState>();
const _pedFootIKMap = new WeakMap<Pedestrian, ProceduralFootIKState>();
const _playerFootIK = createProceduralFootIKState();
const PED_FOOT_IK_DIST_SQ = 42 * 42;
const _ikBodyInvQuat = new THREE.Quaternion();
const _ikLegQuat = new THREE.Quaternion();
const _ikLegEuler = new THREE.Euler();

function applyLegIKToRig(rig: CharacterRig, ik: ProceduralFootIKState): void {
  rig.bodyPivot.position.y += ik.pelvisOffsetY;
  rig.bodyPivot.rotation.x += ik.pelvisTiltX;
  _ikBodyInvQuat.setFromEuler(rig.bodyPivot.rotation).invert();

  _ikLegEuler.set(ik.legL.hipRotX, 0, ik.legL.hipRotZ, 'XYZ');
  _ikLegQuat.setFromEuler(_ikLegEuler);
  rig.legL.quaternion.copy(_ikBodyInvQuat).multiply(_ikLegQuat);
  rig.kneeL.rotation.set(0, 0, ik.legL.kneeRotZ);

  _ikLegEuler.set(ik.legR.hipRotX, 0, ik.legR.hipRotZ, 'XYZ');
  _ikLegQuat.setFromEuler(_ikLegEuler);
  rig.legR.quaternion.copy(_ikBodyInvQuat).multiply(_ikLegQuat);
  rig.kneeR.rotation.set(0, 0, ik.legR.kneeRotZ);
}

function updateCharacterFootIK(
  rig: CharacterRig,
  ik: ProceduralFootIKState,
  dt: number,
  charX: number,
  charY: number,
  charZ: number,
  heading: number,
  speedHint?: number,
  walkPhase?: number
): void {
  stepProceduralFootIK(ik, {
    dt,
    charX,
    charY,
    charZ,
    heading,
    groundHeightFn: surfaceHeightAtXZ,
    baseBodyPosY: rig.bodyPivot.position.y,
    bodyRotX: rig.bodyPivot.rotation.x,
    bodyRotY: rig.bodyPivot.rotation.y,
    bodyRotZ: rig.bodyPivot.rotation.z,
    speedHint,
    walkPhase,
  });
  applyLegIKToRig(rig, ik);
}

function getOrCreatePedFootIK(ped: Pedestrian): ProceduralFootIKState {
  let ik = _pedFootIKMap.get(ped);
  if (!ik) {
    ik = createProceduralFootIKState();
    _pedFootIKMap.set(ped, ik);
  }
  return ik;
}
const _ambientNpcPool: AmbientNpcCandidate[] = [];
const _playerJumpPoseScratch = {
  verticalVel: 0,
  verticalY: 0,
  speed: 0,
  leadSide: -1 as 1 | -1,
  landRecover01: 0,
  landImpact: 0,
};

function sampleGroundSlopeAlongHeading(x: number, z: number, heading: number): number {
  const probe = 0.65;
  const cx = Math.cos(heading) * probe;
  const cz = Math.sin(heading) * probe;
  const hAhead = surfaceHeightAtXZ(x + cx, z + cz);
  const hBehind = surfaceHeightAtXZ(x - cx, z - cz);
  return (hAhead - hBehind) / (probe * 2);
}

function findVehicleById(vehicles: ReadonlyArray<Vehicle>, id: string | null): Vehicle | null {
  if (!id) return null;
  for (let i = 0; i < vehicles.length; i++) {
    if (vehicles[i].id === id) return vehicles[i];
  }
  return null;
}

export class GameEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly cb: GameEngineCallbacks;
  private running = false;
  private readonly st: EngineMutableState;
  private readonly frame: FrameState;

  private readonly isSoftwareGl!: boolean;
  private readonly renderer!: THREE.WebGLRenderer;
  private readonly baseDpr!: number;
  private readonly postProcess!: ReturnType<typeof createPostProcessPipeline>;
  private readonly onContextLost!: (ev: Event) => void;
  private readonly onContextRestored!: () => void;
  private readonly scene!: THREE.Scene;
  private readonly envCubemaps!: ReturnType<typeof createOutdoorEnvironmentCubemaps>;
  private readonly camera!: THREE.PerspectiveCamera;
  private readonly weatherRig!: Weather3DRig;
  private readonly worldProps!: WorldProps3D;
  private readonly headlightMainBeam!: THREE.SpotLight;
  private readonly headlightMainTarget!: THREE.Object3D;
  private readonly taillightLeft!: THREE.SpotLight;
  private readonly taillightLeftTarget!: THREE.Object3D;
  private readonly sirenLightRed!: THREE.PointLight;
  private readonly particles3d!: ParticlePool3D;
  private readonly puddleField3d!: PuddleField3D;
  private readonly bulletDecals3d!: BulletDecalPool3D;
  private readonly dynamicLightPool3d!: DynamicLightPool3D;
  private readonly fireFx3d!: FireFx3D;
  private readonly playerRig!: CharacterRig;
  private readonly heroShadow!: HeroShadowProjector;
  private readonly _heroShadowDir!: THREE.Vector3;
  private readonly ejectedNpcRig!: CharacterRig;
  private readonly ejectedPoliceRig!: CharacterRig;
  private readonly vehicleRigPool!: VehicleRigPool;
  private readonly pedRigPool!: CharacterRigPool;
  private readonly vehicleRigs!: Map<string, VehicleRig>;
  private readonly pedRigs!: Map<string, CharacterRig>;
  private readonly canvasEl!: HTMLCanvasElement;
  private readonly input!: InputController;
  private readonly onResize!: () => void;
  private readonly _camDesired!: THREE.Vector3;
  private readonly _lookTarget!: THREE.Vector3;
  private readonly _targetWorld!: THREE.Vector3;
  private readonly _projVec!: THREE.Vector3;
  private readonly _camFwd!: THREE.Vector3;
  private readonly _pedDir!: THREE.Vector3;
  private readonly _muzzleWorld!: THREE.Vector3;
  private readonly _aimWorldTarget!: THREE.Vector3;
  private readonly _aimRayDir!: THREE.Vector3;
  private readonly _invAimMat!: THREE.Matrix4;
  private readonly _localAimVec!: THREE.Vector3;
  private readonly _aimAnglesTorso!: { torsoYaw: number; armYaw: number; aimPitch: number; headYaw: number; headPitch: number };
  private readonly _aimAnglesArm!: { torsoYaw: number; armYaw: number; aimPitch: number; headYaw: number; headPitch: number };
  private readonly _pxzScratch!: { x: number; z: number };
  private readonly _nearbyRingScratch!: { x: number; z: number };
  private readonly _talkingPool!: SpeechBubbleCandidate[];
  private readonly _talkingOutSlots!: SpeechBubbleCandidate[];
  private readonly projectBubbleToScreen!: (wx: number, wy: number, wz: number, out: { x: number; y: number }) => boolean;
  private readonly _aimRayOrigin!: THREE.Vector3;
  private readonly _hipCamBasis!: ScreenCameraBasis;
  private readonly autoAimState!: ReturnType<typeof createAutoAimState>;
  private readonly _slopeScratch!: { pitch: number; roll: number };
  private readonly _meleeCombatState!: ReturnType<typeof createMeleeCombatState>;
  private readonly gpRadioHold!: ReturnType<typeof createRadioHoldState>;
  private readonly _substepInput!: InputSnapshot;
  private readonly syncEntitiesToScene!: (
    dt: number,
    timeSec: number,
    nightAmount: number,
    headlightsOn: boolean,
    prewarmAll?: boolean,
    dynamicLodScale?: number,
    cachedSeatedVeh?: Vehicle | null
  ) => void;
  private readonly computeLiveCrosshairTarget!: (
    pxWorld: number,
    pyShoulder: number,
    pzWorld: number,
    inVeh: boolean
  ) => ReturnType<typeof castWeaponRay>;
  private readonly applySolvedSeatedAimPose!: (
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
  private readonly applySolvedStandingAimPose!: (
    rig: CharacterRig,
    movingRatio: number,
    walkPhase: number,
    isAiming: boolean,
    recoil01: number,
    muzzleFlashActive: boolean,
    jumpY: number,
    runBlendOverride?: number,
    dynamics?: typeof _playerLocoDyn,
    jumpPoseInput?: typeof _playerJumpPoseScratch,
    locomotionHint?: CharacterLocomotionHint,
    moveLocalFwd?: number,
    moveLocalRight?: number
  ) => void;
  private readonly isPcActionHeld!: (action: PcActionId) => boolean;
  private readonly isPcActionEdge!: (action: PcActionId) => boolean;
  private readonly afterDraw!: (cb: () => void) => void;

  constructor(canvas: HTMLCanvasElement, callbacks: GameEngineCallbacks) {
    this.canvas = canvas;
    this.cb = callbacks;
    const st: EngineMutableState = {
      activeEnvIsNight: false,
      heldMolotovFlamePos: null,
      tailSpotSmooth: 0,
      zTargetLockedNow: false,
      vpW: window.innerWidth,
      vpH: Math.max(1, window.innerHeight),
      _bubbleVpW: 1280,
      _bubbleVpH: 720,
      lastGeoNameX: Number.NaN,
      lastGeoNameZ: Number.NaN,
      cachedSectorName: 'Parque Principal',
      cachedRoadName: 'Calle 129 Sur',
      frameId: 0,
      disposed: false,
      lastTime: performance.now(),
      simTimeSec: 0,
      hudSyncAcc: 0,
      telemetrySyncAcc: 0,
      fpsEma: 60,
      dynamicLodScale: 1.0,
      lastAppliedSettingsKey: '',
      lastCommittedHud: INITIAL_HUD,
      weaponCooldown: 0,
      molotovCooldown: 0,
      molotovThrowAnimTimer: 0,
      reloadTimer: 0,
      recoilTimer: 0,
      muzzleFlashTimer: 0,
      aimHoldTimer: 0,
      crosshairSpread: 0,
      hitMarkerTimer: 0,
      hitMarkerKill: false,
      isAimingNow: false,
      unarmedZTargetNow: false,
      onFootMoveFwdNow: 0,
      zTargetWorldX: 0,
      zTargetWorldY: 0,
      zTargetWorldZ: 0,
      zTargetLookBlend: 0,
      lastZLookX: 0,
      lastZLookY: 0,
      lastZLookZ: 0,
      hasLastZLook: false,
      gunLockBlend: 0,
      gunLockedTargetId: null,
      gunStartDirX: 1,
      gunStartDirY: 0,
      gunStartDirZ: 0,
      gunRenderedDirX: 1,
      gunRenderedDirY: 0,
      gunRenderedDirZ: 0,
      hasGunRenderedDir: false,
      aimedPedIdNow: null,
      prevGpTriggerFire: false,
      prevGpWheelHeld: false,
      gpRadioDoubleTapOriginId: null,
      settingsChangedThisFrame: false,
      proximityCheckAcc: 0.2,
      cachedNearbyVehicle: null,
      cachedNearbyPhase: '',
      cachedNearbyVehId: null,
      lastShadowRefreshTime: Number.NaN,
      lastShadowFocusX: Number.NaN,
      lastShadowFocusZ: Number.NaN,
      lastShadowSunX: Number.NaN,
      lastShadowSunZ: Number.NaN,
    };
    this.st = st;
    this.frame = {
      now: 0,
      gSettings: callbacks.graphicsSettingsRef.current,
      budgets: callbacks.budgetsRef.current,
      rawDt: 0,
      dt: 0,
      timeSec: 0,
      phase: callbacks.phaseRef.current,
      player: callbacks.playerRef.current,
      vehicles: callbacks.vehiclesRef.current,
      peds: callbacks.pedestriansRef.current,
      weather: callbacks.weatherRef.current,
      interactEdge: false,
      honkEdge: false,
      jumpEdge: false,
      dialogueGoodEdge: false,
      dialogueBadEdge: false,
      gpB: callbacks.gamepadControlsRef.current.bindings,
      gp: null as unknown as ReturnType<typeof decodeGamepad>,
      gpEdges: null as unknown as ReturnType<typeof stepGamepadEdges>,
      rumbleAllowed: false,
      inMenuContext: false,
      gpUsingLook: false,
      inVehicleNow: false,
      wMods: getWeatherModifiers(callbacks.weatherRef.current),
      frameSimDt: 0,
      audioShouldPlay: false,
      audioHasEngine: false,
      audioSpeed: 0,
      audioSirenSpatial: { active: false, closestDistM: Infinity, gain: 0, pan: 0, pitchFactor: 1 },
      audioSimDt: 0,
      audioRpmNorm: 0.2,
      audioSkidIntensity: 0,
      audioIsMoto: false,
      cachedSeated: null,
      nearbyVehicle: null,
      chunkStats: { visibleChunks: 0, totalChunks: 0, visibleProps: 0, totalProps: 0 } as unknown as ReturnType<WorldProps3D['updateWorldStreaming']>,
      ppOut: { drawCalls: 0, triangles: 0 } as unknown as ReturnType<ReturnType<typeof createPostProcessPipeline>['render']>,
    };

    const onGraphicsSettingsInit = callbacks.onGraphicsSettingsInit;
    const {
      speechBubbleRefs,
      speechBoxRefs,
      speechTailRefs,
      speechSizerRefs,
      speechMsgWrapRefs,
      speechTextRefs,
      speechCaretRefs,
      speechRoleRefs,
      zTargetActiveRef,
      zTargetLockedPedIdRef,
      zTargetDofElRef,
      zTargetDofMaskKeyRef,
      zTargetDofActiveRef,
      zTargetDofHideTimerRef,
      playerBubbleElRef,
      playerBubbleBoxRef,
      playerBubbleTagRef,
      playerBubbleSizerRef,
      playerBubbleTextRef,
      playerBubbleCaretRef,
      playerBubbleTailRef,
      playerTypewriterCacheRef,
      playerLastUtteranceIdRef,
      npcTypewriterCachesRef,
      npcLastBubbleKeysRef,
      setMapModalOpen,
      setSettingsModalOpen,
      setPerfTelemetry,
      setCustomWaypointUi,
      mapModalOpenRef,
      settingsModalOpenRef,
      devMenuOpenRef,
      settingsCapturingRef,
      noclipRef,
      noclipSpeedRef,
      godModeRef,
      weatherRigRef,
      dynamicLightPool3dRef,
      fireFx3dRef,
      molotovProjectilesRef,
      molotovZonesRef,
      molotovArcScratchRef,
      molotovAimPreviewActiveRef,
      hijackSeqRef,
      vehicleApproachRef,
      exitSeqRef,
      policeArrestSeqRef,
      arrestQteElRef,
      arrestQteRingRef,
      arrestQteTimeRingRef,
      arrestQteKeyRef,
      arrestQteLabelRef,
      arrestQteTimeRef,
      arrestQteIconRefs,
      arrestQteLastIconRef,
      arrestQteBounceRef,
      lastKbmKindRef,
      graphicsSettingsRef,
      pcControlsRef,
      gamepadControlsRef,
      budgetsRef,
      isSoftwareGlRef,
      perfTelemetryRef,
      streamIdCounterRef,
      lastStreamRef,
      phaseRef,
      cameraPresetRef,
      chaseCamStateRef,
      userOrbitOffsetRef,
      cameraPitchRef,
      cameraZoomOffsetRef,
      orbitIdleTimeRef,
      lookBehindRef,
      headlightsManualRef,
      steerInputRef,
      throttleInputRef,
      draggingLookRef,
      mouseAimMovedRef,
      playerRef,
      vehiclesRef,
      pedestriansRef,
      trafficSignalPolesRef,
      customWaypointRef,
      placesRef,
      minimapLiveRef,
      weatherRef,
      audioRef,
      radioPlayerRef,
      worldPropsRef,
      maxAnisotropyRef,
      particles3dRef,
      puddleField3dRef,
      puddleWetnessRef,
      lastRainAmountRef,
      footSplashCooldownRef,
      puddleAudioCooldownRef,
      wheelSplashCooldownsRef,
      npcSplashCooldownsRef,
      bulletDecals3dRef,
      wheelLastPointerRef,
      radioWheelSyncedRef,
      topThrowableRef,
      setWeaponWheelUi,
      weaponWheelRef,
      setRadioWheelUi,
      radioWheelRef,
      mouseButtonsHeldRef,
      mouseButtonJustPressedRef,
      reloadRequestedRef,
      quickWeaponBadgeRef,
      weaponVisualStateRef,
      traumaRef,
      explosionCamRef,
      elapsedSecRef,
      stolenCountRef,
      endReasonRef,
      toastRef,
      vehicleBannerRef,
      zoneBannerRef,
      lastSectorRef,
      nextPoliceSpawnIdRef,
      keysHeldRef,
      justPressedRef,
      gamepadIndexRef,
      gamepadEdgeTrackerRef,
      gamepadMenuRepeaterRef,
      gamepadStatusRef,
      prevDriveSurfaceRef,
      driveDistTraveledRef,
      lastSurfaceRumbleMsRef,
      crashRumbleUntilMsRef,
      activeInputDeviceRef,
      lastRumbleDeviceRef,
      forceHudSyncRef,
      showToast,
      syncBodyState,
      resetWorld,
      startGame,
      togglePause,
      handleCycleCamera,
      handleOpenMap,
      triggerQuickWeaponCycle,
      switchTopThrowable,
      inputControllerRef,
      actionsRef,
    } = this.cb;
    const isSoftwareGl = (() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (!probe) return true;
      const ext = probe.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
      const gpu = String(probe.getParameter(param));
      probe.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();
    isSoftwareGlRef.current = isSoftwareGl;
    const initSettings = loadGraphicsSettings(isSoftwareGl);
    onGraphicsSettingsInit(initSettings);
    graphicsSettingsRef.current = initSettings;
    budgetsRef.current = computeEffectiveBudgets(initSettings);

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      stencil: false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    const baseDpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(baseDpr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = budgetsRef.current.shadowMapSize > 0;
    renderer.shadowMap.type = THREE.BasicShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.setAttribute('data-testid', 'game-canvas');

    const postProcess = createPostProcessPipeline(renderer, isSoftwareGl);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
    };
    const onContextRestored = () => {
      postProcess.resetHistory();
      renderer.shadowMap.needsUpdate = true;
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    maxAnisotropyRef.current = renderer.capabilities.getMaxAnisotropy();

    const scene = new THREE.Scene();

    const envCubemaps = createOutdoorEnvironmentCubemaps(renderer);
    st.activeEnvIsNight = weatherRef.current.current === 'night';
    scene.environment = st.activeEnvIsNight ? envCubemaps.nightTexture : envCubemaps.dayTexture;

    const camera = new THREE.PerspectiveCamera(
      58,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.5,
      2400
    );
    camera.position.set(45, 22, 48);

    const compressionCaps = detectTextureCompressionCaps(renderer);
    const weatherRig = createWeather3DRig(scene, isSoftwareGl);
    weatherRigRef.current = weatherRig;
    weatherRig.applyGraphicsSettings(budgetsRef.current, isSoftwareGl);
    const startupHourRaw = new URLSearchParams(window.location.search).get('hour');
    const startupHourParam =
      startupHourRaw !== null && startupHourRaw.trim() !== ''
        ? Number(startupHourRaw)
        : Number.NaN;
    if (Number.isFinite(startupHourParam)) {
      weatherRig.setSolarTimeHours(startupHourParam);
    } else if (weatherRef.current.current === 'night') {
      weatherRig.setSolarTimeHours(22.5);
    }
    const worldProps = createCaldasWorldProps3D(
      scene,
      Math.min(maxAnisotropyRef.current, initSettings.anisotropy),
      compressionCaps
    );
    worldPropsRef.current = worldProps;
    if (placesRef.current.length > 0) {
      worldProps.setLivePlaces(placesRef.current);
    }

    // Single wide combined farola headlight SpotLight (halves SpotLight shader loop on all pixels)
    const headlightMainBeam = new THREE.SpotLight(0xfff4d6, 0, 28, 0.58, 0.72, 1.0);
    const headlightMainTarget = new THREE.Object3D();
    headlightMainBeam.target = headlightMainTarget;
    headlightMainBeam.matrixAutoUpdate = false;
    headlightMainTarget.matrixAutoUpdate = false;
    headlightMainBeam.updateMatrixWorld();
    headlightMainTarget.updateMatrixWorld();
    scene.add(headlightMainBeam, headlightMainTarget);

    // Single centered rear red taillight SpotLight + single alternating red/blue police siren PointLight
    const taillightLeft = new THREE.SpotLight(0xff0000, 0, 7.2, 0.92, 0.85, 2.0);
    const taillightLeftTarget = new THREE.Object3D();
    taillightLeft.target = taillightLeftTarget;
    const sirenLightRed = new THREE.PointLight(0xef4444, 0, 26, 1.6);
    taillightLeft.matrixAutoUpdate = false;
    taillightLeftTarget.matrixAutoUpdate = false;
    sirenLightRed.matrixAutoUpdate = false;
    taillightLeft.updateMatrixWorld();
    taillightLeftTarget.updateMatrixWorld();
    sirenLightRed.updateMatrixWorld();
    scene.add(
      taillightLeft,
      taillightLeftTarget,
      sirenLightRed
    );

    const particles3d = new ParticlePool3D(scene, 420);
    particles3dRef.current = particles3d;
    const puddleField3d = new PuddleField3D(scene, isSoftwareGl);
    puddleField3dRef.current = puddleField3d;
    const bulletDecals3d = createBulletDecalPool3D(scene);
    bulletDecals3dRef.current = bulletDecals3d;
    const dynamicLightPool3d = new DynamicLightPool3D(scene);
    dynamicLightPool3dRef.current = dynamicLightPool3d;
    const fireFx3d = new FireFx3D(scene);
    fireFx3dRef.current = fireFx3d;

    const playerRig = createCharacterGroup({
      shirtColor: '#10b981',
      hairColor: '#111827',
      isPlayer: true,
      isSoftwareGl,
    });
    scene.add(playerRig.root);
    const heroShadow = createHeroShadowProjector(scene, playerRig);
    const _heroShadowDir = new THREE.Vector3(0, 1, 0);

    const ejectedNpcRig = createCharacterGroup({
      shirtColor: '#334155',
      hairColor: '#111827',
      isSoftwareGl,
    });
    ejectedNpcRig.root.visible = false;
    scene.add(ejectedNpcRig.root);

    const ejectedPoliceRig = createCharacterGroup({
      shirtColor: '#15803d',
      hairColor: '#111827',
      isPolice: true,
      isSoftwareGl,
    });
    ejectedPoliceRig.root.visible = false;
    scene.add(ejectedPoliceRig.root);

    const vehicleRigPool = new VehicleRigPool(isSoftwareGl);
    const pedRigPool = new CharacterRigPool(isSoftwareGl);
    const vehicleRigs = new Map<string, VehicleRig>();
    const pedRigs = new Map<string, CharacterRig>();

    const activeVehIds = new Set<string>();
    const activePedIds = new Set<string>();
    const _entityFrustum = new THREE.Frustum();
    const _entityProjMat = new THREE.Matrix4();
    const _entitySphere = new THREE.Sphere();
    const _vehPoseScratch = createIndependentVehiclePoseScratch();
    const _vehCgVec = new THREE.Vector3();
    const _vehCgEuler = new THREE.Euler(0, 0, 0, 'XYZ');
    const _hlDualScratch = createDualHeadlightEmitterSetScratch();
    const _hlSrcWorld = new THREE.Vector3();
    const _hlMainWorld = new THREE.Vector3();
    const _tlPoseScratch = createTaillightEmitterSetScratch();
    const _tlSrcWorld = new THREE.Vector3();
    const _tlTgtWorld = new THREE.Vector3();
    const _molotovFlameWorldPos = new THREE.Vector3();
    st.heldMolotovFlamePos = null;
    const _slopeScratch = { pitch: 0, roll: 0 };
    const _glowSlopeScratch = { pitch: 0, roll: 0 };
    st.tailSpotSmooth = 0;
    st.zTargetLockedNow = false;
    const _meleeCombatState = createMeleeCombatState();

    const sceneSyncCtx: SceneSyncContext = {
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
      useHeroShadow: true,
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
      heldMolotovFlamePos: st.heldMolotovFlamePos,
      tailSpotSmooth: st.tailSpotSmooth,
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
      computeLiveCrosshairTarget: (pxWorld, pyShoulder, pzWorld, inVeh) =>
        computeLiveCrosshairTarget(pxWorld, pyShoulder, pzWorld, inVeh),
      applySolvedSeatedAimPose: (
        rig,
        vehRig,
        vehKind,
        steerAngle,
        fallbackYawLocal,
        fallbackPitch,
        recoil01,
        muzzleFlashActive,
        motoPose
      ) =>
        applySolvedSeatedAimPose(
          rig,
          vehRig,
          vehKind,
          steerAngle,
          fallbackYawLocal,
          fallbackPitch,
          recoil01,
          muzzleFlashActive,
          motoPose
        ),
      applySolvedStandingAimPose: (
        rig,
        movingRatio,
        walkPhase,
        isAiming,
        recoil01,
        muzzleFlashActive,
        jumpY,
        runBlendOverride,
        dynamics,
        jumpPoseInput,
        locomotionHint,
        moveLocalFwd,
        moveLocalRight
      ) =>
        applySolvedStandingAimPose(
          rig,
          movingRatio,
          walkPhase,
          isAiming,
          recoil01,
          muzzleFlashActive,
          jumpY,
          runBlendOverride,
          dynamics,
          jumpPoseInput,
          locomotionHint,
          moveLocalFwd,
          moveLocalRight
        ),
    };

    const syncEntitiesToScene = (
      dt: number,
      timeSec: number,
      nightAmount: number,
      headlightsOn: boolean,
      prewarmAll = false,
      dynamicLodScale = 1.0,
      cachedSeatedVeh: Vehicle | null = null
    ) => {
      syncEntitiesToSceneImpl(
        sceneSyncCtx,
        dt,
        timeSec,
        nightAmount,
        headlightsOn,
        prewarmAll,
        st.dynamicLodScale,
        cachedSeatedVeh
      );
      st.heldMolotovFlamePos = sceneSyncCtx.heldMolotovFlamePos;
      st.tailSpotSmooth = sceneSyncCtx.tailSpotSmooth;
    };

    // Pre-create all vehicle/ped rigs and compile EVERY shader program once at startup
    // with invariant light counts so boarding/exiting/braking/rain/GPS NEVER trigger a shader compile stall!
    syncEntitiesToScene(0, 0, 0, false, true);
    if (!isSoftwareGl) {
      worldProps.setPrewarmVisibility(true);
      weatherRig.setPrewarmVisibility(true);
      particles3d.setPrewarmVisibility(true);
      puddleField3d.setPrewarmVisibility(true);
      fireFx3d.setPrewarmVisibility(true);
      renderer.compile(scene, camera);
      worldProps.setPrewarmVisibility(false);
      weatherRig.setPrewarmVisibility(false);
      particles3d.setPrewarmVisibility(false);
      puddleField3d.setPrewarmVisibility(false);
      fireFx3d.setPrewarmVisibility(false);
    }

    const canvasEl = renderer.domElement;
    const input = inputControllerRef.current!;
    input.attach(canvasEl);

    st.vpW = window.innerWidth;
    st.vpH = Math.max(1, window.innerHeight);

    const onResize = () => {
      st.vpW = window.innerWidth;
      st.vpH = Math.max(1, window.innerHeight);
      camera.aspect = st.vpW / st.vpH;
      camera.updateProjectionMatrix();
      const outVp = resolveOutputViewport(
        callbacks.displaySettingsRef?.current.fullscreenResolution ?? 'native',
        st.vpW,
        st.vpH,
        baseDpr
      );
      postProcess.resetHistory();
      postProcess.render(scene, camera, graphicsSettingsRef.current, outVp.width, outVp.height, outVp.dpr);
    };
    window.addEventListener('resize', onResize);

    const _camDesired = new THREE.Vector3();
    const _lookTarget = new THREE.Vector3();
    const _targetWorld = new THREE.Vector3();
    const _projVec = new THREE.Vector3();
    const _camFwd = new THREE.Vector3();
    const _pedDir = new THREE.Vector3();
    const _muzzleWorld = new THREE.Vector3();
    const _aimWorldTarget = new THREE.Vector3();
    const _aimRayDir = new THREE.Vector3();
    const _invAimMat = new THREE.Matrix4();
    const _localAimVec = new THREE.Vector3();
    const _aimAnglesTorso = { torsoYaw: 0, armYaw: 0, aimPitch: 0, headYaw: 0, headPitch: 0 };
    const _aimAnglesArm = { torsoYaw: 0, armYaw: 0, aimPitch: 0, headYaw: 0, headPitch: 0 };
    const _pxzScratch = { x: 0, z: 0 };
    const _nearbyRingScratch = { x: 0, z: 0 };
    const _talkingPool = createSpeechBubblePool(24);
    const _talkingOutSlots: SpeechBubbleCandidate[] = createSpeechBubblePool(4);
    st._bubbleVpW = 1280;
    st._bubbleVpH = 720;
    const projectBubbleToScreen = (
      wx: number,
      wy: number,
      wz: number,
      out: { x: number; y: number }
    ): boolean => {
      _projVec.set(wx, wy, wz);
      _projVec.project(camera);
      if (_projVec.z > 1) return false;
      out.x = (_projVec.x * 0.5 + 0.5) * st._bubbleVpW;
      out.y = (-_projVec.y * 0.5 + 0.5) * st._bubbleVpH;
      return true;
    };
    const _aimRayOrigin = new THREE.Vector3();
    const _hipCamBasis: ScreenCameraBasis = {
      camX: 0,
      camY: 0,
      camZ: 0,
      fwdX: 0,
      fwdY: 0,
      fwdZ: -1,
      rightX: 1,
      rightY: 0,
      rightZ: 0,
      upX: 0,
      upY: 1,
      upZ: 0,
      tanHalfFovY: Math.tan((60 * Math.PI) / 360),
      aspect: 16 / 9,
    };
    st.lastGeoNameX = Number.NaN;
    st.lastGeoNameZ = Number.NaN;
    st.cachedSectorName = 'Parque Principal';
    st.cachedRoadName = 'Calle 129 Sur';

    st.frameId = 0;
    st.disposed = false;
    st.lastTime = performance.now();
    st.simTimeSec = 0;
    st.hudSyncAcc = 0;
    st.telemetrySyncAcc = 0;
    st.fpsEma = 60;
    st.dynamicLodScale = 1.0;
    st.lastAppliedSettingsKey = '';
    st.lastCommittedHud = INITIAL_HUD;

    // Weapon combat state tracked across frames with zero heap allocations
    st.weaponCooldown = 0;
    st.molotovCooldown = 0;
    st.molotovThrowAnimTimer = 0;
    st.reloadTimer = 0;
    st.recoilTimer = 0;
    st.muzzleFlashTimer = 0;
    st.aimHoldTimer = 0;
    st.crosshairSpread = 0;
    st.hitMarkerTimer = 0;
    st.hitMarkerKill = false;
    st.isAimingNow = false;
    st.unarmedZTargetNow = false;
    st.onFootMoveFwdNow = 0;
    st.zTargetWorldX = 0;
    st.zTargetWorldY = 0;
    st.zTargetWorldZ = 0;
    st.zTargetLookBlend = 0;
    st.lastZLookX = 0;
    st.lastZLookY = 0;
    st.lastZLookZ = 0;
    st.hasLastZLook = false;
    st.gunLockBlend = 0;
    st.gunLockedTargetId = null;
    st.gunStartDirX = 1;
    st.gunStartDirY = 0;
    st.gunStartDirZ = 0;
    st.gunRenderedDirX = 1;
    st.gunRenderedDirY = 0;
    st.gunRenderedDirZ = 0;
    st.hasGunRenderedDir = false;
    st.aimedPedIdNow = null;
    const autoAimState = createAutoAimState();
    st.prevGpTriggerFire = false;
    st.prevGpWheelHeld = false;
    const gpRadioHold = createRadioHoldState();
    st.gpRadioDoubleTapOriginId = null;
    st.settingsChangedThisFrame = false;

    const computeLiveCrosshairTarget = (
      pxWorld: number,
      pyShoulder: number,
      pzWorld: number,
      inVeh: boolean
    ) => {
      camera.updateMatrixWorld();
      camera.getWorldDirection(_aimRayDir);
      const toPlayerProj =
        (pxWorld - camera.position.x) * _aimRayDir.x +
        (pyShoulder - camera.position.y) * _aimRayDir.y +
        (pzWorld - camera.position.z) * _aimRayDir.z;
      const startDist = Math.max(0.25, toPlayerProj + (inVeh ? 0.35 : -0.12));
      const rayOx = camera.position.x + _aimRayDir.x * startDist;
      const rayOy = camera.position.y + _aimRayDir.y * startDist;
      const rayOz = camera.position.z + _aimRayDir.z * startDist;
      _aimRayOrigin.set(rayOx, rayOy, rayOz);

      const hit = castWeaponRay(
        rayOx,
        rayOy,
        rayOz,
        _aimRayDir.x,
        _aimRayDir.y,
        _aimRayDir.z,
        PISTOL_MAX_RANGE_M,
        vehiclesRef.current,
        pedestriansRef.current,
        playerRef.current.vehicleId
      );
      const targetDist = hit.kind === 'none' ? PISTOL_MAX_RANGE_M : Math.max(1.85, hit.distance);
      _aimWorldTarget.set(
        rayOx + _aimRayDir.x * targetDist,
        rayOy + _aimRayDir.y * targetDist,
        rayOz + _aimRayDir.z * targetDist
      );
      return hit;
    };

    const applySolvedSeatedAimPose = (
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
    ) => {
      vehRig.root.updateMatrixWorld();
      rig.root.position.set(0, 0, 0);
      rig.root.rotation.set(0, 0, 0);
      const bodyOffsetY =
        vehKind === 'moto'
          ? -0.56 - (motoPose?.tuck01 ?? 0) * 0.065 + (motoPose?.wheelie01 ?? 0) * 0.03
          : -0.62;
      const bodyLeanZ =
        vehKind === 'moto'
          ? -0.26 - (motoPose?.tuck01 ?? 0) * 0.34 + (motoPose?.wheelie01 ?? 0) * 0.28 - (motoPose?.stoppie01 ?? 0) * 0.14
          : 0.06;

      _invAimMat.copy(vehRig.driverSeatAnchor.matrixWorld).invert();
      _localAimVec.copy(_aimWorldTarget).applyMatrix4(_invAimMat);
      computeCharacterAimAnglesFromLocalTargetInPlace(
        _localAimVec.x,
        _localAimVec.y - (bodyOffsetY + 1.18),
        _localAimVec.z - 0.29,
        vehKind === 'moto' ? 0.78 : 0.62,
        0.32,
        0.82,
        _aimAnglesTorso
      );

      // Update bodyPivot world matrix with solved torso twist & lean, then solve exact arm yaw/pitch
      rig.bodyPivot.position.set(0, bodyOffsetY, 0);
      rig.bodyPivot.rotation.set(
        vehKind === 'moto' ? Math.max(-0.18, Math.min(0.18, (motoPose?.leanRad ?? 0) * 0.24)) : 0,
        _aimAnglesTorso.torsoYaw,
        bodyLeanZ
      );
      rig.bodyPivot.updateMatrixWorld();
      _invAimMat.copy(rig.bodyPivot.matrixWorld).invert();
      _localAimVec.copy(_aimWorldTarget).applyMatrix4(_invAimMat);
      computeCharacterAimAnglesFromLocalTargetInPlace(
        _localAimVec.x,
        _localAimVec.y - 1.18,
        _localAimVec.z - 0.29,
        0,
        0,
        0.84,
        _aimAnglesArm
      );

      const hYaw = Math.max(-0.78, Math.min(0.78, _aimAnglesArm.armYaw * 0.88));
      const hPitch = Math.max(-0.58, Math.min(0.58, -_aimAnglesArm.aimPitch * 0.72));

      applyCharacterSeatedPose(
        rig,
        vehKind,
        steerAngle,
        {
          hasPistol: true,
          isAiming: true,
          aimYawLocal: fallbackYawLocal,
          aimPitch: Number.isFinite(_aimAnglesArm.aimPitch) ? _aimAnglesArm.aimPitch : fallbackPitch,
          torsoYaw: _aimAnglesTorso.torsoYaw,
          armYaw: _aimAnglesArm.armYaw,
          headYaw: hYaw,
          headPitch: hPitch,
          recoil01,
          muzzleFlashActive,
        },
        motoPose
      );
    };

    const applySolvedStandingAimPose = (
      rig: CharacterRig,
      movingRatio: number,
      walkPhase: number,
      isAiming: boolean,
      recoil01: number,
      muzzleFlashActive: boolean,
      jumpY: number,
      runBlendOverride?: number,
      dynamics?: typeof _playerLocoDyn,
      jumpPoseInput?: typeof _playerJumpPoseScratch,
      locomotionHint?: CharacterLocomotionHint,
      moveLocalFwd = 1,
      moveLocalRight = 0
    ) => {
      rig.root.updateMatrixWorld();
      const bobY = jumpY > 0.1 ? 0 : Math.abs(Math.sin(walkPhase)) * 0.05 * movingRatio;

      _invAimMat.copy(rig.root.matrixWorld).invert();
      _localAimVec.copy(_aimWorldTarget).applyMatrix4(_invAimMat);
      computeCharacterAimAnglesFromLocalTargetInPlace(
        _localAimVec.x,
        _localAimVec.y - (1.18 + bobY),
        _localAimVec.z - 0.29,
        0.46,
        0.35,
        0.85,
        _aimAnglesTorso
      );

      rig.bodyPivot.position.set(0, bobY, 0);
      rig.bodyPivot.rotation.set(0, _aimAnglesTorso.torsoYaw, 0);
      rig.bodyPivot.updateMatrixWorld();
      _invAimMat.copy(rig.bodyPivot.matrixWorld).invert();
      _localAimVec.copy(_aimWorldTarget).applyMatrix4(_invAimMat);
      computeCharacterAimAnglesFromLocalTargetInPlace(
        _localAimVec.x,
        _localAimVec.y - 1.18,
        _localAimVec.z - 0.29,
        0,
        0,
        0.85,
        _aimAnglesArm
      );

      const hYaw = Math.max(-0.75, Math.min(0.75, _aimAnglesArm.armYaw * 0.88));
      const hPitch = Math.max(-0.56, Math.min(0.56, -_aimAnglesArm.aimPitch * 0.72));

      applyCharacterAimPose(
        rig,
        _aimAnglesArm.aimPitch,
        movingRatio,
        walkPhase,
        isAiming,
        recoil01,
        muzzleFlashActive,
        jumpY,
        _aimAnglesArm.armYaw,
        _aimAnglesTorso.torsoYaw,
        hYaw,
        hPitch,
        runBlendOverride,
        dynamics,
        jumpPoseInput,
        locomotionHint,
        moveLocalFwd,
        moveLocalRight
      );
    };

    const _substepInput: InputSnapshot = {
      up: false,
      down: false,
      left: false,
      right: false,
      analogMoveX: 0,
      analogMoveY: 0,
      sprintOrBrake: false,
      sprint: false,
      handbrake: false,
      jumpJustPressed: false,
      interactJustPressed: false,
      honkJustPressed: false,
    };

    const isPcActionHeld = (action: PcActionId): boolean => {
      const b = pcControlsRef.current.bindings[action];
      if (!b || b === 'none') return false;
      if (b.startsWith('Mouse')) {
        return Boolean(mouseButtonsHeldRef.current[Number(b.slice(5))]);
      }
      const keys = keysHeldRef.current;
      if (keys[b]) return true;
      if (b === 'KeyW' && keys['ArrowUp']) return true;
      if (b === 'KeyS' && keys['ArrowDown']) return true;
      if (b === 'KeyA' && keys['ArrowLeft']) return true;
      if (b === 'KeyD' && keys['ArrowRight']) return true;
      if (b === 'ShiftLeft' && keys['ShiftRight']) return true;
      return false;
    };

    const isPcActionEdge = (action: PcActionId): boolean => {
      const b = pcControlsRef.current.bindings[action];
      if (b.startsWith('Mouse')) {
        return Boolean(mouseButtonJustPressedRef.current[Number(b.slice(5))]);
      }
      return false;
    };

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (st.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          st.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          st.frameId = window.setTimeout(cb, 20);
        }
      };
      st.frameId = window.setTimeout(poll, 5);
    }

    st.proximityCheckAcc = 0.2;
    st.cachedNearbyVehicle = null;
    st.cachedNearbyPhase = '';
    st.cachedNearbyVehId = null;

    this.isSoftwareGl = isSoftwareGl;
    this.renderer = renderer;
    this.baseDpr = baseDpr;
    this.postProcess = postProcess;
    this.onContextLost = onContextLost;
    this.onContextRestored = onContextRestored;
    this.scene = scene;
    this.envCubemaps = envCubemaps;
    this.camera = camera;
    this.weatherRig = weatherRig;
    this.worldProps = worldProps;
    this.headlightMainBeam = headlightMainBeam;
    this.headlightMainTarget = headlightMainTarget;
    this.taillightLeft = taillightLeft;
    this.taillightLeftTarget = taillightLeftTarget;
    this.sirenLightRed = sirenLightRed;
    this.particles3d = particles3d;
    this.puddleField3d = puddleField3d;
    this.bulletDecals3d = bulletDecals3d;
    this.dynamicLightPool3d = dynamicLightPool3d;
    this.fireFx3d = fireFx3d;
    this.playerRig = playerRig;
    this.heroShadow = heroShadow;
    this._heroShadowDir = _heroShadowDir;
    this.ejectedNpcRig = ejectedNpcRig;
    this.ejectedPoliceRig = ejectedPoliceRig;
    this.vehicleRigPool = vehicleRigPool;
    this.pedRigPool = pedRigPool;
    this.vehicleRigs = vehicleRigs;
    this.pedRigs = pedRigs;
    this.canvasEl = canvasEl;
    this.input = input;
    this.onResize = onResize;
    this._camDesired = _camDesired;
    this._lookTarget = _lookTarget;
    this._targetWorld = _targetWorld;
    this._projVec = _projVec;
    this._camFwd = _camFwd;
    this._pedDir = _pedDir;
    this._muzzleWorld = _muzzleWorld;
    this._aimWorldTarget = _aimWorldTarget;
    this._aimRayDir = _aimRayDir;
    this._invAimMat = _invAimMat;
    this._localAimVec = _localAimVec;
    this._aimAnglesTorso = _aimAnglesTorso;
    this._aimAnglesArm = _aimAnglesArm;
    this._pxzScratch = _pxzScratch;
    this._nearbyRingScratch = _nearbyRingScratch;
    this._talkingPool = _talkingPool;
    this._talkingOutSlots = _talkingOutSlots;
    this.projectBubbleToScreen = projectBubbleToScreen;
    this._aimRayOrigin = _aimRayOrigin;
    this._hipCamBasis = _hipCamBasis;
    this.autoAimState = autoAimState;
    this._slopeScratch = _slopeScratch;
    this._meleeCombatState = _meleeCombatState;
    this.gpRadioHold = gpRadioHold;
    this._substepInput = _substepInput;
    this.syncEntitiesToScene = syncEntitiesToScene;
    this.computeLiveCrosshairTarget = computeLiveCrosshairTarget;
    this.applySolvedSeatedAimPose = applySolvedSeatedAimPose;
    this.applySolvedStandingAimPose = applySolvedStandingAimPose;
    this.isPcActionHeld = isPcActionHeld;
    this.isPcActionEdge = isPcActionEdge;
    this.afterDraw = afterDraw;
  }

  public start(): void {
    if (this.running || this.st.disposed) return;
    this.running = true;
    this.st.lastTime = performance.now();
    this.st.frameId = requestAnimationFrame(this.tick);
  }

  public stop(): void {
    this.running = false;
    cancelAnimationFrame(this.st.frameId);
    clearTimeout(this.st.frameId);
  }

  public setGraphicsSettings(settings: GraphicsSettings): void {
    this.cb.graphicsSettingsRef.current = settings;
    this.cb.budgetsRef.current = computeEffectiveBudgets(settings);
  }

  public resetSpeechState(): void {
    resetPlayerSpeechState(_playerSpeechState);
  }

  public dispose(): void {
    if (this.st.disposed) return;
    this.stop();
    const st = this.st;
    const {
      canvasEl, onContextLost, onContextRestored, input, onResize,
      vehicleRigs, playerRig, scene, vehicleRigPool, pedRigs, pedRigPool,
      ejectedNpcRig, ejectedPoliceRig,
      headlightMainBeam, headlightMainTarget,
      taillightLeft, taillightLeftTarget,
      sirenLightRed,
      particles3d, puddleField3d, bulletDecals3d, fireFx3d, dynamicLightPool3d,
      weatherRig, worldProps, envCubemaps, postProcess, renderer,
    } = this;
    const {
      worldPropsRef, weatherRigRef, particles3dRef, puddleField3dRef,
      bulletDecals3dRef, fireFx3dRef, dynamicLightPool3dRef,
    } = this.cb;
      st.disposed = true;
      cancelAnimationFrame(st.frameId);
      clearTimeout(st.frameId);
      canvasEl.removeEventListener('webglcontextlost', onContextLost);
      canvasEl.removeEventListener('webglcontextrestored', onContextRestored);
      input.detach();
      window.removeEventListener('resize', onResize);

      for (const rig of vehicleRigs.values()) {
        if (playerRig.root.parent === rig.driverSeatAnchor) {
          scene.add(playerRig.root);
        }
        disposeActiveVehicleRig(rig);
      }
      vehicleRigs.clear();
      vehicleRigPool.dispose();

      for (const rig of pedRigs.values()) {
        disposeActiveCharacterRig(rig);
      }
      pedRigs.clear();
      pedRigPool.dispose();

      scene.remove(
        playerRig.root,
        ejectedNpcRig.root,
        ejectedPoliceRig.root,
        headlightMainBeam,
        headlightMainTarget,
        taillightLeft,
        taillightLeftTarget,
        sirenLightRed
      );
      particles3d.dispose();
      puddleField3d.dispose();
      bulletDecals3d.dispose();
      fireFx3d.dispose();
      dynamicLightPool3d.dispose();
      this.heroShadow.dispose();
      weatherRig.dispose();
      worldProps.dispose();
      envCubemaps.dispose();
      postProcess.dispose();
      renderer.dispose();
      worldPropsRef.current = null;
      weatherRigRef.current = null;
      particles3dRef.current = null;
      puddleField3dRef.current = null;
      bulletDecals3dRef.current = null;
      fireFx3dRef.current = null;
      dynamicLightPool3dRef.current = null;
  }

  private readonly tick = (): void => {
    if (this.st.disposed || !this.running) return;
    if (!this.prepareFrame()) {
      this.st.frameId = requestAnimationFrame(this.tick);
      return;
    }
    const dt = this.frame.dt;
    this.readInput(dt);
    this.updateSimulation(dt);
    this.updateCamera(dt);
    this.syncScene(dt);
    this.updateAudio(dt);
    this.renderFrame();
    this.publishHud(dt);
    this.scheduleNextFrame();
  };

  private scheduleNextFrame(): void {
    if (this.st.disposed || !this.running) return;
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.st.frameId = requestAnimationFrame(this.tick);
    }
  }

  private prepareFrame(): boolean {
    const f = this.frame;
    const st = this.st;
    const { isSoftwareGl, renderer, weatherRig, worldProps, postProcess } = this;
    const { graphicsSettingsRef, budgetsRef, lastStreamRef } = this.cb;
      const now = f.now = performance.now();
      const gSettings = f.gSettings = graphicsSettingsRef.current;
      const budgets = f.budgets = budgetsRef.current;
      if (!isSoftwareGl && gSettings.fpsCap > 0) {
        const minIntervalMs = 1000 / gSettings.fpsCap;
        if (now - st.lastTime < minIntervalMs - 1.5) {
          return false;
        }
      }

      const rawDtMs = now - st.lastTime;
      const rawDt = f.rawDt = rawDtMs / 1000;
      st.lastTime = now;
      const dt = f.dt = Math.min(Math.max(rawDt, 0.001), 0.05);
      const timeSec = f.timeSec = now / 1000;
      if (rawDtMs > 0) {
        st.fpsEma = st.fpsEma * 0.9 + Math.min(240, 1000 / rawDtMs) * 0.1;
      }
      if (!isSoftwareGl) {
        // Honor explicit high LOD preference instead of aggressively downshifting detail
        const minLodFloor = gSettings.lodBias === 'high' ? 0.92 : 0.68;
        if (st.fpsEma < 42) {
          st.dynamicLodScale = Math.max(minLodFloor, st.dynamicLodScale - dt * 0.14);
        } else if (st.fpsEma > 54) {
          st.dynamicLodScale = Math.min(1.0, st.dynamicLodScale + dt * 0.12);
        }
        if (st.dynamicLodScale < minLodFloor) st.dynamicLodScale = minLodFloor;
      }

      // Apply changed graphics options live with zero WebGL context recreation
      const settingsKey = `${gSettings.resolutionScale}|${gSettings.antiAliasing}|${gSettings.upscaler}|${gSettings.sharpness}|${gSettings.ps1Pixelation}|${gSettings.viewDistanceM}|${gSettings.lodBias}|${gSettings.shadows}|${gSettings.npcDensity}|${gSettings.anisotropy}|${gSettings.particles}|${gSettings.dynamicLights}`;
      st.settingsChangedThisFrame = settingsKey !== st.lastAppliedSettingsKey;
      if (st.settingsChangedThisFrame) {
        st.lastAppliedSettingsKey = settingsKey;
        st.telemetrySyncAcc = 0.4;
        const shadowsActive = budgets.shadowMapSize > 0;
        if (renderer.shadowMap.enabled !== shadowsActive) {
          renderer.shadowMap.enabled = shadowsActive;
        }
        renderer.shadowMap.needsUpdate = shadowsActive;
        weatherRig.applyGraphicsSettings(budgets, isSoftwareGl);
        worldProps.setTextureAnisotropy(gSettings.anisotropy);
        postProcess.resetHistory();
        lastStreamRef.current.densityKey = '';
      }
    return true;
  }

  private readInput(dt: number): void {
    const f = this.frame;
    const st = this.st;
    const { now } = f;
    const { _camFwd, camera, gpRadioHold, isPcActionHeld, isPcActionEdge } = this;
    const {
      speechBubbleRefs,
      speechBoxRefs,
      speechTailRefs,
      speechSizerRefs,
      speechMsgWrapRefs,
      speechTextRefs,
      speechCaretRefs,
      speechRoleRefs,
      zTargetActiveRef,
      zTargetLockedPedIdRef,
      zTargetDofElRef,
      zTargetDofMaskKeyRef,
      zTargetDofActiveRef,
      zTargetDofHideTimerRef,
      playerBubbleElRef,
      playerBubbleBoxRef,
      playerBubbleTagRef,
      playerBubbleSizerRef,
      playerBubbleTextRef,
      playerBubbleCaretRef,
      playerBubbleTailRef,
      playerTypewriterCacheRef,
      playerLastUtteranceIdRef,
      npcTypewriterCachesRef,
      npcLastBubbleKeysRef,
      setMapModalOpen,
      setSettingsModalOpen,
      setPerfTelemetry,
      setCustomWaypointUi,
      mapModalOpenRef,
      settingsModalOpenRef,
      devMenuOpenRef,
      settingsCapturingRef,
      noclipRef,
      noclipSpeedRef,
      godModeRef,
      weatherRigRef,
      dynamicLightPool3dRef,
      fireFx3dRef,
      molotovProjectilesRef,
      molotovZonesRef,
      molotovArcScratchRef,
      molotovAimPreviewActiveRef,
      hijackSeqRef,
      vehicleApproachRef,
      exitSeqRef,
      policeArrestSeqRef,
      arrestQteElRef,
      arrestQteRingRef,
      arrestQteTimeRingRef,
      arrestQteKeyRef,
      arrestQteLabelRef,
      arrestQteTimeRef,
      arrestQteIconRefs,
      arrestQteLastIconRef,
      arrestQteBounceRef,
      lastKbmKindRef,
      graphicsSettingsRef,
      pcControlsRef,
      gamepadControlsRef,
      budgetsRef,
      isSoftwareGlRef,
      perfTelemetryRef,
      streamIdCounterRef,
      lastStreamRef,
      phaseRef,
      cameraPresetRef,
      chaseCamStateRef,
      userOrbitOffsetRef,
      cameraPitchRef,
      cameraZoomOffsetRef,
      orbitIdleTimeRef,
      lookBehindRef,
      headlightsManualRef,
      steerInputRef,
      throttleInputRef,
      draggingLookRef,
      mouseAimMovedRef,
      playerRef,
      vehiclesRef,
      pedestriansRef,
      trafficSignalPolesRef,
      customWaypointRef,
      placesRef,
      minimapLiveRef,
      weatherRef,
      audioRef,
      radioPlayerRef,
      worldPropsRef,
      maxAnisotropyRef,
      particles3dRef,
      puddleField3dRef,
      puddleWetnessRef,
      lastRainAmountRef,
      footSplashCooldownRef,
      puddleAudioCooldownRef,
      wheelSplashCooldownsRef,
      npcSplashCooldownsRef,
      bulletDecals3dRef,
      wheelLastPointerRef,
      radioWheelSyncedRef,
      topThrowableRef,
      setWeaponWheelUi,
      weaponWheelRef,
      setRadioWheelUi,
      radioWheelRef,
      mouseButtonsHeldRef,
      mouseButtonJustPressedRef,
      reloadRequestedRef,
      quickWeaponBadgeRef,
      weaponVisualStateRef,
      traumaRef,
      explosionCamRef,
      elapsedSecRef,
      stolenCountRef,
      endReasonRef,
      toastRef,
      vehicleBannerRef,
      zoneBannerRef,
      lastSectorRef,
      nextPoliceSpawnIdRef,
      keysHeldRef,
      justPressedRef,
      gamepadIndexRef,
      gamepadEdgeTrackerRef,
      gamepadMenuRepeaterRef,
      gamepadStatusRef,
      prevDriveSurfaceRef,
      driveDistTraveledRef,
      lastSurfaceRumbleMsRef,
      crashRumbleUntilMsRef,
      activeInputDeviceRef,
      lastRumbleDeviceRef,
      forceHudSyncRef,
      showToast,
      syncBodyState,
      resetWorld,
      startGame,
      togglePause,
      handleCycleCamera,
      handleOpenMap,
      triggerQuickWeaponCycle,
      switchTopThrowable,
      inputControllerRef,
      actionsRef,
    } = this.cb;
      f.phase = phaseRef.current;
      f.player = playerRef.current;
      f.vehicles = vehiclesRef.current;
      f.peds = pedestriansRef.current;
      f.weather = weatherRef.current;

      f.interactEdge = justPressedRef.current.interact;
      f.honkEdge = justPressedRef.current.honk;
      f.jumpEdge = justPressedRef.current.jump;
      f.dialogueGoodEdge = justPressedRef.current.dialogueGood;
      f.dialogueBadEdge = justPressedRef.current.dialogueBad;
      justPressedRef.current.interact = false;
      justPressedRef.current.honk = false;
      justPressedRef.current.jump = false;
      justPressedRef.current.dialogueGood = false;
      justPressedRef.current.dialogueBad = false;

      // Poll Xbox / PlayStation / Nintendo Switch Pro controllers via standard Gamepad API
      const gpCtrl = gamepadControlsRef.current;
      f.gpB = gpCtrl.bindings;
      const rawPads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
      const activePad = selectActiveGamepad(rawPads, gamepadIndexRef.current);
      if (activePad) {
        gamepadIndexRef.current = activePad.index;
      }
      f.gp = decodeGamepad(activePad, gpCtrl.deadzone);
      f.gpEdges = stepGamepadEdges(gamepadEdgeTrackerRef.current, f.gp);
      if (isGamepadLiveInput(f.gp)) {
        activeInputDeviceRef.current = 'gamepad';
      }
      if (
        lastRumbleDeviceRef.current === 'gamepad' &&
        activeInputDeviceRef.current === 'kbm' &&
        f.gp.connected
      ) {
        triggerGamepadRumble(f.gp.index, 30, 0, 0);
      }
      lastRumbleDeviceRef.current = activeInputDeviceRef.current;
      f.rumbleAllowed = shouldAllowGamepadRumble(
        activeInputDeviceRef.current,
        f.gp.connected,
        gpCtrl.vibration
      );
      gamepadStatusRef.current = {
        connected: f.gp.connected,
        profile: f.gp.profile,
        label: f.gp.connected ? f.gp.displayName : '',
      };
      if (
        f.gp.connected !== st.lastCommittedHud.gamepadConnected ||
        f.gp.profile !== st.lastCommittedHud.gamepadProfile
      ) {
        st.hudSyncAcc = 0.2;
      }

      f.inMenuContext =
        settingsModalOpenRef.current ||
        mapModalOpenRef.current ||
        devMenuOpenRef.current ||
        f.phase === 'title' ||
        f.phase === 'paused' ||
        f.phase === 'gameover';

      f.gpUsingLook =
        !f.inMenuContext &&
        !weaponWheelRef.current.open &&
        !radioWheelRef.current.open &&
        f.gp.connected &&
        (Math.abs(f.gp.lookX) > 0.02 || Math.abs(f.gp.lookY) > 0.02);
      if (f.gpUsingLook) {
        const gpYSign = gpCtrl.invertY ? -1 : 1;
        userOrbitOffsetRef.current = normalizeAngle(
          userOrbitOffsetRef.current + f.gp.lookX * 2.65 * gpCtrl.lookSensitivity * dt
        );
        cameraPitchRef.current = THREE.MathUtils.clamp(
          cameraPitchRef.current + f.gp.lookY * 1.55 * gpCtrl.lookSensitivity * gpYSign * dt,
          -0.65,
          0.85
        );
        orbitIdleTimeRef.current = 0;
      } else if (!draggingLookRef.current.active) {
        orbitIdleTimeRef.current = Math.min(10, orbitIdleTimeRef.current + dt);
      }

      f.inVehicleNow = Boolean(f.player.vehicleId);

      // Inside vehicle: Weapon Wheel is strictly disabled (no LB conflict with drive-by aiming).
      // On foot: holding weaponWheel (default LB/L1) opens the Weapon Wheel; RB/R1 switches Molotov <-> Grenade.
      if (f.phase === 'playing' && !f.inMenuContext && !f.inVehicleNow && f.gp.connected) {
        const wheelHeld = isGamepadInputHeld(f.gp, f.gpB.weaponWheel);
        if (wheelHeld && !st.prevGpWheelHeld && !weaponWheelRef.current.open) {
          const curW = f.player.equippedWeapon ?? 'unarmed';
          if (isThrowableWeapon(curW)) {
            topThrowableRef.current = curW;
          }
          const topActive = topThrowableRef.current;
          const isTop = isThrowableWeapon(curW);
          const initDx = isTop ? 0 : curW === 'pistol' ? 46 : -46;
          const initDy = isTop ? -52 : 24;
          weaponWheelRef.current = {
            open: true,
            selected: curW,
            topSlotWeapon: topActive,
            dx: initDx,
            dy: initDy,
            lastSyncMs: now,
          };
          setWeaponWheelUi({
            open: true,
            selected: curW,
            topSlotWeapon: topActive,
            dx: initDx,
            dy: initDy,
            ammo: f.player.pistolAmmo ?? PISTOL_MAG_SIZE,
            magSize: f.player.pistolMagSize ?? PISTOL_MAG_SIZE,
            molotovAmmo: f.player.molotovAmmo ?? MOLOTOV_INITIAL_AMMO,
            molotovMaxAmmo: f.player.molotovMaxAmmo ?? MOLOTOV_MAX_AMMO,
            grenadeAmmo: f.player.grenadeAmmo ?? GRENADE_INITIAL_AMMO,
            grenadeMaxAmmo: f.player.grenadeMaxAmmo ?? GRENADE_MAX_AMMO,
          });
        } else if (weaponWheelRef.current.open && wheelHeld) {
          const wState = weaponWheelRef.current;
          if (Math.abs(f.gp.lookX) > 0.14 || Math.abs(f.gp.lookY) > 0.14) {
            wState.dx = f.gp.lookX * 90;
            wState.dy = f.gp.lookY * 90;
            wState.selected = selectWeaponFromWheelVector(
              f.gp.lookX,
              f.gp.lookY,
              wState.selected,
              0.22,
              topThrowableRef.current
            );
          }
          if (f.gpEdges.rb) {
            switchTopThrowable();
          } else if (now - wState.lastSyncMs >= 30) {
            wState.lastSyncMs = now;
            setWeaponWheelUi({
              open: true,
              selected: wState.selected,
              topSlotWeapon: topThrowableRef.current,
              dx: wState.dx,
              dy: wState.dy,
              ammo: f.player.pistolAmmo ?? PISTOL_MAG_SIZE,
              magSize: f.player.pistolMagSize ?? PISTOL_MAG_SIZE,
              molotovAmmo: f.player.molotovAmmo ?? MOLOTOV_INITIAL_AMMO,
              molotovMaxAmmo: f.player.molotovMaxAmmo ?? MOLOTOV_MAX_AMMO,
              grenadeAmmo: f.player.grenadeAmmo ?? GRENADE_INITIAL_AMMO,
              grenadeMaxAmmo: f.player.grenadeMaxAmmo ?? GRENADE_MAX_AMMO,
            });
          }
        } else if (
          weaponWheelRef.current.open &&
          !wheelHeld &&
          !isPcActionHeld('weaponWheel')
        ) {
          const chosen = weaponWheelRef.current.selected;
          if (isThrowableWeapon(chosen)) {
            topThrowableRef.current = chosen;
          }
          weaponWheelRef.current.open = false;
          if ((f.player.equippedWeapon ?? 'unarmed') !== chosen) {
            f.player.equippedWeapon = chosen;
            audioRef.current.playWeaponSwitch();
          }
          setWeaponWheelUi((prev) => ({ ...prev, open: false, selected: chosen }));
        } else if (
          !weaponWheelRef.current.open &&
          f.gpEdges.rb &&
          isThrowableWeapon(f.player.equippedWeapon ?? 'unarmed')
        ) {
          switchTopThrowable();
        }
        st.prevGpWheelHeld = wheelHeld;
      } else {
        if (f.inVehicleNow && weaponWheelRef.current.open) {
          weaponWheelRef.current.open = false;
          setWeaponWheelUi((prev) => ({ ...prev, open: false }));
        }
        st.prevGpWheelHeld = false;
      }

      if (f.gp.connected) {
        const navEv = f.inMenuContext
          ? stepGamepadMenuNav(gamepadMenuRepeaterRef.current, f.gp, f.gpEdges, now, {
              allowStickNav: !mapModalOpenRef.current && f.phase !== 'playing',
            })
          : null;

        if (settingsModalOpenRef.current && navEv && !settingsCapturingRef.current) {
          if (!dispatchGamepadMenuEvent('graphics', navEv)) {
            if (navEv.back || navEv.start) {
              setSettingsModalOpen(false);
            } else if (navEv.lb) {
              window.dispatchEvent(new CustomEvent('caldas:options-tab-step', { detail: { delta: -1 } }));
            } else if (navEv.rb) {
              window.dispatchEvent(new CustomEvent('caldas:options-tab-step', { detail: { delta: 1 } }));
            }
          }
        } else if (mapModalOpenRef.current && navEv) {
          if (navEv.back || navEv.start) {
            setMapModalOpen(false);
          } else {
            const zoomDelta = f.gp.throttle - f.gp.brake - f.gp.lookY * 0.9;
            const hasActivity =
              Boolean(navEv.dir || navEv.confirm || navEv.altX || navEv.altY || navEv.lb || navEv.rb) ||
              Math.abs(f.gp.moveX) > 0.02 ||
              Math.abs(f.gp.moveY) > 0.02 ||
              Math.abs(zoomDelta) > 0.02;
            if (hasActivity) {
              window.dispatchEvent(
                new CustomEvent('caldas:gp-map-control', {
                  detail: {
                    ev: navEv,
                    panX: f.gp.moveX,
                    panY: f.gp.moveY,
                    zoomDelta,
                    dt,
                  },
                })
              );
            }
          }
        } else if (f.phase === 'title' && navEv) {
          if (navEv.dir || navEv.confirm || navEv.start) {
            if (!dispatchGamepadMenuEvent('title', navEv) && navEv.start) {
              actionsRef.current.startGame(true);
            }
          }
        } else if (f.phase === 'paused' && navEv) {
          if (!dispatchGamepadMenuEvent('status', navEv) && (navEv.start || navEv.back)) {
            actionsRef.current.togglePause();
          }
        } else if (f.phase === 'gameover' && navEv) {
          if (navEv.dir || navEv.confirm || navEv.start) {
            if (!dispatchGamepadMenuEvent('status', navEv) && navEv.start) {
              actionsRef.current.resetWorld('playing');
            }
          }
        } else if (f.phase === 'playing') {
          if (
            policeArrestSeqRef.current?.qteActive &&
            (f.gpEdges.sprintOrAlt || f.gpEdges.boardVehicle)
          ) {
            if (registerArrestQtePress(policeArrestSeqRef.current)) {
              arrestQteBounceRef.current = 1.0;
            }
          } else if (isGamepadInputEdge(f.gpEdges, f.gpB.pause)) {
            actionsRef.current.togglePause();
          } else if (isGamepadInputEdge(f.gpEdges, f.gpB.camera)) {
            actionsRef.current.handleCycleCamera();
          } else if (
            f.inVehicleNow &&
            isGamepadInputEdge(f.gpEdges, f.gpB.vehicleWeaponSwitch)
          ) {
            triggerQuickWeaponCycle();
            st.hudSyncAcc = 0.2;
          } else if (!f.inVehicleNow && isGamepadInputEdge(f.gpEdges, f.gpB.map)) {
            actionsRef.current.handleOpenMap();
          } else if (
            f.gpB.headlights !== 'none' &&
            f.gpB.headlights !== 'dpadLeft' &&
            isGamepadInputEdge(f.gpEdges, f.gpB.headlights)
          ) {
            headlightsManualRef.current = !headlightsManualRef.current;
            showToast(headlightsManualRef.current ? 'Luces: Encendidas' : 'Luces: Apagadas', 1.5);
          }
          if (f.gp.buttons.dpadUp) {
            cameraZoomOffsetRef.current = THREE.MathUtils.clamp(cameraZoomOffsetRef.current - 2.2 * dt, -1.8, 4.2);
          }
          if (f.gp.buttons.dpadDown) {
            cameraZoomOffsetRef.current = THREE.MathUtils.clamp(cameraZoomOffsetRef.current + 2.2 * dt, -1.8, 4.2);
          }
        }
      }

      // D-Pad Left / PC Radio key (default Q) inside a vehicle:
      // - Quick single tap (< 0.25s): cycle sequentially to the next station (or Radio apagada)
      // - Double quick tap: turn radio off, or if already off, turn on to last active station (fallback emisora1)
      // - Hold 0.25s: open slow-motion Radio Wheel (select station or Apagar radio with Right Stick / Mouse)
      if (f.phase === 'playing' && !f.inMenuContext && f.inVehicleNow) {
        const gpRadioHeld = Boolean(f.gp.connected && f.gp.buttons.dpadLeft);
        const pcRadioHeld = isPcActionHeld('radio');
        const radioHeld = gpRadioHeld || pcRadioHeld;
        const holdRes = stepRadioHold(gpRadioHold, radioHeld, dt, RADIO_HOLD_THRESHOLD_SEC);
        radioPlayerRef.current.setHoldProgress(holdRes.progress01);

        if (holdRes.triggerSwitch && !radioWheelRef.current.open) {
          st.gpRadioDoubleTapOriginId = null;
          wheelLastPointerRef.current.active = false;
          if (weaponWheelRef.current.open) {
            weaponWheelRef.current.open = false;
            setWeaponWheelUi((prev) => ({ ...prev, open: false }));
          }
          const activeId = radioPlayerRef.current.getCurrentStationId();
          const slots = radioPlayerRef.current.getWheelSlots();
          const curIdx = Math.max(
            0,
            slots.findIndex((s) => s.id === activeId)
          );
          const initAngle = getStationWheelAngleRad(curIdx, Math.max(1, slots.length));
          const initDx = Math.cos(initAngle) * 44;
          const initDy = Math.sin(initAngle) * 44;
          radioWheelRef.current = {
            open: true,
            selectedStationId: activeId,
            activeStationId: activeId,
            dx: initDx,
            dy: initDy,
            openedAtMs: now,
            stickMoved: false,
            lastSyncMs: now,
          };
          draggingLookRef.current.active = false;
          radioWheelSyncedRef.current = {
            selectedStationId: activeId,
            dxQ: Math.round(initDx * 2),
            dyQ: Math.round(initDy * 2),
            sig: slots.map((s) => `${s.id}:${s.trackTitle ?? ''}`).join('|'),
          };
          setRadioWheelUi({
            open: true,
            selectedStationId: activeId,
            activeStationId: activeId,
            dx: initDx,
            dy: initDy,
            stations: slots,
          });
        } else if (radioWheelRef.current.open && radioHeld) {
          const rState = radioWheelRef.current;
          const prevSelected = rState.selectedStationId;
          const slots = radioPlayerRef.current.getWheelSlots();
          if (f.gp.connected && Math.hypot(f.gp.lookX, f.gp.lookY) > 0.16) {
            const clampedGp = clampWheelVectorRadial(f.gp.lookX * 80, f.gp.lookY * 80, 80);
            rState.dx = clampedGp.dx;
            rState.dy = clampedGp.dy;
            rState.stickMoved = true;
            rState.selectedStationId = selectStationFromWheelVector(
              f.gp.lookX,
              f.gp.lookY,
              slots,
              rState.selectedStationId,
              0.2
            );
          }
          const dxQ = Math.round(rState.dx * 2);
          const dyQ = Math.round(rState.dy * 2);
          const sig = slots.map((s) => `${s.id}:${s.trackTitle ?? ''}`).join('|');
          const synced = radioWheelSyncedRef.current;
          const changed =
            rState.selectedStationId !== prevSelected ||
            synced.selectedStationId !== rState.selectedStationId ||
            synced.dxQ !== dxQ ||
            synced.dyQ !== dyQ ||
            synced.sig !== sig;
          if (changed && (rState.selectedStationId !== prevSelected || now - rState.lastSyncMs >= 24)) {
            rState.lastSyncMs = now;
            radioWheelSyncedRef.current = {
              selectedStationId: rState.selectedStationId,
              dxQ,
              dyQ,
              sig,
            };
            setRadioWheelUi({
              open: true,
              selectedStationId: rState.selectedStationId,
              activeStationId: rState.activeStationId,
              dx: rState.dx,
              dy: rState.dy,
              stations: slots,
            });
          }
        } else if (radioWheelRef.current.open && !radioHeld) {
          const rState = radioWheelRef.current;
          const chosenId = rState.selectedStationId;
          const prevActiveId = rState.activeStationId;
          rState.open = false;
          wheelLastPointerRef.current.active = false;
          if (chosenId !== prevActiveId) {
            audioRef.current.unlock();
            radioPlayerRef.current.switchToStation(chosenId);
            radioPlayerRef.current.unlockFromGesture();
            audioRef.current.playUiClick();
            if (f.rumbleAllowed) {
              triggerGamepadRumble(f.gp.index, 65, 0.25, 0.12);
            }
            st.hudSyncAcc = 0.2;
          }
          setRadioWheelUi((prev) => ({
            ...prev,
            open: false,
            selectedStationId: chosenId,
          }));
        } else if (holdRes.doubleTap && !radioWheelRef.current.open) {
          audioRef.current.unlock();
          const resultStation = radioPlayerRef.current.handleRadioDoubleTap(st.gpRadioDoubleTapOriginId);
          st.gpRadioDoubleTapOriginId = null;
          radioPlayerRef.current.unlockFromGesture();
          audioRef.current.playUiClick();
          if (f.rumbleAllowed) {
            triggerGamepadRumble(f.gp.index, 65, 0.25, 0.14);
          }
          showToast(
            !resultStation || resultStation.id === RADIO_OFF_STATION_ID
              ? 'Radio apagada'
              : `Radio: ${resultStation.name}`,
            1.4
          );
          st.hudSyncAcc = 0.2;
        } else if (holdRes.shortTap && !radioWheelRef.current.open) {
          audioRef.current.unlock();
          st.gpRadioDoubleTapOriginId = radioPlayerRef.current.getCurrentStationId();
          const nextStation = radioPlayerRef.current.switchToNextStation();
          radioPlayerRef.current.unlockFromGesture();
          audioRef.current.playUiClick();
          if (f.rumbleAllowed) {
            triggerGamepadRumble(f.gp.index, 50, 0.2, 0.09);
          }
          showToast(
            nextStation?.id === RADIO_OFF_STATION_ID
              ? 'Radio apagada'
              : `Radio: ${nextStation?.name ?? 'emisora1'}`,
            1.4
          );
          st.hudSyncAcc = 0.2;
        }
        if (!radioHeld && gpRadioHold.tapCooldownSec <= 0) {
          st.gpRadioDoubleTapOriginId = null;
        }
      } else {
        gpRadioHold.holding = false;
        gpRadioHold.holdSec = 0;
        gpRadioHold.triggeredThisHold = false;
        gpRadioHold.tapCooldownSec = 0;
        gpRadioHold.doubleTapArmed = false;
        st.gpRadioDoubleTapOriginId = null;
        radioPlayerRef.current.setHoldProgress(0);
        if (radioWheelRef.current.open && (f.phase !== 'playing' || f.inMenuContext || !f.inVehicleNow)) {
          radioWheelRef.current.open = false;
          setRadioWheelUi((prev) => ({ ...prev, open: false }));
        }
      }
  }

  private updateSimulation(dt: number): void {
    const f = this.frame;
    const st = this.st;
    const {
      phase, player, vehicles, peds, weather,
      interactEdge, honkEdge, jumpEdge, dialogueGoodEdge, dialogueBadEdge,
      gpB, gp, gpEdges, rumbleAllowed, inMenuContext, gpUsingLook, inVehicleNow,
      rawDt, now, timeSec, gSettings, budgets,
    } = f;
    const {
      isSoftwareGl, scene, camera, _aimWorldTarget, _aimRayDir, _aimRayOrigin, _hipCamBasis,
      _muzzleWorld, _camFwd, _lookTarget, _pedDir, _substepInput, autoAimState, gpRadioHold,
      _meleeCombatState, _slopeScratch, playerRig, vehicleRigs,
      particles3d, puddleField3d, bulletDecals3d, dynamicLightPool3d, fireFx3d, weatherRig,
      computeLiveCrosshairTarget, applySolvedSeatedAimPose, applySolvedStandingAimPose,
      isPcActionHeld, isPcActionEdge,
    } = this;
    const {
      speechBubbleRefs,
      speechBoxRefs,
      speechTailRefs,
      speechSizerRefs,
      speechMsgWrapRefs,
      speechTextRefs,
      speechCaretRefs,
      speechRoleRefs,
      zTargetActiveRef,
      zTargetLockedPedIdRef,
      zTargetDofElRef,
      zTargetDofMaskKeyRef,
      zTargetDofActiveRef,
      zTargetDofHideTimerRef,
      playerBubbleElRef,
      playerBubbleBoxRef,
      playerBubbleTagRef,
      playerBubbleSizerRef,
      playerBubbleTextRef,
      playerBubbleCaretRef,
      playerBubbleTailRef,
      playerTypewriterCacheRef,
      playerLastUtteranceIdRef,
      npcTypewriterCachesRef,
      npcLastBubbleKeysRef,
      setMapModalOpen,
      setSettingsModalOpen,
      setPerfTelemetry,
      setCustomWaypointUi,
      mapModalOpenRef,
      settingsModalOpenRef,
      devMenuOpenRef,
      settingsCapturingRef,
      noclipRef,
      noclipSpeedRef,
      godModeRef,
      weatherRigRef,
      dynamicLightPool3dRef,
      fireFx3dRef,
      molotovProjectilesRef,
      molotovZonesRef,
      molotovArcScratchRef,
      molotovAimPreviewActiveRef,
      hijackSeqRef,
      vehicleApproachRef,
      exitSeqRef,
      policeArrestSeqRef,
      arrestQteElRef,
      arrestQteRingRef,
      arrestQteTimeRingRef,
      arrestQteKeyRef,
      arrestQteLabelRef,
      arrestQteTimeRef,
      arrestQteIconRefs,
      arrestQteLastIconRef,
      arrestQteBounceRef,
      lastKbmKindRef,
      graphicsSettingsRef,
      pcControlsRef,
      gamepadControlsRef,
      budgetsRef,
      isSoftwareGlRef,
      perfTelemetryRef,
      streamIdCounterRef,
      lastStreamRef,
      phaseRef,
      cameraPresetRef,
      chaseCamStateRef,
      userOrbitOffsetRef,
      cameraPitchRef,
      cameraZoomOffsetRef,
      orbitIdleTimeRef,
      lookBehindRef,
      headlightsManualRef,
      steerInputRef,
      throttleInputRef,
      draggingLookRef,
      mouseAimMovedRef,
      playerRef,
      vehiclesRef,
      pedestriansRef,
      trafficSignalPolesRef,
      customWaypointRef,
      placesRef,
      minimapLiveRef,
      weatherRef,
      audioRef,
      radioPlayerRef,
      worldPropsRef,
      maxAnisotropyRef,
      particles3dRef,
      puddleField3dRef,
      puddleWetnessRef,
      lastRainAmountRef,
      footSplashCooldownRef,
      puddleAudioCooldownRef,
      wheelSplashCooldownsRef,
      npcSplashCooldownsRef,
      bulletDecals3dRef,
      wheelLastPointerRef,
      radioWheelSyncedRef,
      topThrowableRef,
      setWeaponWheelUi,
      weaponWheelRef,
      setRadioWheelUi,
      radioWheelRef,
      mouseButtonsHeldRef,
      mouseButtonJustPressedRef,
      reloadRequestedRef,
      quickWeaponBadgeRef,
      weaponVisualStateRef,
      traumaRef,
      explosionCamRef,
      elapsedSecRef,
      stolenCountRef,
      endReasonRef,
      toastRef,
      vehicleBannerRef,
      zoneBannerRef,
      lastSectorRef,
      nextPoliceSpawnIdRef,
      keysHeldRef,
      justPressedRef,
      gamepadIndexRef,
      gamepadEdgeTrackerRef,
      gamepadMenuRepeaterRef,
      gamepadStatusRef,
      prevDriveSurfaceRef,
      driveDistTraveledRef,
      lastSurfaceRumbleMsRef,
      crashRumbleUntilMsRef,
      activeInputDeviceRef,
      lastRumbleDeviceRef,
      forceHudSyncRef,
      showToast,
      syncBodyState,
      resetWorld,
      startGame,
      togglePause,
      handleCycleCamera,
      handleOpenMap,
      triggerQuickWeaponCycle,
      switchTopThrowable,
      inputControllerRef,
      actionsRef,
    } = this.cb;
      f.audioShouldPlay = false;
      if (toastRef.current) {
        toastRef.current.timer -= dt;
        if (toastRef.current.timer <= 0) toastRef.current = null;
      }
      if (vehicleBannerRef.current) {
        vehicleBannerRef.current.timer -= dt;
        if (vehicleBannerRef.current.timer <= 0) vehicleBannerRef.current = null;
      }
      if (zoneBannerRef.current) {
        zoneBannerRef.current.timer -= dt;
        if (zoneBannerRef.current.timer <= 0) zoneBannerRef.current = null;
      }
      if (quickWeaponBadgeRef.current) {
        quickWeaponBadgeRef.current.timer -= dt;
        if (quickWeaponBadgeRef.current.timer <= 0) quickWeaponBadgeRef.current = null;
      }
      if (traumaRef.current > 0) {
        traumaRef.current = Math.max(0, traumaRef.current - dt * 2.2);
      }
      stepExplosionCameraFeedback(explosionCamRef.current, dt);

      f.wMods = getWeatherModifiers(weather);
      f.frameSimDt = 0;

      if (phase === 'title') {
        f.frameSimDt = dt * 0.85;
        st.simTimeSec += f.frameSimDt;
        radioPlayerRef.current.setPlaybackActive(false);
        stepTrafficAI(vehicles, player, 1.0, f.frameSimDt, st.simTimeSec);
        stepPedestrians(peds, player, vehicles, f.frameSimDt, st.simTimeSec);
      } else if (phase === 'playing') {
        const modalPaused = mapModalOpenRef.current || settingsModalOpenRef.current || devMenuOpenRef.current;
        if (!modalPaused) {
          radioPlayerRef.current.stepGlobalBroadcast(Math.min(Math.max(rawDt, 0), 5.0));
          const arrestKeepsCarRadio =
            policeArrestSeqRef.current?.mode === 'vehicle_pullout' && !player.bustedDone;
          radioPlayerRef.current.setPlaybackActive(inVehicleNow || arrestKeepsCarRadio);
        } else {
          radioPlayerRef.current.setPlaybackActive(false);
        }
        const slowMoScale = computeGameplayTimeScale({
          radioWheelOpen: radioWheelRef.current.open,
          weaponWheelOpen: weaponWheelRef.current.open,
        });
        if (!modalPaused) {
          elapsedSecRef.current += dt * slowMoScale;
        }

        const simDt = modalPaused ? 0 : dt * slowMoScale;
        f.frameSimDt = simDt;
        st.simTimeSec += f.frameSimDt;

        if (simDt > 0) {
          const menuSuppressesGameplay = false;
          const isUnarmedAimHeldNow =
            !inVehicleNow &&
            !player.swimming &&
            (player.equippedWeapon ?? 'unarmed') === 'unarmed' &&
            (isPcActionHeld('aim') || (gp.connected && isGamepadInputHeld(gp, gpB.onFootAim)));
          const suppressGpSprintForZTarget = isUnarmedAimHeldNow && gpB.sprint === 'x';
          const suppressGpJumpForZTarget = isUnarmedAimHeldNow;
          const meleeGuardHeldNow =
            isUnarmedAimHeldNow &&
            !menuSuppressesGameplay &&
            !weaponWheelRef.current.open &&
            (isPcActionHeld('jumpOrHandbrake') ||
              (gp.connected && isGamepadInputHeld(gp, gpB.jumpOrHandbrake)));
          if ((player.meleeCounterTimer ?? 0) > 0 && _meleeCombatState.counterWindowTimer <= 0) {
            _meleeCombatState.counterWindowTimer = player.meleeCounterTimer ?? 0;
            player.meleeCounterTimer = 0;
          }
          const lockedTargetIdForCombat =
            st.zTargetLockedNow && zTargetLockedPedIdRef.current
              ? zTargetLockedPedIdRef.current
              : autoAimState.active
              ? autoAimState.targetId
              : null;
          const targetPedForCombat = lockedTargetIdForCombat
            ? peds.find((p) => p.id === lockedTargetIdForCombat) ?? null
            : null;
          const targetIsHostileMeleeNow = Boolean(
            targetPedForCombat &&
              targetPedForCombat.state === 'combat' &&
              (targetPedForCombat.equippedWeapon ?? 'unarmed') === 'unarmed'
          );
          stepMeleeCombatState(
            _meleeCombatState,
            simDt,
            meleeGuardHeldNow,
            targetIsHostileMeleeNow,
            isUnarmedAimHeldNow
          );
          player.isGuarding = _meleeCombatState.isGuarding;

          const pcMoveUp = isPcActionHeld('moveForward');
          const pcMoveDown = isPcActionHeld('moveBackward');
          const pcMoveLeft = isPcActionHeld('moveLeft');
          const pcMoveRight = isPcActionHeld('moveRight');
          const hasMoveInputNow =
            Math.hypot(menuSuppressesGameplay ? 0 : gp.moveX, menuSuppressesGameplay ? 0 : gp.moveY) > 0.12 ||
            pcMoveUp ||
            pcMoveDown ||
            pcMoveLeft ||
            pcMoveRight;

          const paceBtnHeld = Boolean(
            isPcActionHeld('sprint') ||
              (!menuSuppressesGameplay &&
                gp.connected &&
                !suppressGpSprintForZTarget &&
                isGamepadInputHeld(gp, gpB.sprint))
          );

          const digitalFwdNow = (pcMoveUp ? 1 : 0) - (pcMoveDown ? 1 : 0);
          const digitalStrafeNow = (pcMoveRight ? 1 : 0) - (pcMoveLeft ? 1 : 0);
          st.onFootMoveFwdNow =
            digitalFwdNow !== 0 ? digitalFwdNow : menuSuppressesGameplay ? 0 : -gp.moveY;
          const aimHeldOnFoot =
            !inVehicleNow &&
            !menuSuppressesGameplay &&
            !weaponWheelRef.current.open &&
            (isPcActionHeld('aim') || (gp.connected && isGamepadInputHeld(gp, gpB.onFootAim)));
          let aimMovingBackwardNow = false;
          if (aimHeldOnFoot && !player.swimming && hasMoveInputNow) {
            const moveStrafeInNow =
              digitalStrafeNow !== 0 ? digitalStrafeNow : menuSuppressesGameplay ? 0 : gp.moveX;
            const aimCamYawNow = normalizeAngle(
              chaseCamStateRef.current.yaw + userOrbitOffsetRef.current
            );
            const cfx = Math.cos(aimCamYawNow);
            const cfz = Math.sin(aimCamYawNow);
            const mx = cfx * st.onFootMoveFwdNow - cfz * moveStrafeInNow;
            const mz = cfz * st.onFootMoveFwdNow + cfx * moveStrafeInNow;
            const mLen = Math.hypot(mx, mz) || 1;
            const localFwdNow =
              (mx / mLen) * Math.cos(player.heading) + (mz / mLen) * Math.sin(player.heading);
            aimMovingBackwardNow = localFwdNow < -0.12;
          }

          const l3SprintHeld = Boolean(
            !menuSuppressesGameplay && gp.connected && gp.buttons.l3
          );
          stepPaceHoldTransition(_playerPaceTransition, {
            dt: simDt,
            paceBtnHeld,
            l3SprintHeld,
            hasMoveInput: hasMoveInputNow,
            inVehicle: inVehicleNow,
            suppressed: menuSuppressesGameplay,
            currentSpeed: player.speed,
            allowAccelerate: !aimMovingBackwardNow,
          });

          const sprintHeld = _playerPaceTransition.sprintEngaged;
          const fastWalkNow = _playerPaceTransition.fastWalkActive;
          const handbrakeHeld = Boolean(
            (!suppressGpJumpForZTarget && isPcActionHeld('jumpOrHandbrake')) ||
              (!menuSuppressesGameplay &&
                (inVehicleNow
                  ? isGamepadInputHeld(gp, gpB.vehicleHandbrake)
                  : !suppressGpJumpForZTarget && isGamepadInputHeld(gp, gpB.jumpOrHandbrake)))
          );
          const input: InputSnapshot = {
            up: pcMoveUp,
            down: pcMoveDown,
            left: pcMoveLeft,
            right: pcMoveRight,
            analogMoveX: menuSuppressesGameplay ? 0 : gp.moveX,
            analogMoveY: menuSuppressesGameplay ? 0 : gp.moveY,
            sprintOrBrake: sprintHeld || handbrakeHeld,
            sprint: sprintHeld,
            sprintRamp01: _playerPaceTransition.paceRamp01,
            fastWalk: fastWalkNow,
            handbrake: handbrakeHeld,
            aiming: aimHeldOnFoot,
            jumpJustPressed:
              (!suppressGpJumpForZTarget && jumpEdge) ||
              (!menuSuppressesGameplay &&
                !inVehicleNow &&
                !suppressGpJumpForZTarget &&
                isGamepadInputEdge(gpEdges, gpB.jumpOrHandbrake)),
            interactJustPressed:
              interactEdge ||
              (!menuSuppressesGameplay &&
                !zTargetActiveRef.current &&
                isGamepadInputEdge(gpEdges, gpB.boardVehicle)),
            honkJustPressed:
              honkEdge || (!menuSuppressesGameplay && isGamepadInputEdge(gpEdges, gpB.horn)),
          };

          const weatherRes = stepWeather(weather, simDt);
          if (weatherRes.thunderTriggered) {
            audioRef.current.playThunder();
          }

          if (
            input.interactJustPressed &&
            !hijackSeqRef.current &&
            !exitSeqRef.current &&
            !policeArrestSeqRef.current
          ) {
            if (player.vehicleId) {
              vehicleApproachRef.current = null;
              const curVeh = findVehicleById(vehicles, player.vehicleId);
              const exitRes = startVehicleExit(player, curVeh, {
                pushOutFn: pushPointOutOfWorld,
              });
              vehicleBannerRef.current = null;
              steerInputRef.current = 0;
              throttleInputRef.current = 0;
              if (exitRes.mode === 'animated' && exitRes.sequence) {
                exitSeqRef.current = exitRes.sequence;
              } else if (exitRes.mode === 'ragdoll_bail') {
                if (curVeh && curVeh.kind !== 'moto') {
                  audioRef.current.playDoorOpen(false);
                }
                traumaRef.current = Math.min(0.6, traumaRef.current + 0.18);
                if (rumbleAllowed) {
                  triggerGamepadRumble(gp.index, 140, 0.35, 0.6);
                }
              } else {
                audioRef.current.playDoorClose();
              }
            } else if (canPlayerBoardVehicle(player)) {
              const targetVeh = findNearestStealableVehicle(player.lat, player.lng, vehicles, 11.5);
              if (targetVeh) {
                if (vehicleApproachRef.current?.vehicleId !== targetVeh.id) {
                  const approach = startVehicleApproach(player, targetVeh, vehicles);
                  if (approach) {
                    vehicleApproachRef.current = approach;
                    steerInputRef.current = 0;
                  } else {
                    showToast('Vehículo inutilizado', 1.6);
                  }
                }
              }
            }
          }

          if (vehicleApproachRef.current) {
            if (hijackSeqRef.current || exitSeqRef.current || policeArrestSeqRef.current) {
              vehicleApproachRef.current = null;
            } else {
              const targetVeh = findVehicleById(vehicles, vehicleApproachRef.current.vehicleId);
              const approachRes = stepVehicleApproach(
                vehicleApproachRef.current,
                player,
                targetVeh,
                vehicles,
                input,
                simDt,
                CALDAS_URBAN_BOUNDS
              );
              if (approachRes.status === 'arrived' && targetVeh) {
                vehicleApproachRef.current = null;
                const seq = startHijackSequence(player, targetVeh, Math.random, {
                  skipApproach: true,
                });
                if (seq) {
                  hijackSeqRef.current = seq;
                  steerInputRef.current = 0;
                } else {
                  showToast('Vehículo inutilizado', 1.6);
                }
              } else if (approachRes.status === 'cancelled' || approachRes.status === 'aborted') {
                vehicleApproachRef.current = null;
              }
            }
          }

          const earlyThrottleHeld =
            Boolean(input.up || input.down) ||
            gp.throttle > 0.08 ||
            gp.brake > 0.08 ||
            Boolean(keysHeldRef.current['KeyW'] || keysHeldRef.current['KeyS']);

          if (hijackSeqRef.current) {
            const seq = hijackSeqRef.current;
            const targetVeh = findVehicleById(vehicles, seq.vehicleId);
            const seqRes = stepHijackSequence(
              seq,
              player,
              targetVeh,
              peds,
              simDt,
              {
                onDoorForce: () => {
                  audioRef.current.playDoorForce();
                  if (rumbleAllowed) triggerGamepadRumble(gp.index, 95, 0.35, 0.15);
                },
                onDoorOpen: (_v, forced) => {
                  audioRef.current.playDoorOpen(forced);
                },
                onDoorClose: () => {
                  audioRef.current.playDoorClose();
                },
                onOwnerEjected: () => {
                  audioRef.current.playNpcHonk(4);
                },
                onComplete: (v, hadDriver) => {
                  stolenCountRef.current += 1;
                  steerInputRef.current = 0;
                  audioRef.current.playHijack();
                  vehicleBannerRef.current = {
                    info: {
                      name: v.name,
                      kind: v.kind,
                      color: v.color,
                      accentColor: v.accentColor,
                      maxSpeedKmh: Math.round(v.maxSpeed * 3.6),
                    },
                    timer: 3.2,
                  };
                  showToast(
                    hadDriver ? `¡Vehículo robado! ${v.name}` : `Conduciendo ${v.name}`,
                    2.0
                  );
                },
              },
              { throttleHeld: earlyThrottleHeld }
            );
            if (seqRes.done) {
              hijackSeqRef.current = null;
            }
          }

          if (exitSeqRef.current) {
            const seq = exitSeqRef.current;
            const targetVeh = findVehicleById(vehicles, seq.vehicleId);
            const exitMoveInputActive =
              !menuSuppressesGameplay &&
              Boolean(
                input.up ||
                  input.down ||
                  input.left ||
                  input.right ||
                  Math.abs(gp.moveX) > 0.18 ||
                  Math.abs(gp.moveY) > 0.18
              );
            const exitStepRes = stepVehicleExitSequence(
              seq,
              player,
              targetVeh,
              simDt,
              pushPointOutOfWorld,
              {
                onDoorOpen: () => {
                  audioRef.current.playDoorOpen(false);
                },
                onDoorClose: () => {
                  audioRef.current.playDoorClose();
                },
              },
              { moveInputActive: exitMoveInputActive }
            );
            if (exitStepRes.done) {
              exitSeqRef.current = null;
            }
          }

          const activeHijackId = hijackSeqRef.current?.vehicleId ?? null;
          const activeExitId = exitSeqRef.current?.vehicleId ?? null;
          const activeArrestVehId = policeArrestSeqRef.current?.vehicleId ?? null;
          for (let i = 0; i < vehicles.length; i++) {
            const v = vehicles[i];
            if (v.kind === 'moto') continue;

            // Lock a door ONLY while an active human/police animation hand is on that exact door
            let lockLeft =
              v.id === activeHijackId || v.id === activeExitId || v.id === activeArrestVehId;
            let lockRight = false;
            if (
              v.kind === 'police' &&
              (Boolean(v.aiPoliceDisembarked) || Boolean(v.policeWaitingForCrew))
            ) {
              for (let pi = 0; pi < peds.length; pi++) {
                const p = peds[pi];
                if (
                  p.role !== 'police' ||
                  p.sourceVehicleId !== v.id ||
                  p.state === 'ko' ||
                  (p.hp ?? 130) <= 0 ||
                  (p.ragdoll && p.ragdoll.phase !== 'none')
                ) {
                  continue;
                }
                const ph = p.policeDoorPhase ?? 'none';
                if (
                  ph === 'exiting_open' ||
                  ph === 'exiting_step' ||
                  ph === 'entering_step' ||
                  ph === 'entering_close'
                ) {
                  if ((p.sourceSeatSide ?? 'left') === 'left') lockLeft = true;
                  else lockRight = true;
                }
              }
            }

            const doorRes = stepVehicleDoorPhysics(v, simDt, {
              playerThrottleHeld: v.occupiedBy === 'player' && earlyThrottleHeld,
              lockLeftDoor: lockLeft,
              lockRightDoor: lockRight,
            });
            if (doorRes.leftLatchedClosed || doorRes.rightLatchedClosed) {
              audioRef.current.playDoorClose();
            }

            if ((v.doorOpenAngle ?? 0) > 0.05 || (v.rightDoorOpenAngle ?? 0) > 0.05) {
              const doorColRes = resolveVehicleDoorCollisions(v, vehicles, player, peds, {
                lockLeftDoor: lockLeft,
                lockRightDoor: lockRight,
                skipPlayer:
                  v.id === activeHijackId ||
                  v.id === activeExitId ||
                  v.id === activeArrestVehId,
                pushOutFn: pushPointOutOfWorld,
              });
              if (
                (doorColRes.envHit || doorColRes.vehicleHit) &&
                doorColRes.maxImpactVel > 2.8
              ) {
                audioRef.current.playDoorClose();
              }
            }

            // Ensure stationary parked cars with gunfire-popped or rattling hoods/trunks still simulate
            if (
              v.occupiedBy === 'none' &&
              (v.hoodUnlatched ||
                v.trunkUnlatched ||
                (v.hoodAngle ?? 0) > 0.001 ||
                (v.trunkAngle ?? 0) > 0.001)
            ) {
              stepVehicleHoodTrunkPhysics(v, simDt, st.simTimeSec);
            }
          }

          let playerVeh = findVehicleById(vehicles, player.vehicleId);

          if (playerVeh && input.honkJustPressed) {
            audioRef.current.playHorn();
          }

          // Fixed-cap physics substeps prevent tunneling and high-speed oscillation on dt spikes
          const subSteps = Math.max(1, Math.min(3, Math.ceil(simDt / (1 / 60))));
          const subDt = simDt / subSteps;
          const isMotoPlayer = playerVeh?.kind === 'moto';
          const heldKeys = keysHeldRef.current;
          const pcBinds = pcControlsRef.current.bindings;
          const hasWasdThrottle =
            pcBinds.moveForward === 'KeyW' &&
            pcBinds.moveBackward === 'KeyS' &&
            Boolean(heldKeys['KeyW'] || heldKeys['KeyS']);
          const keyThrottle =
            isMotoPlayer && hasWasdThrottle
              ? (heldKeys['KeyW'] ? 1 : 0) - (heldKeys['KeyS'] ? 1 : 0)
              : (input.up ? 1 : 0) - (input.down ? 1 : 0);
          const usingAnalogThrottle = keyThrottle === 0 && (gp.throttle > 0.01 || gp.brake > 0.01);
          const rawThrottle = keyThrottle !== 0 ? keyThrottle : gp.throttle - gp.brake;
          const keySteer = (input.right ? 1 : 0) - (input.left ? 1 : 0);
          const usingAnalogSteer = keySteer === 0 && Math.abs(gp.moveX) > 0.01;
          const rawSteer = keySteer !== 0 ? keySteer : gp.moveX;

          // GTA SA motorcycle pitch control: ArrowUp / Shift = aero tuck & stoppie, ArrowDown / Ctrl = wheelie
          const pitchFwdHeld =
            (pcBinds.moveForward !== 'ArrowUp' && Boolean(heldKeys['ArrowUp'])) ||
            Boolean(heldKeys['ShiftLeft'] || heldKeys['ShiftRight']);
          const pitchBackHeld =
            (pcBinds.moveBackward !== 'ArrowDown' && Boolean(heldKeys['ArrowDown'])) ||
            Boolean(heldKeys['ControlLeft'] || heldKeys['ControlRight']);
          const keyPitchInput = (pitchFwdHeld ? 1 : 0) - (pitchBackHeld ? 1 : 0);
          const gpPitchInput =
            gp.connected
              ? computeGamepadMotoPitchInput(gp.moveX, gp.moveY)
              : 0;
          const motoPitchInput = keyPitchInput !== 0 ? keyPitchInput : gpPitchInput;

          // Progressive steering & gradual accelerator pedal ramp for keyboard; crisp brake & direct analog response
          if (playerVeh) {
            const speedNorm = Math.min(1, Math.abs(playerVeh.speed) / Math.max(12, playerVeh.maxSpeed));
            const rampRate = usingAnalogSteer
              ? isMotoPlayer
                ? 22.0
                : 18.0
              : rawSteer === 0
              ? isMotoPlayer
                ? 13.0
                : 15.0
              : rawSteer * steerInputRef.current < 0
              ? isMotoPlayer
                ? 14.5
                : 15.0
              : isMotoPlayer
              ? 13.5 * (1 - 0.36 * speedNorm)
              : 13.0 * (1 - 0.39 * speedNorm);
            steerInputRef.current += (rawSteer - steerInputRef.current) * Math.min(1, simDt * rampRate);
            if (rawSteer === 0 && Math.abs(steerInputRef.current) < 0.015) {
              steerInputRef.current = 0;
            }

            const throttleRate = usingAnalogThrottle
              ? 18.0
              : rawThrottle === 0
              ? 11.5
              : rawThrottle < 0
              ? 13.5
              : isMotoPlayer
              ? 8.6
              : 7.8;
            throttleInputRef.current +=
              (rawThrottle - throttleInputRef.current) * Math.min(1, simDt * throttleRate);
            if (rawThrottle === 0 && Math.abs(throttleInputRef.current) < 0.015) {
              throttleInputRef.current = 0;
            }
          } else {
            steerInputRef.current = 0;
            throttleInputRef.current = 0;
          }

          const throttle = throttleInputRef.current;
          const steer = steerInputRef.current;
          const activeCamYaw = normalizeAngle(chaseCamStateRef.current.yaw + userOrbitOffsetRef.current);

          const handleWindshieldEject = (
            _veh: Vehicle,
            impactSpeed: number,
            glassX: number,
            glassY: number,
            glassZ: number,
            fwdX: number,
            fwdZ: number
          ) => {
            playerVeh = null;
            vehicleBannerRef.current = null;
            steerInputRef.current = 0;
            throttleInputRef.current = 0;
            particles3d.spawnGlassBurstXYZ(glassX, glassY, glassZ, fwdX, fwdZ, 22);
            audioRef.current.playGlassBreak(1.0);
            audioRef.current.playCrash(Math.min(1, Math.max(0.75, impactSpeed / 28)));
            traumaRef.current = Math.min(0.95, traumaRef.current + 0.65);
            if (rumbleAllowed) {
              crashRumbleUntilMsRef.current = now + 380;
              triggerGamepadRumble(gp.index, 320, 0.7, 1.0);
            }
            showToast('¡Saliste por el parabrisas!', 2.5);
          };

          const handleMotoEject = (moto: Vehicle, isPlayer: boolean, impactDv: number) => {
            const sev = Math.min(1, impactDv / 22);
            particles3d.spawnBurst(moto.lat, moto.lng, isPlayer ? 18 : 10, 7.2, '#fbbf24', 'spark', 3.0);
            if (isPlayer) {
              playerVeh = null;
              vehicleBannerRef.current = null;
              steerInputRef.current = 0;
              throttleInputRef.current = 0;
              traumaRef.current = Math.min(0.9, traumaRef.current + 0.45);
              audioRef.current.playCrash(Math.max(0.55, sev));
              if (rumbleAllowed) {
                crashRumbleUntilMsRef.current = now + 320;
                triggerGamepadRumble(gp.index, 260, 0.55, 0.95);
              }
              showToast('¡Caíste de la moto!', 2.2);
            } else {
              const d = haversineMeters(player, moto);
              if (d < 45) {
                audioRef.current.playCrash(Math.max(0.25, sev * (1 - d / 45)));
              }
            }
          };

          if (noclipRef.current) {
            const heldKeysNc = keysHeldRef.current;
            const ncForward = (input.up ? 1 : 0) - (input.down ? 1 : 0) - (menuSuppressesGameplay ? 0 : gp.moveY);
            const ncStrafe = (input.right ? 1 : 0) - (input.left ? 1 : 0) + (menuSuppressesGameplay ? 0 : gp.moveX);
            const ncAscend =
              (heldKeysNc['Space'] || input.jumpJustPressed ? 1 : 0) -
              (heldKeysNc['ControlLeft'] || heldKeysNc['ControlRight'] || heldKeysNc['KeyC'] ? 1 : 0);
            const ncFast = Boolean(heldKeysNc['ShiftLeft'] || heldKeysNc['ShiftRight'] || sprintHeld);
            stepNoclipMovement(
              player,
              playerVeh && player.vehicleId === playerVeh.id ? playerVeh : null,
              {
                forward: Math.max(-1, Math.min(1, ncForward)),
                strafe: Math.max(-1, Math.min(1, ncStrafe)),
                ascend: ncAscend,
                fast: ncFast,
                camYaw: activeCamYaw,
                camPitch: cameraPitchRef.current,
                speedMultiplier: noclipSpeedRef.current,
              },
              simDt
            );
          }

          for (let step = 0; step < subSteps; step++) {
            if (noclipRef.current) {
              // Player free-flies cleanly through walls, buildings, and water when Noclip is active
            } else if (playerVeh && player.vehicleId === playerVeh.id) {
              const prevInWater = Boolean(playerVeh.inWater);
              const prevWaterDamaged = Boolean(playerVeh.waterDamaged);
              stepVehiclePhysics(
                playerVeh,
                throttle,
                steer,
                Boolean(input.handbrake),
                f.wMods.gripMultiplier,
                subDt,
                CALDAS_URBAN_BOUNDS,
                (skLat: number, skLng: number) => {
                  particles3d.spawn(skLat, skLng, 0, 0, 1.6, 2.2, '#0f172a', 'skid');
                  if (
                    playerVeh &&
                    (playerVeh.handbraking ||
                      (playerVeh.driftSlideBlend ?? 0) > 0.35 ||
                      Math.abs(playerVeh.lateralSpeed) > 2.6) &&
                    Math.random() < 0.35
                  ) {
                    const sx = lngToX(skLng) - Math.cos(playerVeh.heading) * 0.42;
                    const sz = latToZ(skLat) - Math.sin(playerVeh.heading) * 0.42;
                    const sgy = groundHeightAtXZ(sx, sz);
                    particles3d.spawnAtXYZ(
                      sx,
                      sgy + 0.14,
                      sz,
                      (Math.random() - 0.5) * 0.7,
                      0.55 + Math.random() * 0.35,
                      (Math.random() - 0.5) * 0.7,
                      0.4,
                      0.82,
                      '#cbd5e1',
                      'smoke'
                    );
                  }
                },
                (cLat: number, cLng: number, sev: number) => {
                  if (sev > 0.25) {
                    traumaRef.current = Math.min(0.85, traumaRef.current + 0.22 + sev * 0.38);
                  }
                  if (rumbleAllowed && sev > 0.2) {
                    crashRumbleUntilMsRef.current = now + 260;
                    triggerGamepadRumble(gp.index, 160 + sev * 180, 0.35 * sev, 0.85 * sev);
                  }
                  particles3d.spawnBurst(cLat, cLng, 14, 7.5, '#fbbf24', 'spark', 3.2);
                  audioRef.current.playCrash(sev);
                },
                { player, peds, onMotoEject: handleMotoEject, onWindshieldEject: handleWindshieldEject },
                motoPitchInput,
                st.simTimeSec
              );
              if (playerVeh && !prevInWater && playerVeh.inWater) {
                const splashInt = Math.max(0.45, Math.min(1.4, Math.abs(playerVeh.speed) / 14));
                audioRef.current.playWaterSplash(splashInt);
                const wx = lngToX(playerVeh.lng);
                const wz = latToZ(playerVeh.lat);
                const wState = getWaterStateAtXZ(wx, wz);
                const wy = wState.inWater ? wState.waterSurfaceY + 0.15 : groundHeightAtXZ(wx, wz) + 0.3;
                for (let k = 0; k < 14; k++) {
                  const ang = (Math.PI * 2 * k) / 14 + Math.random() * 0.35;
                  const spd = 2.0 + Math.random() * 3.8 * splashInt;
                  particles3d.spawnAtXYZ(
                    wx + Math.cos(ang) * 0.7,
                    wy,
                    wz + Math.sin(ang) * 0.7,
                    Math.cos(ang) * spd,
                    2.6 + Math.random() * 3.4,
                    Math.sin(ang) * spd,
                    0.6,
                    1.25,
                    k % 2 === 0 ? '#bae6fd' : '#f0f9ff',
                    'spark'
                  );
                }
              }
              if (playerVeh && !prevWaterDamaged && playerVeh.waterDamaged) {
                showToast('¡Motor ahogado por el agua! Sal con [F]', 3.2);
                const hx = lngToX(playerVeh.lng) + Math.cos(playerVeh.heading) * (playerVeh.lengthM * 0.34);
                const hz = latToZ(playerVeh.lat) + Math.sin(playerVeh.heading) * (playerVeh.lengthM * 0.34);
                const wH = getWaterStateAtXZ(hx, hz);
                const hy = (wH.inWater ? wH.waterSurfaceY : surfaceHeightAtXZ(hx, hz)) + 0.65;
                for (let k = 0; k < 8; k++) {
                  particles3d.spawnAtXYZ(
                    hx + (Math.random() - 0.5) * 0.4,
                    hy,
                    hz + (Math.random() - 0.5) * 0.4,
                    (Math.random() - 0.5) * 1.4,
                    2.1 + Math.random() * 1.4,
                    (Math.random() - 0.5) * 1.4,
                    0.95,
                    1.8,
                    '#e2e8f0',
                    'smoke'
                  );
                }
              }
            } else if (!activeHijackId && !activeExitId && !policeArrestSeqRef.current && !vehicleApproachRef.current) {
              let stepIn = input;
              if (step > 0) {
                Object.assign(_substepInput, input);
                _substepInput.jumpJustPressed = false;
                stepIn = _substepInput;
              }
              const zPrevPx = lngToX(player.lng);
              const zPrevPz = latToZ(player.lat);
              stepPlayerOnFoot(
                player,
                stepIn,
                subDt,
                CALDAS_URBAN_BOUNDS,
                activeCamYaw,
                {
                  onJump: () => audioRef.current.playJump(),
                  onLand: () => {
                    audioRef.current.playLand();
                    if (rumbleAllowed) triggerGamepadRumble(gp.index, 65, 0.2, 0.12);
                  },
                  onFallDamage: (impactSpeedMps, damage) => {
                    const sev = Math.min(1, impactSpeedMps / 22);
                    traumaRef.current = Math.min(0.92, traumaRef.current + 0.14 + sev * 0.42);
                    audioRef.current.playLand();
                    audioRef.current.playImpactSound('ground');
                    if (gSettings.particles && damage >= 10) {
                      particles3d.spawnBurst(
                        player.lat,
                        player.lng,
                        Math.min(12, 4 + Math.round(damage * 0.16)),
                        3.6 + sev * 2.2,
                        '#ef4444',
                        'blood',
                        2.3
                      );
                    }
                    if (rumbleAllowed) {
                      crashRumbleUntilMsRef.current = now + 180;
                      triggerGamepadRumble(gp.index, 140, 0.35 * sev, 0.75 * sev);
                    }
                  },
                  onWaterSplash: (sLat, sLng, intensity) => {
                    audioRef.current.playWaterSplash(intensity);
                    if (!gSettings.particles) return;
                    const sx = lngToX(sLng);
                    const sz = latToZ(sLat);
                    const wS = getWaterStateAtXZ(sx, sz);
                    const sy = wS.inWater ? wS.waterSurfaceY + 0.08 : surfaceHeightAtXZ(sx, sz) + 0.15;
                    const count = Math.max(3, Math.round(4 + intensity * 7));
                    for (let k = 0; k < count; k++) {
                      const ang = Math.random() * Math.PI * 2;
                      const spd = 0.8 + Math.random() * (1.8 + intensity * 2.2);
                      particles3d.spawnAtXYZ(
                        sx + (Math.random() - 0.5) * 0.35,
                        sy,
                        sz + (Math.random() - 0.5) * 0.35,
                        Math.cos(ang) * spd,
                        1.4 + Math.random() * (1.8 + intensity * 2.1),
                        Math.sin(ang) * spd,
                        0.45,
                        0.72 + intensity * 0.3,
                        k % 2 === 0 ? '#bae6fd' : '#f8fafc',
                        'spark'
                      );
                    }
                  },
                  onRagdollImpact: (impactSpeedMps, damage) => {
                    const sev = Math.min(1, impactSpeedMps / 24);
                    traumaRef.current = Math.min(0.92, traumaRef.current + 0.16 + sev * 0.48);
                    audioRef.current.playCrash(Math.max(0.28, sev * 0.8));
                    audioRef.current.playImpactSound('ground');
                    if (gSettings.particles && damage >= 10) {
                      particles3d.spawnBurst(
                        player.lat,
                        player.lng,
                        Math.min(14, 5 + Math.round(damage * 0.18)),
                        4.2 + sev * 2.5,
                        '#ef4444',
                        'blood',
                        2.5
                      );
                    }
                    if (rumbleAllowed) {
                      crashRumbleUntilMsRef.current = now + 220;
                      triggerGamepadRumble(gp.index, 180, 0.4 * sev, 0.85 * sev);
                    }
                  },
                },
                vehicles
              );
              const lockedPedId = zTargetLockedPedIdRef.current;
              if (
                isUnarmedAimHeldNow &&
                !menuSuppressesGameplay &&
                !noclipRef.current &&
                !weaponWheelRef.current.open &&
                zTargetActiveRef.current &&
                lockedPedId
              ) {
                let lockedPed: Pedestrian | null = null;
                for (let pi = 0; pi < peds.length; pi++) {
                  const candidate = peds[pi];
                  if (candidate.id === lockedPedId) {
                    lockedPed = candidate;
                    break;
                  }
                }
                if (lockedPed && lockedPed.state !== 'ko') {
                  const nextPx = lngToX(player.lng);
                  const nextPz = latToZ(player.lat);
                  const prox = clampPlayerFromZTargetNpc(
                    nextPx,
                    nextPz,
                    zPrevPx,
                    zPrevPz,
                    lngToX(lockedPed.lng),
                    latToZ(lockedPed.lat)
                  );
                  if (prox.clamped && Number.isFinite(prox.x) && Number.isFinite(prox.z)) {
                    const safePt = pushPointOutOfWorld(prox.x, prox.z, 0.58);
                    if (Number.isFinite(safePt.x) && Number.isFinite(safePt.z)) {
                      const nLat = zToLat(safePt.z);
                      const nLng = xToLng(safePt.x);
                      player.lat =
                        nLat < CALDAS_URBAN_BOUNDS.south
                          ? CALDAS_URBAN_BOUNDS.south
                          : nLat > CALDAS_URBAN_BOUNDS.north
                          ? CALDAS_URBAN_BOUNDS.north
                          : nLat;
                      player.lng =
                        nLng < CALDAS_URBAN_BOUNDS.west
                          ? CALDAS_URBAN_BOUNDS.west
                          : nLng > CALDAS_URBAN_BOUNDS.east
                          ? CALDAS_URBAN_BOUNDS.east
                          : nLng;
                    }
                    if (player.airVx !== undefined && player.airVz !== undefined) {
                      const vn = player.airVx * prox.normalX + player.airVz * prox.normalZ;
                      if (vn < 0) {
                        player.airVx -= vn * prox.normalX;
                        player.airVz -= vn * prox.normalZ;
                      }
                    }
                    player.speed *= prox.moveRatio;
                  }
                }
              }
            }

            stepTrafficAI(
              vehicles,
              player,
              f.wMods.gripMultiplier,
              subDt,
              st.simTimeSec,
              {
                onNpcHonk: (_v, distToPlayerM) => {
                  audioRef.current.playNpcHonk(distToPlayerM);
                },
              },
              activeHijackId
            );

            // Emit ground-touchdown sparks, dust puffs, audio, camera trauma & rumble for ramp/blast landings
            const plX = lngToX(player.lng);
            const plZ = latToZ(player.lat);
            for (let vi = 0; vi < vehicles.length; vi++) {
              const lv = vehicles[vi];
              const landSev = lv.pendingLandImpact ?? 0;
              if (landSev <= 0) continue;
              lv.pendingLandImpact = 0;

              const lx = lv.pendingLandX ?? lngToX(lv.lng);
              const lz = lv.pendingLandZ ?? latToZ(lv.lat);
              const ly = lv.pendingLandY ?? groundHeightAtXZ(lx, lz) + 0.08;
              const distToP = Math.hypot(lx - plX, lz - plZ);
              if (distToP > 75) continue;

              const earScale = Math.max(0.14, 1 - distToP / 75);
              const isChassisScrape =
                Boolean(lv.fallen) ||
                Math.abs(lv.bodyRoll ?? 0) > 0.42 ||
                Math.abs(lv.bodyPitch ?? 0) > 0.42 ||
                landSev >= 0.34;
              if (isChassisScrape) {
                audioRef.current.playCrash(Math.min(1, Math.max(0.22, landSev * 0.92) * earScale));
              } else {
                audioRef.current.playImpactSound('ground');
              }

              if (lv.id === player.vehicleId) {
                traumaRef.current = Math.min(0.92, traumaRef.current + 0.10 + landSev * 0.38);
                if (rumbleAllowed && landSev > 0.16) {
                  crashRumbleUntilMsRef.current = now + 220;
                  triggerGamepadRumble(gp.index, 140 + landSev * 150, 0.3 * landSev, 0.8 * landSev);
                }
              }

              if (gSettings.particles) {
                const dustCount = isChassisScrape ? 7 : 5;
                for (let k = 0; k < dustCount; k++) {
                  const ang = (Math.PI * 2 * k) / dustCount + Math.random() * 0.5;
                  const spd = 1.4 + Math.random() * (2.6 + landSev * 3.2);
                  particles3d.spawnAtXYZ(
                    lx + (Math.random() - 0.5) * 0.9,
                    ly + 0.08,
                    lz + (Math.random() - 0.5) * 0.9,
                    Math.cos(ang) * spd,
                    0.7 + Math.random() * 1.4,
                    Math.sin(ang) * spd,
                    0.48 + landSev * 0.25,
                    0.9 + landSev * 0.45,
                    '#cbd5e1',
                    'smoke'
                  );
                }
                if (isChassisScrape) {
                  const sparkCount = Math.min(14, 5 + Math.round(landSev * 9));
                  for (let k = 0; k < sparkCount; k++) {
                    const ang = Math.random() * Math.PI * 2;
                    const spd = 2.4 + Math.random() * (4.5 + landSev * 5.2);
                    particles3d.spawnAtXYZ(
                      lx + (Math.random() - 0.5) * 0.65,
                      ly + 0.06,
                      lz + (Math.random() - 0.5) * 0.65,
                      Math.cos(ang) * spd,
                      1.8 + Math.random() * (2.8 + landSev * 2.4),
                      Math.sin(ang) * spd,
                      0.32 + Math.random() * 0.24,
                      0.95,
                      k % 2 === 0 ? '#fbbf24' : '#fb923c',
                      'spark'
                    );
                  }
                }
              }
            }
            stepPedestrians(peds, player, vehicles, subDt, st.simTimeSec, {
              onPedMeleeHitPlayer: (hit) => {
                if (isUnarmedAimHeldNow) {
                  enterMeleeCombatStance(_meleeCombatState);
                }
                triggerFightSpectators(hit.x, hit.z, peds, {
                  excludePedId: hit.pedId,
                  isKnockout: false,
                  isLineBlockedFn: isLineBlockedByBuildingXZ,
                  rng: Math.random,
                  onDialogue: (target, text, dur, cd) =>
                    setPedReactionDialogue(target, text, 'calm', dur, cd),
                });
                if (hit.blocked) {
                  audioRef.current.playImpactSound('building');
                  traumaRef.current = Math.min(0.45, traumaRef.current + 0.05);
                  const hitLL = metersXZToLatLng(hit.x, hit.z);
                  particles3d.spawnBurst(hitLL.lat, hitLL.lng, 4, 2.8, '#7dd3fc', 'spark', 1.4);
                  if (rumbleAllowed) {
                    triggerGamepadRumble(gp.index, 55, 0.25, 0.15);
                  }
                } else {
                  audioRef.current.playImpactSound('ped');
                  traumaRef.current = Math.min(0.7, traumaRef.current + 0.14);
                  const hitLL = metersXZToLatLng(hit.x, hit.z);
                  particles3d.spawnBurst(hitLL.lat, hitLL.lng, 5, 3.2, '#ef4444', 'blood', 1.8);
                  if (rumbleAllowed) {
                    triggerGamepadRumble(gp.index, 75, 0.3, 0.4);
                  }
                }
              },
              onPoliceShot: (shot) => {
                bulletDecals3d.spawnTracer(
                  shot.startX,
                  shot.startY,
                  shot.startZ,
                  shot.endX,
                  shot.endY,
                  shot.endZ
                );
                audioRef.current.playGunshot(
                  Math.max(0.14, 1 - shot.distToPlayer / 65)
                );
                if (shot.hitVehicleId) {
                  if (
                    shot.hitLocalX !== undefined &&
                    shot.hitLocalY !== undefined &&
                    shot.hitLocalZ !== undefined
                  ) {
                    bulletDecals3d.addVehicleDecal(
                      shot.hitVehicleId,
                      shot.hitLocalX,
                      shot.hitLocalY,
                      shot.hitLocalZ,
                      shot.hitLocalNx ?? 0,
                      shot.hitLocalNy ?? 1,
                      shot.hitLocalNz ?? 0,
                      0.16
                    );
                  }
                  const hitLL = metersXZToLatLng(shot.endX, shot.endZ);
                  particles3d.spawnBurst(hitLL.lat, hitLL.lng, 8, 5.8, '#fbbf24', 'spark', 2.4);
                  audioRef.current.playImpactSound('vehicle');
                }
                if (shot.brokenGlassHits && shot.brokenGlassHits.length > 0) {
                  for (let gi = 0; gi < shot.brokenGlassHits.length; gi++) {
                    const gh = shot.brokenGlassHits[gi];
                    particles3d.spawnGlassBurstXYZ(gh.x, gh.y, gh.z, gh.nx, gh.nz, 12);
                  }
                  audioRef.current.playGlassBreak(
                    Math.max(0.18, 1 - shot.distToPlayer / 55)
                  );
                }
                if (shot.hitPlayer) {
                  traumaRef.current = Math.min(0.85, traumaRef.current + 0.16);
                  const hitLL = metersXZToLatLng(shot.endX, shot.endZ);
                  particles3d.spawnBurst(
                    hitLL.lat,
                    hitLL.lng,
                    8,
                    4.4,
                    '#ef4444',
                    'blood',
                    2.2
                  );
                  audioRef.current.playImpactSound('ped');
                }
              },
              onDoorOpen: () => {
                audioRef.current.playDoorOpen(false);
              },
              onDoorClose: () => {
                audioRef.current.playDoorClose();
              },
              activeArrestOfficerId: policeArrestSeqRef.current?.officerId ?? null,
            });
            const disembarkedCops = stepPoliceDisembark(
              vehicles,
              peds,
              player,
              () => streamIdCounterRef.current.ped++
            );
            if (disembarkedCops.length > 0) {
              audioRef.current.playDoorOpen(false);
            }

            stepPlayerArrestCooldown(player, subDt);
            if (!policeArrestSeqRef.current && !activeHijackId && !activeExitId) {
              const arrestCop = findArrestingOfficerInReach(player, playerVeh, peds);
              if (arrestCop) {
                policeArrestSeqRef.current = startPoliceArrestSequence(player, playerVeh, arrestCop);
                steerInputRef.current = 0;
                throttleInputRef.current = 0;
              }
            }
            if (policeArrestSeqRef.current) {
              const arrestRes = stepPoliceArrestSequence(
                policeArrestSeqRef.current,
                player,
                vehicles,
                peds,
                subDt,
                pushPointOutOfWorld,
                {
                  onDoorOpen: () => {
                    audioRef.current.playDoorOpen(false);
                  },
                  onSubdueStart: () => {
                    showToast('¡Resiste el arresto! Pulsa rápido', 1.8);
                  },
                  onHandcuffStart: () => {
                    audioRef.current.playHandcuffsClick();
                    showToast('¡Esposado! Quedas arrestado', 2.2);
                  },
                  onShoveBreakFree: () => {
                    audioRef.current.playPoliceShove();
                    traumaRef.current = Math.min(0.85, traumaRef.current + 0.32);
                    showToast('¡Te quitaste al policía!', 2.0);
                  },
                }
              );
              if (arrestRes.done) {
                policeArrestSeqRef.current = null;
              }
              playerVeh = findVehicleById(vehicles, player.vehicleId);
            }

            const trafficPoles = trafficSignalPolesRef.current;
            stepVehicleTrafficPoleCollisions(vehicles, trafficPoles, player, peds, {
              onPoleKnocked: (pole, veh, impactSpeed, involvesPlayer) => {
                const sev = Math.min(1, Math.max(0.42, impactSpeed / 26));
                if (involvesPlayer) {
                  if (veh.kind !== 'moto') {
                    traumaRef.current = Math.min(0.92, traumaRef.current + 0.24 + sev * 0.4);
                    audioRef.current.playCrash(sev);
                    if (rumbleAllowed) {
                      crashRumbleUntilMsRef.current = now + 260;
                      triggerGamepadRumble(gp.index, 220, 0.55 * sev, 0.95 * sev);
                    }
                  } else {
                    traumaRef.current = Math.min(0.95, traumaRef.current + 0.35);
                    showToast('¡Derribaste el semáforo y saliste volando!', 2.4);
                  }
                } else {
                  const d = Math.hypot(pole.baseX - lngToX(player.lng), pole.baseZ - latToZ(player.lat));
                  if (d < 55) {
                    audioRef.current.playCrash(sev * Math.max(0.18, 1 - d / 55));
                  }
                }
                for (let k = 0; k < 14; k++) {
                  const ang = (Math.PI * 2 * k) / 14 + Math.random() * 0.35;
                  const spd = 2.6 + Math.random() * 5.2;
                  particles3d.spawnAtXYZ(
                    pole.baseX,
                    pole.baseY + 0.45,
                    pole.baseZ,
                    Math.cos(ang) * spd,
                    2.2 + Math.random() * 4.2,
                    Math.sin(ang) * spd,
                    0.65,
                    1.5,
                    k % 3 === 0 ? '#facc15' : '#fbbf24',
                    'spark'
                  );
                }
                for (let k = 0; k < 6; k++) {
                  particles3d.spawnAtXYZ(
                    pole.baseX + (Math.random() - 0.5) * 0.6,
                    pole.baseY + 0.35,
                    pole.baseZ + (Math.random() - 0.5) * 0.6,
                    (Math.random() - 0.5) * 2.2,
                    1.2 + Math.random() * 1.8,
                    (Math.random() - 0.5) * 2.2,
                    0.8,
                    1.9,
                    '#d6d3d1',
                    'smoke'
                  );
                }
              },
              onPoleBump: (pole, _veh, intoSpeed, involvesPlayer) => {
                const sev = Math.min(0.85, Math.max(0.2, intoSpeed / 22));
                if (involvesPlayer) {
                  traumaRef.current = Math.min(0.85, traumaRef.current + 0.16 + sev * 0.32);
                  audioRef.current.playCrash(sev);
                  if (rumbleAllowed && sev > 0.25) {
                    crashRumbleUntilMsRef.current = now + 200;
                    triggerGamepadRumble(gp.index, 160, 0.35 * sev, 0.8 * sev);
                  }
                }
                for (let k = 0; k < 7; k++) {
                  particles3d.spawnAtXYZ(
                    pole.baseX,
                    pole.baseY + 0.75,
                    pole.baseZ,
                    (Math.random() - 0.5) * 4.5,
                    1.4 + Math.random() * 2.5,
                    (Math.random() - 0.5) * 4.5,
                    0.45,
                    1.2,
                    '#fbbf24',
                    'spark'
                  );
                }
              },
              onMotoEject: handleMotoEject,
            });
            stepTrafficSignalPoles(trafficPoles, subDt);

            resolveCollisions(
              vehicles,
              player,
              peds,
              subDt,
              {
                onCrash: (cLat, cLng, sev, involvesPlayer) => {
                  // ONLY apply camera trauma & rumble when the player is directly involved!
                  if (involvesPlayer) {
                    traumaRef.current = Math.min(0.88, traumaRef.current + 0.12 + sev * 0.52);
                    audioRef.current.playCrash(sev);
                    if (rumbleAllowed && sev > 0.16) {
                      crashRumbleUntilMsRef.current = now + 180 + sev * 140;
                      triggerGamepadRumble(gp.index, 160 + sev * 210, 0.35 * sev, 0.9 * sev);
                    }
                  } else {
                    const d = haversineMeters(player, { lat: cLat, lng: cLng });
                    if (d < 45) {
                      audioRef.current.playCrash(sev * Math.max(0.15, 1 - d / 45));
                    }
                  }
                  const sparkCount = involvesPlayer ? Math.round(6 + sev * 12) : Math.round(4 + sev * 6);
                  particles3d.spawnBurst(cLat, cLng, sparkCount, 5.2 + sev * 3.2, '#fbbf24', 'spark', 2.8 + sev * 0.8);
                  if (sev > 0.32) {
                    particles3d.spawnBurst(cLat, cLng, involvesPlayer ? 7 : 4, 3.6 + sev * 2.2, '#d6d3d1', 'smoke', 2.6 + sev);
                  }
                },
                onPedHit: (ped, involvesPlayer) => {
                  if (involvesPlayer) {
                    traumaRef.current = Math.min(0.7, traumaRef.current + 0.22);
                    audioRef.current.playCrash(0.35);
                  }
                  particles3d.spawnBurst(ped.lat, ped.lng, 10, 4.5, '#ef4444', 'blood', 2.8);
                },
                onMotoEject: handleMotoEject,
                onWindshieldEject: handleWindshieldEject,
              },
              activeHijackId ?? activeExitId ?? activeArrestVehId,
              noclipRef.current
            );

            // Sync player coordinates AFTER collision resolution so camera & world never lag 1 frame
            if (playerVeh && player.vehicleId === playerVeh.id) {
              player.lat = playerVeh.lat;
              player.lng = playerVeh.lng;
              player.heading = playerVeh.heading;
              player.speed = Math.abs(playerVeh.speed);
            }
          }

          // Third-person weapon aiming, shooting, reload, Molotov aim/throw, & NPC panic
          if (st.weaponCooldown > 0) st.weaponCooldown = Math.max(0, st.weaponCooldown - simDt);
          if (st.molotovCooldown > 0) st.molotovCooldown = Math.max(0, st.molotovCooldown - simDt);
          if (st.molotovThrowAnimTimer > 0) st.molotovThrowAnimTimer = Math.max(0, st.molotovThrowAnimTimer - simDt);
          if (st.recoilTimer > 0) st.recoilTimer = Math.max(0, st.recoilTimer - simDt);
          if (st.muzzleFlashTimer > 0) st.muzzleFlashTimer = Math.max(0, st.muzzleFlashTimer - simDt);
          if (st.aimHoldTimer > 0) st.aimHoldTimer = Math.max(0, st.aimHoldTimer - simDt);
          if (st.hitMarkerTimer > 0) st.hitMarkerTimer = Math.max(0, st.hitMarkerTimer - simDt);
          st.crosshairSpread = Math.max(0, st.crosshairSpread - simDt * 3.4);

          if (st.reloadTimer > 0) {
            st.reloadTimer = Math.max(0, st.reloadTimer - simDt);
            if (st.reloadTimer <= 0) {
              player.pistolAmmo = player.pistolMagSize ?? PISTOL_MAG_SIZE;
            }
          }

          const arrestActiveNow = Boolean(policeArrestSeqRef.current);
          const isKnockedOrRagdoll =
            !playerVeh &&
            ((player.ragdoll && player.ragdoll.phase !== 'none') ||
              (player.euphoria && player.euphoria.phase !== 'none') ||
              (player.knockTimer ?? 0) > 0);
          const weaponActionEligible =
            !arrestActiveNow &&
            !activeHijackId &&
            !activeExitId &&
            !vehicleApproachRef.current &&
            !isKnockedOrRagdoll &&
            !player.swimming;
          const hasPistol =
            weaponActionEligible && (player.equippedWeapon ?? 'unarmed') === 'pistol';
          const equippedThrowable: ThrowableKind | null =
            weaponActionEligible && isThrowableWeapon(player.equippedWeapon ?? 'unarmed')
              ? (player.equippedWeapon as ThrowableKind)
              : null;
          const hasMolotov = equippedThrowable !== null;
          const gpFireBinding = playerVeh ? gpB.vehicleFire : gpB.onFootFire;
          const gpAimBinding = playerVeh ? gpB.vehicleAim : gpB.onFootAim;
          const gpFireNow =
            weaponActionEligible &&
            !menuSuppressesGameplay &&
            !weaponWheelRef.current.open &&
            gp.connected &&
            isGamepadInputHeld(gp, gpFireBinding);
          const gpFireEdge = gpFireNow && !st.prevGpTriggerFire;
          st.prevGpTriggerFire = gpFireNow;

          const pcFireHeld = isPcActionHeld('fire');
          const pcFireEdgeRaw = isPcActionEdge('fire');
          const pcFireEdge = pcFireEdgeRaw || (hasPistol && pcFireHeld);
          mouseButtonJustPressedRef.current = {};

          if (reloadRequestedRef.current) {
            reloadRequestedRef.current = false;
            const curAmmo = player.pistolAmmo ?? PISTOL_MAG_SIZE;
            const maxAmmo = player.pistolMagSize ?? PISTOL_MAG_SIZE;
            if (hasPistol && st.reloadTimer <= 0 && curAmmo < maxAmmo) {
              st.reloadTimer = PISTOL_RELOAD_SEC;
              audioRef.current.playReloadSound();
            }
          }

          const fireTriggered =
            hasPistol &&
            !menuSuppressesGameplay &&
            !weaponWheelRef.current.open &&
            (pcFireEdge || gpFireEdge);

          const pcAimHeldForAction = isPcActionHeld('aim');
          const gpAimHeldForAction = gp.connected && isGamepadInputHeld(gp, gpAimBinding);
          const isUnarmedEligible =
            weaponActionEligible &&
            !playerVeh &&
            (player.equippedWeapon ?? 'unarmed') === 'unarmed';
          st.unarmedZTargetNow =
            isUnarmedEligible &&
            !menuSuppressesGameplay &&
            !weaponWheelRef.current.open &&
            (pcAimHeldForAction || gpAimHeldForAction);

          // Punching ONLY works while actively holding unarmed aim (Z-targeting),
          // using Square/X/Y ('x') on gamepad or Fire (Mouse0) while aiming on PC.
          // Right Trigger (RT/R2) punching is removed.
          const unarmedMeleeTriggered =
            st.unarmedZTargetNow &&
            ((gp.connected && isGamepadInputEdge(gpEdges, 'x')) ||
              (pcAimHeldForAction && pcFireEdgeRaw));

          if (unarmedMeleeTriggered && st.weaponCooldown <= 0) {
            const punch = registerPlayerPunch(_meleeCombatState);
            player.isGuarding = false;
            st.weaponCooldown = punch.cooldownSec;
            st.recoilTimer = punch.isFinisher ? 0.28 : 0.22;
            const meleeOutcome = applyUnarmedMeleeAttack(
              player,
              peds,
              Math.random,
              autoAimState.active ? autoAimState.targetId : null,
              punch.damage,
              punch.knockbackScale
            );
            if (meleeOutcome.hitPed) {
              audioRef.current.playImpactSound('ped');
              if (meleeOutcome.pedKilled) {
                // Cool down combat stance shortly after knocking the opponent out unless another attacks
                _meleeCombatState.combatStanceTimer = Math.min(_meleeCombatState.combatStanceTimer, 1.8);
              }
              st.hitMarkerTimer = punch.isFinisher || punch.isCounter ? 0.22 : 0.16;
              st.hitMarkerKill = meleeOutcome.pedKilled;
              particles3d.spawnBurst(
                meleeOutcome.hitPed.lat,
                meleeOutcome.hitPed.lng,
                punch.isFinisher || punch.isCounter ? 12 : 8,
                punch.isFinisher || punch.isCounter ? 4.6 : 3.8,
                punch.isCounter ? '#38bdf8' : '#ef4444',
                'blood',
                2.2
              );
              if (rumbleAllowed) {
                triggerGamepadRumble(
                  gp.index,
                  punch.isFinisher || punch.isCounter ? 110 : 80,
                  punch.isFinisher ? 0.5 : 0.35,
                  punch.isFinisher || punch.isCounter ? 0.65 : 0.45
                );
              }
            }
          }

          st.aimedPedIdNow = null;
          st.isAimingNow =
            (hasPistol || hasMolotov) &&
            !menuSuppressesGameplay &&
            !weaponWheelRef.current.open &&
            (pcAimHeldForAction || gpAimHeldForAction);

          if (hasPistol && (st.isAimingNow || st.aimHoldTimer > 0 || fireTriggered)) {
            const pxPre = lngToX(playerVeh ? playerVeh.lng : player.lng);
            const pzPre = latToZ(playerVeh ? playerVeh.lat : player.lat);
            const pyPre =
              surfaceHeightAtXZ(pxPre, pzPre) +
              (player.verticalY ?? 0) +
              (playerVeh ? 1.15 : 1.32);
            const willShootNow = fireTriggered && st.weaponCooldown <= 0 && st.reloadTimer <= 0;

            let resolvedHit: ReturnType<typeof castWeaponRay> | null = null;
            let hipFireAutoLocked = false;
            if (st.isAimingNow) {
              resolvedHit = computeLiveCrosshairTarget(pxPre, pyPre, pzPre, Boolean(playerVeh));
              if (!playerVeh && resolvedHit.kind === 'ped' && resolvedHit.targetId) {
                st.aimedPedIdNow = resolvedHit.targetId;
              }
              triggerAimedWeaponPanic(
                _aimRayOrigin.x,
                _aimRayOrigin.y,
                _aimRayOrigin.z,
                _aimRayDir.x,
                _aimRayDir.y,
                _aimRayDir.z,
                PISTOL_MAX_RANGE_M,
                player,
                peds
              );
            } else if (willShootNow) {
              // Hip-fire without aiming: only auto-locks onto unobstructed NPCs at very close range;
              // otherwise shoots strictly straight ahead in the character's facing direction.
              camera.updateMatrixWorld();
              const m = camera.matrixWorld.elements;
              _hipCamBasis.camX = camera.position.x;
              _hipCamBasis.camY = camera.position.y;
              _hipCamBasis.camZ = camera.position.z;
              _hipCamBasis.rightX = m[0];
              _hipCamBasis.rightY = m[1];
              _hipCamBasis.rightZ = m[2];
              _hipCamBasis.upX = m[4];
              _hipCamBasis.upY = m[5];
              _hipCamBasis.upZ = m[6];
              _hipCamBasis.fwdX = -m[8];
              _hipCamBasis.fwdY = -m[9];
              _hipCamBasis.fwdZ = -m[10];
              _hipCamBasis.tanHalfFovY = Math.tan((camera.fov * Math.PI) / 360);
              _hipCamBasis.aspect = camera.aspect;

              const hipRes = resolveHipFireShot(
                pxPre,
                pyPre,
                pzPre,
                playerVeh ? playerVeh.heading : player.heading,
                _hipCamBasis,
                vehicles,
                peds,
                player.vehicleId
              );
              _aimWorldTarget.set(hipRes.targetX, hipRes.targetY, hipRes.targetZ);
              resolvedHit = hipRes.hit;
              hipFireAutoLocked = hipRes.usedAutoTarget;
            }

            if (!playerVeh && (st.isAimingNow || (willShootNow && hipFireAutoLocked))) {
              const targetBearing = Math.atan2(_aimWorldTarget.z - pzPre, _aimWorldTarget.x - pxPre);
              const aimDiff = normalizeAngle(targetBearing - player.heading);
              const aimTurnRate = willShootNow ? 1.0 : Math.min(1, simDt * 22);
              player.heading = normalizeAngle(player.heading + aimDiff * aimTurnRate);
            }

            if (willShootNow && resolvedHit) {
              const curAmmo = player.pistolAmmo ?? PISTOL_MAG_SIZE;
              if (curAmmo > 0) {
                player.pistolAmmo = curAmmo - 1;
                st.weaponCooldown = PISTOL_COOLDOWN_SEC;
                st.recoilTimer = 0.16;
                st.muzzleFlashTimer = 0.055;
                st.aimHoldTimer = st.isAimingNow ? 0.72 : 0.48;
                st.crosshairSpread = Math.min(1.0, st.crosshairSpread + 0.42);
                traumaRef.current = Math.min(0.85, traumaRef.current + 0.09);
                audioRef.current.playGunshot();
                triggerGunshotFear(pxPre, pzPre, peds, {
                  isNpcShooter: false,
                  buildings: CALDAS_BUILDINGS,
                  isLineBlockedFn: isLineBlockedByBuildingXZ,
                  onDialogue: (target, text, dur, cd) =>
                    setPedReactionDialogue(target, text, 'danger', dur, cd),
                });
                if (rumbleAllowed) {
                  triggerGamepadRumble(gp.index, 85, 0.32, 0.55);
                }

                const hit = resolvedHit;
                const pxNow = pxPre;
                const pzNow = pzPre;
                const pgyNow = surfaceHeightAtXZ(pxNow, pzNow) + (player.verticalY ?? 0);

                // Snap character pose to aimed pose on fire so tracer exits straight from aimed barrel
                const seatedVehRig = playerVeh ? vehicleRigs.get(playerVeh.id) ?? null : null;
                if (playerVeh && seatedVehRig && cameraPresetRef.current !== 'hood' && playerRig.muzzleFlashMesh) {
                  if (playerRig.root.parent !== seatedVehRig.driverSeatAnchor) {
                    seatedVehRig.driverSeatAnchor.add(playerRig.root);
                  }
                  const seatedCamYaw = normalizeAngle(chaseCamStateRef.current.yaw + userOrbitOffsetRef.current);
                  applySolvedSeatedAimPose(
                    playerRig,
                    seatedVehRig,
                    playerVeh.kind,
                    playerVeh.steerAngle,
                    normalizeAngle(seatedCamYaw - playerVeh.heading),
                    cameraPitchRef.current,
                    1,
                    true
                  );
                  seatedVehRig.root.updateMatrixWorld();
                  playerRig.muzzleFlashMesh.getWorldPosition(_muzzleWorld);
                } else if (!playerVeh && playerRig.muzzleFlashMesh && playerRig.root.parent === scene) {
                  playerRig.root.position.set(pxNow, pgyNow, pzNow);
                  playerRig.root.rotation.y = -player.heading;
                  applySolvedStandingAimPose(
                    playerRig,
                    Math.min(1, player.speed / 6.5),
                    player.walkPhase,
                    true,
                    1,
                    true,
                    player.verticalY ?? 0
                  );
                  playerRig.root.updateMatrixWorld();
                  playerRig.muzzleFlashMesh.getWorldPosition(_muzzleWorld);
                } else {
                  const sideOff = playerVeh ? 0.65 : 0;
                  _muzzleWorld.set(
                    pxNow + Math.cos(activeCamYaw) * 0.55 + Math.sin(player.heading) * sideOff,
                    pgyNow + (playerVeh ? 1.35 : 1.48),
                    pzNow + Math.sin(activeCamYaw) * 0.55 - Math.cos(player.heading) * sideOff
                  );
                }
                bulletDecals3d.spawnTracer(
                  _muzzleWorld.x,
                  _muzzleWorld.y,
                  _muzzleWorld.z,
                  hit.x,
                  hit.y,
                  hit.z
                );
                dynamicLightPool3d.triggerMuzzleFlash(
                  _muzzleWorld.x,
                  _muzzleWorld.y,
                  _muzzleWorld.z
                );

                const shotOutcome = applyWeaponShotImpact(
                  hit,
                  pxNow,
                  pzNow,
                  player,
                  vehicles,
                  peds,
                  Math.random,
                  { isAimed: st.isAimingNow }
                );

                for (let gi = 0; gi < shotOutcome.brokenGlassHits.length; gi++) {
                  const gh = shotOutcome.brokenGlassHits[gi];
                  particles3d.spawnGlassBurstXYZ(gh.x, gh.y, gh.z, gh.nx, gh.nz, 14);
                }
                if (shotOutcome.brokenGlassHits.length > 0) {
                  audioRef.current.playGlassBreak(1.0);
                }

                if (hit.kind === 'building') {
                  bulletDecals3d.addWorldDecal(hit.x, hit.y, hit.z, hit.nx, hit.ny, hit.nz, 0.2);
                  const hitLL = metersXZToLatLng(hit.x, hit.z);
                  particles3d.spawnBurst(hitLL.lat, hitLL.lng, 8, 5.2, '#e2e8f0', 'smoke', 2.4);
                  particles3d.spawnBurst(hitLL.lat, hitLL.lng, 4, 6.2, '#fde047', 'spark', 2.2);
                  audioRef.current.playImpactSound('building');
                } else if (hit.kind === 'ground') {
                  bulletDecals3d.addWorldDecal(hit.x, hit.y, hit.z, hit.nx, hit.ny, hit.nz, 0.22);
                  const hitLL = metersXZToLatLng(hit.x, hit.z);
                  particles3d.spawnBurst(hitLL.lat, hitLL.lng, 8, 4.6, '#d6d3d1', 'smoke', 2.4);
                  audioRef.current.playImpactSound('ground');
                } else if (hit.kind === 'vehicle' && hit.targetId) {
                  if (
                    hit.localX !== undefined &&
                    hit.localY !== undefined &&
                    hit.localZ !== undefined
                  ) {
                    bulletDecals3d.addVehicleDecal(
                      hit.targetId,
                      hit.localX,
                      hit.localY,
                      hit.localZ,
                      hit.localNx ?? 0,
                      hit.localNy ?? 1,
                      hit.localNz ?? 0,
                      0.18
                    );
                  }
                  const hitLL = metersXZToLatLng(hit.x, hit.z);
                  particles3d.spawnBurst(hitLL.lat, hitLL.lng, 12, 7.2, '#fbbf24', 'spark', 2.8);
                  audioRef.current.playImpactSound('vehicle');
                  st.hitMarkerTimer = 0.14;
                  st.hitMarkerKill = false;
                } else if (hit.kind === 'ped' || hit.kind === 'occupant') {
                  const hitLL = metersXZToLatLng(hit.x, hit.z);
                  if (hit.throughGlass) {
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 6, 4.8, '#bae6fd', 'spark', 2.0);
                  }
                  particles3d.spawnBurst(hitLL.lat, hitLL.lng, 11, 4.8, '#ef4444', 'blood', 2.6);
                  audioRef.current.playImpactSound('ped');
                  st.hitMarkerTimer = 0.18;
                  st.hitMarkerKill = shotOutcome.pedKilled;
                }

                if (player.pistolAmmo <= 0) {
                  st.reloadTimer = PISTOL_RELOAD_SEC;
                  audioRef.current.playReloadSound();
                }
              }
            }
          }

          // Molotov & Grenade aiming arc preview & projectile throw
          molotovAimPreviewActiveRef.current = false;
          if (equippedThrowable && !menuSuppressesGameplay && !weaponWheelRef.current.open) {
            const isGrenade = equippedThrowable === 'grenade';
            const curThrowAmmo = isGrenade
              ? (player.grenadeAmmo ?? GRENADE_INITIAL_AMMO)
              : (player.molotovAmmo ?? MOLOTOV_INITIAL_AMMO);
            const pxMol = lngToX(playerVeh ? playerVeh.lng : player.lng);
            const pzMol = latToZ(playerVeh ? playerVeh.lat : player.lat);
            const pyMol =
              surfaceHeightAtXZ(pxMol, pzMol) +
              (player.verticalY ?? 0) +
              (playerVeh ? 1.25 : 1.42);
            const throwYaw = st.isAimingNow
              ? activeCamYaw
              : playerVeh
              ? activeCamYaw
              : player.heading;

            if (!playerVeh && st.isAimingNow) {
              const yawDiff = normalizeAngle(throwYaw - player.heading);
              player.heading = normalizeAngle(player.heading + yawDiff * Math.min(1, simDt * 18));
            }

            const launch = computeMolotovThrowLaunch({
              originX: pxMol,
              originY: pyMol,
              originZ: pzMol,
              throwYaw,
              aimPitchRad: cameraPitchRef.current,
              isAiming: st.isAimingNow,
              carrierSpeed: playerVeh ? playerVeh.speed : player.speed,
              carrierHeading: playerVeh ? playerVeh.heading : player.heading,
            });

            if (st.isAimingNow && curThrowAmmo > 0) {
              molotovArcScratchRef.current.kind = equippedThrowable;
              sampleMolotovTrajectoryArcInPlace(
                launch.startX,
                launch.startY,
                launch.startZ,
                launch.vx,
                launch.vy,
                launch.vz,
                vehicles,
                player.vehicleId,
                molotovArcScratchRef.current
              );
              molotovAimPreviewActiveRef.current = true;
            }

            const throwTriggered = pcFireEdgeRaw || gpFireEdge;
            if (throwTriggered && st.molotovCooldown <= 0 && curThrowAmmo > 0) {
              if (isGrenade) {
                player.grenadeAmmo = curThrowAmmo - 1;
                st.molotovCooldown = GRENADE_THROW_COOLDOWN_SEC;
              } else {
                player.molotovAmmo = curThrowAmmo - 1;
                st.molotovCooldown = MOLOTOV_THROW_COOLDOWN_SEC;
              }
              st.molotovThrowAnimTimer = 0.32;
              if (!playerVeh) {
                player.heading = throwYaw;
              }
              spawnMolotovProjectile(molotovProjectilesRef.current, {
                id: `${equippedThrowable}-${Date.now()}-${curThrowAmmo}`,
                kind: equippedThrowable,
                startX: launch.startX,
                startY: launch.startY,
                startZ: launch.startZ,
                vx: launch.vx,
                vy: launch.vy,
                vz: launch.vz,
                fromVehicleId: player.vehicleId,
              });
              audioRef.current.playMolotovThrow();
              if (rumbleAllowed) {
                triggerGamepadRumble(gp.index, 70, 0.24, 0.34);
              }
            }
          }

          stepMolotovSystem(molotovProjectilesRef.current, molotovZonesRef.current, player, vehicles, peds, simDt, {
            godMode: godModeRef.current,
            callbacks: {
              onShatter: (ev) => {
                const distToPlayer = Math.hypot(
                  lngToX(player.lng) - ev.x,
                  latToZ(player.lat) - ev.z
                );
                const earVol = Math.max(0.18, Math.min(1.0, 1.0 - distToPlayer / 68));
                if (ev.inWater) {
                  audioRef.current.playWaterSplash(earVol * 0.75);
                  if (gSettings.particles) {
                    const hitLL = metersXZToLatLng(ev.x, ev.z);
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 10, 4.2, '#e2e8f0', 'smoke', 2.4);
                  }
                } else {
                  audioRef.current.playMolotovShatter(earVol);
                  dynamicLightPool3d.triggerMolotovImpactFlash(ev.x, ev.y + 0.55, ev.z);
                  fireFx3d.spawnExplosionFireburst(ev.x, ev.y, ev.z);
                  const traumaBoost = Math.max(0, 0.26 * Math.max(0, 1 - distToPlayer / 32));
                  if (traumaBoost > 0.01) {
                    traumaRef.current = Math.min(0.85, traumaRef.current + traumaBoost);
                  }
                  if (gSettings.particles) {
                    const hitLL = metersXZToLatLng(ev.x, ev.z);
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 14, 7.6, '#fb923c', 'spark', 2.8);
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 8, 4.4, '#27272a', 'smoke', 3.0);
                  }
                }
              },
              onGrenadeBounce: (bx, _by, bz, speed) => {
                const distToPlayer = Math.hypot(
                  lngToX(player.lng) - bx,
                  latToZ(player.lat) - bz
                );
                if (distToPlayer < 48) {
                  const earVol = Math.max(0.12, Math.min(0.95, 1.0 - distToPlayer / 48));
                  audioRef.current.playGrenadeBounce(Math.min(1, 0.25 + speed * 0.08) * earVol);
                }
              },
              onGrenadeExplode: (ev) => {
                const distToPlayer = Math.hypot(
                  lngToX(player.lng) - ev.x,
                  latToZ(player.lat) - ev.z
                );
                const earInt = Math.max(0.18, Math.min(1.0, 1.0 - distToPlayer / 72));
                if (ev.inWater) {
                  audioRef.current.playWaterSplash(earInt * 0.9);
                  if (gSettings.particles) {
                    const hitLL = metersXZToLatLng(ev.x, ev.z);
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 14, 5.5, '#e2e8f0', 'smoke', 2.8);
                  }
                } else {
                  audioRef.current.playExplosion(earInt);
                  dynamicLightPool3d.triggerExplosionFlash(ev.x, ev.y + 0.65, ev.z);
                  fireFx3d.spawnExplosionFireburst(ev.x, ev.y, ev.z);
                  const traumaBoost = distToPlayer < 45 ? 0.78 * Math.pow(1 - distToPlayer / 45, 1.35) : 0;
                  traumaRef.current = Math.min(1.0, traumaRef.current + traumaBoost);
                  triggerExplosionCameraFeedback(
                    explosionCamRef.current,
                    ev.x,
                    ev.z,
                    lngToX(player.lng),
                    latToZ(player.lat),
                    52,
                    0.88
                  );
                  if (rumbleAllowed && distToPlayer < 32) {
                    const rScale = Math.max(0.2, 1 - distToPlayer / 32);
                    crashRumbleUntilMsRef.current = now + 340;
                    triggerGamepadRumble(gp.index, 300, 0.55 * rScale, 0.9 * rScale);
                  }
                  if (gSettings.particles) {
                    const hitLL = metersXZToLatLng(ev.x, ev.z);
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 22, 11.5, '#f97316', 'spark', 4.0);
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 14, 8.2, '#facc15', 'spark', 3.0);
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 14, 5.6, '#18181b', 'smoke', 4.2);
                  }
                  if (ev.playerBlastHit) {
                    showToast(
                      player.hp <= 0
                        ? '¡Moriste por la explosión de la granada!'
                        : `¡Granada! -${ev.playerBlastDamage} HP`,
                      2.1
                    );
                  }
                }
              },
              onIgniteVehicle: (v) => {
                if (playerVeh && v.id === playerVeh.id) {
                  showToast('¡El vehículo está en llamas! Sal antes de que explote', 2.8);
                }
              },
            },
          });

          weaponVisualStateRef.current.isAiming = st.isAimingNow || st.aimHoldTimer > 0;
          weaponVisualStateRef.current.activelyAiming = st.isAimingNow;
          weaponVisualStateRef.current.aimPitch = st.isAimingNow ? cameraPitchRef.current - 0.16 : 0;
          weaponVisualStateRef.current.recoil01 = st.recoilTimer / 0.16;
          weaponVisualStateRef.current.muzzleFlashActive = st.muzzleFlashTimer > 0;
          weaponVisualStateRef.current.molotovThrow01 = Math.min(1, st.molotovThrowAnimTimer / 0.32);

          if (playerVeh) {
            driveDistTraveledRef.current += Math.abs(playerVeh.speed) * simDt;
            const curX = lngToX(playerVeh.lng);
            const curZ = latToZ(playerVeh.lat);
            const curSurface = getSurfaceAtXZ(curX, curZ);
            const surfRumble = computeVehicleSurfaceRumble({
              surface: curSurface,
              prevSurface: prevDriveSurfaceRef.current,
              speedMs: playerVeh.speed,
              maxSpeedMs: playerVeh.maxSpeed,
              lateralSpeedMs: playerVeh.lateralSpeed,
              handbrake: Boolean(input.handbrake),
              vehicleKind: playerVeh.kind,
              distTraveledM: driveDistTraveledRef.current,
              suspVel: playerVeh.suspVel ?? 0,
            });
            prevDriveSurfaceRef.current = curSurface;

            if (rumbleAllowed && now >= crashRumbleUntilMsRef.current) {
              if (surfRumble.curbBump) {
                lastSurfaceRumbleMsRef.current = now;
                triggerGamepadRumble(
                  gp.index,
                  surfRumble.durationMs,
                  surfRumble.weakMagnitude,
                  surfRumble.strongMagnitude
                );
              } else if (
                (surfRumble.weakMagnitude > 0.015 || surfRumble.strongMagnitude > 0.015) &&
                now - lastSurfaceRumbleMsRef.current >= 75
              ) {
                lastSurfaceRumbleMsRef.current = now;
                triggerGamepadRumble(
                  gp.index,
                  surfRumble.durationMs,
                  surfRumble.weakMagnitude,
                  surfRumble.strongMagnitude
                );
              }
            }
          } else {
            prevDriveSurfaceRef.current = null;
            driveDistTraveledRef.current = 0;
          }

          stepBurningVehicles(vehicles, player, peds, simDt, {
            onIgnite: (v) => {
              if (playerVeh && v.id === playerVeh.id) {
                showToast('¡El vehículo está en llamas! Sal antes de que explote', 2.8);
              }
            },
            onExplosion: (ev) => {
              const distToPlayer = Math.hypot(
                lngToX(player.lng) - ev.x,
                latToZ(player.lat) - ev.z
              );
              const earInt = Math.max(0.18, Math.min(1.0, 1.0 - distToPlayer / 75));
              audioRef.current.playExplosion(earInt);
              triggerExplosionFear(ev.x, ev.z, peds, {
                buildings: CALDAS_BUILDINGS,
                isLineBlockedFn: isLineBlockedByBuildingXZ,
                onDialogue: (target, text, dur, cd) =>
                  setPedReactionDialogue(target, text, 'danger', dur, cd),
              });
              dynamicLightPool3d.triggerExplosionFlash(ev.x, ev.y + 0.65, ev.z);
              fireFx3d.spawnExplosionFireburst(ev.x, ev.y, ev.z);

              const traumaBoost = distToPlayer < 52 ? 0.95 * Math.pow(1 - distToPlayer / 52, 1.35) : 0;
              traumaRef.current = Math.min(1.0, traumaRef.current + traumaBoost);
              triggerExplosionCameraFeedback(
                explosionCamRef.current,
                ev.x,
                ev.z,
                lngToX(player.lng),
                latToZ(player.lat),
                65,
                1.0
              );

              if (rumbleAllowed && distToPlayer < 38) {
                const rScale = Math.max(0.2, 1 - distToPlayer / 38);
                crashRumbleUntilMsRef.current = now + 420;
                triggerGamepadRumble(gp.index, 380, 0.65 * rScale, 1.0 * rScale);
              }

              if (gSettings.particles) {
                particles3d.spawnBurst(ev.vehicle.lat, ev.vehicle.lng, 28, 13.5, '#f97316', 'spark', 4.6);
                particles3d.spawnBurst(ev.vehicle.lat, ev.vehicle.lng, 18, 9.2, '#facc15', 'spark', 3.4);
                particles3d.spawnBurst(ev.vehicle.lat, ev.vehicle.lng, 16, 6.4, '#18181b', 'smoke', 4.8);
              }

              if (ev.playerInsideKilled) {
                playerVeh = null;
                vehicleBannerRef.current = null;
                showToast('¡Moriste en la explosión del vehículo!', 2.6);
              } else if (ev.playerBlastHit) {
                showToast(
                  player.hp <= 0
                    ? '¡Moriste por la onda expansiva!'
                    : `¡Onda expansiva! -${ev.playerBlastDamage} HP`,
                  2.4
                );
              }
            },
          });
          playerVeh = findVehicleById(vehicles, player.vehicleId);
          if (!playerVeh && vehicleBannerRef.current) {
            vehicleBannerRef.current = null;
          }

          const prevWantedLevel = player.wantedLevel;
          const prevDispatchLeft = player.wantedDispatchLeft ?? 0;

          stepWantedDecay(player, simDt);

          const pursuitRes = stepPolicePursuitAndEscape(player, vehicles, peds, simDt);
          if (prevWantedLevel === 0 && player.wantedLevel >= 1 && (player.wantedDispatchLeft ?? 0) > 0) {
            showToast('¡Alerta policial! Patrullas en camino al área', 2.6);
          } else if (prevDispatchLeft > 0 && (player.wantedDispatchLeft ?? 0) <= 0 && player.wantedLevel >= 1) {
            showToast('¡Patrullas desplegadas! Persecución iniciada', 2.6);
          } else if (pursuitRes.enteredPassive) {
            showToast('Policía en búsqueda pasiva · Evita que te vea una patrulla', 3.0);
          } else if (pursuitRes.spottedAgain) {
            showToast('¡Una patrulla te vio en el área! Persecución activa', 2.8);
          } else if (pursuitRes.escaped) {
            audioRef.current.playMissionChime(true);
            showToast('Alerta policial desactivada · +$100', 3.4);
          }

          if (
            player.wantedLevel >= 1 &&
            player.wantedState === 'active' &&
            (player.wantedDispatchLeft ?? 0) <= 0
          ) {
            const desiredPolice = Math.min(6, Math.max(1, player.wantedLevel));
            let policeCount = 0;
            let healthyNearCount = 0;
            let farOrWrecked: Vehicle | null = null;
            for (let i = 0; i < vehicles.length; i++) {
              const v = vehicles[i];
              if (v.kind !== 'police' || v.occupiedBy === 'player' || v.onFire) continue;
              policeCount++;
              const dist = haversineMeters(v, player);
              if (v.hp > 0 && dist < 250) {
                healthyNearCount++;
              } else if (!farOrWrecked && !v.onFire && (dist >= 250 || (v.hp <= 0 && dist >= 90))) {
                farOrWrecked = v;
              }
            }

            if (healthyNearCount < desiredPolice && (farOrWrecked || policeCount < 8)) {
              const spawnPick = findOutOfViewPoliceSpawn({
                playerX: lngToX(player.lng),
                playerZ: latToZ(player.lat),
                playerHeading: player.heading,
                camX: camera.position.x,
                camZ: camera.position.z,
                camLookX: _lookTarget.x,
                camLookZ: _lookTarget.z,
                fovDeg: camera.fov,
                aspect: camera.aspect,
                existingVehicles: vehicles,
                minDistM: 92,
                maxDistM: 195,
              });

              const spawnNode =
                spawnPick?.node ??
                findNearestRoadNode(
                  metersXZToLatLng(
                    lngToX(player.lng) - Math.cos(player.heading) * 145,
                    latToZ(player.lat) - Math.sin(player.heading) * 145
                  )
                );
              const targetN = spawnPick?.targetNodeId ?? spawnNode.neighbors[0] ?? spawnNode.id;
              const initHeading =
                spawnPick?.initHeading ??
                Math.atan2(
                  latToZ(player.lat) - latToZ(spawnNode.lat),
                  lngToX(player.lng) - lngToX(spawnNode.lng)
                );

              const spawnSurfY = surfaceHeightAtXZ(lngToX(spawnNode.lng), latToZ(spawnNode.lat));
              if (farOrWrecked) {
                farOrWrecked.lat = spawnNode.lat;
                farOrWrecked.lng = spawnNode.lng;
                farOrWrecked.heading = initHeading;
                farOrWrecked.hp = farOrWrecked.maxHp;
                farOrWrecked.onFire = false;
                farOrWrecked.fireTimer = 0;
                farOrWrecked.exploded = false;
                farOrWrecked.waterDamaged = false;
                farOrWrecked.waterSubmergeTime = 0;
                farOrWrecked.inWater = false;
                farOrWrecked.driverDead = false;
                farOrWrecked.coastingDriverless = false;
                resetVehiclePanelDamage(farOrWrecked);
                farOrWrecked.brokenWindows = undefined;
                farOrWrecked.occupiedBy = 'npc';
                farOrWrecked.doorLocked = false;
                farOrWrecked.wasEverOccupied = true;
                farOrWrecked.driverHp = 110;
                farOrWrecked.sirenOn = true;
                farOrWrecked.speed = 22;
                farOrWrecked.lateralSpeed = 0;
                farOrWrecked.steerAngle = 0;
                farOrWrecked.pitchImpulse = 0;
                farOrWrecked.rollAngle = 0;
                farOrWrecked.suspOffset = 0;
                farOrWrecked.suspVel = 0;
                farOrWrecked.yawVel = 0;
                farOrWrecked.bodyY = spawnSurfY;
                farOrWrecked.verticalY = 0;
                farOrWrecked.verticalVel = 0;
                farOrWrecked.bodyPitch = 0;
                farOrWrecked.pitchVel = 0;
                farOrWrecked.bodyRoll = 0;
                farOrWrecked.rollVel = 0;
                farOrWrecked.wheelDroop = [0, 0, 0, 0];
                farOrWrecked.groundedWheelCount = 4;
                farOrWrecked.tractionLossTimer = 0;
                farOrWrecked.impactShudder = 0;
                farOrWrecked.impactStunTimer = 0;
                farOrWrecked.fallen = false;
                farOrWrecked.fallAngle = 0;
                farOrWrecked.fallAngularVel = 0;
                farOrWrecked.fallSide = undefined;
                farOrWrecked.aiTargetNodeId = targetN;
                farOrWrecked.aiPrevNodeId = spawnNode.id;
                farOrWrecked.aiPursuitRouteIds = undefined;
                farOrWrecked.aiPursuitRole = undefined;
                farOrWrecked.aiPursuitRouteTimer = 0;
                farOrWrecked.aiStuckTimer = 0;
                farOrWrecked.aiReverseTimer = 0;
                farOrWrecked.aiPoliceBoostTimer = 6.5;
                farOrWrecked.aiPoliceDisembarked = false;
              } else if (policeCount < 8) {
                const spec = VEHICLE_SPECS.police;
                const crewCount = rollPoliceCrewCount();
                vehicles.push({
                  id: `veh-cop-reinf-${nextPoliceSpawnIdRef.current++}`,
                  kind: 'police',
                  name: spec.name,
                  lat: spawnNode.lat,
                  lng: spawnNode.lng,
                  heading: initHeading,
                  speed: 22,
                  lateralSpeed: 0,
                  steerAngle: 0,
                  pitchImpulse: 0,
                  rollAngle: 0,
                  suspOffset: 0,
                  suspVel: 0,
                  yawVel: 0,
                  bodyY: spawnSurfY,
                  verticalY: 0,
                  verticalVel: 0,
                  bodyPitch: 0,
                  pitchVel: 0,
                  bodyRoll: 0,
                  rollVel: 0,
                  wheelDroop: [0, 0, 0, 0],
                  groundedWheelCount: 4,
                  maxSpeed: spec.maxSpeed,
                  accel: spec.accel,
                  turnRate: spec.turnRate,
                  lengthM: spec.lengthM,
                  widthM: spec.widthM,
                  mass: spec.mass,
                  hp: spec.hp,
                  maxHp: spec.hp,
                  frontDamage: 0,
                  rearDamage: 0,
                  sideDamage: 0,
                  smokeTimer: 0,
                  color: spec.colors[0],
                  accentColor: spec.accentColor,
                  occupiedBy: 'npc',
                  doorLocked: false,
                  wasEverOccupied: true,
                  driverHp: 110,
                  sirenOn: true,
                  hitFlash: 0,
                  doorOpenAngle: 0,
                  rightDoorOpenAngle: 0,
                  policeCrewCount: crewCount,
                  policeDriverPresent: true,
                  policePassengerPresent: crewCount === 2,
                  policeWaitingForCrew: false,
                  aiTargetNodeId: targetN,
                  aiPrevNodeId: spawnNode.id,
                  aiWaitTimer: 0,
                  aiPursuitRouteTimer: 0,
                  aiStuckTimer: 0,
                  aiReverseTimer: 0,
                  aiPoliceBoostTimer: 6.5,
                  aiPoliceDisembarked: false,
                });
              }
            }
          }

          const cwp = customWaypointRef.current;
          if (cwp) {
            cwp.routePath = updateGpsRouteProgress(cwp.routePath, player, cwp);
            if (haversineMeters(player, cwp) <= GPS_ARRIVAL_RADIUS_M) {
              customWaypointRef.current = null;
              minimapLiveRef.current.customWaypoint = null;
              setCustomWaypointUi(null);
              audioRef.current.playMissionChime(true);
              showToast(`¡Llegaste a ${cwp.label}!`, 3.0);
            }
          }

          const currentSector = getSectorName(player.lat, player.lng);
          if (currentSector !== lastSectorRef.current) {
            lastSectorRef.current = currentSector;
            const sxz = latLngToMetersXZ(player.lat, player.lng);
            zoneBannerRef.current = {
              info: {
                title: currentSector,
                altitudeM: Math.round(elevationMetersAtXZ(sxz.x, sxz.z)),
              },
              timer: 3.0,
            };
          }

          if (godModeRef.current) {
            player.hp = player.maxHp;
            player.stamina = 100;
            player.bustedProgress = 0;
            player.bustedDone = false;
            if (playerVeh && player.vehicleId === playerVeh.id) {
              playerVeh.hp = playerVeh.maxHp;
              playerVeh.onFire = false;
              playerVeh.waterDamaged = false;
            }
          }

          if (player.hp <= 0 || player.bustedDone || player.bustedProgress >= 1) {
            endReasonRef.current =
              player.bustedDone || player.bustedProgress >= 1 ? 'busted' : 'wasted';
            phaseRef.current = 'gameover';
            vehicleApproachRef.current = null;
            hijackSeqRef.current = null;
            document.exitPointerLock?.();
            syncBodyState('gameover');
            audioRef.current.silenceLoops();
            keysHeldRef.current = {};
            lookBehindRef.current = false;
            steerInputRef.current = 0;
          }

          puddleWetnessRef.current = stepPuddleWetness(
            puddleWetnessRef.current,
            lastRainAmountRef.current,
            simDt
          );
          const pNowXForPuddles = lngToX(player.lng);
          const pNowZForPuddles = latToZ(player.lat);
          puddleField3d.update(
            pNowXForPuddles,
            pNowZForPuddles,
            puddleWetnessRef.current,
            lastRainAmountRef.current,
            st.simTimeSec
          );

          if (puddleWetnessRef.current > 0.08 && gSettings.particles) {
            const wetLevel = puddleWetnessRef.current;
            const wheelCooldowns = wheelSplashCooldownsRef.current;
            for (let wi = 0; wi < wheelCooldowns.length; wi++) {
              if (wheelCooldowns[wi] > 0) wheelCooldowns[wi] = Math.max(0, wheelCooldowns[wi] - simDt);
            }
            if (footSplashCooldownRef.current > 0) {
              footSplashCooldownRef.current = Math.max(0, footSplashCooldownRef.current - simDt);
            }
            if (puddleAudioCooldownRef.current > 0) {
              puddleAudioCooldownRef.current = Math.max(0, puddleAudioCooldownRef.current - simDt);
            }

            const pActiveVeh = findVehicleById(vehicles, player.vehicleId);
            if (pActiveVeh && !pActiveVeh.inWater) {
              const vx = lngToX(pActiveVeh.lng);
              const vz = latToZ(pActiveVeh.lat);
              const vehAirborneH =
                pActiveVeh.bodyY !== undefined ? pActiveVeh.bodyY - surfaceHeightAtXZ(vx, vz) : 0;
              const vSpeed = Math.hypot(pActiveVeh.speed, pActiveVeh.lateralSpeed);
              if (vehAirborneH < 0.22 && vSpeed > 1.35) {
                const cosH = Math.cos(pActiveVeh.heading);
                const sinH = Math.sin(pActiveVeh.heading);
                const chassis = getVehicleChassisSpec(pActiveVeh.kind);
                const isMoto = pActiveVeh.kind === 'moto';
                let playedSoundThisTick = false;

                for (let wi = 0; wi < chassis.wheels.length; wi++) {
                  if (wheelCooldowns[wi] > 0) continue;
                  const wm = chassis.wheels[wi];
                  const wx = vx + cosH * wm.z - sinH * wm.x;
                  const wz = vz + sinH * wm.z + cosH * wm.x;
                  const puddleHit = puddleField3d.queryAtXZ(wx, wz, wetLevel);
                  if (!puddleHit.inPuddle) continue;

                  const splash = computePuddleSplashParams(
                    vSpeed,
                    true,
                    puddleHit.puddleFill01,
                    puddleHit.surfaceGroup,
                    isMoto,
                    puddleHit.puddleRadiusM
                  );
                  if (!splash.active) continue;

                  wheelCooldowns[wi] = splash.cooldownSec;
                  if (!playedSoundThisTick && puddleAudioCooldownRef.current <= 0) {
                    audioRef.current.playWaterSplash(splash.audioIntensity);
                    puddleAudioCooldownRef.current = 0.16;
                    playedSoundThisTick = true;
                  }

                  const fwdSign = pActiveVeh.speed >= 0 ? -1 : 1;
                  const sideSign = wm.x === 0 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(wm.x);
                  for (let k = 0; k < splash.count; k++) {
                    const spreadOut = splash.outVelocity * (0.45 + Math.random() * 0.75);
                    const spreadBack = Math.min(8.5, vSpeed * 0.24) * fwdSign;
                    const jitterAng = (Math.random() - 0.5) * 1.1;
                    const outX = (-sinH * sideSign) * spreadOut + cosH * (spreadBack + Math.sin(jitterAng) * 1.2);
                    const outZ = (cosH * sideSign) * spreadOut + sinH * (spreadBack + Math.cos(jitterAng) * 1.2);
                    particles3d.spawnAtXYZ(
                      wx + (Math.random() - 0.5) * 0.28,
                      puddleHit.puddleY + 0.06,
                      wz + (Math.random() - 0.5) * 0.28,
                      outX,
                      splash.upVelocity * (0.55 + Math.random() * 0.65),
                      outZ,
                      splash.lifeSec * (0.8 + Math.random() * 0.35),
                      splash.particleSize * (0.8 + Math.random() * 0.4),
                      k % 2 === 0 ? splash.primaryColorHex : splash.secondaryColorHex,
                      'spark'
                    );
                  }
                }
              }
            } else if (
              !pActiveVeh &&
              !player.swimming &&
              !player.inWater &&
              (player.verticalY ?? 0) < 0.12 &&
              player.speed > 1.05 &&
              footSplashCooldownRef.current <= 0
            ) {
              const puddleHit = puddleField3d.queryAtXZ(pNowXForPuddles, pNowZForPuddles, wetLevel);
              if (puddleHit.inPuddle) {
                const splash = computePuddleSplashParams(
                  player.speed,
                  false,
                  puddleHit.puddleFill01,
                  puddleHit.surfaceGroup,
                  false,
                  puddleHit.puddleRadiusM
                );
                if (splash.active) {
                  footSplashCooldownRef.current = splash.cooldownSec;
                  if (puddleAudioCooldownRef.current <= 0) {
                    audioRef.current.playWaterSplash(splash.audioIntensity);
                    puddleAudioCooldownRef.current = 0.16;
                  }
                  for (let k = 0; k < splash.count; k++) {
                    const ang = Math.random() * Math.PI * 2;
                    const spd = splash.outVelocity * (0.4 + Math.random() * 0.7);
                    particles3d.spawnAtXYZ(
                      pNowXForPuddles + (Math.random() - 0.5) * 0.25,
                      puddleHit.puddleY + 0.05,
                      pNowZForPuddles + (Math.random() - 0.5) * 0.25,
                      Math.cos(ang) * spd,
                      splash.upVelocity * (0.65 + Math.random() * 0.5),
                      Math.sin(ang) * spd,
                      splash.lifeSec,
                      splash.particleSize * (0.82 + Math.random() * 0.36),
                      k % 2 === 0 ? splash.primaryColorHex : splash.secondaryColorHex,
                      'spark'
                    );
                  }
                }
              }
            }

            // Nearby traffic puddle splashes
            const npcCooldowns = npcSplashCooldownsRef.current;
            for (let vi = 0; vi < vehicles.length; vi++) {
              const nv = vehicles[vi];
              if (nv.id === player.vehicleId || nv.hp <= 0 || nv.inWater) continue;
              const nvSpeed = Math.abs(nv.speed);
              if (nvSpeed < 2.4) continue;
              const nvx = lngToX(nv.lng);
              const nvz = latToZ(nv.lat);
              const dSq =
                (nvx - pNowXForPuddles) * (nvx - pNowXForPuddles) +
                (nvz - pNowZForPuddles) * (nvz - pNowZForPuddles);
              if (dSq > 55 * 55) continue;
              const nextAllowedAt = npcCooldowns.get(nv.id) ?? 0;
              if (st.simTimeSec < nextAllowedAt) continue;

              const cosN = Math.cos(nv.heading);
              const sinN = Math.sin(nv.heading);
              const rearX = nvx - cosN * (nv.lengthM * 0.34);
              const rearZ = nvz - sinN * (nv.lengthM * 0.34);
              const puddleHit = puddleField3d.queryAtXZ(rearX, rearZ, wetLevel);
              if (!puddleHit.inPuddle) continue;

              const splash = computePuddleSplashParams(
                nvSpeed,
                true,
                puddleHit.puddleFill01,
                puddleHit.surfaceGroup,
                nv.kind === 'moto',
                puddleHit.puddleRadiusM
              );
              if (!splash.active) continue;
              npcCooldowns.set(nv.id, st.simTimeSec + Math.max(0.14, splash.cooldownSec * 1.4));
              const burstCount = Math.min(4, splash.count);
              for (let k = 0; k < burstCount; k++) {
                const side = k % 2 === 0 ? -1 : 1;
                const spreadOut = splash.outVelocity * (0.4 + Math.random() * 0.6);
                particles3d.spawnAtXYZ(
                  rearX - sinN * side * (nv.widthM * 0.35),
                  puddleHit.puddleY + 0.06,
                  rearZ + cosN * side * (nv.widthM * 0.35),
                  -sinN * side * spreadOut - cosN * 1.2,
                  splash.upVelocity * (0.55 + Math.random() * 0.45),
                  cosN * side * spreadOut - sinN * 1.2,
                  splash.lifeSec,
                  splash.particleSize * 0.9,
                  k % 2 === 0 ? splash.primaryColorHex : splash.secondaryColorHex,
                  'spark'
                );
              }
            }
            if (npcCooldowns.size > 160) {
              npcCooldowns.clear();
            }
          }

          particles3d.stepAndSync(simDt);
          bulletDecals3d.stepAndSync(simDt, vehicles);

          // Dynamic Caldasrotten NPC & traffic bubble streaming centered around player position & density settings
          const streamTracker = lastStreamRef.current;
          streamTracker.timer += simDt;
          const pNowX = lngToX(player.lng);
          const pNowZ = latToZ(player.lat);
          const movedFar =
            Math.hypot(pNowX - streamTracker.x, pNowZ - streamTracker.z) > 22;
          const densityKey = `${budgets.npcVehicleTarget}|${budgets.pedTarget}|${budgets.vehicleDespawnDistM}`;
          if (
            streamTracker.timer >= 0.65 ||
            movedFar ||
            streamTracker.densityKey !== densityKey
          ) {
            streamTracker.timer = 0;
            streamTracker.x = pNowX;
            streamTracker.z = pNowZ;
            streamTracker.densityKey = densityKey;
            syncWorldPopulationBubble(
              player,
              vehicles,
              peds,
              {
                targetNpcVehicles: budgets.npcVehicleTarget,
                targetPeds: budgets.pedTarget,
                vehicleDespawnDistM: budgets.vehicleDespawnDistM,
                vehicleSpawnMinM: budgets.vehicleSpawnMinM,
                vehicleSpawnMaxM: budgets.vehicleSpawnMaxM,
                pedDespawnDistM: budgets.pedDespawnDistM,
                pedSpawnMinM: budgets.pedSpawnMinM,
                pedSpawnMaxM: budgets.pedSpawnMaxM,
              },
              streamIdCounterRef.current
            );
          }

          if (phaseRef.current === 'playing' && !modalPaused) {
            const sirenSpatial = computeSirenSpatialMix(
              vehicles,
              pNowX,
              pNowZ,
              activeCamYaw,
              135
            );
            const skidIntensity = playerVeh
              ? Math.min(
                  1,
                  Math.max(
                    playerVeh.handbraking && Math.abs(playerVeh.speed) > 4 ? 0.85 : 0,
                    playerVeh.braking && !playerVeh.reversing && Math.abs(playerVeh.speed) > 13.5
                      ? Math.min(0.68, ((Math.abs(playerVeh.speed) - 13.5) / 24) * 0.68)
                      : 0,
                    Math.max(0, Math.abs(playerVeh.lateralSpeed) - 2.6) / 6.5
                  )
                )
              : 0;
            f.audioShouldPlay = true;
            f.audioHasEngine = Boolean(playerVeh && !playerVeh.waterDamaged);
            f.audioSpeed = playerVeh ? playerVeh.speed : 0;
            f.audioSirenSpatial = sirenSpatial;
            f.audioSimDt = simDt;
            f.audioRpmNorm = playerVeh?.rpmNorm ?? 0.2;
            f.audioSkidIntensity = skidIntensity;
            f.audioIsMoto = playerVeh?.kind === 'moto';
          } else {
            f.audioShouldPlay = false;
          }
        } else {
          f.audioShouldPlay = false;
        }
      }
  }

  private updateCamera(dt: number): void {
    const f = this.frame;
    const st = this.st;
    const {
      phase, player, vehicles, peds, weather,
      dialogueGoodEdge, dialogueBadEdge, gpB, gp, gpEdges, inMenuContext, gpUsingLook, inVehicleNow,
      wMods, frameSimDt, timeSec, gSettings, budgets,
    } = f;
    const {
      camera, _targetWorld, _camDesired, _lookTarget, _camFwd, _pedDir,
      _aimWorldTarget, _aimRayDir, _aimRayOrigin, _muzzleWorld, _slopeScratch, autoAimState,
      computeLiveCrosshairTarget, isPcActionHeld,
    } = this;
    const {
      speechBubbleRefs,
      speechBoxRefs,
      speechTailRefs,
      speechSizerRefs,
      speechMsgWrapRefs,
      speechTextRefs,
      speechCaretRefs,
      speechRoleRefs,
      zTargetActiveRef,
      zTargetLockedPedIdRef,
      zTargetDofElRef,
      zTargetDofMaskKeyRef,
      zTargetDofActiveRef,
      zTargetDofHideTimerRef,
      playerBubbleElRef,
      playerBubbleBoxRef,
      playerBubbleTagRef,
      playerBubbleSizerRef,
      playerBubbleTextRef,
      playerBubbleCaretRef,
      playerBubbleTailRef,
      playerTypewriterCacheRef,
      playerLastUtteranceIdRef,
      npcTypewriterCachesRef,
      npcLastBubbleKeysRef,
      setMapModalOpen,
      setSettingsModalOpen,
      setPerfTelemetry,
      setCustomWaypointUi,
      mapModalOpenRef,
      settingsModalOpenRef,
      devMenuOpenRef,
      settingsCapturingRef,
      noclipRef,
      noclipSpeedRef,
      godModeRef,
      weatherRigRef,
      dynamicLightPool3dRef,
      fireFx3dRef,
      molotovProjectilesRef,
      molotovZonesRef,
      molotovArcScratchRef,
      molotovAimPreviewActiveRef,
      hijackSeqRef,
      vehicleApproachRef,
      exitSeqRef,
      policeArrestSeqRef,
      arrestQteElRef,
      arrestQteRingRef,
      arrestQteTimeRingRef,
      arrestQteKeyRef,
      arrestQteLabelRef,
      arrestQteTimeRef,
      arrestQteIconRefs,
      arrestQteLastIconRef,
      arrestQteBounceRef,
      lastKbmKindRef,
      graphicsSettingsRef,
      pcControlsRef,
      gamepadControlsRef,
      budgetsRef,
      isSoftwareGlRef,
      perfTelemetryRef,
      streamIdCounterRef,
      lastStreamRef,
      phaseRef,
      cameraPresetRef,
      chaseCamStateRef,
      userOrbitOffsetRef,
      cameraPitchRef,
      cameraZoomOffsetRef,
      orbitIdleTimeRef,
      lookBehindRef,
      headlightsManualRef,
      steerInputRef,
      throttleInputRef,
      draggingLookRef,
      mouseAimMovedRef,
      playerRef,
      vehiclesRef,
      pedestriansRef,
      trafficSignalPolesRef,
      customWaypointRef,
      placesRef,
      minimapLiveRef,
      weatherRef,
      audioRef,
      radioPlayerRef,
      worldPropsRef,
      maxAnisotropyRef,
      particles3dRef,
      puddleField3dRef,
      puddleWetnessRef,
      lastRainAmountRef,
      footSplashCooldownRef,
      puddleAudioCooldownRef,
      wheelSplashCooldownsRef,
      npcSplashCooldownsRef,
      bulletDecals3dRef,
      wheelLastPointerRef,
      radioWheelSyncedRef,
      topThrowableRef,
      setWeaponWheelUi,
      weaponWheelRef,
      setRadioWheelUi,
      radioWheelRef,
      mouseButtonsHeldRef,
      mouseButtonJustPressedRef,
      reloadRequestedRef,
      quickWeaponBadgeRef,
      weaponVisualStateRef,
      traumaRef,
      explosionCamRef,
      elapsedSecRef,
      stolenCountRef,
      endReasonRef,
      toastRef,
      vehicleBannerRef,
      zoneBannerRef,
      lastSectorRef,
      nextPoliceSpawnIdRef,
      keysHeldRef,
      justPressedRef,
      gamepadIndexRef,
      gamepadEdgeTrackerRef,
      gamepadMenuRepeaterRef,
      gamepadStatusRef,
      prevDriveSurfaceRef,
      driveDistTraveledRef,
      lastSurfaceRumbleMsRef,
      crashRumbleUntilMsRef,
      activeInputDeviceRef,
      lastRumbleDeviceRef,
      forceHudSyncRef,
      showToast,
      syncBodyState,
      resetWorld,
      startGame,
      togglePause,
      handleCycleCamera,
      handleOpenMap,
      triggerQuickWeaponCycle,
      switchTopThrowable,
      inputControllerRef,
      actionsRef,
    } = this.cb;
      if (phase === 'title') {
        const orbitAngle = timeSec * 0.14 + 0.55;
        const rad = 64;
        _targetWorld.set(-14, 6, 0);
        _camDesired.set(Math.cos(orbitAngle) * rad, 22, Math.sin(orbitAngle) * rad);
        camera.position.lerp(_camDesired, Math.min(1, dt * 3));
        camera.lookAt(_targetWorld);
        camera.updateMatrixWorld();
      } else if (phase === 'playing') {
        const activeVeh = findVehicleById(vehicles, player.vehicleId);
        const focusLat = activeVeh ? activeVeh.lat : player.lat;
        const focusLng = activeVeh ? activeVeh.lng : player.lng;
        const pxz = latLngToMetersXZ(focusLat, focusLng);
        const pgy = surfaceHeightAtXZ(pxz.x, pxz.z);
        const noclipActiveNow = noclipRef.current;
        const targetWorldY = noclipActiveNow
          ? activeVeh
            ? activeVeh.bodyY ?? pgy
            : pgy + (player.verticalY ?? 0)
          : activeVeh
            ? Math.max(pgy, activeVeh.bodyY ?? pgy)
            : pgy + (player.verticalY ?? 0) * 0.45;
        _targetWorld.set(pxz.x, targetWorldY, pxz.z);

        let terrainSlopePitch = 0;
        if (activeVeh && !noclipActiveNow) {
          getTerrainSlopeXZInPlace(pxz.x, pxz.z, activeVeh.heading, _slopeScratch);
          terrainSlopePitch = _slopeScratch.pitch;
        }

        const lookBehindNow = lookBehindRef.current || isGamepadInputHeld(gp, gpB.lookBehind);
        const activeAimGpBinding = activeVeh ? gpB.vehicleAim : gpB.onFootAim;
        const gpAimHeldNow = gp.connected && isGamepadInputHeld(gp, activeAimGpBinding);
        const pcAimHeldNow = isPcActionHeld('aim');
        if (!st.isAimingNow && !st.unarmedZTargetNow) {
          mouseAimMovedRef.current = 0;
        }
        const manualLookBreakNow =
          st.unarmedZTargetNow || gpAimHeldNow
            ? false
            : pcAimHeldNow && mouseAimMovedRef.current > 10;
        camera.getWorldDirection(_aimRayDir);
        const pitchBiasNow =
          chaseCamStateRef.current.aimBlend * (cameraPresetRef.current === 'far' ? 0.035 : 0.05) +
          (activeVeh && cameraPresetRef.current !== 'hood'
            ? -chaseCamStateRef.current.smoothSlopePitch * 0.45
            : 0);
        const aimOrZTargetNow = phase === 'playing' && (st.isAimingNow || st.unarmedZTargetNow);
        const autoAimOut = stepAutoAim(autoAimState, {
          isAiming: aimOrZTargetNow,
          eligibleDevice:
            (gpAimHeldNow || pcAimHeldNow) &&
            !inMenuContext &&
            !weaponWheelRef.current.open &&
            !radioWheelRef.current.open &&
            !lookBehindNow,
          rightStickX: gp.lookX,
          rightStickY: gp.lookY,
          manualBreak: manualLookBreakNow,
          shooterX: pxz.x,
          shooterY: targetWorldY + (activeVeh ? 1.15 : 1.32),
          shooterZ: pxz.z,
          chaseCamYaw: chaseCamStateRef.current.yaw,
          userOrbitOffset: userOrbitOffsetRef.current,
          cameraPitch: cameraPitchRef.current,
          pitchBias: pitchBiasNow,
          cam: {
            camX: camera.position.x,
            camY: camera.position.y,
            camZ: camera.position.z,
            fwdX: _aimRayDir.x,
            fwdY: _aimRayDir.y,
            fwdZ: _aimRayDir.z,
          },
          peds,
          dt,
          minRangeM: st.unarmedZTargetNow ? 0.55 : undefined,
          maxRangeM: st.unarmedZTargetNow ? 12.0 : undefined,
          maxConeRad: st.unarmedZTargetNow ? 0.95 : undefined,
          smoothRate: st.unarmedZTargetNow ? 2.6 : 10.5,
          blendRate: st.unarmedZTargetNow ? 2.2 : 10.5,
          easeIn: st.unarmedZTargetNow,
          groundHeightFn: noclipActiveNow ? () => targetWorldY : surfaceHeightAtXZ,
        });
        const zTargetLockActive = Boolean(
          st.unarmedZTargetNow && !activeVeh && autoAimOut.applied
        );
        const gunAutoAimActive = Boolean(
          !st.unarmedZTargetNow && st.isAimingNow && autoAimOut.applied
        );
        st.zTargetLockedNow = zTargetLockActive;
        zTargetActiveRef.current = zTargetLockActive;
        zTargetLockedPedIdRef.current = zTargetLockActive
          ? (autoAimOut.targetId ?? null)
          : null;

        if (zTargetLockActive && !inMenuContext) {
          const gpDialogueGood = gp.connected && gpEdges.boardVehicle;
          const gpDialogueBad = gp.connected && gpEdges.missionOrBack;
          const chosenDialogue: ZTargetDialogueChoice | null =
            dialogueGoodEdge || gpDialogueGood
              ? 'good'
              : dialogueBadEdge || gpDialogueBad
              ? 'bad'
              : null;
          if (chosenDialogue) {
            const targetId = autoAimOut.targetId ?? null;
            if (targetId) {
              const targetPed = peds.find((p) => p.id === targetId);
              if (targetPed && targetPed.state !== 'ko') {
                triggerContextualZTargetDialogue(_playerSpeechState, chosenDialogue, targetPed);
              }
            } else {
              triggerZTargetDialogueChoice(_playerSpeechState, chosenDialogue, null);
            }
          }
        }
        stepPlayerSpeechState(_playerSpeechState, frameSimDt);

        const safeCamDt = Math.max(0.001, Math.min(0.05, dt));
        if (zTargetLockActive) {
          st.zTargetWorldX = autoAimOut.targetX;
          st.zTargetWorldY = autoAimOut.targetY;
          st.zTargetWorldZ = autoAimOut.targetZ;

          // Step the critically damped cinematic target tracker (gives weighted delayed follow)
          stepZTargetCinematicTracker(_zTargetCamState, {
            dt: safeCamDt,
            targetId: autoAimOut.targetId ?? 'locked',
            targetX: autoAimOut.targetX,
            targetY: autoAimOut.targetY,
            targetZ: autoAimOut.targetZ,
            seedX: st.hasLastZLook
              ? st.lastZLookX
              : camera.position.x + _aimRayDir.x * Math.max(2.0, Math.hypot(autoAimOut.targetX - pxz.x, autoAimOut.targetZ - pxz.z)),
            seedY: st.hasLastZLook ? st.lastZLookY : autoAimOut.targetY,
            seedZ: st.hasLastZLook
              ? st.lastZLookZ
              : camera.position.z + _aimRayDir.z * Math.max(2.0, Math.hypot(autoAimOut.targetX - pxz.x, autoAimOut.targetZ - pxz.z)),
          });

          // Player body still turns responsively toward the real live target
          const zBearing = Math.atan2(autoAimOut.targetZ - pxz.z, autoAimOut.targetX - pxz.x);
          const zDiff = normalizeAngle(zBearing - player.heading);
          player.heading = normalizeAngle(
            player.heading + zDiff * (1 - Math.exp(-6.2 * Math.max(0.001, frameSimDt)))
          );

          // Camera orbit & pitch follow the LAGGED cinematic target with S-curve entry ease (zero initial wrench!)
          const zEntryEase = smoothstep01(_zTargetCamState.entryProgress);
          const ldx = _zTargetCamState.lagX - pxz.x;
          const ldy = _zTargetCamState.lagY - (targetWorldY + 1.32);
          const ldz = _zTargetCamState.lagZ - pxz.z;
          const lHoriz = Math.hypot(ldx, ldz);
          const desiredLagYaw = Math.atan2(ldz, ldx);
          const desiredLagOrbit = normalizeAngle(desiredLagYaw - chaseCamStateRef.current.yaw);
          const desiredLagPitch = THREE.MathUtils.clamp(
            -Math.atan2(ldy, Math.max(0.001, lHoriz)) - pitchBiasNow,
            -0.55,
            0.78
          );
          const zOrbitRate = 1.15 + 2.55 * zEntryEase;
          const zOrbitAlpha = 1 - Math.exp(-zOrbitRate * safeCamDt);
          const lagYawDelta = normalizeAngle(desiredLagOrbit - userOrbitOffsetRef.current);
          userOrbitOffsetRef.current = normalizeAngle(
            userOrbitOffsetRef.current + lagYawDelta * zOrbitAlpha
          );
          cameraPitchRef.current = THREE.MathUtils.clamp(
            cameraPitchRef.current + (desiredLagPitch - cameraPitchRef.current) * zOrbitAlpha,
            -0.55,
            0.78
          );
          orbitIdleTimeRef.current = 0;
        } else if (gunAutoAimActive) {
          orbitIdleTimeRef.current = 0;
        }

        const camOut = stepChaseCamera(chaseCamStateRef.current, {
          targetX: _targetWorld.x,
          targetY: _targetWorld.y,
          targetZ: _targetWorld.z,
          heading: activeVeh ? activeVeh.heading : player.heading,
          speed: activeVeh ? Math.abs(activeVeh.speed) : player.speed,
          signedSpeed: activeVeh ? activeVeh.speed : player.speed,
          lateralSpeed: activeVeh ? activeVeh.lateralSpeed : 0,
          longAccel: activeVeh ? (activeVeh.longAccel ?? 0) : 0,
          handbraking: Boolean(activeVeh?.handbraking),
          surface: activeVeh ? getSurfaceAtXZ(pxz.x, pxz.z) : undefined,
          inVehicle: Boolean(activeVeh),
          isMoto: activeVeh?.kind === 'moto',
          preset: cameraPresetRef.current,
          userOrbitOffset: userOrbitOffsetRef.current,
          cameraPitch: cameraPitchRef.current,
          zoomOffset: cameraZoomOffsetRef.current,
          lookBehind: lookBehindNow,
          orbitIdleTime: orbitIdleTimeRef.current,
          onFootMoveFwd: activeVeh ? undefined : st.onFootMoveFwdNow,
          slopePitch: terrainSlopePitch,
          draggingLook: draggingLookRef.current.active || gpUsingLook || autoAimOut.applied,
          trauma: traumaRef.current,
          explosionFeedback: explosionCamRef.current,
          timeSec,
          dt,
          groundHeightFn: noclipActiveNow ? () => -100 : surfaceHeightAtXZ,
          disableWallCollision: noclipActiveNow,
          isAiming: st.isAimingNow,
          zTargetActive: zTargetLockActive,
          zTargetShoulderOverride: zTargetLockActive ? _zTargetCamState.smoothShoulderM : undefined,
          zTargetHeightBoost: zTargetLockActive ? _zTargetCamState.smoothLiftM : 0,
          motoLeanRad: activeVeh?.kind === 'moto' ? (activeVeh.rollAngle ?? 0) : 0,
          motoWheelie01: activeVeh?.kind === 'moto' ? (activeVeh.motoWheelie ?? 0) : 0,
          motoTuck01: activeVeh?.kind === 'moto' ? (activeVeh.motoTuck ?? 0) : 0,
          airborneHeight:
            activeVeh && (activeVeh.wasAirborne || (activeVeh.verticalY ?? 0) > 0.25)
              ? Math.max(0, (activeVeh.bodyY ?? pgy) - pgy)
              : 0,
        });

        userOrbitOffsetRef.current = camOut.nextUserOrbitOffset;

        // Post-wall-clamp Z-target occlusion guarantee: ensures the player can NEVER block the target
        if (zTargetLockActive && !activeVeh && cameraPresetRef.current !== 'hood') {
          const cFwdX = Math.cos(camOut.effectiveYaw);
          const cFwdZ = Math.sin(camOut.effectiveYaw);
          const cRightX = -cFwdZ;
          const cRightZ = cFwdX;
          const safeCam = resolveZTargetUnoccludedCameraPos(_zTargetCamState, {
            baseCamX: camOut.camX,
            baseCamY: camOut.camY,
            baseCamZ: camOut.camZ,
            baseShoulderM: chaseCamStateRef.current.shoulderOffset,
            playerX: pxz.x,
            playerBaseY: targetWorldY,
            playerZ: pxz.z,
            rawTargetX: autoAimOut.targetX,
            rawTargetY: autoAimOut.targetY,
            rawTargetZ: autoAimOut.targetZ,
            lagTargetX: _zTargetCamState.lagX,
            lagTargetY: _zTargetCamState.lagY,
            lagTargetZ: _zTargetCamState.lagZ,
            rightX: cRightX,
            rightZ: cRightZ,
            dt: safeCamDt,
            isPointBlockedFn: noclipActiveNow
              ? undefined
              : (wx, wz) => {
                  const cols = queryStaticCollidersNear(wx, wz, 0.9);
                  for (let ci = 0; ci < cols.length; ci++) {
                    const c = cols[ci];
                    if (c.kind === 'circle') {
                      if (Math.hypot(wx - c.x, wz - c.z) < c.radius + 0.48) return true;
                    } else if (c.kind === 'box') {
                      if (
                        Math.abs(wx - c.x) < c.halfW + 0.48 &&
                        Math.abs(wz - c.z) < c.halfD + 0.48
                      ) {
                        return true;
                      }
                    } else if (Math.hypot(wx - c.x, wz - c.z) < c.radius * 0.85) {
                      return true;
                    }
                  }
                  return false;
                },
            groundHeightFn: noclipActiveNow ? () => -100 : surfaceHeightAtXZ,
          });
          camOut.camX = safeCam.camX;
          camOut.camY = safeCam.camY;
          camOut.camZ = safeCam.camZ;
          // Keep chase camera shoulder state synchronized so releasing Z-target never jumps
          chaseCamStateRef.current.shoulderOffset = safeCam.appliedShoulderM;
        }
        camera.position.set(camOut.camX, camOut.camY, camOut.camZ);

        // Smoothly ease the Z-targeting look framing offset (S-curve entry & gentle exit decay)
        if (zTargetLockActive) {
          st.gunLockBlend = 0;
          st.gunLockedTargetId = null;
          st.hasGunRenderedDir = false;
          // Frame the LAGGED cinematic target opposite the active shoulder so the player never overlaps it
          const zLook = computeZTargetLookPoint(
            pxz.x,
            targetWorldY + 1.25,
            pxz.z,
            _zTargetCamState.lagX,
            _zTargetCamState.lagY,
            _zTargetCamState.lagZ,
            0.42 * _zTargetCamState.shoulderSide
          );
          st.lastZLookX = zLook.lookX;
          st.lastZLookY = zLook.lookY;
          st.lastZLookZ = zLook.lookZ;
          st.hasLastZLook = true;
          const targetLookBlend = smoothstep01(_zTargetCamState.entryProgress);
          st.zTargetLookBlend +=
            (targetLookBlend - st.zTargetLookBlend) * (1 - Math.exp(-8.0 * safeCamDt));
        } else {
          st.zTargetLookBlend = Math.max(0, st.zTargetLookBlend - safeCamDt / 0.36);
          if (st.zTargetLookBlend < 0.004) {
            st.zTargetLookBlend = 0;
            st.hasLastZLook = false;
            resetZTargetCameraState(_zTargetCamState);
          }
        }

        if (gunAutoAimActive) {
          // Pure constant-deceleration direction glide directly from camera->freeLook to camera->target:
          // zero dizzying acceleration ramp, zero double-compounding, zero shoulder parallax bug.
          const gdx = autoAimOut.targetX - camOut.camX;
          const gdy = autoAimOut.targetY - camOut.camY;
          const gdz = autoAimOut.targetZ - camOut.camZ;
          const gLen = Math.hypot(gdx, gdy, gdz) || 1;
          const goalDX = gdx / gLen;
          const goalDY = gdy / gLen;
          const goalDZ = gdz / gLen;

          if (st.gunLockedTargetId !== autoAimOut.targetId) {
            if (st.hasGunRenderedDir) {
              st.gunStartDirX = st.gunRenderedDirX;
              st.gunStartDirY = st.gunRenderedDirY;
              st.gunStartDirZ = st.gunRenderedDirZ;
            } else {
              const sdx = camOut.lookX - camOut.camX;
              const sdy = camOut.lookY - camOut.camY;
              const sdz = camOut.lookZ - camOut.camZ;
              const sLen = Math.hypot(sdx, sdy, sdz) || 1;
              st.gunStartDirX = sdx / sLen;
              st.gunStartDirY = sdy / sLen;
              st.gunStartDirZ = sdz / sLen;
            }
            st.gunLockedTargetId = autoAimOut.targetId;
            st.gunLockBlend = 0;
          }

          st.gunLockBlend += (1 - st.gunLockBlend) * (1 - Math.exp(-11.0 * safeCamDt));
          if (st.gunLockBlend > 0.997) st.gunLockBlend = 1;

          const rdx = st.gunStartDirX + (goalDX - st.gunStartDirX) * st.gunLockBlend;
          const rdy = st.gunStartDirY + (goalDY - st.gunStartDirY) * st.gunLockBlend;
          const rdz = st.gunStartDirZ + (goalDZ - st.gunStartDirZ) * st.gunLockBlend;
          const rLen = Math.hypot(rdx, rdy, rdz) || 1;
          st.gunRenderedDirX = rdx / rLen;
          st.gunRenderedDirY = rdy / rLen;
          st.gunRenderedDirZ = rdz / rLen;
          st.hasGunRenderedDir = true;

          // Keep orbit & pitch matched strictly to rendered ray so camera stays behind player & exit has zero jump
          const rHoriz = Math.hypot(st.gunRenderedDirX, st.gunRenderedDirZ);
          if (rHoriz > 0.05) {
            userOrbitOffsetRef.current = normalizeAngle(
              Math.atan2(st.gunRenderedDirZ, st.gunRenderedDirX) - chaseCamStateRef.current.yaw
            );
            cameraPitchRef.current = THREE.MathUtils.clamp(
              -Math.atan2(st.gunRenderedDirY, rHoriz) - pitchBiasNow,
              -0.65,
              0.85
            );
          }

          _lookTarget.set(
            camOut.camX + st.gunRenderedDirX * gLen,
            camOut.camY + st.gunRenderedDirY * gLen,
            camOut.camZ + st.gunRenderedDirZ * gLen
          );
          camera.lookAt(_lookTarget);
        } else if (st.zTargetLookBlend > 0 && st.hasLastZLook) {
          st.gunLockBlend = 0;
          st.gunLockedTargetId = null;
          st.hasGunRenderedDir = false;
          const bEase = st.zTargetLookBlend * st.zTargetLookBlend * (3 - 2 * st.zTargetLookBlend);
          _lookTarget.set(
            camOut.lookX + (st.lastZLookX - camOut.lookX) * bEase,
            camOut.lookY + (st.lastZLookY - camOut.lookY) * bEase,
            camOut.lookZ + (st.lastZLookZ - camOut.lookZ) * bEase
          );
          camera.lookAt(_lookTarget);
        } else {
          st.gunLockBlend = 0;
          st.gunLockedTargetId = null;
          st.hasGunRenderedDir = false;
          _lookTarget.set(camOut.lookX, camOut.lookY, camOut.lookZ);
          camera.lookAt(_lookTarget);
        }
        if (camOut.rollRad !== 0) {
          camera.rotateZ(camOut.rollRad);
        }

        if (Math.abs(camera.fov - camOut.fov) > 0.03) {
          camera.fov = camOut.fov;
          camera.updateProjectionMatrix();
        }
        camera.updateMatrixWorld();
      }
  }

  private syncScene(dt: number): void {
    const f = this.frame;
    const st = this.st;
    const {
      phase, player, vehicles, peds, weather,
      wMods, frameSimDt, gSettings, budgets,
    } = f;
    const {
      isSoftwareGl, scene, camera, renderer, envCubemaps, weatherRig, worldProps,
      _targetWorld, _pxzScratch, _nearbyRingScratch,
      fireFx3d, dynamicLightPool3d, syncEntitiesToScene,
    } = this;
    const {
      speechBubbleRefs,
      speechBoxRefs,
      speechTailRefs,
      speechSizerRefs,
      speechMsgWrapRefs,
      speechTextRefs,
      speechCaretRefs,
      speechRoleRefs,
      zTargetActiveRef,
      zTargetLockedPedIdRef,
      zTargetDofElRef,
      zTargetDofMaskKeyRef,
      zTargetDofActiveRef,
      zTargetDofHideTimerRef,
      playerBubbleElRef,
      playerBubbleBoxRef,
      playerBubbleTagRef,
      playerBubbleSizerRef,
      playerBubbleTextRef,
      playerBubbleCaretRef,
      playerBubbleTailRef,
      playerTypewriterCacheRef,
      playerLastUtteranceIdRef,
      npcTypewriterCachesRef,
      npcLastBubbleKeysRef,
      setMapModalOpen,
      setSettingsModalOpen,
      setPerfTelemetry,
      setCustomWaypointUi,
      mapModalOpenRef,
      settingsModalOpenRef,
      devMenuOpenRef,
      settingsCapturingRef,
      noclipRef,
      noclipSpeedRef,
      godModeRef,
      weatherRigRef,
      dynamicLightPool3dRef,
      fireFx3dRef,
      molotovProjectilesRef,
      molotovZonesRef,
      molotovArcScratchRef,
      molotovAimPreviewActiveRef,
      hijackSeqRef,
      vehicleApproachRef,
      exitSeqRef,
      policeArrestSeqRef,
      arrestQteElRef,
      arrestQteRingRef,
      arrestQteTimeRingRef,
      arrestQteKeyRef,
      arrestQteLabelRef,
      arrestQteTimeRef,
      arrestQteIconRefs,
      arrestQteLastIconRef,
      arrestQteBounceRef,
      lastKbmKindRef,
      graphicsSettingsRef,
      pcControlsRef,
      gamepadControlsRef,
      budgetsRef,
      isSoftwareGlRef,
      perfTelemetryRef,
      streamIdCounterRef,
      lastStreamRef,
      phaseRef,
      cameraPresetRef,
      chaseCamStateRef,
      userOrbitOffsetRef,
      cameraPitchRef,
      cameraZoomOffsetRef,
      orbitIdleTimeRef,
      lookBehindRef,
      headlightsManualRef,
      steerInputRef,
      throttleInputRef,
      draggingLookRef,
      mouseAimMovedRef,
      playerRef,
      vehiclesRef,
      pedestriansRef,
      trafficSignalPolesRef,
      customWaypointRef,
      placesRef,
      minimapLiveRef,
      weatherRef,
      audioRef,
      radioPlayerRef,
      worldPropsRef,
      maxAnisotropyRef,
      particles3dRef,
      puddleField3dRef,
      puddleWetnessRef,
      lastRainAmountRef,
      footSplashCooldownRef,
      puddleAudioCooldownRef,
      wheelSplashCooldownsRef,
      npcSplashCooldownsRef,
      bulletDecals3dRef,
      wheelLastPointerRef,
      radioWheelSyncedRef,
      topThrowableRef,
      setWeaponWheelUi,
      weaponWheelRef,
      setRadioWheelUi,
      radioWheelRef,
      mouseButtonsHeldRef,
      mouseButtonJustPressedRef,
      reloadRequestedRef,
      quickWeaponBadgeRef,
      weaponVisualStateRef,
      traumaRef,
      explosionCamRef,
      elapsedSecRef,
      stolenCountRef,
      endReasonRef,
      toastRef,
      vehicleBannerRef,
      zoneBannerRef,
      lastSectorRef,
      nextPoliceSpawnIdRef,
      keysHeldRef,
      justPressedRef,
      gamepadIndexRef,
      gamepadEdgeTrackerRef,
      gamepadMenuRepeaterRef,
      gamepadStatusRef,
      prevDriveSurfaceRef,
      driveDistTraveledRef,
      lastSurfaceRumbleMsRef,
      crashRumbleUntilMsRef,
      activeInputDeviceRef,
      lastRumbleDeviceRef,
      forceHudSyncRef,
      showToast,
      syncBodyState,
      resetWorld,
      startGame,
      togglePause,
      handleCycleCamera,
      handleOpenMap,
      triggerQuickWeaponCycle,
      switchTopThrowable,
      inputControllerRef,
      actionsRef,
    } = this.cb;
      const weatherOut = weatherRig.update(
        weather,
        camera.position,
        _targetWorld,
        dt,
        frameSimDt
      );
      const { nightAmount, rainAmount, twilight01 } = weatherOut;
      this.lastAtmosphere.nightAmount = nightAmount;
      this.lastAtmosphere.twilight01 = twilight01;
      this.lastAtmosphere.rainAmount = rainAmount;
      lastRainAmountRef.current = rainAmount;
      const nextEnvTexture = envCubemaps.getTextureForNightAmount(nightAmount);
      if (scene.environment !== nextEnvTexture) {
        scene.environment = nextEnvTexture;
      }
      scene.environmentIntensity = weatherOut.environmentIntensity;
      renderer.toneMappingExposure = weatherOut.exposure;
      worldProps.setGlobalLightTint(
        weatherOut.unlitTintR,
        weatherOut.unlitTintG,
        weatherOut.unlitTintB
      );
      worldProps.setBuildingGlobalLighting(weatherOut);
      const headlightsOnNow = wMods.headlightsOn || nightAmount > 0.25;
      f.cachedSeated = findVehicleById(vehicles, player.vehicleId);
      syncEntitiesToScene(frameSimDt, st.simTimeSec, nightAmount, headlightsOnNow, false, st.dynamicLodScale, f.cachedSeated);

      _pxzScratch.x = lngToX(player.lng);
      _pxzScratch.z = latToZ(player.lat);
      fireFx3d.update({
        dt: frameSimDt,
        timeSec: st.simTimeSec,
        vehicles,
        molotovZones: molotovZonesRef.current,
        molotovProjectiles: molotovProjectilesRef.current,
        aimPreview: molotovAimPreviewActiveRef.current ? molotovArcScratchRef.current : null,
        playerX: _pxzScratch.x,
        playerZ: _pxzScratch.z,
      });
      dynamicLightPool3d.stepAndSync({
        enabled: gSettings.dynamicLights,
        dt: frameSimDt,
        timeSec: st.simTimeSec,
        nightAmount,
        focusX: _targetWorld.x,
        focusY: _targetWorld.y,
        focusZ: _targetWorld.z,
        vehicles,
        peds,
        molotovZones: molotovZonesRef.current,
        molotovProjectiles: molotovProjectilesRef.current,
        heldMolotovFlamePos: st.heldMolotovFlamePos,
      });

      st.proximityCheckAcc += dt;
      if (
        st.proximityCheckAcc >= 0.10 ||
        phase !== st.cachedNearbyPhase ||
        player.vehicleId !== st.cachedNearbyVehId
      ) {
        st.proximityCheckAcc = 0;
        st.cachedNearbyPhase = phase;
        st.cachedNearbyVehId = player.vehicleId;
        st.cachedNearbyVehicle =
          phase === 'playing' &&
          !player.vehicleId &&
          !hijackSeqRef.current &&
          !exitSeqRef.current &&
          !vehicleApproachRef.current &&
          canPlayerBoardVehicle(player)
            ? findNearestStealableVehicle(player.lat, player.lng, vehicles, 11.5)
            : null;
      }
      f.nearbyVehicle = st.cachedNearbyVehicle;

      let nearbyRingXZ: { x: number; z: number } | null = null;
      if (f.nearbyVehicle) {
        _nearbyRingScratch.x = lngToX(f.nearbyVehicle.lng);
        _nearbyRingScratch.z = latToZ(f.nearbyVehicle.lat);
        nearbyRingXZ = _nearbyRingScratch;
      }

      // GPS routes & destination pins render exclusively on the minimap and full map (no 3D arrows/beacon).
      const activeRoute: LatLng[] = EMPTY_ROUTE;
      const beaconTarget: LatLng | null = null;
      const beaconColor = '#a855f7';

      worldProps.syncTrafficSignalPoles(trafficSignalPolesRef.current);
      worldProps.updateDynamicMarkers(
        st.simTimeSec,
        activeRoute,
        beaconTarget,
        beaconColor,
        nearbyRingXZ,
        nightAmount,
        _pxzScratch,
        rainAmount,
        budgets.maxStreetLights
      );

      const shadowsActiveNow = budgets.shadowMapSize > 0;
      f.chunkStats = worldProps.updateWorldStreaming(
        camera,
        budgets,
        shadowsActiveNow,
        st.dynamicLodScale,
        {
          focusX: _targetWorld.x,
          focusZ: _targetWorld.z,
          sunDirX: weatherOut.sunDirX,
          sunDirZ: weatherOut.sunDirZ,
        }
      );
      weatherRig.setAirborneFactor(worldProps.getAirborneFactor());
      if (shadowsActiveNow && (phase !== 'paused' || st.settingsChangedThisFrame)) {
        const shadowMoved = weatherRig.syncShadowLight(_targetWorld);
        const minIntervalSec =
          phase === 'title' ? 0.35 : f.inVehicleNow ? 0.06 : 0.12;
        const needShadowRefresh =
          st.settingsChangedThisFrame ||
          Number.isNaN(st.lastShadowRefreshTime) ||
          shadowMoved ||
          st.simTimeSec - st.lastShadowRefreshTime >= minIntervalSec;
        if (needShadowRefresh) {
          st.lastShadowRefreshTime = st.simTimeSec;
          st.lastShadowFocusX = _targetWorld.x;
          st.lastShadowFocusZ = _targetWorld.z;
          st.lastShadowSunX = weatherOut.sunDirX;
          st.lastShadowSunZ = weatherOut.sunDirZ;
          renderer.shadowMap.needsUpdate = true;
        }
      }
  }

  private updateAudio(_dt: number): void {
    const f = this.frame;
    if (f.audioShouldPlay) {
      this.cb.audioRef.current.updateDrivingLoops(
        f.audioHasEngine,
        f.audioSpeed,
        f.audioSirenSpatial,
        f.audioSimDt,
        f.audioRpmNorm,
        f.audioSkidIntensity,
        f.audioIsMoto
      );
    } else {
      this.cb.audioRef.current.silenceLoops();
    }
  }

  private lastOutputResKey = '';
  private readonly lastAtmosphere = { nightAmount: 0, twilight01: 0, rainAmount: 0 };

  private renderFrame(): void {
    const f = this.frame;
    const st = this.st;
    const { postProcess, scene, camera, baseDpr } = this;
    const { gSettings } = f;
    const fsMode = this.cb.displaySettingsRef?.current.fullscreenResolution ?? 'native';
    const outVp = resolveOutputViewport(fsMode, st.vpW, st.vpH, baseDpr);
    const outKey = `${outVp.width}x${outVp.height}@${outVp.dpr}`;
    if (this.lastOutputResKey !== outKey) {
      this.lastOutputResKey = outKey;
      postProcess.resetHistory();
    }
    this.heroShadow.updateAndRender(
      this.renderer,
      this.weatherRig.sunLight,
      this.weatherRig.getShadowKeyDir(this._heroShadowDir),
      f.budgets.shadowMapSize > 0,
      this.lastAtmosphere.nightAmount,
      this.lastAtmosphere.rainAmount
    );
    f.ppOut = postProcess.render(
      scene,
      camera,
      gSettings,
      outVp.width,
      outVp.height,
      outVp.dpr,
      this.lastAtmosphere
    );
  }

  private publishHud(dt: number): void {
    const f = this.frame;
    const st = this.st;
    const {
      phase, player, vehicles, peds, weather,
      gpB, gp, inMenuContext, inVehicleNow,
      cachedSeated, nearbyVehicle, chunkStats, ppOut,
      gSettings, budgets, timeSec, rawDt, frameSimDt,
    } = f;
    const {
      camera, _targetWorld, _projVec, _pxzScratch, _camFwd, _lookTarget,
      _meleeCombatState, _talkingPool, _talkingOutSlots, projectBubbleToScreen,
    } = this;
    const {
      speechBubbleRefs,
      speechBoxRefs,
      speechTailRefs,
      speechSizerRefs,
      speechMsgWrapRefs,
      speechTextRefs,
      speechCaretRefs,
      speechRoleRefs,
      zTargetActiveRef,
      zTargetLockedPedIdRef,
      zTargetDofElRef,
      zTargetDofMaskKeyRef,
      zTargetDofActiveRef,
      zTargetDofHideTimerRef,
      playerBubbleElRef,
      playerBubbleBoxRef,
      playerBubbleTagRef,
      playerBubbleSizerRef,
      playerBubbleTextRef,
      playerBubbleCaretRef,
      playerBubbleTailRef,
      playerTypewriterCacheRef,
      playerLastUtteranceIdRef,
      npcTypewriterCachesRef,
      npcLastBubbleKeysRef,
      setMapModalOpen,
      setSettingsModalOpen,
      setPerfTelemetry,
      setCustomWaypointUi,
      mapModalOpenRef,
      settingsModalOpenRef,
      devMenuOpenRef,
      settingsCapturingRef,
      noclipRef,
      noclipSpeedRef,
      godModeRef,
      weatherRigRef,
      dynamicLightPool3dRef,
      fireFx3dRef,
      molotovProjectilesRef,
      molotovZonesRef,
      molotovArcScratchRef,
      molotovAimPreviewActiveRef,
      hijackSeqRef,
      vehicleApproachRef,
      exitSeqRef,
      policeArrestSeqRef,
      arrestQteElRef,
      arrestQteRingRef,
      arrestQteTimeRingRef,
      arrestQteKeyRef,
      arrestQteLabelRef,
      arrestQteTimeRef,
      arrestQteIconRefs,
      arrestQteLastIconRef,
      arrestQteBounceRef,
      lastKbmKindRef,
      graphicsSettingsRef,
      pcControlsRef,
      gamepadControlsRef,
      budgetsRef,
      isSoftwareGlRef,
      perfTelemetryRef,
      streamIdCounterRef,
      lastStreamRef,
      phaseRef,
      cameraPresetRef,
      chaseCamStateRef,
      userOrbitOffsetRef,
      cameraPitchRef,
      cameraZoomOffsetRef,
      orbitIdleTimeRef,
      lookBehindRef,
      headlightsManualRef,
      steerInputRef,
      throttleInputRef,
      draggingLookRef,
      mouseAimMovedRef,
      playerRef,
      vehiclesRef,
      pedestriansRef,
      trafficSignalPolesRef,
      customWaypointRef,
      placesRef,
      minimapLiveRef,
      weatherRef,
      audioRef,
      radioPlayerRef,
      worldPropsRef,
      maxAnisotropyRef,
      particles3dRef,
      puddleField3dRef,
      puddleWetnessRef,
      lastRainAmountRef,
      footSplashCooldownRef,
      puddleAudioCooldownRef,
      wheelSplashCooldownsRef,
      npcSplashCooldownsRef,
      bulletDecals3dRef,
      wheelLastPointerRef,
      radioWheelSyncedRef,
      topThrowableRef,
      setWeaponWheelUi,
      weaponWheelRef,
      setRadioWheelUi,
      radioWheelRef,
      mouseButtonsHeldRef,
      mouseButtonJustPressedRef,
      reloadRequestedRef,
      quickWeaponBadgeRef,
      weaponVisualStateRef,
      traumaRef,
      explosionCamRef,
      elapsedSecRef,
      stolenCountRef,
      endReasonRef,
      toastRef,
      vehicleBannerRef,
      zoneBannerRef,
      lastSectorRef,
      nextPoliceSpawnIdRef,
      keysHeldRef,
      justPressedRef,
      gamepadIndexRef,
      gamepadEdgeTrackerRef,
      gamepadMenuRepeaterRef,
      gamepadStatusRef,
      prevDriveSurfaceRef,
      driveDistTraveledRef,
      lastSurfaceRumbleMsRef,
      crashRumbleUntilMsRef,
      activeInputDeviceRef,
      lastRumbleDeviceRef,
      forceHudSyncRef,
      showToast,
      syncBodyState,
      resetWorld,
      startGame,
      togglePause,
      handleCycleCamera,
      handleOpenMap,
      triggerQuickWeaponCycle,
      switchTopThrowable,
      inputControllerRef,
      actionsRef,
    } = this.cb;
      st.telemetrySyncAcc += dt;
      if (st.telemetrySyncAcc >= 0.4) {
        st.telemetrySyncAcc = 0;
        const currentTelemetry: PerformanceTelemetry = {
          fps: st.fpsEma,
          drawCalls: ppOut.drawCalls,
          triangles: ppOut.triangles,
          visibleChunks: chunkStats.visibleChunks,
          totalChunks: chunkStats.totalChunks,
          activeVehicles: vehicles.length,
          activePeds: peds.length,
          renderWidth: ppOut.renderWidth,
          renderHeight: ppOut.renderHeight,
          outputWidth: ppOut.outputWidth,
          outputHeight: ppOut.outputHeight,
        };
        perfTelemetryRef.current = currentTelemetry;
        if (settingsModalOpenRef.current || gSettings.showFpsCounter) {
          setPerfTelemetry(currentTelemetry);
        }
      }

      const showBubbles =
        phase === 'playing' &&
        !mapModalOpenRef.current &&
        !settingsModalOpenRef.current &&
        !devMenuOpenRef.current;
      if (showBubbles) {
        camera.getWorldDirection(_camFwd);
        st._bubbleVpW = st.vpW;
        st._bubbleVpH = st.vpH;
        const talkingCount = selectVisibleSpeechBubbles(peds, _talkingPool, _talkingOutSlots, {
          playerInVehicle: player.vehicleId !== null,
          playerX: _pxzScratch.x,
          playerZ: _pxzScratch.z,
          camPosX: camera.position.x,
          camPosY: camera.position.y,
          camPosZ: camera.position.z,
          camFwdX: _camFwd.x,
          camFwdY: _camFwd.y,
          camFwdZ: _camFwd.z,
          vpW: st.vpW,
          vpH: st.vpH,
          dt: frameSimDt,
          aimingWeapon: st.isAimingNow,
          aimedPedId: player.vehicleId === null ? st.aimedPedIdNow : null,
          projectToScreen: projectBubbleToScreen,
          checkLineOfSight: true,
          maxTotalSlots: 3,
          maxNonStaredCalm: 2,
          maxNonStaredTotal: 3,
        });

        const reducedMotionNow =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        for (let b = 0; b < 4; b++) {
          const el = speechBubbleRefs.current[b];
          const boxEl = speechBoxRefs.current[b];
          const tailEl = speechTailRefs.current[b];
          const sizerEl = speechSizerRefs.current[b];
          const msgWrapEl = speechMsgWrapRefs.current[b];
          const textEl = speechTextRefs.current[b];
          const caretEl = speechCaretRefs.current[b];
          const roleEl = speechRoleRefs.current[b];
          if (!el || !textEl || !roleEl) continue;
          const item = b < talkingCount ? _talkingOutSlots[b] : null;
          if (!item || !item.ped || !item.ped.dialogueText) {
            if (el.style.display !== 'none') el.style.display = 'none';
            if (el.dataset.bubblePhase !== 'hidden') el.dataset.bubblePhase = 'hidden';
            npcLastBubbleKeysRef.current[b] = '';
          } else {
            const ped = item.ped;
            const fullText = item.ped.dialogueText;
            const useTypewriter = Boolean(ped.dialogueTypewriter);
            const bubbleKey = `${ped.id}:${ped.dialogueSeq ?? 0}:${fullText}`;
            if (npcLastBubbleKeysRef.current[b] !== bubbleKey) {
              npcLastBubbleKeysRef.current[b] = bubbleKey;
              npcTypewriterCachesRef.current[b] = useTypewriter
                ? buildTypewriterCache(fullText)
                : null;
              if (sizerEl) sizerEl.textContent = fullText;
            }

            const baseOpacity = item.staredAt
              ? 1
              : item.dist > 20
              ? Math.max(0.25, 1 - (item.dist - 20) / 8)
              : useTypewriter
              ? 1
              : 0.88;

            // Strict layer order: ambient random bubbles (10) ALWAYS behind conversation bubbles (30)
            const targetZ = useTypewriter ? '30' : '10';
            if (el.style.zIndex !== targetZ) el.style.zIndex = targetZ;

            const nextKind = useTypewriter ? 'true' : 'false';
            if (el.dataset.dialogueTypewriter !== nextKind) {
              el.dataset.dialogueTypewriter = nextKind;
              if (boxEl) {
                boxEl.className = useTypewriter
                  ? 'relative w-max min-w-[235px] max-w-[360px] rounded-2xl border border-amber-300/50 px-5 py-3.5 shadow-2xl'
                  : 'relative w-max min-w-[110px] max-w-[190px] rounded-xl border border-amber-300/35 px-2.5 py-1.5 shadow-md';
              }
              if (roleEl) {
                roleEl.className = useTypewriter
                  ? 'block text-[12px] font-extrabold uppercase tracking-wider text-amber-400 leading-none mb-1.5'
                  : 'block text-[9px] font-bold uppercase tracking-wider text-amber-400/80 leading-none mb-0.5';
              }
              if (msgWrapEl) {
                msgWrapEl.className = useTypewriter
                  ? 'relative block text-[17px] font-medium text-[#f8fafc] leading-snug'
                  : 'relative block text-[11px] font-medium text-[#e2e8f0] leading-tight';
              }
              if (tailEl) {
                tailEl.className = useTypewriter
                  ? 'w-3.5 h-3.5 rotate-45 border-r border-b border-amber-300/50 absolute left-1/2 -translate-x-1/2 -bottom-[8px]'
                  : 'w-2 h-2 rotate-45 border-r border-b border-amber-300/35 absolute left-1/2 -translate-x-1/2 -bottom-[5px]';
              }
            }

            if (el.style.display !== 'block') el.style.display = 'block';
            el.style.transform = `translate3d(${Math.round(item.x)}px, ${Math.round(item.y)}px, 0) translate(-50%, -100%)`;

            if (useTypewriter) {
              const reveal = computeDialogueBubbleReveal(
                fullText,
                ped.dialogueElapsedSec ?? 0,
                ped.dialogueTimer ?? 0,
                reducedMotionNow,
                npcTypewriterCachesRef.current[b] ?? undefined
              );
              el.style.opacity = String((baseOpacity * reveal.opacity).toFixed(3));
              el.dataset.bubblePhase = reveal.phase;
              el.dataset.visibleChars = String(reveal.visibleChars);
              el.dataset.totalChars = String(reveal.totalChars);

              if (boxEl) {
                boxEl.style.transform = `scale(${reveal.bubbleScale.toFixed(4)}) translateY(${reveal.bubbleOffsetY.toFixed(2)}px)`;
                boxEl.style.borderColor = 'rgba(252, 211, 77, 0.5)';
                boxEl.style.backgroundColor = 'rgba(13, 18, 25, 0.95)';
              }
              if (tailEl) {
                tailEl.style.borderColor = 'rgba(252, 211, 77, 0.5)';
                tailEl.style.backgroundColor = 'rgba(13, 18, 25, 0.95)';
              }
              if (sizerEl && sizerEl.textContent !== fullText) {
                sizerEl.textContent = fullText;
              }
              if (textEl.textContent !== reveal.visibleText) {
                textEl.textContent = reveal.visibleText;
              }
              if (caretEl) {
                const nextDisp = reveal.showCursor ? 'inline-block' : 'none';
                if (caretEl.style.display !== nextDisp) caretEl.style.display = nextDisp;
                caretEl.style.backgroundColor = '#fbbf24';
              }
            } else {
              el.style.opacity = String(baseOpacity);
              el.dataset.bubblePhase = 'static';
              el.dataset.visibleChars = String(fullText.length);
              el.dataset.totalChars = String(fullText.length);

              if (boxEl) {
                boxEl.style.transform = 'scale(1) translateY(0px)';
                boxEl.style.borderColor = 'rgba(252, 211, 77, 0.32)';
                boxEl.style.backgroundColor = 'rgba(13, 18, 25, 0.80)';
              }
              if (tailEl) {
                tailEl.style.borderColor = 'rgba(252, 211, 77, 0.32)';
                tailEl.style.backgroundColor = 'rgba(13, 18, 25, 0.80)';
              }
              if (sizerEl && sizerEl.textContent !== fullText) {
                sizerEl.textContent = fullText;
              }
              if (textEl.textContent !== fullText) {
                textEl.textContent = fullText;
              }
              if (caretEl && caretEl.style.display !== 'none') {
                caretEl.style.display = 'none';
              }
            }

            const roleLabel = resolveNpcDisplayName(ped);
            if (roleEl.textContent !== roleLabel) {
              roleEl.textContent = roleLabel;
            }
            if (roleEl.style.color !== '') {
              roleEl.style.color = '';
            }
          }
        }
      } else {
        for (let b = 0; b < 4; b++) {
          const el = speechBubbleRefs.current[b];
          if (el && el.style.display !== 'none') el.style.display = 'none';
          if (el && el.dataset.bubblePhase !== 'hidden') el.dataset.bubblePhase = 'hidden';
        }
      }

      // Project locked Z-target coordinates for bubble placement + lightweight DOF focus window
      let projectedZTargetX: number | null = null;
      let projectedZTargetY: number | null = null;
      if (st.zTargetLockedNow && showBubbles) {
        st._bubbleVpW = st.vpW;
        st._bubbleVpH = st.vpH;
        const zPt = { x: 0, y: 0 };
        if (projectBubbleToScreen(st.zTargetWorldX, st.zTargetWorldY, st.zTargetWorldZ, zPt)) {
          projectedZTargetX = zPt.x;
          projectedZTargetY = zPt.y;
        }
      }

      // Lightweight CSS radial-masked depth-of-field blur while aiming at someone in conversation
      const dofEl = zTargetDofElRef.current;
      if (dofEl) {
        const dofShouldBeOn = st.zTargetLockedNow && showBubbles && player.vehicleId === null;
        if (dofShouldBeOn) {
          if (zTargetDofHideTimerRef.current !== null) {
            window.clearTimeout(zTargetDofHideTimerRef.current);
            zTargetDofHideTimerRef.current = null;
          }
          if (!zTargetDofActiveRef.current) {
            zTargetDofActiveRef.current = true;
            dofEl.style.display = 'block';
            dofEl.dataset.dofActive = 'true';
            dofEl.style.backdropFilter = 'blur(3.2px)';
            (dofEl.style as CSSStyleDeclaration & { webkitBackdropFilter?: string }).webkitBackdropFilter =
              'blur(3.2px)';
            // Trigger fade-in cleanly on next paint
            requestAnimationFrame(() => {
              if (zTargetDofActiveRef.current && zTargetDofElRef.current) {
                zTargetDofElRef.current.style.opacity = '1';
              }
            });
          }
          const fx =
            projectedZTargetX !== null && st.vpW > 0
              ? Math.max(28, Math.min(72, Math.round((projectedZTargetX / st.vpW) * 100)))
              : 50;
          const fy =
            projectedZTargetY !== null && st.vpH > 0
              ? Math.max(28, Math.min(62, Math.round((projectedZTargetY / st.vpH) * 100)))
              : 46;
          const maskKey = `${fx}:${fy}`;
          if (zTargetDofMaskKeyRef.current !== maskKey) {
            zTargetDofMaskKeyRef.current = maskKey;
            const maskVal = `radial-gradient(ellipse 36% 48% at ${fx}% ${fy}%, transparent 0%, transparent 40%, rgba(0,0,0,0.58) 74%, black 100%)`;
            dofEl.style.maskImage = maskVal;
            (dofEl.style as CSSStyleDeclaration & { webkitMaskImage?: string }).webkitMaskImage =
              maskVal;
          }
        } else if (zTargetDofActiveRef.current) {
          zTargetDofActiveRef.current = false;
          dofEl.dataset.dofActive = 'false';
          dofEl.style.opacity = '0';
          if (zTargetDofHideTimerRef.current !== null) {
            window.clearTimeout(zTargetDofHideTimerRef.current);
          }
          zTargetDofHideTimerRef.current = window.setTimeout(() => {
            zTargetDofHideTimerRef.current = null;
            if (!zTargetDofActiveRef.current && zTargetDofElRef.current) {
              zTargetDofElRef.current.style.display = 'none';
              zTargetDofElRef.current.style.backdropFilter = 'none';
              (
                zTargetDofElRef.current.style as CSSStyleDeclaration & {
                  webkitBackdropFilter?: string;
                }
              ).webkitBackdropFilter = 'none';
            }
          }, 220);
        }
      }

      // World-projected Player Speech Bubble anchored to player & placed below Z-target reticle
      const pBubEl = playerBubbleElRef.current;
      if (pBubEl) {
        if (!_playerSpeechState.active || !showBubbles || player.vehicleId !== null) {
          if (pBubEl.style.display !== 'none') pBubEl.style.display = 'none';
          if (pBubEl.dataset.bubblePhase !== 'hidden') pBubEl.dataset.bubblePhase = 'hidden';
        } else {
          st._bubbleVpW = st.vpW;
          st._bubbleVpH = st.vpH;
          const pxWorld = lngToX(player.lng);
          const pzWorld = latToZ(player.lat);
          const pyWorld = surfaceHeightAtXZ(pxWorld, pzWorld) + (player.verticalY ?? 0) + 0.92;
          const pPt = { x: 0, y: 0 };
          if (projectBubbleToScreen(pxWorld, pyWorld, pzWorld, pPt)) {
            const placed = resolvePlayerBubbleScreenPos({
              playerScreenX: pPt.x,
              playerScreenY: pPt.y,
              targetScreenY: st.zTargetLockedNow ? projectedZTargetY : null,
              vpW: st.vpW,
              vpH: st.vpH,
              timer: _playerSpeechState.timer,
              durationSec: _playerSpeechState.durationSec,
            });
            const reducedMotionNow =
              typeof window !== 'undefined' &&
              typeof window.matchMedia === 'function' &&
              window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            const fullText = _playerSpeechState.text;
            if (
              playerLastUtteranceIdRef.current !== _playerSpeechState.utteranceId ||
              !playerTypewriterCacheRef.current ||
              playerTypewriterCacheRef.current.text !== fullText
            ) {
              playerLastUtteranceIdRef.current = _playerSpeechState.utteranceId;
              playerTypewriterCacheRef.current = buildTypewriterCache(fullText);
            }
            const elapsedSec = Math.max(
              0,
              _playerSpeechState.durationSec - _playerSpeechState.timer
            );
            const reveal = computeDialogueBubbleReveal(
              fullText,
              elapsedSec,
              _playerSpeechState.timer,
              reducedMotionNow,
              playerTypewriterCacheRef.current
            );

            if (pBubEl.style.display !== 'block') pBubEl.style.display = 'block';
            pBubEl.style.transform = `translate3d(${Math.round(placed.x)}px, ${Math.round(placed.y)}px, 0) translate(-50%, 0)`;
            pBubEl.style.opacity = String(reveal.opacity.toFixed(3));
            pBubEl.dataset.bubblePhase = reveal.phase;
            pBubEl.dataset.visibleChars = String(reveal.visibleChars);
            pBubEl.dataset.totalChars = String(reveal.totalChars);
            pBubEl.dataset.utteranceId = String(_playerSpeechState.utteranceId);
            pBubEl.dataset.choice = _playerSpeechState.choice ?? 'good';

            const boxEl = playerBubbleBoxRef.current;
            const tagEl = playerBubbleTagRef.current;
            const sizerEl = playerBubbleSizerRef.current;
            const txtEl = playerBubbleTextRef.current;
            const caretEl = playerBubbleCaretRef.current;
            const tailEl = playerBubbleTailRef.current;

            if (boxEl) {
              boxEl.style.borderColor = 'rgba(252, 211, 77, 0.55)';
              boxEl.style.transformOrigin = `calc(50% + ${Math.round(placed.tailOffsetX)}px) 0%`;
              boxEl.style.transform = `scale(${reveal.bubbleScale.toFixed(4)}) translateY(${(-reveal.bubbleOffsetY).toFixed(2)}px)`;
            }
            if (tagEl) {
              if (tagEl.textContent !== PLAYER_DISPLAY_NAME) tagEl.textContent = PLAYER_DISPLAY_NAME;
              tagEl.style.color = '#fde68a';
            }
            if (sizerEl && sizerEl.textContent !== fullText) {
              sizerEl.textContent = fullText;
            }
            if (txtEl && txtEl.textContent !== reveal.visibleText) {
              txtEl.textContent = reveal.visibleText;
            }
            if (caretEl) {
              const nextDisp = reveal.showCursor ? 'inline-block' : 'none';
              if (caretEl.style.display !== nextDisp) caretEl.style.display = nextDisp;
              caretEl.style.backgroundColor = '#fde68a';
            }
            if (tailEl) {
              tailEl.style.left = `calc(50% + ${Math.round(placed.tailOffsetX)}px)`;
              tailEl.style.borderColor = 'rgba(252, 211, 77, 0.55)';
            }
          } else if (pBubEl.style.display !== 'none') {
            pBubEl.style.display = 'none';
            if (pBubEl.dataset.bubblePhase !== 'hidden') pBubEl.dataset.bubblePhase = 'hidden';
          }
        }
      }

      // World-projected floating Arrest QTE button prompt above arresting officer (zero React re-renders!)
      const qteEl = arrestQteElRef.current;
      if (qteEl) {
        const activeSeq = policeArrestSeqRef.current;
        const qteCop =
          activeSeq && activeSeq.qteActive
            ? peds.find((p) => p.id === activeSeq.officerId) ?? null
            : null;
        if (!activeSeq || !qteCop || !showBubbles) {
          if (qteEl.style.display !== 'none') qteEl.style.display = 'none';
        } else {
          const cx = lngToX(qteCop.lng);
          const cz = latToZ(qteCop.lat);
          const cy = surfaceHeightAtXZ(cx, cz) + (qteCop.verticalY ?? 0) + 2.22;
          st._bubbleVpW = st.vpW;
          st._bubbleVpH = st.vpH;
          const qPt = { x: 0, y: 0 };
          _projVec.set(cx, cy, cz);
          _projVec.project(camera);
          const inFront = _projVec.z >= -1 && _projVec.z <= 1;
          if (!inFront) {
            if (qteEl.style.display !== 'none') qteEl.style.display = 'none';
          } else {
            qPt.x = Math.max(70, Math.min(st.vpW - 70, (_projVec.x * 0.5 + 0.5) * st.vpW));
            qPt.y = Math.max(70, Math.min(st.vpH - 70, (-_projVec.y * 0.5 + 0.5) * st.vpH));
            arrestQteBounceRef.current = Math.max(0, arrestQteBounceRef.current - dt * 6.5);
            const scale = 1 + arrestQteBounceRef.current * 0.22;
            if (qteEl.style.display !== 'flex') qteEl.style.display = 'flex';
            qteEl.style.transform = `translate3d(${Math.round(qPt.x)}px, ${Math.round(qPt.y)}px, 0) translate(-50%, -100%) scale(${scale.toFixed(3)})`;

            const prompt = resolveArrestQtePrompt(
              activeInputDeviceRef.current,
              gamepadStatusRef.current.connected,
              gamepadStatusRef.current.profile,
              lastKbmKindRef.current
            );
            if (arrestQteLastIconRef.current !== prompt.iconId) {
              arrestQteLastIconRef.current = prompt.iconId;
              qteEl.setAttribute('data-qte-device', prompt.device);
              const iconMap = arrestQteIconRefs.current;
              (Object.keys(iconMap) as ArrestQteIconId[]).forEach((id) => {
                const el = iconMap[id];
                if (el) el.style.display = id === prompt.iconId ? 'flex' : 'none';
              });
            }
            const ringEl = arrestQteRingRef.current;
            if (ringEl) {
              const circ = 150.8;
              ringEl.style.strokeDashoffset = String(circ * (1 - activeSeq.qteProgress));
              ringEl.style.stroke =
                activeSeq.qteProgress > 0.65 ? '#22c55e' : prompt.accentHex;
            }
            const tRingEl = arrestQteTimeRingRef.current;
            if (tRingEl) {
              const circOuter = 175.9;
              const remFrac = Math.max(0, Math.min(1, activeSeq.qteTimeLeft / ARREST_QTE_DURATION_SEC));
              tRingEl.style.strokeDashoffset = String(circOuter * (1 - remFrac));
            }
            const keyEl = arrestQteKeyRef.current;
            if (keyEl && keyEl.textContent !== prompt.glyph) {
              keyEl.textContent = prompt.glyph;
            }
            const labelEl = arrestQteLabelRef.current;
            if (labelEl && labelEl.textContent !== prompt.actionLabel) {
              labelEl.textContent = prompt.actionLabel;
            }
            const timeEl = arrestQteTimeRef.current;
            if (timeEl) {
              const txt = `${activeSeq.qteTimeLeft.toFixed(1)}s`;
              if (timeEl.textContent !== txt) timeEl.textContent = txt;
            }
          }
        }
      }

      // Keep CaldasrottenMinimap live ref pointed at current mutable state (zero React renders)
      minimapLiveRef.current.player = player;
      minimapLiveRef.current.vehicles = vehicles;
      minimapLiveRef.current.customWaypoint = customWaypointRef.current;
      minimapLiveRef.current.cameraYaw = chaseCamStateRef.current.yaw;
      minimapLiveRef.current.timeSec = st.simTimeSec;

      const lockedPedForHud =
        st.zTargetLockedNow && zTargetLockedPedIdRef.current
          ? peds.find((p) => p.id === zTargetLockedPedIdRef.current) ?? null
          : null;
      const nextZHistory = lockedPedForHud?.conversationHistory ?? [];
      const nextZHistoryKey = nextZHistory.join(',');
      const nextZClosed = Boolean(
        lockedPedForHud &&
          (lockedPedForHud.conversationClosed ||
            nextZHistory.length >= MAX_CONVERSATION_TURNS)
      );
      const nextNearbyVehName = nearbyVehicle ? nearbyVehicle.name : null;
      if (
        st.isAimingNow !== Boolean(st.lastCommittedHud.isAiming) ||
        st.zTargetLockedNow !== Boolean(st.lastCommittedHud.zTargetActive) ||
        Boolean(_meleeCombatState.isGuarding) !== Boolean(st.lastCommittedHud.zTargetGuarding) ||
        nextZClosed !== Boolean(st.lastCommittedHud.zTargetClosed) ||
        nextZHistoryKey !== (st.lastCommittedHud.zTargetHistory?.join(',') ?? '') ||
        activeInputDeviceRef.current !== st.lastCommittedHud.inputDevice ||
        (player.equippedWeapon ?? 'unarmed') !== st.lastCommittedHud.equippedWeapon ||
        (player.pistolAmmo ?? PISTOL_MAG_SIZE) !== st.lastCommittedHud.pistolAmmo ||
        (player.molotovAmmo ?? MOLOTOV_INITIAL_AMMO) !==
          (st.lastCommittedHud.molotovAmmo ?? MOLOTOV_INITIAL_AMMO) ||
        (player.grenadeAmmo ?? GRENADE_INITIAL_AMMO) !==
          (st.lastCommittedHud.grenadeAmmo ?? GRENADE_INITIAL_AMMO) ||
        (st.reloadTimer > 0) !== Boolean(st.lastCommittedHud.isReloading) ||
        (st.hitMarkerTimer > 0) !== Boolean(st.lastCommittedHud.hitMarkerActive) ||
        nextNearbyVehName !== st.lastCommittedHud.nearbyVehicleName
      ) {
        st.hudSyncAcc = 0.2;
      }

      st.hudSyncAcc += dt;
      if (forceHudSyncRef.current || st.hudSyncAcc >= 0.13) {
        forceHudSyncRef.current = false;
        st.hudSyncAcc = 0;
        const playerVeh = cachedSeated;
        const curAlt = Math.round(elevationMetersAtXZ(_pxzScratch.x, _pxzScratch.z));
        const wp = customWaypointRef.current;

        const nextHud: HudSnapshot = {
          phase: phaseRef.current,
          hp: Math.round(player.hp),
          maxHp: player.maxHp,
          stamina: Math.round(player.stamina),
          cash: Math.round(player.cash),
          wantedLevel: player.wantedLevel,
          wantedState: player.wantedState,
          wantedDispatching: player.wantedLevel > 0 && (player.wantedDispatchLeft ?? 0) > 0,
          wantedEscaping: player.wantedEscaping,
          wantedEvadeProgress: player.wantedEvadeProgress,
          wantedCooldownLeft: player.wantedCooldownLeft,
          bustedProgress: player.bustedProgress,
          speedKmh: playerVeh ? Math.round(Math.abs(playerVeh.speed) * 3.6) : 0,
          inVehicle: Boolean(playerVeh),
          vehicleName: playerVeh ? playerVeh.name : '',
          vehicleHp: playerVeh ? Math.round(playerVeh.hp) : 0,
          vehicleMaxHp: playerVeh ? playerVeh.maxHp : 0,
          vehicleGear: playerVeh ? (playerVeh.gear ?? 1) : 1,
          vehicleRpmNorm: playerVeh ? (playerVeh.rpmNorm ?? 0.2) : 0,
          vehicleBraking: playerVeh ? Boolean(playerVeh.braking) : false,
          vehicleHandbraking: playerVeh ? Boolean(playerVeh.handbraking) : false,
          vehicleDrifting: playerVeh
            ? Math.abs(playerVeh.speed) > 6 && Math.abs(playerVeh.lateralSpeed) > 2.2
            : false,
          vehicleWaterDamaged: Boolean(playerVeh?.waterDamaged),
          vehicleOnFire: Boolean(playerVeh?.onFire),
          vehicleFireTimeLeft: playerVeh?.onFire
            ? Math.max(0, playerVeh.fireTimer ?? VEHICLE_FIRE_DURATION_SEC)
            : 0,
          swimming: Boolean(player.swimming),
          isMoto: playerVeh?.kind === 'moto',
          motoWheelie: playerVeh?.kind === 'moto' && (playerVeh.motoWheelie ?? 0) > 0.22,
          motoStoppie: playerVeh?.kind === 'moto' && (playerVeh.motoStoppie ?? 0) > 0.22,
          motoTuck: playerVeh?.kind === 'moto' && (playerVeh.motoTuck ?? 0) > 0.4,
          gamepadConnected: gamepadStatusRef.current.connected,
          gamepadProfile: gamepadStatusRef.current.profile,
          gamepadLabel: gamepadStatusRef.current.label,
          nearbyVehicleName: nearbyVehicle ? nearbyVehicle.name : null,
          customWaypoint: wp
            ? {
                label: wp.label,
                distanceM: haversineMeters(player, wp),
              }
            : null,
          stolenVehiclesCount: stolenCountRef.current,
          weather: weather.next,
          weatherLabel: WEATHER_LABELS[weather.next],
          sectorName: (() => {
            const dxG = _pxzScratch.x - st.lastGeoNameX;
            const dzG = _pxzScratch.z - st.lastGeoNameZ;
            if (Number.isNaN(st.lastGeoNameX) || dxG * dxG + dzG * dzG > 6.25) {
              st.lastGeoNameX = _pxzScratch.x;
              st.lastGeoNameZ = _pxzScratch.z;
              st.cachedSectorName = getSectorName(player.lat, player.lng);
              st.cachedRoadName = getRoadNameAtXZ(_pxzScratch.x, _pxzScratch.z);
            }
            return st.cachedSectorName;
          })(),
          roadName: st.cachedRoadName,
          altitudeM: curAlt,
          mapType: 'hybrid',
          cameraMode: cameraPresetRef.current,
          muted: audioRef.current.isMuted(),
          placesLoadedCount: placesRef.current.length,
          elapsedSec: elapsedSecRef.current,
          endReason: endReasonRef.current,
          toastText: toastRef.current ? toastRef.current.text : null,
          vehicleBanner: vehicleBannerRef.current ? vehicleBannerRef.current.info : null,
          zoneBanner: zoneBannerRef.current ? zoneBannerRef.current.info : null,
          equippedWeapon: player.equippedWeapon ?? 'unarmed',
          pistolAmmo: player.pistolAmmo ?? PISTOL_MAG_SIZE,
          pistolMagSize: player.pistolMagSize ?? PISTOL_MAG_SIZE,
          molotovAmmo: player.molotovAmmo ?? MOLOTOV_INITIAL_AMMO,
          molotovMaxAmmo: player.molotovMaxAmmo ?? MOLOTOV_MAX_AMMO,
          grenadeAmmo: player.grenadeAmmo ?? GRENADE_INITIAL_AMMO,
          grenadeMaxAmmo: player.grenadeMaxAmmo ?? GRENADE_MAX_AMMO,
          isReloading: st.reloadTimer > 0,
          isAiming: st.isAimingNow,
          zTargetActive: st.zTargetLockedNow,
          zTargetGuarding: Boolean(_meleeCombatState.isGuarding),
          zTargetHistory: nextZHistory.length > 0 ? [...nextZHistory] : [],
          zTargetClosed: nextZClosed,
          zTargetTurnsMax: MAX_CONVERSATION_TURNS,
          inputDevice: activeInputDeviceRef.current,
          crosshairSpread: st.crosshairSpread + (player.speed > 1.2 ? 0.25 : 0),
          hitMarkerActive: st.hitMarkerTimer > 0,
          hitMarkerKill: st.hitMarkerKill,
          quickWeaponBadge: quickWeaponBadgeRef.current
            ? {
                weapon: quickWeaponBadgeRef.current.weapon,
                progress01: Math.max(
                  0,
                  Math.min(1, quickWeaponBadgeRef.current.timer / QUICK_WEAPON_BADGE_SEC)
                ),
              }
            : null,
          radio: radioPlayerRef.current.getHudState(),
        };

        if (!hudSnapshotsEqual(st.lastCommittedHud, nextHud)) {
          st.lastCommittedHud = nextHud;
          hudStore.set(nextHud);
        }
      }
  }
}
