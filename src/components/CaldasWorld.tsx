import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { hudStore, INITIAL_HUD, hudSnapshotsEqual, useHudSelector } from '../game/hudStore';
import { GameEngine } from '../engine/GameEngine';
import { InputController } from '../engine/inputController';
import * as THREE from 'three';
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
import { buildGpsRoute } from '../game/gps';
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
import { createCaldasWorldProps3D, type WorldProps3D } from '../game3d/worldProps3d';
import {
  computePuddleSplashParams,
  getInitialWetnessForWeather,
  stepPuddleWetness,
} from '../game/puddles';
import { GameHud } from './GameHud';
import { GraphicsSettingsModal, type OptionsTabId } from './GraphicsSettingsModal';
import { ModalErrorBoundary } from './ModalErrorBoundary';
import { StatusModal } from './StatusModal';
import { WeaponWheel } from './WeaponWheel';
import type { CaldasrottenMinimapLiveState } from './CaldasrottenMinimap';
import { TitleOverlay } from './TitleOverlay';
import { RadioWheel } from './RadioWheel';
import type { DeveloperMenuStateSnapshot } from './DeveloperMenuModal';

const MapPickerModal = lazy(() =>
  import('./MapPickerModal').then((m) => ({ default: m.MapPickerModal }))
);
const DeveloperMenuModal = lazy(() =>
  import('./DeveloperMenuModal').then((m) => ({ default: m.DeveloperMenuModal }))
);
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

const CAMERA_SEQUENCE: CameraPreset[] = ['chase', 'far', 'hood'];

const CAMERA_LABELS: Record<CameraPreset, string> = {
  chase: 'Tercera persona',
  far: 'Cámara amplia',
  hood: 'Capó / Cerca',
};

export const CaldasWorld: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);

  const speechBubbleRefs = useRef<Array<HTMLDivElement | null>>([null, null, null, null]);
  const speechBoxRefs = useRef<Array<HTMLDivElement | null>>([null, null, null, null]);
  const speechTailRefs = useRef<Array<HTMLDivElement | null>>([null, null, null, null]);
  const speechSizerRefs = useRef<Array<HTMLSpanElement | null>>([null, null, null, null]);
  const speechMsgWrapRefs = useRef<Array<HTMLSpanElement | null>>([null, null, null, null]);
  const speechTextRefs = useRef<Array<HTMLSpanElement | null>>([null, null, null, null]);
  const speechCaretRefs = useRef<Array<HTMLSpanElement | null>>([null, null, null, null]);
  const speechRoleRefs = useRef<Array<HTMLSpanElement | null>>([null, null, null, null]);
  const zTargetActiveRef = useRef<boolean>(false);
  const zTargetLockedPedIdRef = useRef<string | null>(null);
  const zTargetDofElRef = useRef<HTMLDivElement | null>(null);
  const zTargetDofMaskKeyRef = useRef<string>('');
  const zTargetDofActiveRef = useRef<boolean>(false);
  const zTargetDofHideTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (zTargetDofHideTimerRef.current !== null) {
        window.clearTimeout(zTargetDofHideTimerRef.current);
        zTargetDofHideTimerRef.current = null;
      }
    };
  }, []);
  const playerBubbleElRef = useRef<HTMLDivElement | null>(null);
  const playerBubbleBoxRef = useRef<HTMLDivElement | null>(null);
  const playerBubbleTagRef = useRef<HTMLSpanElement | null>(null);
  const playerBubbleSizerRef = useRef<HTMLSpanElement | null>(null);
  const playerBubbleTextRef = useRef<HTMLSpanElement | null>(null);
  const playerBubbleCaretRef = useRef<HTMLSpanElement | null>(null);
  const playerBubbleTailRef = useRef<HTMLDivElement | null>(null);
  const playerTypewriterCacheRef = useRef<TypewriterCache | null>(null);
  const playerLastUtteranceIdRef = useRef<number>(-1);
  const npcTypewriterCachesRef = useRef<Array<TypewriterCache | null>>([null, null, null, null]);
  const npcLastBubbleKeysRef = useRef<Array<string>>(['', '', '', '']);

  const hudPhase = useHudSelector((s) => s.phase);
  const hudInVehicle = useHudSelector((s) => s.inVehicle);
  const hudGamepadConnected = useHudSelector((s) => Boolean(s.gamepadConnected));
  const hudGamepadProfile = useHudSelector((s) => s.gamepadProfile);
  const hudGamepadLabel = useHudSelector((s) => s.gamepadLabel);
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [devMenuOpen, setDevMenuOpen] = useState(false);
  const [devMenuState, setDevMenuState] = useState<DeveloperMenuStateSnapshot>({
    weather: 'clear',
    solarHours: 9.5,
    headlightsOn: true,
    noclip: false,
    noclipSpeed: 1,
    godMode: false,
    wantedLevel: 0,
    inVehicle: false,
    vehicleName: null,
    posX: 0,
    posZ: 0,
    posY: 0,
  });
  const [isFullscreen, setIsFullscreen] = useState<boolean>(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement)
  );
  const [graphicsSettings, setGraphicsSettings] = useState<GraphicsSettings>(() =>
    loadGraphicsSettings(false)
  );
  const [displaySettings, setDisplaySettings] = useState<DisplaySettings>(() =>
    loadDisplaySettings()
  );
  const [audioSettings, setAudioSettings] = useState<AudioSettings>(() =>
    loadAudioSettings()
  );
  const [pcControls, setPcControls] = useState<PcControlsSettings>(() =>
    loadPcControls()
  );
  const [gamepadControls, setGamepadControls] = useState<GamepadControlsSettings>(() =>
    loadGamepadControls()
  );
  const [perfTelemetry, setPerfTelemetry] = useState<PerformanceTelemetry>({
    fps: 60,
    drawCalls: 0,
    triangles: 0,
    visibleChunks: 0,
    totalChunks: 0,
    activeVehicles: 0,
    activePeds: 0,
    renderWidth: typeof window !== 'undefined' ? window.innerWidth : 1280,
    renderHeight: typeof window !== 'undefined' ? window.innerHeight : 720,
  });
  const [placesUi] = useState<CaldasPlace[]>(() => CALDAS_OFFLINE_PLACES);
  const [customWaypointUi, setCustomWaypointUi] = useState<CustomWaypoint | null>(null);

  const mapModalOpenRef = useRef(false);
  mapModalOpenRef.current = mapModalOpen;
  const settingsModalOpenRef = useRef(false);
  settingsModalOpenRef.current = settingsModalOpen;
  const devMenuOpenRef = useRef(false);
  devMenuOpenRef.current = devMenuOpen;
  const settingsCapturingRef = useRef(false);
  const noclipRef = useRef(false);
  const noclipSpeedRef = useRef(1);
  const godModeRef = useRef(false);
  const devSpawnIdRef = useRef(1);
  const weatherRigRef = useRef<Weather3DRig | null>(null);
  const dynamicLightPool3dRef = useRef<DynamicLightPool3D | null>(null);
  const fireFx3dRef = useRef<FireFx3D | null>(null);
  const molotovProjectilesRef = useRef<MolotovProjectile[]>([]);
  const molotovZonesRef = useRef<MolotovFireZone[]>([]);
  const molotovArcScratchRef = useRef<MolotovArcPreview>(createMolotovArcPreviewScratch());
  const molotovAimPreviewActiveRef = useRef<boolean>(false);
  const hijackSeqRef = useRef<HijackSequenceState | null>(null);
  const vehicleApproachRef = useRef<VehicleApproachState | null>(null);
  const exitSeqRef = useRef<VehicleExitSequenceState | null>(null);
  const policeArrestSeqRef = useRef<PoliceArrestSequenceState | null>(null);
  const arrestQteElRef = useRef<HTMLDivElement | null>(null);
  const arrestQteRingRef = useRef<SVGCircleElement | null>(null);
  const arrestQteTimeRingRef = useRef<SVGCircleElement | null>(null);
  const arrestQteKeyRef = useRef<HTMLSpanElement | null>(null);
  const arrestQteLabelRef = useRef<HTMLSpanElement | null>(null);
  const arrestQteTimeRef = useRef<HTMLSpanElement | null>(null);
  const arrestQteIconRefs = useRef<Record<ArrestQteIconId, HTMLSpanElement | null>>({
    ps_square: null,
    xbox_x: null,
    switch_y: null,
    generic_x: null,
    mouse_left: null,
    keyboard_x: null,
  });
  const arrestQteLastIconRef = useRef<ArrestQteIconId | null>(null);
  const arrestQteBounceRef = useRef<number>(0);
  const lastKbmKindRef = useRef<KbmInputKind>('mouse');
  const graphicsSettingsRef = useRef<GraphicsSettings>(graphicsSettings);
  graphicsSettingsRef.current = graphicsSettings;
  const displaySettingsRef = useRef<DisplaySettings>(displaySettings);
  displaySettingsRef.current = displaySettings;
  const audioSettingsRef = useRef<AudioSettings>(audioSettings);
  audioSettingsRef.current = audioSettings;
  const pcControlsRef = useRef<PcControlsSettings>(pcControls);
  pcControlsRef.current = pcControls;
  const gamepadControlsRef = useRef<GamepadControlsSettings>(gamepadControls);
  gamepadControlsRef.current = gamepadControls;
  const budgetsRef = useRef<EffectiveRenderBudgets>(computeEffectiveBudgets(graphicsSettings));
  budgetsRef.current = computeEffectiveBudgets(graphicsSettings);
  const isSoftwareGlRef = useRef<boolean>(false);
  const perfTelemetryRef = useRef<PerformanceTelemetry>(perfTelemetry);
  const streamIdCounterRef = useRef({ vehicle: 1, ped: 1 });
  const lastStreamRef = useRef({ x: 0, z: 0, timer: 0, densityKey: '' });

  const phaseRef = useRef<GamePhase>('title');
  const cameraPresetRef = useRef<CameraPreset>('chase');
  const chaseCamStateRef = useRef<ChaseCameraState>(createChaseCameraState(-Math.PI / 2));
  const userOrbitOffsetRef = useRef<number>(0);
  const cameraPitchRef = useRef<number>(0.2);
  const cameraZoomOffsetRef = useRef<number>(0);
  const orbitIdleTimeRef = useRef<number>(2.0);
  const lookBehindRef = useRef<boolean>(false);
  const headlightsManualRef = useRef<boolean>(true);
  const steerInputRef = useRef<number>(0);
  const throttleInputRef = useRef<number>(0);
  const draggingLookRef = useRef<{ active: boolean; lastX: number; lastY: number; movedDist: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
    movedDist: 0,
  });
  const mouseAimMovedRef = useRef<number>(0);

  const playerRef = useRef<PlayerState>(createInitialPlayer());
  const vehiclesRef = useRef<Vehicle[]>(createInitialVehicles());
  const pedestriansRef = useRef<Pedestrian[]>(createInitialPedestrians());
  const trafficSignalPolesRef = useRef<TrafficSignalPole[]>(createInitialTrafficSignalPoles());
  const customWaypointRef = useRef<CustomWaypoint | null>(null);
  const placesRef = useRef<CaldasPlace[]>(CALDAS_OFFLINE_PLACES);
  const minimapLiveRef = useRef<CaldasrottenMinimapLiveState>({
    player: playerRef.current,
    vehicles: vehiclesRef.current,
    customWaypoint: customWaypointRef.current,
    cameraYaw: chaseCamStateRef.current.yaw,
    timeSec: 0,
  });
  const weatherRef = useRef<WeatherState>(createInitialWeather());
  const audioRef = useRef<GameAudio>(new GameAudio());
  const [radioPlayerInstance] = useState<RadioPlayer>(() => new RadioPlayer());
  const radioPlayerRef = useRef<RadioPlayer>(radioPlayerInstance);

  const worldPropsRef = useRef<WorldProps3D | null>(null);
  const maxAnisotropyRef = useRef<number>(4);
  const particles3dRef = useRef<ParticlePool3D | null>(null);
  const puddleField3dRef = useRef<PuddleField3D | null>(null);
  const puddleWetnessRef = useRef<number>(0);
  const lastRainAmountRef = useRef<number>(0);
  const footSplashCooldownRef = useRef<number>(0);
  const puddleAudioCooldownRef = useRef<number>(0);
  const wheelSplashCooldownsRef = useRef<number[]>([0, 0, 0, 0, 0, 0]);
  const npcSplashCooldownsRef = useRef<Map<string, number>>(new Map());
  const bulletDecals3dRef = useRef<BulletDecalPool3D | null>(null);
  const wheelLastPointerRef = useRef<{ active: boolean; x: number; y: number }>({
    active: false,
    x: 0,
    y: 0,
  });
  const radioWheelSyncedRef = useRef<{
    selectedStationId: string;
    dxQ: number;
    dyQ: number;
    sig: string;
  }>({
    selectedStationId: '',
    dxQ: 0,
    dyQ: 0,
    sig: '',
  });

  const topThrowableRef = useRef<ThrowableKind>('molotov');
  const [weaponWheelUi, setWeaponWheelUi] = useState<{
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
  }>({
    open: false,
    selected: 'unarmed',
    topSlotWeapon: 'molotov',
    dx: 0,
    dy: 0,
    ammo: PISTOL_MAG_SIZE,
    magSize: PISTOL_MAG_SIZE,
    molotovAmmo: MOLOTOV_INITIAL_AMMO,
    molotovMaxAmmo: MOLOTOV_MAX_AMMO,
    grenadeAmmo: GRENADE_INITIAL_AMMO,
    grenadeMaxAmmo: GRENADE_MAX_AMMO,
  });
  const weaponWheelRef = useRef<{
    open: boolean;
    selected: WeaponId;
    topSlotWeapon: ThrowableKind;
    dx: number;
    dy: number;
    lastSyncMs: number;
  }>({
    open: false,
    selected: 'unarmed',
    topSlotWeapon: 'molotov',
    dx: 0,
    dy: 0,
    lastSyncMs: 0,
  });
  const [radioWheelUi, setRadioWheelUi] = useState<RadioWheelUiState>({
    open: false,
    selectedStationId: 'emisora1',
    activeStationId: 'emisora1',
    dx: 0,
    dy: -44,
    stations: [],
  });
  const radioWheelRef = useRef<{
    open: boolean;
    selectedStationId: string;
    activeStationId: string;
    dx: number;
    dy: number;
    openedAtMs: number;
    stickMoved: boolean;
    lastSyncMs: number;
  }>({
    open: false,
    selectedStationId: 'emisora1',
    activeStationId: 'emisora1',
    dx: 0,
    dy: -44,
    openedAtMs: 0,
    stickMoved: false,
    lastSyncMs: 0,
  });
  const mouseButtonsHeldRef = useRef<Record<number, boolean>>({});
  const mouseButtonJustPressedRef = useRef<Record<number, boolean>>({});
  const reloadRequestedRef = useRef<boolean>(false);
  const quickWeaponBadgeRef = useRef<{ weapon: WeaponId; timer: number } | null>(null);
  const weaponVisualStateRef = useRef<{
    isAiming: boolean;
    activelyAiming: boolean;
    aimPitch: number;
    recoil01: number;
    muzzleFlashActive: boolean;
    molotovThrow01: number;
  }>({
    isAiming: false,
    activelyAiming: false,
    aimPitch: 0,
    recoil01: 0,
    muzzleFlashActive: false,
    molotovThrow01: 0,
  });

  const traumaRef = useRef<number>(0);
  const explosionCamRef = useRef<ExplosionCameraFeedbackState>(createExplosionCameraFeedback());
  const elapsedSecRef = useRef<number>(0);
  const stolenCountRef = useRef<number>(0);
  const endReasonRef = useRef<'wasted' | 'busted' | null>(null);
  const toastRef = useRef<{ text: string; timer: number } | null>(null);
  const vehicleBannerRef = useRef<{ info: VehicleBannerInfo; timer: number } | null>(null);
  const zoneBannerRef = useRef<{ info: ZoneBannerInfo; timer: number } | null>(null);
  const lastSectorRef = useRef<string>(getSectorName(CALDAS_CENTER.lat, CALDAS_CENTER.lng));
  const nextPoliceSpawnIdRef = useRef<number>(1);

  const keysHeldRef = useRef<Record<string, boolean>>({});
  const justPressedRef = useRef<{
    interact: boolean;
    honk: boolean;
    jump: boolean;
    dialogueGood: boolean;
    dialogueBad: boolean;
  }>({
    interact: false,
    honk: false,
    jump: false,
    dialogueGood: false,
    dialogueBad: false,
  });

  const gamepadIndexRef = useRef<number | null>(null);
  const gamepadEdgeTrackerRef = useRef(createGamepadEdgeTracker());
  const gamepadMenuRepeaterRef = useRef(createGamepadMenuRepeater());
  const gamepadStatusRef = useRef<{
    connected: boolean;
    profile: GamepadProfile;
    label: string;
  }>({ connected: false, profile: 'generic', label: '' });
  const prevDriveSurfaceRef = useRef<DrivingSurface | null>(null);
  const driveDistTraveledRef = useRef<number>(0);
  const lastSurfaceRumbleMsRef = useRef<number>(0);
  const crashRumbleUntilMsRef = useRef<number>(0);
  const activeInputDeviceRef = useRef<'kbm' | 'gamepad'>('kbm');
  const lastRumbleDeviceRef = useRef<'kbm' | 'gamepad'>('kbm');
  const forceHudSyncRef = useRef<boolean>(false);

  const showToast = useCallback((text: string, duration = 2.6) => {
    toastRef.current = { text, timer: duration };
    forceHudSyncRef.current = true;
  }, []);

  const syncBodyState = useCallback((nextPhase: GamePhase) => {
    document.body.dataset.state = nextPhase;
  }, []);

  const resetWorld = useCallback(
    (targetPhase: GamePhase) => {
      playerRef.current = createInitialPlayer();
      vehiclesRef.current = createInitialVehicles();
      pedestriansRef.current = createInitialPedestrians();
      trafficSignalPolesRef.current = createInitialTrafficSignalPoles();
      worldPropsRef.current?.syncTrafficSignalPoles(trafficSignalPolesRef.current);
      customWaypointRef.current = null;
      minimapLiveRef.current.player = playerRef.current;
      minimapLiveRef.current.vehicles = vehiclesRef.current;
      minimapLiveRef.current.customWaypoint = null;
      setCustomWaypointUi(null);
      weatherRef.current = createInitialWeather();
      puddleWetnessRef.current = 0;
      lastRainAmountRef.current = 0;
      footSplashCooldownRef.current = 0;
      wheelSplashCooldownsRef.current.fill(0);
      npcSplashCooldownsRef.current.clear();
      particles3dRef.current?.reset();
      bulletDecals3dRef.current?.reset();
      dynamicLightPool3dRef.current?.reset();
      fireFx3dRef.current?.reset();
      molotovProjectilesRef.current = [];
      molotovZonesRef.current = [];
      molotovAimPreviewActiveRef.current = false;
      wheelLastPointerRef.current.active = false;
      topThrowableRef.current = 'molotov';
      weaponWheelRef.current = {
        open: false,
        selected: 'unarmed',
        topSlotWeapon: 'molotov',
        dx: 0,
        dy: 0,
        lastSyncMs: 0,
      };
      setWeaponWheelUi({
        open: false,
        selected: 'unarmed',
        topSlotWeapon: 'molotov',
        dx: 0,
        dy: 0,
        ammo: PISTOL_MAG_SIZE,
        magSize: PISTOL_MAG_SIZE,
        molotovAmmo: MOLOTOV_INITIAL_AMMO,
        molotovMaxAmmo: MOLOTOV_MAX_AMMO,
        grenadeAmmo: GRENADE_INITIAL_AMMO,
        grenadeMaxAmmo: GRENADE_MAX_AMMO,
      });
      radioWheelRef.current = {
        open: false,
        selectedStationId: radioPlayerRef.current.getCurrentStationId(),
        activeStationId: radioPlayerRef.current.getCurrentStationId(),
        dx: 0,
        dy: -44,
        openedAtMs: 0,
        stickMoved: false,
        lastSyncMs: 0,
      };
      setRadioWheelUi((prev) => ({ ...prev, open: false }));
      mouseButtonsHeldRef.current = {};
      mouseButtonJustPressedRef.current = {};
      reloadRequestedRef.current = false;
      quickWeaponBadgeRef.current = null;
      weaponVisualStateRef.current = {
        isAiming: false,
        activelyAiming: false,
        aimPitch: 0,
        recoil01: 0,
        muzzleFlashActive: false,
        molotovThrow01: 0,
      };
      chaseCamStateRef.current = createChaseCameraState(playerRef.current.heading);
      userOrbitOffsetRef.current = 0;
      cameraPitchRef.current = 0.2;
      cameraZoomOffsetRef.current = 0;
      orbitIdleTimeRef.current = 2.0;
      lookBehindRef.current = false;
      steerInputRef.current = 0;
      traumaRef.current = 0;
      explosionCamRef.current = createExplosionCameraFeedback();
      hijackSeqRef.current = null;
      vehicleApproachRef.current = null;
      exitSeqRef.current = null;
      policeArrestSeqRef.current = null;
      elapsedSecRef.current = 0;
      stolenCountRef.current = 0;
      endReasonRef.current = null;
      toastRef.current = null;
      vehicleBannerRef.current = null;
      zoneBannerRef.current = null;
      lastSectorRef.current = getSectorName(playerRef.current.lat, playerRef.current.lng);
      keysHeldRef.current = {};
      justPressedRef.current = {
        interact: false,
        honk: false,
        jump: false,
        dialogueGood: false,
        dialogueBad: false,
      };
      zTargetActiveRef.current = false;
      zTargetLockedPedIdRef.current = null;
      engineRef.current?.resetSpeechState();
      phaseRef.current = targetPhase;
      audioRef.current.silenceLoops();
      if (targetPhase === 'playing') {
        radioPlayerRef.current.startNewSession();
      }
      radioPlayerRef.current.setPlaybackActive(false);
      if (targetPhase !== 'playing') {
        document.exitPointerLock?.();
      }
      syncBodyState(targetPhase);
      hudStore.set((prev) => ({
        ...prev,
        phase: targetPhase,
        hp: PLAYER_MAX_HP,
        maxHp: PLAYER_MAX_HP,
        cash: 250,
        wantedLevel: 0,
        wantedState: 'none',
        wantedDispatching: false,
        wantedEscaping: false,
        wantedEvadeProgress: 0,
        wantedCooldownLeft: 0,
        bustedProgress: 0,
        inVehicle: false,
        speedKmh: 0,
        vehicleOnFire: false,
        vehicleFireTimeLeft: 0,
        customWaypoint: null,
        vehicleBanner: null,
        zoneBanner: null,
        endReason: null,
        equippedWeapon: 'unarmed',
        pistolAmmo: PISTOL_MAG_SIZE,
        pistolMagSize: PISTOL_MAG_SIZE,
        molotovAmmo: MOLOTOV_INITIAL_AMMO,
        molotovMaxAmmo: MOLOTOV_MAX_AMMO,
        grenadeAmmo: GRENADE_INITIAL_AMMO,
        grenadeMaxAmmo: GRENADE_MAX_AMMO,
        isReloading: false,
        isAiming: false,
        crosshairSpread: 0,
        hitMarkerActive: false,
        hitMarkerKill: false,
        quickWeaponBadge: null,
        radio: radioPlayerRef.current.getHudState(),
      }));
      setMapModalOpen(false);
      setDevMenuOpen(false);
      noclipRef.current = false;
      godModeRef.current = false;
    },
    [syncBodyState]
  );

  const startGame = useCallback(
    (fromGesture = true) => {
      if (fromGesture) {
        audioRef.current.unlock();
      }
      if (phaseRef.current === 'gameover') {
        resetWorld('playing');
      } else {
        chaseCamStateRef.current = createChaseCameraState(playerRef.current.heading);
        userOrbitOffsetRef.current = 0;
        keysHeldRef.current = {};
        phaseRef.current = 'playing';
        syncBodyState('playing');
        radioPlayerRef.current.startNewSession();
        void radioPlayerRef.current.loadCatalog().then(() => {
          hudStore.set((prev) => ({ ...prev, radio: radioPlayerRef.current.getHudState() }));
        });
        const inVehNow = Boolean(playerRef.current.vehicleId);
        radioPlayerRef.current.setPlaybackActive(inVehNow);
        if (fromGesture && inVehNow) {
          radioPlayerRef.current.unlockFromGesture();
        }
        hudStore.set((prev) => ({
          ...prev,
          phase: 'playing',
          radio: radioPlayerRef.current.getHudState(),
        }));
        showToast('Bienvenido a Caldas 3D · Usa [G] para abrir el mapa GPS', 3.4);
      }
    },
    [resetWorld, showToast, syncBodyState]
  );

  const togglePause = useCallback(() => {
    if (phaseRef.current === 'playing') {
      phaseRef.current = 'paused';
      document.exitPointerLock?.();
      syncBodyState('paused');
      hudStore.set((prev) => ({ ...prev, phase: 'paused' }));
      audioRef.current.silenceLoops();
      keysHeldRef.current = {};
      lookBehindRef.current = false;
      steerInputRef.current = 0;
      setMapModalOpen(false);
      if (radioWheelRef.current.open) {
        radioWheelRef.current.open = false;
        setRadioWheelUi((prev) => ({ ...prev, open: false }));
      }
    } else if (phaseRef.current === 'paused') {
      phaseRef.current = 'playing';
      syncBodyState('playing');
      hudStore.set((prev) => ({ ...prev, phase: 'playing' }));
      keysHeldRef.current = {};
      lookBehindRef.current = false;
      steerInputRef.current = 0;
    }
  }, [syncBodyState]);

  const handleCycleWeather = useCallback(() => {
    weatherRef.current = cycleWeather(weatherRef.current);
    showToast(`Clima: ${WEATHER_LABELS[weatherRef.current.next]}`, 2.2);
  }, [showToast]);

  const handleCycleCamera = useCallback(() => {
    const idx = CAMERA_SEQUENCE.indexOf(cameraPresetRef.current);
    const next = CAMERA_SEQUENCE[(idx + 1) % CAMERA_SEQUENCE.length];
    cameraPresetRef.current = next;
    showToast(`Cámara: ${CAMERA_LABELS[next]}`, 1.8);
  }, [showToast]);

  useEffect(() => {
    const player = radioPlayerRef.current;
    audioRef.current.applySettings(audioSettingsRef.current);
    player.applyAudioSettings(audioSettingsRef.current);
    player.setStaticAudioHandler({
      start: (durationSec) => audioRef.current.playRadioStatic(durationSec),
      stop: () => audioRef.current.stopRadioStatic(),
    });
    const activeNow =
      phaseRef.current === 'playing' &&
      Boolean(playerRef.current.vehicleId) &&
      !mapModalOpenRef.current &&
      !settingsModalOpenRef.current &&
      !devMenuOpenRef.current;
    player.setPlaybackActive(activeNow);
    return () => {
      player.dispose();
    };
  }, []);

  useEffect(() => {
    const active =
      hudPhase === 'playing' &&
      hudInVehicle &&
      !mapModalOpen &&
      !settingsModalOpen &&
      !devMenuOpen;
    radioPlayerRef.current.setPlaybackActive(active);
  }, [hudPhase, hudInVehicle, mapModalOpen, settingsModalOpen, devMenuOpen]);

  const handleToggleMute = useCallback(() => {
    const muted = audioRef.current.toggleMute();
    setAudioSettings((prev) => {
      const next = { ...prev, muted };
      saveAudioSettings(next);
      radioPlayerRef.current.applyAudioSettings(next);
      return next;
    });
  }, []);

  const refreshDevMenuState = useCallback(() => {
    const p = playerRef.current;
    const activeVeh = p.vehicleId
      ? vehiclesRef.current.find((v) => v.id === p.vehicleId) ?? null
      : null;
    const px = lngToX(activeVeh ? activeVeh.lng : p.lng);
    const pz = latToZ(activeVeh ? activeVeh.lat : p.lat);
    const py = activeVeh
      ? activeVeh.bodyY ?? surfaceHeightAtXZ(px, pz)
      : surfaceHeightAtXZ(px, pz) + (p.verticalY ?? 0);
    setDevMenuState({
      weather: weatherRef.current.next,
      solarHours: weatherRigRef.current?.getSolarTimeHours() ?? 9.5,
      headlightsOn: headlightsManualRef.current,
      noclip: noclipRef.current,
      noclipSpeed: noclipSpeedRef.current,
      godMode: godModeRef.current,
      wantedLevel: p.wantedLevel,
      inVehicle: Boolean(activeVeh),
      vehicleName: activeVeh ? activeVeh.name : null,
      posX: px,
      posZ: pz,
      posY: py,
    });
  }, []);

  const handleToggleDevMenu = useCallback(() => {
    if (devMenuOpenRef.current) {
      setDevMenuOpen(false);
      return;
    }
    if (phaseRef.current !== 'playing') return;
    document.exitPointerLock?.();
    audioRef.current.silenceLoops();
    keysHeldRef.current = {};
    mouseButtonsHeldRef.current = {};
    mouseButtonJustPressedRef.current = {};
    lookBehindRef.current = false;
    draggingLookRef.current.active = false;
    setMapModalOpen(false);
    setSettingsModalOpen(false);
    refreshDevMenuState();
    setDevMenuOpen(true);
  }, [refreshDevMenuState]);

  const handleDevSpawnVehicle = useCallback(
    (kind: Vehicle['kind'], autoBoard: boolean) => {
      const p = playerRef.current;
      const veh = spawnDevVehicleInFront(
        p,
        vehiclesRef.current,
        kind,
        devSpawnIdRef.current++,
        { autoBoard }
      );
      if (autoBoard) {
        vehicleApproachRef.current = null;
        hijackSeqRef.current = null;
        exitSeqRef.current = null;
        chaseCamStateRef.current.yaw = veh.heading;
        vehicleBannerRef.current = {
          info: {
            name: veh.name,
            kind: veh.kind,
            color: veh.color,
            accentColor: veh.accentColor,
            maxSpeedKmh: Math.round(veh.maxSpeed * 3.6),
          },
          timer: 3.0,
        };
      }
      refreshDevMenuState();
      showToast(`Dev: ${veh.name} spawneado`, 2.0);
    },
    [refreshDevMenuState, showToast]
  );

  const handleDevRepairVehicle = useCallback(() => {
    const p = playerRef.current;
    const v = p.vehicleId ? vehiclesRef.current.find((item) => item.id === p.vehicleId) : null;
    if (!v) return;
    v.hp = v.maxHp;
    resetVehiclePanelDamage(v);
    v.brokenWindows = undefined;
    v.onFire = false;
    v.fireTimer = 0;
    v.waterDamaged = false;
    v.waterSubmergeTime = 0;
    v.smokeTimer = 0;
    v.fallen = false;
    v.fallAngle = 0;
    v.fallAngularVel = 0;
    refreshDevMenuState();
    showToast(`Dev: ${v.name} reparado al 100%`, 1.8);
  }, [refreshDevMenuState, showToast]);

  const handleDevClearExtraVehicles = useCallback(() => {
    const p = playerRef.current;
    const list = vehiclesRef.current;
    if (p.vehicleId && p.vehicleId.startsWith('dev-veh-')) {
      p.vehicleId = null;
      vehicleBannerRef.current = null;
    }
    let removed = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].id.startsWith('dev-veh-')) {
        list.splice(i, 1);
        removed++;
      }
    }
    refreshDevMenuState();
    showToast(`Dev: ${removed} vehículos eliminados`, 1.8);
  }, [refreshDevMenuState, showToast]);

  const handleDevSetWeather = useCallback(
    (w: WeatherType) => {
      weatherRef.current.current = w;
      weatherRef.current.next = w;
      weatherRef.current.blend = 1;
      weatherRef.current.cycleTimer = 180;
      puddleWetnessRef.current = getInitialWetnessForWeather(w);
      lastRainAmountRef.current = w === 'storm' ? 1 : w === 'rain' ? 0.85 : 0;
      if (w === 'night') {
        weatherRigRef.current?.setSolarTimeHours(22.5);
      } else if (weatherRigRef.current) {
        const curH = weatherRigRef.current.getSolarTimeHours();
        if (curH < 5.5 || curH >= 19.5) {
          weatherRigRef.current.setSolarTimeHours(11.0);
        }
      }
      refreshDevMenuState();
      showToast(`Dev Clima: ${WEATHER_LABELS[w]}`, 1.8);
    },
    [refreshDevMenuState, showToast]
  );

  const handleDevSetSolarHours = useCallback(
    (hours: number) => {
      if (
        (weatherRef.current.current === 'night' || weatherRef.current.next === 'night') &&
        hours >= 5.5 &&
        hours < 19.0
      ) {
        weatherRef.current.current = 'clear';
        weatherRef.current.next = 'clear';
        weatherRef.current.blend = 1;
      }
      weatherRigRef.current?.setSolarTimeHours(hours);
      refreshDevMenuState();
    },
    [refreshDevMenuState]
  );

  const handleDevToggleHeadlights = useCallback(() => {
    headlightsManualRef.current = !headlightsManualRef.current;
    refreshDevMenuState();
    showToast(headlightsManualRef.current ? 'Farolas: Encendidas' : 'Farolas: Apagadas', 1.6);
  }, [refreshDevMenuState, showToast]);

  const handleDevSpawnNpcs = useCallback(
    (role: DevPedRoleOption, count: number) => {
      spawnDevPedestriansInFront(
        playerRef.current,
        pedestriansRef.current,
        role,
        count,
        devSpawnIdRef.current
      );
      devSpawnIdRef.current += count;
      refreshDevMenuState();
      showToast(`Dev: +${count} NPC${count > 1 ? 's' : ''} spawneados`, 1.8);
    },
    [refreshDevMenuState, showToast]
  );

  const handleDevClearExtraNpcs = useCallback(() => {
    const list = pedestriansRef.current;
    let removed = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].id.startsWith('dev-ped-')) {
        list.splice(i, 1);
        removed++;
      }
    }
    refreshDevMenuState();
    showToast(`Dev: ${removed} NPCs eliminados`, 1.8);
  }, [refreshDevMenuState, showToast]);

  const handleDevToggleNoclip = useCallback(() => {
    const next = !noclipRef.current;
    noclipRef.current = next;
    steerInputRef.current = 0;
    throttleInputRef.current = 0;
    if (!next) {
      const p = playerRef.current;
      const activeVeh = p.vehicleId
        ? vehiclesRef.current.find((v) => v.id === p.vehicleId) ?? null
        : null;
      exitNoclipSafely(p, activeVeh);
    }
    refreshDevMenuState();
    showToast(next ? 'Modo Noclip: ACTIVADO' : 'Modo Noclip: Desactivado', 1.8);
  }, [refreshDevMenuState, showToast]);

  const handleDevSetNoclipSpeed = useCallback(
    (mult: number) => {
      noclipSpeedRef.current = mult;
      refreshDevMenuState();
    },
    [refreshDevMenuState]
  );

  const handleDevToggleGodMode = useCallback(() => {
    const next = !godModeRef.current;
    godModeRef.current = next;
    if (next) {
      const p = playerRef.current;
      p.hp = p.maxHp;
      p.stamina = 100;
      p.bustedProgress = 0;
      p.bustedDone = false;
      p.arrestGlobalCooldown = 0;
      const activeVeh = p.vehicleId
        ? vehiclesRef.current.find((v) => v.id === p.vehicleId) ?? null
        : null;
      if (activeVeh) {
        activeVeh.hp = activeVeh.maxHp;
        activeVeh.onFire = false;
        activeVeh.waterDamaged = false;
      }
    }
    refreshDevMenuState();
    showToast(next ? 'Modo Dios: ACTIVADO' : 'Modo Dios: Desactivado', 1.8);
  }, [refreshDevMenuState, showToast]);

  const handleDevHealFull = useCallback(() => {
    const p = playerRef.current;
    p.hp = p.maxHp;
    p.stamina = 100;
    p.bustedProgress = 0;
    p.bustedDone = false;
    p.arrestGlobalCooldown = 0;
    p.ragdoll = undefined;
    p.euphoria = undefined;
    p.knockTimer = 0;
    const activeVeh = p.vehicleId
      ? vehiclesRef.current.find((v) => v.id === p.vehicleId) ?? null
      : null;
    if (activeVeh) {
      activeVeh.hp = activeVeh.maxHp;
      resetVehiclePanelDamage(activeVeh);
      activeVeh.onFire = false;
      activeVeh.waterDamaged = false;
    }
    refreshDevMenuState();
    showToast('Salud y Stamina al 100%', 1.8);
  }, [refreshDevMenuState, showToast]);

  const handleDevAddCash = useCallback(
    (amount: number) => {
      playerRef.current.cash += amount;
      refreshDevMenuState();
      showToast(`+$${amount.toLocaleString('en-US')} COP`, 1.6);
    },
    [refreshDevMenuState, showToast]
  );

  const handleDevGiveAmmo = useCallback(() => {
    const p = playerRef.current;
    if ((p.equippedWeapon ?? 'unarmed') === 'unarmed') {
      p.equippedWeapon = 'pistol';
    }
    p.pistolAmmo = p.pistolMagSize ?? PISTOL_MAG_SIZE;
    p.molotovAmmo = p.molotovMaxAmmo ?? MOLOTOV_MAX_AMMO;
    p.grenadeAmmo = p.grenadeMaxAmmo ?? GRENADE_MAX_AMMO;
    refreshDevMenuState();
    showToast('Munición, Molotovs y Granadas al máximo', 1.8);
  }, [refreshDevMenuState, showToast]);

  const handleDevSetWantedLevel = useCallback(
    (level: number) => {
      const p = playerRef.current;
      const clamped = Math.max(0, Math.min(5, Math.round(level)));
      p.wantedLevel = clamped;
      p.wantedState = clamped > 0 ? 'active' : 'none';
      p.wantedTimer = 0;
      p.wantedDispatchLeft = 0;
      p.wantedEscaping = false;
      p.wantedEvadeProgress = 0;
      if (clamped === 0) {
        p.crimeLat = null;
        p.crimeLng = null;
        p.crimeRadiusM = 0;
        p.bustedProgress = 0;
        p.bustedDone = false;
        policeArrestSeqRef.current = null;
      }
      refreshDevMenuState();
      showToast(clamped === 0 ? 'Búsqueda policial limpiada' : `Nivel de búsqueda: ${clamped}★`, 1.8);
    },
    [refreshDevMenuState, showToast]
  );

  const lastRandomRampIdxRef = useRef<number>(-1);

  const handleDevTeleport = useCallback(
    (spot: DevTeleportSpot) => {
      const p = playerRef.current;
      const ll = metersXZToLatLng(spot.x, spot.z);
      const groundY = surfaceHeightAtXZ(spot.x, spot.z);
      p.lat = ll.lat;
      p.lng = ll.lng;
      p.heading = spot.heading;
      p.verticalY = 0;
      p.verticalVel = 0;
      p.speed = 0;
      const activeVeh = p.vehicleId
        ? vehiclesRef.current.find((v) => v.id === p.vehicleId) ?? null
        : null;
      if (activeVeh) {
        activeVeh.lat = ll.lat;
        activeVeh.lng = ll.lng;
        activeVeh.heading = spot.heading;
        activeVeh.bodyY = groundY;
        activeVeh.verticalY = 0;
        activeVeh.verticalVel = 0;
        activeVeh.speed = 0;
        activeVeh.lateralSpeed = 0;
        activeVeh.bodyPitch = 0;
        activeVeh.bodyRoll = 0;
        activeVeh.pitchVel = 0;
        activeVeh.rollVel = 0;
        activeVeh.yawVel = 0;
        activeVeh.fallen = false;
      }
      chaseCamStateRef.current.yaw = spot.heading;
      userOrbitOffsetRef.current = 0;
      refreshDevMenuState();
      showToast(`Teletransportado: ${spot.label}`, 2.0);
    },
    [refreshDevMenuState, showToast]
  );

  const handleDevTeleportRandomRamp = useCallback(() => {
    const ramps = getActiveOutskirtsRamps();
    if (ramps.length === 0) return;
    let idx = Math.floor(Math.random() * ramps.length);
    if (ramps.length > 1 && idx === lastRandomRampIdxRef.current) {
      idx = (idx + 1 + Math.floor(Math.random() * (ramps.length - 1))) % ramps.length;
    }
    lastRandomRampIdxRef.current = idx;
    const ramp = ramps[idx];
    handleDevTeleport({
      id: ramp.id,
      label: `Rampa #${idx + 1} (altura ${ramp.heightM.toFixed(1)} m)`,
      x: ramp.approachX,
      z: ramp.approachZ,
      heading: ramp.heading,
    });
    setDevMenuOpen(false);
  }, [handleDevTeleport]);

  const handleDevRegenerateRamps = useCallback(() => {
    const ramps = regenerateActiveOutskirtsRamps();
    worldPropsRef.current?.rebuildRamps?.();
    lastRandomRampIdxRef.current = -1;
    showToast(`${ramps.length} rampas aleatorias regeneradas en las afueras`, 2.2);
  }, [showToast]);

  const handleOpenMap = useCallback(() => {
    document.exitPointerLock?.();
    audioRef.current.silenceLoops();
    keysHeldRef.current = {};
    lookBehindRef.current = false;
    draggingLookRef.current.active = false;
    setSettingsModalOpen(false);
    setDevMenuOpen(false);
    setMapModalOpen(true);
  }, []);

  const handleCloseSettings = useCallback(() => {
    settingsModalOpenRef.current = false;
    settingsCapturingRef.current = false;
    setSettingsModalOpen(false);
  }, []);

  const handleOpenSettings = useCallback(() => {
    try {
      document.exitPointerLock?.();
    } catch {
      // Ignore pointer lock errors in restricted iframe/browser states
    }
    try {
      audioRef.current.silenceLoops();
    } catch {
      // Ignore audio teardown errors so options always open
    }
    keysHeldRef.current = {};
    mouseButtonsHeldRef.current = {};
    mouseButtonJustPressedRef.current = {};
    lookBehindRef.current = false;
    draggingLookRef.current.active = false;
    setMapModalOpen(false);
    setDevMenuOpen(false);
    setPerfTelemetry({ ...perfTelemetryRef.current });
    settingsModalOpenRef.current = true;
    setSettingsModalOpen(true);
  }, []);

  const handleChangeGraphicsSettings = useCallback((next: GraphicsSettings) => {
    graphicsSettingsRef.current = next;
    budgetsRef.current = computeEffectiveBudgets(next);
    setGraphicsSettings(next);
    saveGraphicsSettings(next);
  }, []);

  const handleChangeDisplaySettings = useCallback((next: DisplaySettings) => {
    const prevRes = displaySettingsRef.current.fullscreenResolution;
    displaySettingsRef.current = next;
    setDisplaySettings(next);
    saveDisplaySettings(next);
    if (prevRes !== next.fullscreenResolution && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('resize'));
    }
  }, []);

  const handleChangeAudioSettings = useCallback((next: AudioSettings) => {
    setAudioSettings(next);
    saveAudioSettings(next);
    audioRef.current.applySettings(next);
    radioPlayerRef.current.applyAudioSettings(next);
  }, []);

  const handleChangePcControls = useCallback((next: PcControlsSettings) => {
    setPcControls(next);
    savePcControls(next);
  }, []);

  const handleChangeGamepadControls = useCallback((next: GamepadControlsSettings) => {
    setGamepadControls(next);
    saveGamepadControls(next);
  }, []);

  const handleResetOptionsTab = useCallback(
    (tab: OptionsTabId) => {
      if (tab === 'display') {
        const defDisp = getDefaultDisplaySettings();
        const prevRes = displaySettingsRef.current.fullscreenResolution;
        displaySettingsRef.current = defDisp;
        setDisplaySettings(defDisp);
        saveDisplaySettings(defDisp);
        if (prevRes !== defDisp.fullscreenResolution && typeof window !== 'undefined') {
          window.dispatchEvent(new Event('resize'));
        }
        const defG = getDefaultGraphicsSettings(isSoftwareGlRef.current);
        setGraphicsSettings((prev) => {
          const next: GraphicsSettings = {
            ...prev,
            fpsCap: defG.fpsCap,
            showFpsCounter: defG.showFpsCounter,
          };
          saveGraphicsSettings(next);
          return next;
        });
        showToast('Opciones de pantalla restablecidas', 1.8);
      } else if (tab === 'graphics') {
        const def = getDefaultGraphicsSettings(isSoftwareGlRef.current);
        setGraphicsSettings((prev) => {
          const next: GraphicsSettings = {
            ...def,
            fpsCap: prev.fpsCap,
            showFpsCounter: prev.showFpsCounter,
          };
          saveGraphicsSettings(next);
          return next;
        });
        showToast('Opciones gráficas restablecidas', 1.8);
      } else if (tab === 'audio') {
        const def = getDefaultAudioSettings();
        setAudioSettings(def);
        saveAudioSettings(def);
        audioRef.current.applySettings(def);
        radioPlayerRef.current.applyAudioSettings(def);
        showToast('Opciones de sonido restablecidas', 1.8);
      } else if (tab === 'pc') {
        const def = getDefaultPcControls();
        setPcControls(def);
        savePcControls(def);
        showToast('Controles de PC restablecidos', 1.8);
      } else if (tab === 'gamepad') {
        const def = getDefaultGamepadControls();
        setGamepadControls(def);
        saveGamepadControls(def);
        showToast('Controles de mando restablecidos', 1.8);
      }
    },
    [showToast]
  );

  const handleToggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => undefined);
    } else {
      const targetEl = document.documentElement;
      if (targetEl?.requestFullscreen) {
        targetEl.requestFullscreen().catch(() => {
          showToast('Pantalla completa bloqueada por el navegador', 2.0);
        });
      }
    }
  }, [showToast]);

  const handleClearWaypoint = useCallback(() => {
    customWaypointRef.current = null;
    minimapLiveRef.current.customWaypoint = null;
    setCustomWaypointUi(null);
    showToast('Destino GPS cancelado', 1.8);
  }, [showToast]);

  const handleSelectCustomDestination = useCallback(
    (dest: LatLng, label: string) => {
      const origin = { lat: playerRef.current.lat, lng: playerRef.current.lng };
      const offlineRoute = buildGpsRoute(origin, dest);
      const wp: CustomWaypoint = {
        lat: dest.lat,
        lng: dest.lng,
        label,
        routePath: offlineRoute,
      };
      customWaypointRef.current = wp;
      minimapLiveRef.current.customWaypoint = wp;
      setCustomWaypointUi({ ...wp });
      audioRef.current.playMissionChime(false);
      showToast(`Ruta GPS trazada: ${label}`, 2.6);
    },
    [showToast]
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      startGame(false);
      const wParam = params.get('weather');
      if (wParam === 'clear' || wParam === 'rain' || wParam === 'storm' || wParam === 'fog' || wParam === 'night') {
        weatherRef.current.current = wParam;
        weatherRef.current.next = wParam;
        weatherRef.current.blend = 1;
        weatherRef.current.cycleTimer = 999;
        puddleWetnessRef.current = getInitialWetnessForWeather(wParam);
        lastRainAmountRef.current = wParam === 'storm' ? 1 : wParam === 'rain' ? 0.85 : 0;
      }
      if (params.get('lights') === '1') {
        headlightsManualRef.current = true;
      }
      const driveParam = params.get('drive');
      if (driveParam === '1' || driveParam === 'moto') {
        const wantMoto = driveParam === 'moto';
        const p = playerRef.current;
        const vs = vehiclesRef.current;
        let bestVeh: Vehicle | null = null;
        let bestDist = Infinity;
        for (let i = 0; i < vs.length; i++) {
          const v = vs[i];
          if (v.hp <= 0) continue;
          if (wantMoto ? v.kind !== 'moto' : v.kind === 'moto') continue;
          const d = haversineMeters(p, v);
          if (d < bestDist) {
            bestDist = d;
            bestVeh = v;
          }
        }
        if (bestVeh) {
          bestVeh.occupiedBy = 'player';
          bestVeh.doorLocked = false;
          bestVeh.wasEverOccupied = true;
          if (bestVeh.kind === 'police') {
            bestVeh.maxSpeed = 36;
            bestVeh.accel = 10.4;
            bestVeh.turnRate = 2.6;
          }
          bestVeh.speed = 0;
          bestVeh.lateralSpeed = 0;
          bestVeh.fallen = false;
          bestVeh.fallAngle = 0;
          p.vehicleId = bestVeh.id;
          p.lat = bestVeh.lat;
          p.lng = bestVeh.lng;
          p.heading = bestVeh.heading;
          chaseCamStateRef.current.yaw = bestVeh.heading;
        }
      }
      const riverParam = params.get('river');
      if (riverParam === '1' || riverParam === 'swim') {
        const p = playerRef.current;
        if (p.vehicleId) {
          const riverVeh = vehiclesRef.current.find((v) => v.id === p.vehicleId);
          if (riverVeh) {
            const carX = riverParam === 'swim' ? 158 : 174;
            const carSpot = metersXZToLatLng(carX, 52);
            riverVeh.lat = carSpot.lat;
            riverVeh.lng = carSpot.lng;
            riverVeh.heading = Math.PI;
            riverVeh.bodyY = surfaceHeightAtXZ(carX, 52);
            p.lat = carSpot.lat;
            p.lng = carSpot.lng;
            p.heading = Math.PI;
            chaseCamStateRef.current.yaw = Math.PI;
          }
        } else {
          const footX = riverParam === 'swim' ? 158 : 168;
          const bankSpot = metersXZToLatLng(footX, 52);
          p.vehicleId = null;
          p.lat = bankSpot.lat;
          p.lng = bankSpot.lng;
          p.heading = Math.PI;
          chaseCamStateRef.current.yaw = Math.PI;
        }
      }
      if (params.get('testRagdoll') === '1') {
        const p = playerRef.current;
        const peds = pedestriansRef.current;
        const px = lngToX(p.lng);
        const pz = latToZ(p.lat);
        const fx = Math.cos(p.heading);
        const fz = Math.sin(p.heading);
        for (let i = 0; i < peds.length; i++) {
          const ped = peds[i];
          const dx = lngToX(ped.lng) - px;
          const dz = latToZ(ped.lat) - pz;
          if (dx * dx + dz * dz < 900) {
            if (!ped.ragdoll || ped.ragdoll.phase === 'none') {
              ped.state = 'ko';
              ped.koTimer = 60;
              ped.hp = 0;
              ped.ragdoll = triggerRagdoll(ped, {
                vx: fx * 8.5,
                vy: 3.0,
                vz: fz * 8.5,
                spinRate: 3.2,
                impactZone: 'bumper_legs',
                impactDirX: fx,
                impactDirY: 0.25,
                impactDirZ: fz,
                impactStrength: 9.0,
                holdDurationSec: 60,
                alive: false,
              });
            }
          }
        }
      }
      if (params.get('testEuphoria') === '1') {
        const p = playerRef.current;
        const peds = pedestriansRef.current;
        p.equippedWeapon = 'pistol';
        p.vehicleId = null;
        const px = lngToX(p.lng);
        const pz = latToZ(p.lat);
        const fx = Math.cos(p.heading);
        const fz = Math.sin(p.heading);
        const rx = -fz;
        const rz = fx;
        const zoneSpecs: ReadonlyArray<{
          latOff: number;
          dist: number;
          relY: number;
          rightOff: number;
          fatal: boolean;
        }> = [
          { latOff: -1.5, dist: 5.0, relY: 0.85, rightOff: 0.0, fatal: false }, // abdomen gut clutch
          { latOff: 0.0, dist: 4.5, relY: 1.08, rightOff: 0.22, fatal: false }, // right shoulder twist
          { latOff: 1.5, dist: 5.0, relY: 1.12, rightOff: 0.0, fatal: true }, // fatal chest flail_back blend
        ];
        const count = Math.min(zoneSpecs.length, peds.length);
        for (let i = 0; i < count; i++) {
          const ped = peds[i];
          const spec = zoneSpecs[i];
          const tx = px + fx * spec.dist + rx * spec.latOff;
          const tz = pz + fz * spec.dist + rz * spec.latOff;
          const ll = metersXZToLatLng(tx, tz);
          ped.lat = ll.lat;
          ped.lng = ll.lng;
          ped.heading = p.heading + Math.PI; // face shooter
          ped.ragdoll = undefined;
          ped.euphoria = undefined;
          ped.state = 'walk';
          ped.hp = spec.fatal ? 40 : 200;
          ped.maxHp = 200;
          const pgy = groundHeightAtXZ(tx, tz) + 0.14;
          const pedRightX = -Math.sin(ped.heading);
          const pedRightZ = Math.cos(ped.heading);
          const hx = tx + pedRightX * spec.rightOff;
          const hz = tz + pedRightZ * spec.rightOff;
          const seed = (i === 0 ? 0.2 : i === 1 ? 0.42 : 0.14);
          let callIdx = 0;
          const seededRng = () => (seed + (callIdx++ * 0.27)) % 1;
          applyWeaponShotImpact(
            {
              kind: 'ped',
              distance: spec.dist,
              x: hx,
              y: pgy + spec.relY,
              z: hz,
              nx: -fx,
              ny: 0,
              nz: -fz,
              targetId: ped.id,
              isHeadshot: false,
            },
            px,
            pz,
            p,
            vehiclesRef.current,
            peds,
            seededRng,
            { isAimed: true }
          );
        }
      }
    } else {
      syncBodyState('title');
    }
  }, [startGame, syncBodyState]);

  const triggerQuickWeaponCycle = useCallback(() => {
    const curW = playerRef.current.equippedWeapon ?? 'unarmed';
    const nextW = cycleNextWeapon(curW);
    playerRef.current.equippedWeapon = nextW;
    if (isThrowableWeapon(nextW)) {
      topThrowableRef.current = nextW;
    }
    audioRef.current.playWeaponSwitch();
    quickWeaponBadgeRef.current = { weapon: nextW, timer: QUICK_WEAPON_BADGE_SEC };
    if (weaponWheelRef.current.open) {
      weaponWheelRef.current.open = false;
      setWeaponWheelUi((prev) => ({
        ...prev,
        open: false,
        selected: nextW,
        topSlotWeapon: topThrowableRef.current,
      }));
    }
  }, []);

  const switchTopThrowable = useCallback(() => {
    const nextTop = toggleThrowableWeapon(topThrowableRef.current);
    topThrowableRef.current = nextTop;
    audioRef.current.playWeaponSwitch();

    if (weaponWheelRef.current.open) {
      const wState = weaponWheelRef.current;
      wState.topSlotWeapon = nextTop;
      if (isThrowableWeapon(wState.selected)) {
        wState.selected = nextTop;
      }
      wState.lastSyncMs = performance.now();
      setWeaponWheelUi({
        open: true,
        selected: wState.selected,
        topSlotWeapon: nextTop,
        dx: wState.dx,
        dy: wState.dy,
        ammo: playerRef.current.pistolAmmo ?? PISTOL_MAG_SIZE,
        magSize: playerRef.current.pistolMagSize ?? PISTOL_MAG_SIZE,
        molotovAmmo: playerRef.current.molotovAmmo ?? MOLOTOV_INITIAL_AMMO,
        molotovMaxAmmo: playerRef.current.molotovMaxAmmo ?? MOLOTOV_MAX_AMMO,
        grenadeAmmo: playerRef.current.grenadeAmmo ?? GRENADE_INITIAL_AMMO,
        grenadeMaxAmmo: playerRef.current.grenadeMaxAmmo ?? GRENADE_MAX_AMMO,
      });
    } else if (isThrowableWeapon(playerRef.current.equippedWeapon ?? 'unarmed')) {
      playerRef.current.equippedWeapon = nextTop;
      quickWeaponBadgeRef.current = { weapon: nextTop, timer: QUICK_WEAPON_BADGE_SEC };
      forceHudSyncRef.current = true;
    }
  }, []);

  const inputControllerRef = useRef<InputController | null>(null);
  const inputHooks = {
    phaseRef,
    playerRef,
    pcControlsRef,
    mapModalOpenRef,
    settingsModalOpenRef,
    settingsCapturingRef,
    devMenuOpenRef,
    zTargetActiveRef,
    policeArrestSeqRef,
    arrestQteBounceRef,
    headlightsManualRef,
    reloadRequestedRef,
    steerInputRef,
    userOrbitOffsetRef,
    cameraPitchRef,
    cameraZoomOffsetRef,
    orbitIdleTimeRef,
    keysHeldRef,
    justPressedRef,
    lookBehindRef,
    mouseButtonsHeldRef,
    mouseButtonJustPressedRef,
    draggingLookRef,
    wheelLastPointerRef,
    mouseAimMovedRef,
    activeInputDeviceRef,
    lastKbmKindRef,
    gamepadIndexRef,
    gamepadStatusRef,
    topThrowableRef,
    weaponWheelRef,
    radioWheelRef,
    radioWheelSyncedRef,
    radioPlayerRef,
    unlockAudio: () => audioRef.current.unlock(),
    silenceAudioLoops: () => audioRef.current.silenceLoops(),
    playWeaponSwitch: () => audioRef.current.playWeaponSwitch(),
    onToggleFullscreen: handleToggleFullscreen,
    onFullscreenChange: (fs: boolean) => setIsFullscreen(fs),
    onCloseSettingsModal: () => setSettingsModalOpen(false),
    onCloseMapModal: () => setMapModalOpen(false),
    onCloseDevMenu: () => setDevMenuOpen(false),
    onToggleDevMenu: handleToggleDevMenu,
    onStartGame: () => startGame(),
    onOpenMap: handleOpenMap,
    onOpenSettings: handleOpenSettings,
    onTogglePause: togglePause,
    onResetWorld: resetWorld,
    onSwitchTopThrowable: switchTopThrowable,
    onCycleWeather: handleCycleWeather,
    onCycleCamera: handleCycleCamera,
    onToggleMute: handleToggleMute,
    onTriggerQuickWeaponCycle: triggerQuickWeaponCycle,
    onShowToast: showToast,
    onSetWeaponWheelUi: setWeaponWheelUi,
    onSetRadioWheelUi: (next: unknown) =>
      setRadioWheelUi(next as Parameters<typeof setRadioWheelUi>[0]),
    onGamepadStatusChanged: (status: {
      connected: boolean;
      profile: GamepadProfile;
      label: string;
    }) => {
      hudStore.set((prev) => ({
        ...prev,
        gamepadConnected: status.connected,
        gamepadProfile: status.profile,
        gamepadLabel: status.label,
      }));
    },
  };
  if (inputControllerRef.current === null) {
    inputControllerRef.current = new InputController(inputHooks);
  } else {
    inputControllerRef.current.updateHooks(inputHooks);
  }

  useEffect(() => {
    if (!hudGamepadConnected) {
      clearGamepadMenuFocus();
      return;
    }
    const selector = settingsModalOpen
      ? '[data-gp-menu="graphics"]'
      : mapModalOpen
      ? null
      : hudPhase === 'title'
      ? '[data-gp-menu="title"]'
      : hudPhase === 'paused' || hudPhase === 'gameover'
      ? '[data-gp-menu="status"]'
      : null;

    if (!selector) {
      clearGamepadMenuFocus();
      return;
    }
    const raf = requestAnimationFrame(() => {
      const container = document.querySelector<HTMLElement>(selector);
      if (container) ensureDefaultGamepadFocus(container);
    });
    return () => cancelAnimationFrame(raf);
  }, [hudGamepadConnected, hudPhase, mapModalOpen, settingsModalOpen]);

  const actionsRef = useRef({
    startGame,
    togglePause,
    handleCycleCamera,
    handleOpenMap,
    resetWorld,
  });
  actionsRef.current = {
    startGame,
    togglePause,
    handleCycleCamera,
    handleOpenMap,
    resetWorld,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new GameEngine(canvas, {
      onGraphicsSettingsInit: setGraphicsSettings,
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
      displaySettingsRef,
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
    });
    engineRef.current = engine;
    engine.start();
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setGraphicsSettings(graphicsSettings);
  }, [graphicsSettings]);


  const handleTriggerInteract = useCallback(() => {
    justPressedRef.current.interact = true;
  }, []);

  const handleZTargetDialogueChoice = useCallback((choice: ZTargetDialogueChoice) => {
    if (choice === 'good') {
      justPressedRef.current.dialogueGood = true;
    } else {
      justPressedRef.current.dialogueBad = true;
    }
  }, []);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#0b0f14]">
      {/* Dedicated Three.js 3D WebGL Viewport */}
      <div className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing">
        <canvas ref={canvasRef} data-testid="game-canvas" className="block w-full h-full" />
      </div>

      {/* Lightweight CSS radial depth-of-field background blur (active only while Z-targeting/conversing) */}
      <div
        ref={zTargetDofElRef}
        data-testid="z-target-dof-blur"
        data-dof-active="false"
        aria-hidden="true"
        className="fixed inset-0 z-[5] pointer-events-none transition-opacity duration-200"
        style={{
          display: 'none',
          opacity: 0,
          backdropFilter: 'none',
          maskImage:
            'radial-gradient(ellipse 36% 48% at 50% 46%, transparent 0%, transparent 40%, rgba(0,0,0,0.58) 74%, black 100%)',
          WebkitMaskImage:
            'radial-gradient(ellipse 36% 48% at 50% 46%, transparent 0%, transparent 40%, rgba(0,0,0,0.58) 74%, black 100%)',
          willChange: 'opacity',
        }}
      />

      {/* Pooled Breath-of-the-Wild style Floating Speech Bubbles (strict layer order: ambient 10 < NPC conv 30 < player 40 < QTE 50) */}
      <div className="fixed inset-0 z-10 pointer-events-none overflow-hidden">
        <div
          ref={playerBubbleElRef}
          data-testid="player-speech-bubble"
          data-bubble-phase="hidden"
          style={{
            display: 'none',
            position: 'absolute',
            left: 0,
            top: 0,
            zIndex: 40,
            willChange: 'transform, opacity',
          }}
        >
          <div
            ref={playerBubbleBoxRef}
            className="relative w-max min-w-[245px] max-w-[370px] rounded-2xl border px-5 py-3.5 shadow-2xl"
            style={{
              backgroundColor: 'rgba(13, 18, 25, 0.96)',
              borderColor: 'rgba(252, 211, 77, 0.55)',
              transformOrigin: '50% 0%',
              willChange: 'transform',
            }}
          >
            <div
              ref={playerBubbleTailRef}
              className="w-3.5 h-3.5 rotate-45 border-l border-t absolute -translate-x-1/2 -top-[8px]"
              style={{
                left: '50%',
                backgroundColor: 'rgba(13, 18, 25, 0.96)',
                borderColor: 'rgba(252, 211, 77, 0.55)',
              }}
            />
            <span
              ref={playerBubbleTagRef}
              className="block text-[12px] font-extrabold uppercase tracking-wider leading-none mb-1.5 text-amber-200"
            />
            <span className="relative block text-[17px] font-semibold text-[#f8fafc] leading-snug">
              <span
                ref={playerBubbleSizerRef}
                aria-hidden="true"
                className="invisible block whitespace-normal select-none"
              />
              <span className="absolute inset-0 block whitespace-normal">
                <span ref={playerBubbleTextRef} />
                <span
                  ref={playerBubbleCaretRef}
                  aria-hidden="true"
                  className="dialogue-typewriter-caret inline-block w-[2px] h-[1.05em] ml-[1px] align-[-0.14em] rounded-[1px]"
                  style={{ display: 'none', backgroundColor: '#fde68a' }}
                />
              </span>
            </span>
          </div>
        </div>
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            data-testid={`npc-speech-bubble-${idx}`}
            data-bubble-phase="hidden"
            data-dialogue-typewriter="false"
            ref={(el) => {
              speechBubbleRefs.current[idx] = el;
            }}
            style={{
              display: 'none',
              position: 'absolute',
              left: 0,
              top: 0,
              zIndex: 10,
              willChange: 'transform, opacity',
            }}
          >
            <div
              ref={(el) => {
                speechBoxRefs.current[idx] = el;
              }}
              className="relative w-max min-w-[110px] max-w-[190px] rounded-xl border border-amber-300/35 px-2.5 py-1.5 shadow-md"
              style={{
                backgroundColor: 'rgba(13, 18, 25, 0.80)',
                transformOrigin: '50% 100%',
                willChange: 'transform',
              }}
            >
              <span
                ref={(el) => {
                  speechRoleRefs.current[idx] = el;
                }}
                className="block text-[9px] font-bold uppercase tracking-wider text-amber-400/80 leading-none mb-0.5"
              />
              <span
                ref={(el) => {
                  speechMsgWrapRefs.current[idx] = el;
                }}
                className="relative block text-[11px] font-medium text-[#e2e8f0] leading-tight"
              >
                <span
                  ref={(el) => {
                    speechSizerRefs.current[idx] = el;
                  }}
                  aria-hidden="true"
                  className="invisible block whitespace-normal select-none"
                />
                <span className="absolute inset-0 block whitespace-normal">
                  <span
                    ref={(el) => {
                      speechTextRefs.current[idx] = el;
                    }}
                  />
                  <span
                    ref={(el) => {
                      speechCaretRefs.current[idx] = el;
                    }}
                    aria-hidden="true"
                    className="dialogue-typewriter-caret inline-block w-[2px] h-[1.05em] ml-[1px] align-[-0.14em] rounded-[1px]"
                    style={{ display: 'none', backgroundColor: '#fbbf24' }}
                  />
                </span>
              </span>
              <div
                ref={(el) => {
                  speechTailRefs.current[idx] = el;
                }}
                className="w-2 h-2 rotate-45 border-r border-b border-amber-300/35 absolute left-1/2 -translate-x-1/2 -bottom-[5px]"
                style={{ backgroundColor: 'rgba(13, 18, 25, 0.80)' }}
              />
            </div>
          </div>
        ))}

        {/* Floating Arrest Struggle QTE Marker anchored above the arresting officer */}
        <div
          ref={arrestQteElRef}
          data-testid="arrest-qte-marker"
          data-qte-device="mouse"
          style={{
            display: 'none',
            position: 'absolute',
            left: 0,
            top: 0,
            zIndex: 50,
            willChange: 'transform',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '4px',
          }}
        >
          <div
            className="relative flex items-center justify-center w-[68px] h-[68px] rounded-full shadow-2xl"
            style={{ backgroundColor: 'rgba(13, 18, 25, 0.95)' }}
          >
            <svg viewBox="0 0 64 64" className="absolute inset-0 w-full h-full -rotate-90">
              {/* Outer countdown track */}
              <circle cx="32" cy="32" r="28" fill="none" stroke="rgba(239,68,68,0.22)" strokeWidth="3" />
              <circle
                ref={arrestQteTimeRingRef}
                cx="32"
                cy="32"
                r="28"
                fill="none"
                stroke="#ef4444"
                strokeWidth="3"
                strokeDasharray="175.9"
                strokeDashoffset="0"
                strokeLinecap="round"
              />
              {/* Inner mash progress ring */}
              <circle cx="32" cy="32" r="24" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="5" />
              <circle
                ref={arrestQteRingRef}
                cx="32"
                cy="32"
                r="24"
                fill="none"
                stroke="#f59e0b"
                strokeWidth="5"
                strokeDasharray="150.8"
                strokeDashoffset="150.8"
                strokeLinecap="round"
              />
            </svg>

            {/* PlayStation Square face button */}
            <span
              ref={(el) => { arrestQteIconRefs.current.ps_square = el; }}
              style={{ display: 'none' }}
              className="items-center justify-center w-9 h-9 rounded-full bg-zinc-900 border border-pink-400/80 shadow-inner"
              aria-hidden="true"
            >
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
                <rect x="5" y="5" width="14" height="14" rx="1.5" stroke="#f472b6" strokeWidth="2.8" />
              </svg>
            </span>

            {/* Xbox X face button */}
            <span
              ref={(el) => { arrestQteIconRefs.current.xbox_x = el; }}
              style={{ display: 'none' }}
              className="items-center justify-center w-9 h-9 rounded-full bg-zinc-900 border border-sky-400/80 shadow-inner"
              aria-hidden="true"
            >
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
                <path d="M6.5 6.5L17.5 17.5M17.5 6.5L6.5 17.5" stroke="#38bdf8" strokeWidth="3.2" strokeLinecap="round" />
              </svg>
            </span>

            {/* Nintendo Switch Pro Y face button */}
            <span
              ref={(el) => { arrestQteIconRefs.current.switch_y = el; }}
              style={{ display: 'none' }}
              className="items-center justify-center w-9 h-9 rounded-full bg-zinc-900 border border-yellow-300/80 shadow-inner"
              aria-hidden="true"
            >
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
                <path d="M6.5 6.2L12 12.6L17.5 6.2M12 12.6V18.2" stroke="#facc15" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>

            {/* Generic gamepad button 3 */}
            <span
              ref={(el) => { arrestQteIconRefs.current.generic_x = el; }}
              style={{ display: 'none' }}
              className="items-center justify-center w-9 h-9 rounded-full bg-zinc-900 border border-slate-300/80 shadow-inner"
              aria-hidden="true"
            >
              <span className="text-[13px] font-black text-slate-100 leading-none select-none">X</span>
            </span>

            {/* Mouse Left-Click icon */}
            <span
              ref={(el) => { arrestQteIconRefs.current.mouse_left = el; }}
              style={{ display: 'flex' }}
              className="items-center justify-center w-9 h-9"
              aria-hidden="true"
            >
              <svg viewBox="0 0 28 32" className="w-6 h-7" fill="none">
                <rect x="4" y="2" width="20" height="28" rx="10" fill="#18181b" stroke="#e4e4e7" strokeWidth="1.8" />
                {/* Highlighted LEFT mouse button quadrant */}
                <path d="M14 2.9V14H4.9V12C4.9 6.97 8.97 2.9 14 2.9Z" fill="#f59e0b" />
                <line x1="14" y1="2.5" x2="14" y2="14" stroke="#18181b" strokeWidth="1.6" />
                <line x1="4.5" y1="14" x2="23.5" y2="14" stroke="#e4e4e7" strokeWidth="1.4" />
                <rect x="12.4" y="6.8" width="3.2" height="5.2" rx="1.6" fill="#09090b" stroke="#f4f4f5" strokeWidth="0.9" />
              </svg>
            </span>

            {/* Keyboard X keycap icon */}
            <span
              ref={(el) => { arrestQteIconRefs.current.keyboard_x = el; }}
              style={{ display: 'none' }}
              className="items-center justify-center w-9 h-9"
              aria-hidden="true"
            >
              <svg viewBox="0 0 32 32" className="w-8 h-8" fill="none">
                <rect x="2" y="3" width="28" height="26" rx="5.5" fill="#27272a" stroke="#f59e0b" strokeWidth="2" />
                <rect x="4" y="4.5" width="24" height="20" rx="3.8" fill="#18181b" stroke="#52525b" strokeWidth="1" />
                <text x="16" y="19.5" textAnchor="middle" fill="#fef3c7" fontSize="14" fontWeight="900" fontFamily="system-ui, sans-serif">X</text>
              </svg>
            </span>

            {/* Hidden screen-reader glyph synced with prompt */}
            <span ref={arrestQteKeyRef} className="sr-only">
              CLIC
            </span>
          </div>
          <div
            className="px-2.5 py-0.5 rounded-md border border-amber-400/70 text-[10px] font-extrabold uppercase tracking-wider text-amber-200 shadow-lg flex items-center gap-1.5"
            style={{ backgroundColor: 'rgba(13, 18, 25, 0.94)' }}
          >
            <span ref={arrestQteLabelRef}>¡SUÉLTATE! · CLIC IZQ</span>
            <span ref={arrestQteTimeRef} className="text-red-400 tabular-nums">
              3.6s
            </span>
          </div>
        </div>
      </div>

      {hudPhase === 'title' && (
        <TitleOverlay
          onStart={() => startGame(true)}
          onOpenMap={handleOpenMap}
          onOpenSettings={handleOpenSettings}
          gamepadConnected={hudGamepadConnected}
          gamepadProfile={hudGamepadProfile}
          gamepadLabel={hudGamepadLabel}
        />
      )}

      <>
        {hudPhase !== 'title' && (
          <GameHud
            minimapLiveRef={minimapLiveRef}
            showFpsCounter={graphicsSettings.showFpsCounter}
            fpsReadout={perfTelemetry.fps}
            displaySettings={displaySettings}
            pcBindings={pcControls.bindings}
            gpBindings={gamepadControls.bindings}
            onOpenMap={handleOpenMap}
            onClearWaypoint={handleClearWaypoint}
            onTriggerInteract={handleTriggerInteract}
            onZTargetDialogueChoice={handleZTargetDialogueChoice}
          />
        )}

        {weaponWheelUi.open && (
          <WeaponWheel
            open={weaponWheelUi.open}
            selectedWeapon={weaponWheelUi.selected}
            topSlotWeapon={weaponWheelUi.topSlotWeapon}
            pointerDx={weaponWheelUi.dx}
            pointerDy={weaponWheelUi.dy}
            pistolAmmo={weaponWheelUi.ammo}
            pistolMagSize={weaponWheelUi.magSize}
            molotovAmmo={weaponWheelUi.molotovAmmo}
            molotovMaxAmmo={weaponWheelUi.molotovMaxAmmo}
            grenadeAmmo={weaponWheelUi.grenadeAmmo}
            grenadeMaxAmmo={weaponWheelUi.grenadeMaxAmmo}
            gamepadConnected={hudGamepadConnected}
            gamepadProfile={hudGamepadProfile}
            pcWheelKeyLabel={formatPcBindingLabel(pcControls.bindings.weaponWheel)}
            gpWheelLabel={getGamepadInputLabel(
              gamepadControls.bindings.weaponWheel,
              hudGamepadProfile ?? 'xbox'
            )}
            onStepTopSlot={switchTopThrowable}
          />
        )}

        {radioWheelUi.open && (
          <RadioWheel
            open={radioWheelUi.open}
            selectedStationId={radioWheelUi.selectedStationId}
            pointerDx={radioWheelUi.dx}
            pointerDy={radioWheelUi.dy}
            stations={radioWheelUi.stations}
            gamepadConnected={hudGamepadConnected}
            pcRadioKeyLabel={formatPcBindingLabel(pcControls.bindings.radio)}
          />
        )}

        <Suspense fallback={null}>
          {mapModalOpen && (
            <MapPickerModal
              open={mapModalOpen}
              playerPos={{ lat: playerRef.current.lat, lng: playerRef.current.lng }}
              playerHeading={playerRef.current.heading}
              vehicles={vehiclesRef.current}
              places={placesUi}
              activeWaypoint={customWaypointUi}
              wantedLevel={playerRef.current.wantedLevel}
              wantedState={playerRef.current.wantedState}
              crimeArea={
                playerRef.current.wantedLevel > 0 &&
                playerRef.current.crimeLat !== null &&
                playerRef.current.crimeLng !== null &&
                playerRef.current.crimeRadiusM > 0
                  ? {
                      lat: playerRef.current.crimeLat,
                      lng: playerRef.current.crimeLng,
                      radiusM: playerRef.current.crimeRadiusM,
                    }
                  : null
              }
              gamepadConnected={hudGamepadConnected}
              gamepadProfile={hudGamepadProfile}
              onClose={() => setMapModalOpen(false)}
              onSelectDestination={handleSelectCustomDestination}
              onClearDestination={handleClearWaypoint}
            />
          )}
        </Suspense>

        {(hudPhase === 'paused' || hudPhase === 'gameover') && (
          <StatusModal
            isFullscreen={isFullscreen}
            onResume={togglePause}
            onOpenMap={handleOpenMap}
            onOpenSettings={handleOpenSettings}
            onToggleFullscreen={handleToggleFullscreen}
            onRestart={() => resetWorld('playing')}
            onReturnTitle={() => resetWorld('title')}
          />
        )}

        {settingsModalOpen && (
          <ModalErrorBoundary
            title="Error en opciones del juego"
            onClose={handleCloseSettings}
          >
            <GraphicsSettingsModal
              open={settingsModalOpen}
              settings={graphicsSettings}
              displaySettings={displaySettings}
              audioSettings={audioSettings}
              pcControls={pcControls}
              gamepadControls={gamepadControls}
              isFullscreen={isFullscreen}
              telemetry={perfTelemetry}
              gamepadConnected={hudGamepadConnected}
              gamepadProfile={hudGamepadProfile}
              onChange={handleChangeGraphicsSettings}
              onChangeDisplay={handleChangeDisplaySettings}
              onChangeAudio={handleChangeAudioSettings}
              onChangePcControls={handleChangePcControls}
              onChangeGamepadControls={handleChangeGamepadControls}
              onTestAudio={() => {
                audioRef.current.unlock();
                audioRef.current.playUiClick();
              }}
              onCapturingChange={(capturing) => {
                settingsCapturingRef.current = capturing;
              }}
              onToggleFullscreen={handleToggleFullscreen}
              onResetDefault={handleResetOptionsTab}
              onClose={handleCloseSettings}
            />
          </ModalErrorBoundary>
        )}

        <Suspense fallback={null}>
          {devMenuOpen && (
            <DeveloperMenuModal
              open={devMenuOpen}
              state={devMenuState}
              onClose={() => setDevMenuOpen(false)}
              onSpawnVehicle={handleDevSpawnVehicle}
              onRepairVehicle={handleDevRepairVehicle}
              onClearExtraVehicles={handleDevClearExtraVehicles}
              onSetWeather={handleDevSetWeather}
              onSetSolarHours={handleDevSetSolarHours}
              onToggleHeadlights={handleDevToggleHeadlights}
              onSpawnNpcs={handleDevSpawnNpcs}
              onClearExtraNpcs={handleDevClearExtraNpcs}
              onToggleNoclip={handleDevToggleNoclip}
              onSetNoclipSpeed={handleDevSetNoclipSpeed}
              onToggleGodMode={handleDevToggleGodMode}
              onHealFull={handleDevHealFull}
              onAddCash={handleDevAddCash}
              onGiveAmmo={handleDevGiveAmmo}
              onSetWantedLevel={handleDevSetWantedLevel}
              onTeleport={handleDevTeleport}
              onTeleportRandomRamp={handleDevTeleportRandomRamp}
              onRegenerateRamps={handleDevRegenerateRamps}
            />
          )}
        </Suspense>
      </>
    </div>
  );
};
