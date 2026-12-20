import { useSyncExternalStore } from 'react';
import { CALDAS_OFFLINE_PLACES } from './geo';
import { WEATHER_LABELS } from './weather';
import {
  GRENADE_INITIAL_AMMO,
  GRENADE_MAX_AMMO,
  MOLOTOV_INITIAL_AMMO,
  MOLOTOV_MAX_AMMO,
} from './molotov';
import { PISTOL_MAG_SIZE } from './weapons';
import { PLAYER_MAX_HP } from './worldInit';
import { MAX_CONVERSATION_TURNS } from './zTargetDialogue';
import type { HudSnapshot } from './types';

export const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  hp: PLAYER_MAX_HP,
  maxHp: PLAYER_MAX_HP,
  stamina: 100,
  cash: 250,
  wantedLevel: 0,
  wantedState: 'none',
  wantedDispatching: false,
  wantedEscaping: false,
  wantedEvadeProgress: 0,
  wantedCooldownLeft: 0,
  bustedProgress: 0,
  speedKmh: 0,
  inVehicle: false,
  vehicleName: '',
  vehicleHp: 0,
  vehicleMaxHp: 0,
  gamepadConnected: false,
  gamepadProfile: 'generic',
  gamepadLabel: '',
  nearbyVehicleName: null,
  customWaypoint: null,
  stolenVehiclesCount: 0,
  weather: 'clear',
  weatherLabel: WEATHER_LABELS.clear,
  sectorName: 'Parque Principal',
  roadName: 'Calle 129 Sur',
  altitudeM: 1753,
  mapType: 'hybrid',
  cameraMode: 'chase',
  muted: false,
  placesLoadedCount: CALDAS_OFFLINE_PLACES.length,
  elapsedSec: 0,
  endReason: null,
  toastText: null,
  vehicleBanner: null,
  zoneBanner: null,
  equippedWeapon: 'unarmed',
  pistolAmmo: PISTOL_MAG_SIZE,
  pistolMagSize: PISTOL_MAG_SIZE,
  molotovAmmo: MOLOTOV_INITIAL_AMMO,
  molotovMaxAmmo: MOLOTOV_MAX_AMMO,
  grenadeAmmo: GRENADE_INITIAL_AMMO,
  grenadeMaxAmmo: GRENADE_MAX_AMMO,
  isReloading: false,
  isAiming: false,
  zTargetActive: false,
  zTargetHistory: [],
  zTargetClosed: false,
  zTargetTurnsMax: MAX_CONVERSATION_TURNS,
  inputDevice: 'kbm',
  crosshairSpread: 0,
  hitMarkerActive: false,
  hitMarkerKill: false,
  quickWeaponBadge: null,
  swimming: false,
  vehicleWaterDamaged: false,
  vehicleOnFire: false,
  vehicleFireTimeLeft: 0,
  radio: null,
};

export function hudSnapshotsEqual(a: HudSnapshot, b: HudSnapshot): boolean {
  if (
    a.phase !== b.phase ||
    a.hp !== b.hp ||
    a.stamina !== b.stamina ||
    a.cash !== b.cash ||
    a.wantedLevel !== b.wantedLevel ||
    a.wantedState !== b.wantedState ||
    Boolean(a.wantedDispatching) !== Boolean(b.wantedDispatching) ||
    a.wantedEscaping !== b.wantedEscaping ||
    Math.round(a.wantedEvadeProgress * 100) !== Math.round(b.wantedEvadeProgress * 100) ||
    Math.ceil(a.wantedCooldownLeft) !== Math.ceil(b.wantedCooldownLeft) ||
    Math.round(a.bustedProgress * 100) !== Math.round(b.bustedProgress * 100) ||
    a.speedKmh !== b.speedKmh ||
    a.inVehicle !== b.inVehicle ||
    a.vehicleName !== b.vehicleName ||
    a.vehicleHp !== b.vehicleHp ||
    a.vehicleGear !== b.vehicleGear ||
    a.vehicleBraking !== b.vehicleBraking ||
    a.vehicleHandbraking !== b.vehicleHandbraking ||
    a.vehicleDrifting !== b.vehicleDrifting ||
    Boolean(a.isMoto) !== Boolean(b.isMoto) ||
    Boolean(a.motoWheelie) !== Boolean(b.motoWheelie) ||
    Boolean(a.motoStoppie) !== Boolean(b.motoStoppie) ||
    Boolean(a.motoTuck) !== Boolean(b.motoTuck) ||
    Boolean(a.swimming) !== Boolean(b.swimming) ||
    Boolean(a.vehicleWaterDamaged) !== Boolean(b.vehicleWaterDamaged) ||
    Boolean(a.vehicleOnFire) !== Boolean(b.vehicleOnFire) ||
    Math.ceil(a.vehicleFireTimeLeft ?? 0) !== Math.ceil(b.vehicleFireTimeLeft ?? 0) ||
    Math.round((a.vehicleRpmNorm ?? 0) * 20) !== Math.round((b.vehicleRpmNorm ?? 0) * 20) ||
    Boolean(a.gamepadConnected) !== Boolean(b.gamepadConnected) ||
    a.gamepadProfile !== b.gamepadProfile ||
    a.nearbyVehicleName !== b.nearbyVehicleName ||
    a.stolenVehiclesCount !== b.stolenVehiclesCount ||
    a.weather !== b.weather ||
    a.sectorName !== b.sectorName ||
    a.roadName !== b.roadName ||
    a.cameraMode !== b.cameraMode ||
    a.muted !== b.muted ||
    a.endReason !== b.endReason ||
    a.toastText !== b.toastText ||
    a.vehicleBanner !== b.vehicleBanner ||
    a.zoneBanner !== b.zoneBanner ||
    a.equippedWeapon !== b.equippedWeapon ||
    a.pistolAmmo !== b.pistolAmmo ||
    (a.molotovAmmo ?? MOLOTOV_INITIAL_AMMO) !== (b.molotovAmmo ?? MOLOTOV_INITIAL_AMMO) ||
    (a.grenadeAmmo ?? GRENADE_INITIAL_AMMO) !== (b.grenadeAmmo ?? GRENADE_INITIAL_AMMO) ||
    Boolean(a.isReloading) !== Boolean(b.isReloading) ||
    Boolean(a.isAiming) !== Boolean(b.isAiming) ||
    Boolean(a.zTargetActive) !== Boolean(b.zTargetActive) ||
    Boolean(a.zTargetClosed) !== Boolean(b.zTargetClosed) ||
    (a.zTargetHistory?.join(',') ?? '') !== (b.zTargetHistory?.join(',') ?? '') ||
    a.inputDevice !== b.inputDevice ||
    Math.round((a.crosshairSpread ?? 0) * 10) !== Math.round((b.crosshairSpread ?? 0) * 10) ||
    Boolean(a.hitMarkerActive) !== Boolean(b.hitMarkerActive) ||
    Boolean(a.hitMarkerKill) !== Boolean(b.hitMarkerKill) ||
    Boolean(a.quickWeaponBadge) !== Boolean(b.quickWeaponBadge) ||
    (a.quickWeaponBadge &&
      b.quickWeaponBadge &&
      (a.quickWeaponBadge.weapon !== b.quickWeaponBadge.weapon ||
        Math.round(a.quickWeaponBadge.progress01 * 20) !==
          Math.round(b.quickWeaponBadge.progress01 * 20)))
  ) {
    return false;
  }
  if (a.phase !== 'playing' && Math.floor(a.elapsedSec) !== Math.floor(b.elapsedSec)) {
    return false;
  }
  if (Boolean(a.customWaypoint) !== Boolean(b.customWaypoint)) return false;
  if (a.customWaypoint && b.customWaypoint) {
    if (
      a.customWaypoint.label !== b.customWaypoint.label ||
      Math.round(a.customWaypoint.distanceM) !== Math.round(b.customWaypoint.distanceM)
    ) {
      return false;
    }
  }
  if (Boolean(a.radio) !== Boolean(b.radio)) return false;
  if (a.radio && b.radio) {
    if (
      a.radio.stationId !== b.radio.stationId ||
      a.radio.trackId !== b.radio.trackId ||
      a.radio.isPlaying !== b.radio.isPlaying ||
      Math.round(a.radio.holdProgress01 * 20) !== Math.round(b.radio.holdProgress01 * 20)
    ) {
      return false;
    }
  }
  return true;
}

type Listener = () => void;

export interface HudStore {
  getSnapshot: () => HudSnapshot;
  subscribe: (listener: Listener) => () => void;
  set: (next: HudSnapshot | ((prev: HudSnapshot) => HudSnapshot)) => void;
}

export function createHudStore(initial: HudSnapshot = INITIAL_HUD): HudStore {
  let snapshot = initial;
  const listeners = new Set<Listener>();

  const getSnapshot = (): HudSnapshot => snapshot;

  const subscribe = (listener: Listener): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const set = (next: HudSnapshot | ((prev: HudSnapshot) => HudSnapshot)): void => {
    const resolved = typeof next === 'function' ? next(snapshot) : next;
    if (Object.is(resolved, snapshot)) return;
    snapshot = resolved;
    listeners.forEach((listener) => listener());
  };

  return { getSnapshot, subscribe, set };
}

export const hudStore = createHudStore(INITIAL_HUD);

export function useHudSnapshot(): HudSnapshot {
  return useSyncExternalStore(hudStore.subscribe, hudStore.getSnapshot, hudStore.getSnapshot);
}

/**
 * Subscribe only to a derived primitive/scalar field from the HUD store so
 * components like CaldasWorld do not re-render when speed, HP, or ammo tick.
 */
export function useHudSelector<T>(selector: (snapshot: HudSnapshot) => T): T {
  return useSyncExternalStore(
    hudStore.subscribe,
    () => selector(hudStore.getSnapshot()),
    () => selector(hudStore.getSnapshot())
  );
}
