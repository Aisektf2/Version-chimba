import * as THREE from 'three';
import { normalizeAngle } from '../game/vehicleQueries';
import {
  detectGamepadProfile,
  getGamepadDisplayName,
  selectActiveGamepad,
  type GamepadProfile,
} from '../game/gamepad';
import { clearGamepadMenuFocus } from '../game/gamepadMenu';
import { isDevMenuToggleKey } from '../game/devTools';
import {
  GRENADE_INITIAL_AMMO,
  GRENADE_MAX_AMMO,
  MOLOTOV_INITIAL_AMMO,
  MOLOTOV_MAX_AMMO,
} from '../game/molotov';
import { PISTOL_MAG_SIZE, isThrowableWeapon, selectWeaponFromWheelVector } from '../game/weapons';
import {
  selectStationFromWheelVector,
  stepRadioWheelStationByOffset,
  stepWheelPointerDelta,
} from '../game/radio';
import { registerArrestQtePress, type PoliceArrestSequenceState } from '../game/policeArrest';
import type { GamePhase, PlayerState, WeaponId } from '../game/types';
import type { PcControlsSettings } from '../game/settings';
import type { RadioPlayer } from '../game/radioPlayer';

export interface GamepadStatusSnapshot {
  connected: boolean;
  profile: GamepadProfile;
  label: string;
}

export interface InputControllerState {
  keysHeld: Record<string, boolean>;
  mouseButtonsHeld: Record<number, boolean>;
  mouseButtonJustPressed: Record<number, boolean>;
  justPressed: {
    interact: boolean;
    jump: boolean;
    honk: boolean;
    dialogueGood: boolean;
    dialogueBad: boolean;
  };
  lookBehind: boolean;
  draggingLook: { active: boolean; lastX: number; lastY: number; movedDist: number };
  wheelLastPointer: { active: boolean; x: number; y: number };
  mouseAimMoved: number;
  pointerLockChangedAtMs: number;
  activeInputDevice: 'kbm' | 'gamepad';
  lastKbmKind: 'keyboard' | 'mouse';
  gamepadIndex: number | null;
  gamepadStatus: GamepadStatusSnapshot;
}

export interface InputControllerHooks {
  // Read-only state getters/refs
  phaseRef: { current: GamePhase };
  playerRef: { current: PlayerState };
  pcControlsRef: { current: PcControlsSettings };
  mapModalOpenRef: { current: boolean };
  settingsModalOpenRef: { current: boolean };
  settingsCapturingRef: { current: boolean };
  devMenuOpenRef: { current: boolean };
  zTargetActiveRef: { current: boolean };
  policeArrestSeqRef: { current: PoliceArrestSequenceState | null };
  arrestQteBounceRef: { current: number };
  headlightsManualRef: { current: boolean | null };
  reloadRequestedRef: { current: boolean };
  steerInputRef: { current: number };
  userOrbitOffsetRef: { current: number };
  cameraPitchRef: { current: number };
  cameraZoomOffsetRef: { current: number };
  orbitIdleTimeRef: { current: number };
  keysHeldRef: { current: Record<string, boolean> };
  justPressedRef: {
    current: {
      interact: boolean;
      jump: boolean;
      honk: boolean;
      dialogueGood: boolean;
      dialogueBad: boolean;
    };
  };
  lookBehindRef: { current: boolean };
  mouseButtonsHeldRef: { current: Record<number, boolean> };
  mouseButtonJustPressedRef: { current: Record<number, boolean> };
  draggingLookRef: {
    current: { active: boolean; lastX: number; lastY: number; movedDist: number };
  };
  wheelLastPointerRef: { current: { active: boolean; x: number; y: number } };
  mouseAimMovedRef: { current: number };
  activeInputDeviceRef: { current: 'kbm' | 'gamepad' };
  lastKbmKindRef: { current: 'keyboard' | 'mouse' };
  gamepadIndexRef: { current: number | null };
  gamepadStatusRef: { current: GamepadStatusSnapshot };
  topThrowableRef: { current: 'molotov' | 'grenade' };
  weaponWheelRef: {
    current: {
      open: boolean;
      selected: WeaponId;
      topSlotWeapon: 'molotov' | 'grenade';
      dx: number;
      dy: number;
      lastSyncMs: number;
    };
  };
  radioWheelRef: {
    current: {
      open: boolean;
      selectedStationId: string;
      activeStationId: string;
      dx: number;
      dy: number;
      stickMoved: boolean;
      lastSyncMs: number;
    };
  };
  radioWheelSyncedRef: {
    current: {
      selectedStationId: string;
      dxQ: number;
      dyQ: number;
      sig: string;
    };
  };
  radioPlayerRef: { current: RadioPlayer };
  unlockAudio: () => void;
  silenceAudioLoops: () => void;
  playWeaponSwitch: () => void;

  // Action callbacks
  onToggleFullscreen: () => void;
  onFullscreenChange: (isFullscreen: boolean) => void;
  onCloseSettingsModal: () => void;
  onCloseMapModal: () => void;
  onCloseDevMenu: () => void;
  onToggleDevMenu: () => void;
  onStartGame: () => void;
  onOpenMap: () => void;
  onOpenSettings: () => void;
  onTogglePause: () => void;
  onResetWorld: (phase: GamePhase) => void;
  onSwitchTopThrowable: () => void;
  onCycleWeather: () => void;
  onCycleCamera: () => void;
  onToggleMute: () => void;
  onTriggerQuickWeaponCycle: () => void;
  onShowToast: (msg: string, durationSec?: number) => void;
  onSetWeaponWheelUi: (
    next:
      | {
          open: boolean;
          selected: WeaponId;
          topSlotWeapon: 'molotov' | 'grenade';
          dx: number;
          dy: number;
          ammo: number;
          magSize: number;
          molotovAmmo: number;
          molotovMaxAmmo: number;
          grenadeAmmo: number;
          grenadeMaxAmmo: number;
        }
      | ((prev: {
          open: boolean;
          selected: WeaponId;
          topSlotWeapon: 'molotov' | 'grenade';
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
          topSlotWeapon: 'molotov' | 'grenade';
          dx: number;
          dy: number;
          ammo: number;
          magSize: number;
          molotovAmmo: number;
          molotovMaxAmmo: number;
          grenadeAmmo: number;
          grenadeMaxAmmo: number;
        })
  ) => void;
  onSetRadioWheelUi: (next: unknown) => void;
  onGamepadStatusChanged: (status: GamepadStatusSnapshot) => void;
}

function matchesKeyBind(binding: string, code: string): boolean {
  if (!binding || binding === 'none') return false;
  if (binding === code) return true;
  if (binding === 'ShiftLeft' && code === 'ShiftRight') return true;
  if (binding === 'ShiftRight' && code === 'ShiftLeft') return true;
  return false;
}

/**
 * Centralizes all keyboard, mouse, wheel, pointer-lock, visibility, fullscreen,
 * and gamepad DOM listeners outside React components.
 */
export class InputController {
  private hooks: InputControllerHooks;
  private canvas: HTMLCanvasElement | null = null;
  private pointerLockChangedAtMs = 0;

  constructor(hooks: InputControllerHooks) {
    this.hooks = hooks;
  }

  public updateHooks(hooks: InputControllerHooks): void {
    this.hooks = hooks;
  }

  public get state(): InputControllerState {
    const h = this.hooks;
    return {
      keysHeld: h.keysHeldRef.current,
      mouseButtonsHeld: h.mouseButtonsHeldRef.current,
      mouseButtonJustPressed: h.mouseButtonJustPressedRef.current,
      justPressed: h.justPressedRef.current,
      lookBehind: h.lookBehindRef.current,
      draggingLook: h.draggingLookRef.current,
      wheelLastPointer: h.wheelLastPointerRef.current,
      mouseAimMoved: h.mouseAimMovedRef.current,
      pointerLockChangedAtMs: this.pointerLockChangedAtMs,
      activeInputDevice: h.activeInputDeviceRef.current,
      lastKbmKind: h.lastKbmKindRef.current,
      gamepadIndex: h.gamepadIndexRef.current,
      gamepadStatus: h.gamepadStatusRef.current,
    };
  }

  public clearInputs = (): void => {
    const h = this.hooks;
    h.silenceAudioLoops();
    h.keysHeldRef.current = {};
    h.lookBehindRef.current = false;
    h.steerInputRef.current = 0;
    h.draggingLookRef.current.active = false;
    h.wheelLastPointerRef.current.active = false;
    h.mouseButtonsHeldRef.current = {};
    h.mouseButtonJustPressedRef.current = {};
    h.reloadRequestedRef.current = false;
    if (h.weaponWheelRef.current.open) {
      h.weaponWheelRef.current.open = false;
      h.onSetWeaponWheelUi((prev) => ({ ...prev, open: false }));
    }
    if (h.radioWheelRef.current.open) {
      h.radioWheelRef.current.open = false;
      h.onSetRadioWheelUi((prev: Record<string, unknown>) => ({ ...prev, open: false }));
    }
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const h = this.hooks;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
    ) {
      return;
    }

    if (h.settingsModalOpenRef.current && h.settingsCapturingRef.current) {
      return;
    }

    h.activeInputDeviceRef.current = 'kbm';
    h.lastKbmKindRef.current = 'keyboard';
    h.unlockAudio();
    h.radioPlayerRef.current.unlockFromGesture();
    const code = e.code;
    const pcB = h.pcControlsRef.current.bindings;

    if (e.code === 'F11') {
      e.preventDefault();
      h.onToggleFullscreen();
      return;
    }

    if (h.settingsModalOpenRef.current) {
      if (code === 'Escape' || code === 'KeyO') {
        e.preventDefault();
        h.onCloseSettingsModal();
      }
      return;
    }

    if (h.mapModalOpenRef.current) {
      if (code === 'Escape' || matchesKeyBind(pcB.map, code)) {
        e.preventDefault();
        h.onCloseMapModal();
      }
      return;
    }

    if (isDevMenuToggleKey(e.key) && !e.repeat) {
      if (h.phaseRef.current === 'playing' || h.devMenuOpenRef.current) {
        e.preventDefault();
        h.onToggleDevMenu();
        return;
      }
    }

    if (h.devMenuOpenRef.current) {
      if (code === 'Escape') {
        e.preventDefault();
        h.onCloseDevMenu();
      }
      return;
    }

    if (h.phaseRef.current === 'title') {
      if (code === 'Enter' || code === 'Space') {
        e.preventDefault();
        h.onStartGame();
      } else if (matchesKeyBind(pcB.map, code) && !e.repeat) {
        e.preventDefault();
        h.onOpenMap();
      } else if (code === 'KeyO' && !e.repeat) {
        e.preventDefault();
        h.onOpenSettings();
      }
      return;
    }

    if (code === 'Escape' || matchesKeyBind(pcB.pause, code)) {
      e.preventDefault();
      h.onTogglePause();
      return;
    }

    if (code === 'KeyO' && !e.repeat) {
      e.preventDefault();
      h.onOpenSettings();
      return;
    }

    if (h.phaseRef.current !== 'playing') {
      if (h.phaseRef.current === 'gameover' && (code === 'Enter' || code === 'Space')) {
        e.preventDefault();
        h.onResetWorld('playing');
      }
      return;
    }

    if (
      h.weaponWheelRef.current.open &&
      !e.repeat &&
      (code === 'ArrowLeft' || code === 'ArrowRight' || code === 'KeyQ' || code === 'KeyE')
    ) {
      e.preventDefault();
      h.onSwitchTopThrowable();
      return;
    }

    if (h.zTargetActiveRef.current && !h.playerRef.current.vehicleId && !e.repeat) {
      if (code === 'KeyG') {
        e.preventDefault();
        h.justPressedRef.current.dialogueGood = true;
        return;
      }
      if (code === 'KeyF') {
        e.preventDefault();
        h.justPressedRef.current.dialogueBad = true;
        return;
      }
    }

    if (matchesKeyBind(pcB.map, code) && !e.repeat) {
      e.preventDefault();
      h.onOpenMap();
      return;
    } else if (matchesKeyBind(pcB.interact, code) && !e.repeat) {
      h.justPressedRef.current.interact = true;
    } else if (matchesKeyBind(pcB.horn, code) && !e.repeat) {
      h.justPressedRef.current.honk = true;
    } else if (matchesKeyBind(pcB.jumpOrHandbrake, code) && !e.repeat) {
      h.justPressedRef.current.jump = true;
    } else if (matchesKeyBind(pcB.lookBehind, code)) {
      h.lookBehindRef.current = true;
    } else if (
      pcB.headlights &&
      pcB.headlights !== 'none' &&
      matchesKeyBind(pcB.headlights, code) &&
      !e.repeat
    ) {
      h.headlightsManualRef.current = !h.headlightsManualRef.current;
      h.onShowToast(h.headlightsManualRef.current ? 'Luces: Encendidas' : 'Luces: Apagadas', 1.5);
    } else if (matchesKeyBind(pcB.weather, code) && !e.repeat) {
      h.onCycleWeather();
    } else if (matchesKeyBind(pcB.camera, code) && !e.repeat) {
      h.onCycleCamera();
    } else if (matchesKeyBind(pcB.mute, code) && !e.repeat) {
      h.onToggleMute();
    } else if (matchesKeyBind(pcB.reload, code) && !e.repeat) {
      h.reloadRequestedRef.current = true;
    } else if (matchesKeyBind(pcB.quickWeaponSwitch, code) && !e.repeat) {
      e.preventDefault();
      h.onTriggerQuickWeaponCycle();
    } else if (matchesKeyBind(pcB.weaponWheel, code)) {
      e.preventDefault();
      if (h.playerRef.current.vehicleId) {
        // Inside a vehicle, Weapon Wheel is disabled: single tap cycles weapons cleanly with 2s circular badge
        if (!e.repeat) {
          h.onTriggerQuickWeaponCycle();
        }
      } else if (!e.repeat && !h.weaponWheelRef.current.open) {
        if (h.radioWheelRef.current.open) {
          h.radioWheelRef.current.open = false;
          h.onSetRadioWheelUi((prev: Record<string, unknown>) => ({ ...prev, open: false }));
        }
        const curW = h.playerRef.current.equippedWeapon ?? 'unarmed';
        if (isThrowableWeapon(curW)) {
          h.topThrowableRef.current = curW;
        }
        const topActive = h.topThrowableRef.current;
        const isTop = isThrowableWeapon(curW);
        const initDx = isTop ? 0 : curW === 'pistol' ? 46 : -46;
        const initDy = isTop ? -52 : 24;
        h.wheelLastPointerRef.current.active = false;
        h.weaponWheelRef.current = {
          open: true,
          selected: curW,
          topSlotWeapon: topActive,
          dx: initDx,
          dy: initDy,
          lastSyncMs: performance.now(),
        };
        h.draggingLookRef.current.active = false;
        h.onSetWeaponWheelUi({
          open: true,
          selected: curW,
          topSlotWeapon: topActive,
          dx: initDx,
          dy: initDy,
          ammo: h.playerRef.current.pistolAmmo ?? PISTOL_MAG_SIZE,
          magSize: h.playerRef.current.pistolMagSize ?? PISTOL_MAG_SIZE,
          molotovAmmo: h.playerRef.current.molotovAmmo ?? MOLOTOV_INITIAL_AMMO,
          molotovMaxAmmo: h.playerRef.current.molotovMaxAmmo ?? MOLOTOV_MAX_AMMO,
          grenadeAmmo: h.playerRef.current.grenadeAmmo ?? GRENADE_INITIAL_AMMO,
          grenadeMaxAmmo: h.playerRef.current.grenadeMaxAmmo ?? GRENADE_MAX_AMMO,
        });
      }
    }

    h.keysHeldRef.current[code] = true;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault();
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    const h = this.hooks;
    const pcB = h.pcControlsRef.current.bindings;
    h.keysHeldRef.current[e.code] = false;
    if (matchesKeyBind(pcB.lookBehind, e.code)) {
      h.lookBehindRef.current = false;
    } else if (matchesKeyBind(pcB.weaponWheel, e.code)) {
      e.preventDefault();
      if (h.weaponWheelRef.current.open) {
        const chosen = h.weaponWheelRef.current.selected;
        if (isThrowableWeapon(chosen)) {
          h.topThrowableRef.current = chosen;
        }
        h.weaponWheelRef.current.open = false;
        h.wheelLastPointerRef.current.active = false;
        if ((h.playerRef.current.equippedWeapon ?? 'unarmed') !== chosen) {
          h.playerRef.current.equippedWeapon = chosen;
          h.playWeaponSwitch();
        }
        h.onSetWeaponWheelUi((prev) => ({ ...prev, open: false, selected: chosen }));
      }
    }
  };

  private onGamepadConnected = (ev: GamepadEvent): void => {
    const h = this.hooks;
    const pad = ev.gamepad ?? selectActiveGamepad(navigator.getGamepads?.() ?? [], null);
    if (!pad) return;
    const profile = detectGamepadProfile(pad.id);
    const label = getGamepadDisplayName(profile);
    h.gamepadIndexRef.current = pad.index;
    const status: GamepadStatusSnapshot = { connected: true, profile, label };
    h.gamepadStatusRef.current = status;
    h.onGamepadStatusChanged(status);
    h.onShowToast(`Mando ${label} conectado`, 2.5);
  };

  private onGamepadDisconnected = (ev: GamepadEvent): void => {
    const h = this.hooks;
    if (ev.gamepad && h.gamepadIndexRef.current === ev.gamepad.index) {
      h.gamepadIndexRef.current = null;
    }
    const remaining = selectActiveGamepad(navigator.getGamepads?.() ?? [], null);
    if (remaining) {
      const profile = detectGamepadProfile(remaining.id);
      const label = getGamepadDisplayName(profile);
      h.gamepadIndexRef.current = remaining.index;
      const status: GamepadStatusSnapshot = { connected: true, profile, label };
      h.gamepadStatusRef.current = status;
      h.onGamepadStatusChanged(status);
    } else {
      const status: GamepadStatusSnapshot = { connected: false, profile: 'generic', label: '' };
      h.gamepadStatusRef.current = status;
      h.onGamepadStatusChanged(status);
      h.onShowToast('Control desconectado', 2.0);
    }
  };

  private onFullscreenChange = (): void => {
    this.hooks.onFullscreenChange(Boolean(document.fullscreenElement));
  };

  private onPointerMouseClearGp = (): void => {
    clearGamepadMenuFocus();
  };

  private onWindowGestureUnlock = (): void => {
    this.hooks.unlockAudio();
    this.hooks.radioPlayerRef.current.unlockFromGesture();
  };

  private onMouseDown = (e: MouseEvent): void => {
    const h = this.hooks;
    h.activeInputDeviceRef.current = 'kbm';
    h.lastKbmKindRef.current = 'mouse';
    if (
      h.phaseRef.current !== 'playing' ||
      h.mapModalOpenRef.current ||
      h.settingsModalOpenRef.current ||
      h.devMenuOpenRef.current
    ) {
      return;
    }
    h.unlockAudio();
    h.radioPlayerRef.current.unlockFromGesture();
    if (h.weaponWheelRef.current.open || h.radioWheelRef.current.open) return;
    if (e.button === 0 && h.policeArrestSeqRef.current?.qteActive) {
      if (registerArrestQtePress(h.policeArrestSeqRef.current)) {
        h.arrestQteBounceRef.current = 1.0;
      }
      return;
    }
    h.mouseButtonsHeldRef.current[e.button] = true;
    h.mouseButtonJustPressedRef.current[e.button] = true;
  };

  private onMouseUp = (e: MouseEvent): void => {
    this.hooks.mouseButtonsHeldRef.current[e.button] = false;
  };

  private onPointerDown = (e: PointerEvent): void => {
    const h = this.hooks;
    h.activeInputDeviceRef.current = 'kbm';
    h.lastKbmKindRef.current = 'mouse';
    if (
      h.phaseRef.current !== 'playing' ||
      h.mapModalOpenRef.current ||
      h.settingsModalOpenRef.current ||
      h.devMenuOpenRef.current
    ) {
      return;
    }
    h.unlockAudio();
    h.radioPlayerRef.current.unlockFromGesture();
    if (e.button === 1) {
      e.preventDefault();
      h.lookBehindRef.current = true;
      return;
    }
    if (h.weaponWheelRef.current.open || h.radioWheelRef.current.open) return;
    h.draggingLookRef.current = {
      active: true,
      lastX: e.clientX,
      lastY: e.clientY,
      movedDist: 0,
    };
  };

  private onPointerMove = (e: PointerEvent): void => {
    const h = this.hooks;
    const canvasEl = this.canvas;
    if (Math.abs(e.movementX || 0) > 1.5 || Math.abs(e.movementY || 0) > 1.5) {
      h.activeInputDeviceRef.current = 'kbm';
      h.lastKbmKindRef.current = 'mouse';
      if (h.draggingLookRef.current.active || (canvasEl && document.pointerLockElement === canvasEl)) {
        h.mouseAimMovedRef.current += Math.hypot(e.movementX || 0, e.movementY || 0);
      }
    }
    if (
      h.phaseRef.current !== 'playing' ||
      h.mapModalOpenRef.current ||
      h.settingsModalOpenRef.current ||
      h.devMenuOpenRef.current
    ) {
      return;
    }
    if (h.radioWheelRef.current.open) {
      const rState = h.radioWheelRef.current;
      let mx = 0;
      let my = 0;
      if (canvasEl && document.pointerLockElement === canvasEl) {
        mx = e.movementX || 0;
        my = e.movementY || 0;
      } else {
        const lp = h.wheelLastPointerRef.current;
        if (!lp.active) {
          lp.active = true;
          lp.x = e.clientX;
          lp.y = e.clientY;
          const rawMx = e.movementX || 0;
          const rawMy = e.movementY || 0;
          if (Math.abs(rawMx) <= 120 && Math.abs(rawMy) <= 120) {
            mx = rawMx;
            my = rawMy;
          }
        } else {
          mx = e.clientX - lp.x;
          my = e.clientY - lp.y;
          lp.x = e.clientX;
          lp.y = e.clientY;
        }
      }
      const nextVec = stepWheelPointerDelta(rState.dx, rState.dy, mx, my, 80, 0.88);
      rState.dx = nextVec.dx;
      rState.dy = nextVec.dy;
      rState.stickMoved = true;
      const prevSelected = rState.selectedStationId;
      const slots = h.radioPlayerRef.current.getWheelSlots();
      rState.selectedStationId = selectStationFromWheelVector(
        rState.dx / 80,
        rState.dy / 80,
        slots,
        rState.selectedStationId,
        0.2
      );
      const nowMs = performance.now();
      if (rState.selectedStationId !== prevSelected || nowMs - rState.lastSyncMs >= 24) {
        rState.lastSyncMs = nowMs;
        h.radioWheelSyncedRef.current = {
          selectedStationId: rState.selectedStationId,
          dxQ: Math.round(rState.dx * 2),
          dyQ: Math.round(rState.dy * 2),
          sig: slots.map((s) => `${s.id}:${s.trackTitle ?? ''}`).join('|'),
        };
        h.onSetRadioWheelUi({
          open: true,
          selectedStationId: rState.selectedStationId,
          activeStationId: rState.activeStationId,
          dx: rState.dx,
          dy: rState.dy,
          stations: slots,
        });
      }
      return;
    }
    if (h.weaponWheelRef.current.open) {
      const wState = h.weaponWheelRef.current;
      let mx = 0;
      let my = 0;
      if (canvasEl && document.pointerLockElement === canvasEl) {
        mx = e.movementX || 0;
        my = e.movementY || 0;
      } else {
        const lp = h.wheelLastPointerRef.current;
        if (!lp.active) {
          lp.active = true;
          lp.x = e.clientX;
          lp.y = e.clientY;
          const rawMx = e.movementX || 0;
          const rawMy = e.movementY || 0;
          if (Math.abs(rawMx) <= 120 && Math.abs(rawMy) <= 120) {
            mx = rawMx;
            my = rawMy;
          }
        } else {
          mx = e.clientX - lp.x;
          my = e.clientY - lp.y;
          lp.x = e.clientX;
          lp.y = e.clientY;
        }
      }
      const nextVec = stepWheelPointerDelta(wState.dx, wState.dy, mx, my, 95, 0.88);
      wState.dx = nextVec.dx;
      wState.dy = nextVec.dy;
      wState.selected = selectWeaponFromWheelVector(
        wState.dx / 95,
        wState.dy / 95,
        wState.selected,
        0.22,
        h.topThrowableRef.current
      );
      const nowMs = performance.now();
      if (nowMs - wState.lastSyncMs >= 24) {
        wState.lastSyncMs = nowMs;
        h.onSetWeaponWheelUi({
          open: true,
          selected: wState.selected,
          topSlotWeapon: h.topThrowableRef.current,
          dx: wState.dx,
          dy: wState.dy,
          ammo: h.playerRef.current.pistolAmmo ?? PISTOL_MAG_SIZE,
          magSize: h.playerRef.current.pistolMagSize ?? PISTOL_MAG_SIZE,
          molotovAmmo: h.playerRef.current.molotovAmmo ?? MOLOTOV_INITIAL_AMMO,
          molotovMaxAmmo: h.playerRef.current.molotovMaxAmmo ?? MOLOTOV_MAX_AMMO,
          grenadeAmmo: h.playerRef.current.grenadeAmmo ?? GRENADE_INITIAL_AMMO,
          grenadeMaxAmmo: h.playerRef.current.grenadeMaxAmmo ?? GRENADE_MAX_AMMO,
        });
      }
      return;
    }
    const pcCtrl = h.pcControlsRef.current;
    const sens = pcCtrl.mouseSensitivity;
    const ySign = pcCtrl.invertY ? -1 : 1;
    if (canvasEl && document.pointerLockElement === canvasEl) {
      const nowLockMs = performance.now();
      if (nowLockMs - this.pointerLockChangedAtMs < 90) return;
      const mx = e.movementX || 0;
      const my = e.movementY || 0;
      if (Math.abs(mx) > 180 || Math.abs(my) > 180) return;
      if (mx !== 0 || my !== 0) {
        h.userOrbitOffsetRef.current = normalizeAngle(
          h.userOrbitOffsetRef.current + mx * 0.0038 * sens
        );
        h.cameraPitchRef.current = THREE.MathUtils.clamp(
          h.cameraPitchRef.current + my * 0.0028 * sens * ySign,
          -0.65,
          0.85
        );
        h.orbitIdleTimeRef.current = 0;
      }
      return;
    }
    if (!h.draggingLookRef.current.active) return;
    const dx = e.clientX - h.draggingLookRef.current.lastX;
    const dy = e.clientY - h.draggingLookRef.current.lastY;
    h.draggingLookRef.current.lastX = e.clientX;
    h.draggingLookRef.current.lastY = e.clientY;
    h.draggingLookRef.current.movedDist += Math.hypot(dx, dy);
    if (dx !== 0 || dy !== 0) {
      h.userOrbitOffsetRef.current = normalizeAngle(
        h.userOrbitOffsetRef.current + dx * 0.0055 * sens
      );
      h.cameraPitchRef.current = THREE.MathUtils.clamp(
        h.cameraPitchRef.current + dy * 0.0034 * sens * ySign,
        -0.65,
        0.85
      );
      h.orbitIdleTimeRef.current = 0;
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    const h = this.hooks;
    const canvasEl = this.canvas;
    if (e.button === 1) {
      h.lookBehindRef.current = false;
    }
    h.mouseButtonsHeldRef.current[e.button] = false;
    const wasClick = h.draggingLookRef.current.active && h.draggingLookRef.current.movedDist < 5;
    h.draggingLookRef.current.active = false;
    if (
      canvasEl &&
      wasClick &&
      e.button === 0 &&
      h.phaseRef.current === 'playing' &&
      !h.weaponWheelRef.current.open &&
      !h.radioWheelRef.current.open &&
      !h.mapModalOpenRef.current &&
      !h.settingsModalOpenRef.current &&
      !h.devMenuOpenRef.current &&
      document.pointerLockElement !== canvasEl
    ) {
      try {
        const maybePromise = canvasEl.requestPointerLock?.() as unknown as Promise<void> | undefined;
        if (maybePromise && typeof maybePromise.catch === 'function') {
          maybePromise.catch(() => undefined);
        }
      } catch {
        // Ignore if PointerLock is blocked by container sandbox
      }
    }
  };

  private onWheel = (e: WheelEvent): void => {
    const h = this.hooks;
    h.activeInputDeviceRef.current = 'kbm';
    if (
      h.phaseRef.current !== 'playing' ||
      h.mapModalOpenRef.current ||
      h.settingsModalOpenRef.current ||
      h.devMenuOpenRef.current
    ) {
      return;
    }
    e.preventDefault();
    if (h.weaponWheelRef.current.open) {
      if (e.deltaY !== 0 || e.deltaX !== 0) {
        h.onSwitchTopThrowable();
      }
      return;
    }
    if (h.radioWheelRef.current.open) {
      const rState = h.radioWheelRef.current;
      const slots = h.radioPlayerRef.current.getWheelSlots();
      const step = Math.sign(e.deltaY);
      if (step !== 0 && slots.length > 0) {
        const stepped = stepRadioWheelStationByOffset(slots, rState.selectedStationId, step, 48);
        rState.selectedStationId = stepped.selectedStationId;
        rState.dx = stepped.dx;
        rState.dy = stepped.dy;
        rState.stickMoved = true;
        rState.lastSyncMs = performance.now();
        h.radioWheelSyncedRef.current = {
          selectedStationId: rState.selectedStationId,
          dxQ: Math.round(rState.dx * 2),
          dyQ: Math.round(rState.dy * 2),
          sig: slots.map((s) => `${s.id}:${s.trackTitle ?? ''}`).join('|'),
        };
        h.onSetRadioWheelUi({
          open: true,
          selectedStationId: rState.selectedStationId,
          activeStationId: rState.activeStationId,
          dx: rState.dx,
          dy: rState.dy,
          stations: slots,
        });
      }
      return;
    }
    h.cameraZoomOffsetRef.current = THREE.MathUtils.clamp(
      h.cameraZoomOffsetRef.current + e.deltaY * 0.0035,
      -1.8,
      4.2
    );
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onPointerLockChange = (): void => {
    this.pointerLockChangedAtMs = performance.now();
  };

  public attach(canvas: HTMLCanvasElement): void {
    if (this.canvas === canvas) return;
    if (this.canvas) this.detach();
    this.canvas = canvas;

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('pointerdown', this.onWindowGestureUnlock, { passive: true });
    window.addEventListener('pointermove', this.onPointerMouseClearGp, { passive: true });
    window.addEventListener('blur', this.clearInputs);
    window.addEventListener('gamepadconnected', this.onGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.onGamepadDisconnected);
    document.addEventListener('visibilitychange', this.clearInputs);
    document.addEventListener('fullscreenchange', this.onFullscreenChange);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);

    canvas.addEventListener('mousedown', this.onMouseDown);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  public detach(): void {
    const canvas = this.canvas;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('pointerdown', this.onWindowGestureUnlock);
    window.removeEventListener('pointermove', this.onPointerMouseClearGp);
    window.removeEventListener('blur', this.clearInputs);
    window.removeEventListener('gamepadconnected', this.onGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this.onGamepadDisconnected);
    document.removeEventListener('visibilitychange', this.clearInputs);
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);

    if (canvas) {
      canvas.removeEventListener('mousedown', this.onMouseDown);
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('wheel', this.onWheel);
      canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    this.canvas = null;
  }
}
