import React from 'react';
import { Gamepad2, Navigation, X } from 'lucide-react';
import { getGamepadInputLabel, getGamepadLabels } from '../game/gamepad';
import {
  formatPcBindingLabel,
  getDefaultDisplaySettings,
  getDefaultGamepadControls,
  getDefaultPcControls,
  type DisplaySettings,
  type GamepadButtonBindings,
  type PcKeyBindings,
} from '../game/settings';
import type { HudSnapshot } from '../game/types';
import { useHudSnapshot } from '../game/hudStore';
import { CaldasrottenMinimap, type CaldasrottenMinimapLiveState } from './CaldasrottenMinimap';
import { VehicleHudPreview } from './VehicleHudPreview';
import {
  resolveZTargetDialogueButtons,
  type ZTargetDialogueChoice,
  type ZTargetDialogueButtonDescriptor,
} from '../game/zTargetDialogue';
import {
  resolveZTargetCombatButtons,
  type MeleeActionButtonDescriptor,
} from '../game/meleeCombat';
import {
  GrenadeIcon,
  MolotovIcon,
  PistolIcon,
  UnarmedIcon,
} from './WeaponIcons';

interface GameHudProps {
  hud?: HudSnapshot;
  minimapLiveRef: React.MutableRefObject<CaldasrottenMinimapLiveState>;
  showFpsCounter?: boolean;
  fpsReadout?: number;
  displaySettings?: DisplaySettings;
  pcBindings?: PcKeyBindings;
  gpBindings?: GamepadButtonBindings;
  onOpenMap: () => void;
  onClearWaypoint: () => void;
  onTriggerInteract: () => void;
  onZTargetDialogueChoice?: (choice: ZTargetDialogueChoice) => void;
}

function renderZTargetButtonBadge(
  desc: ZTargetDialogueButtonDescriptor,
  tone: 'good' | 'bad'
): React.ReactNode {
  const toneClasses =
    desc.kind === 'triangle'
      ? 'border-emerald-400/75 bg-emerald-500/15 text-emerald-300 rounded-full'
      : desc.kind === 'circle'
      ? 'border-rose-400/75 bg-rose-500/15 text-rose-300 rounded-full'
      : desc.kind === 'xbox-y'
      ? 'border-amber-400/75 bg-amber-500/15 text-amber-300 rounded-full'
      : desc.kind === 'xbox-b'
      ? 'border-rose-400/75 bg-rose-500/15 text-rose-300 rounded-full'
      : desc.kind === 'switch-x'
      ? 'border-emerald-400/75 bg-emerald-500/15 text-emerald-300 rounded-full'
      : desc.kind === 'switch-a'
      ? 'border-rose-400/75 bg-rose-500/15 text-rose-300 rounded-full'
      : tone === 'good'
      ? 'border-emerald-400/65 bg-emerald-500/15 text-emerald-200 rounded-sm'
      : 'border-rose-400/65 bg-rose-500/15 text-rose-200 rounded-sm';

  return (
    <span
      className={`w-6 h-6 border flex items-center justify-center shrink-0 font-bold text-[11px] leading-none shadow-inner ${toneClasses}`}
      aria-label={desc.ariaLabel}
    >
      {desc.kind === 'triangle' ? (
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" aria-hidden="true">
          <polygon
            points="8,2.6 13.6,12.6 2.4,12.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
        </svg>
      ) : desc.kind === 'circle' ? (
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" aria-hidden="true">
          <circle
            cx="8"
            cy="8"
            r="5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
          />
        </svg>
      ) : (
        <span>{desc.label}</span>
      )}
    </span>
  );
}

function renderMeleeActionBadge(
  desc: MeleeActionButtonDescriptor,
  action: 'punch' | 'block'
): React.ReactNode {
  const isKey = desc.kind === 'key';
  const toneClasses =
    desc.kind === 'square'
      ? 'border-fuchsia-400/75 bg-fuchsia-500/15 text-fuchsia-300 rounded-full w-6 h-6'
      : desc.kind === 'cross'
      ? 'border-sky-400/75 bg-sky-500/15 text-sky-300 rounded-full w-6 h-6'
      : desc.kind === 'xbox-x'
      ? 'border-sky-400/75 bg-sky-500/15 text-sky-300 rounded-full w-6 h-6'
      : desc.kind === 'xbox-a'
      ? 'border-emerald-400/75 bg-emerald-500/15 text-emerald-300 rounded-full w-6 h-6'
      : desc.kind === 'switch-y'
      ? 'border-amber-400/75 bg-amber-500/15 text-amber-300 rounded-full w-6 h-6'
      : desc.kind === 'switch-b'
      ? 'border-sky-400/75 bg-sky-500/15 text-sky-300 rounded-full w-6 h-6'
      : action === 'punch'
      ? 'border-amber-400/65 bg-amber-500/15 text-amber-200 rounded-sm px-1.5 h-6'
      : 'border-sky-400/65 bg-sky-500/15 text-sky-200 rounded-sm px-1.5 h-6';

  return (
    <span
      className={`border flex items-center justify-center shrink-0 font-bold text-[10px] leading-none shadow-inner whitespace-nowrap ${toneClasses}`}
      aria-label={desc.ariaLabel}
    >
      {desc.kind === 'square' ? (
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" aria-hidden="true">
          <rect
            x="3.4"
            y="3.4"
            width="9.2"
            height="9.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
        </svg>
      ) : desc.kind === 'cross' ? (
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" aria-hidden="true">
          <line
            x1="3.8"
            y1="3.8"
            x2="12.2"
            y2="12.2"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <line
            x1="12.2"
            y1="3.8"
            x2="3.8"
            y2="12.2"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </svg>
      ) : isKey ? (
        <span>{desc.label}</span>
      ) : (
        <span>{desc.label}</span>
      )}
    </span>
  );
}

export const GameHud: React.FC<GameHudProps> = React.memo(({
  hud: hudProp,
  minimapLiveRef,
  showFpsCounter,
  fpsReadout,
  displaySettings,
  pcBindings,
  gpBindings,
  onOpenMap,
  onClearWaypoint,
  onTriggerInteract,
  onZTargetDialogueChoice,
}) => {
  const storeHud = useHudSnapshot();
  const hud = hudProp ?? storeHud;

  if (hud.phase === 'title') return null;

  const disp = displaySettings ?? getDefaultDisplaySettings();
  const pcKeys = pcBindings ?? getDefaultPcControls().bindings;
  const gpBtns = gpBindings ?? getDefaultGamepadControls().bindings;
  const gpProfile = hud.gamepadProfile ?? 'xbox';
  const gpLabels = hud.gamepadConnected ? getGamepadLabels(gpProfile) : null;

  const hpPct = Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100));
  const secondaryPct =
    hud.inVehicle && hud.vehicleMaxHp > 0
      ? Math.max(0, Math.min(100, (hud.vehicleHp / hud.vehicleMaxHp) * 100))
      : Math.max(0, Math.min(100, hud.stamina));
  const speedRatio = hud.inVehicle ? Math.max(0, Math.min(1, (hud.speedKmh - 75) / 70)) : 0;

  // Crosshair renders ONLY while actively aiming a weapon (never during Z-targeting)
  const showCrosshair =
    hud.phase === 'playing' &&
    hud.equippedWeapon === 'pistol' &&
    Boolean(hud.isAiming) &&
    !hud.zTargetActive;
  const spreadPx = Math.round(4 + Math.min(18, (hud.crosshairSpread ?? 0) * 14));

  const hudScaleFactor =
    disp.hudScale === 'compact' ? 0.88 : disp.hudScale === 'large' ? 1.12 : 1.0;

  const badge = hud.quickWeaponBadge ?? null;

  const gpVehAimLbl = getGamepadInputLabel(gpBtns.vehicleAim, gpProfile);
  const gpVehFireLbl = getGamepadInputLabel(gpBtns.vehicleFire, gpProfile);
  const gpVehSwitchLbl = getGamepadInputLabel(gpBtns.vehicleWeaponSwitch, gpProfile);
  const gpFootAimLbl = getGamepadInputLabel(gpBtns.onFootAim, gpProfile);
  const gpFootFireLbl = getGamepadInputLabel(gpBtns.onFootFire, gpProfile);
  const gpWheelLbl = getGamepadInputLabel(gpBtns.weaponWheel, gpProfile);
  const gpRbLbl =
    gpProfile === 'playstation' ? 'R1' : gpProfile === 'switch' ? 'R' : 'RB';
  const gpBoardLbl = getGamepadInputLabel(gpBtns.boardVehicle, gpProfile);

  const pcInteractLbl = formatPcBindingLabel(pcKeys.interact);
  const pcAimLbl = formatPcBindingLabel(pcKeys.aim);
  const pcFireLbl = formatPcBindingLabel(pcKeys.fire);
  const pcWheelLbl = formatPcBindingLabel(pcKeys.weaponWheel);
  const pcQuickSwitchLbl = formatPcBindingLabel(pcKeys.quickWeaponSwitch);
  const activeInputDevice: 'kbm' | 'gamepad' =
    hud.inputDevice === 'gamepad' && hud.gamepadConnected ? 'gamepad' : 'kbm';
  const zDialogueBtns = resolveZTargetDialogueButtons(activeInputDevice, gpProfile);
  const zCombatBtns = resolveZTargetCombatButtons(activeInputDevice, gpProfile);

  return (
    <div className="fixed inset-0 z-20 pointer-events-none">
      {showFpsCounter && (
        <div
          className="absolute top-3 left-3 px-2.5 py-1 rounded-sm border border-emerald-400/40 font-mono-num text-xs font-bold text-emerald-300 shadow"
          style={{ backgroundColor: 'rgba(9, 13, 19, 0.88)' }}
        >
          {Math.round(fpsReadout ?? 60)} FPS
        </div>
      )}

      {speedRatio > 0.04 && (
        <div
          className="fixed inset-0 pointer-events-none transition-opacity duration-150"
          style={{
            opacity: speedRatio * 0.55,
            background:
              'radial-gradient(ellipse at center, rgba(0,0,0,0) 60%, rgba(245,158,11,0.16) 92%, rgba(245,158,11,0.28) 100%)',
          }}
        />
      )}

      {/* CENTER: 3rd-Person Weapon Crosshair (Aiming Only) + Independent Hitmarker */}
      {showCrosshair && (
        <div
          data-testid="weapon-crosshair"
          className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
        >
          <div className="w-1.5 h-1.5 rounded-full bg-amber-300 shadow-[0_0_4px_rgba(0,0,0,0.9)]" />
          <div
            className="absolute left-1/2 -translate-x-1/2 w-[2px] h-2 bg-white/90 shadow-[0_0_3px_rgba(0,0,0,0.9)]"
            style={{ bottom: `${spreadPx + 2}px` }}
          />
          <div
            className="absolute left-1/2 -translate-x-1/2 w-[2px] h-2 bg-white/90 shadow-[0_0_3px_rgba(0,0,0,0.9)]"
            style={{ top: `${spreadPx + 2}px` }}
          />
          <div
            className="absolute top-1/2 -translate-y-1/2 h-[2px] w-2 bg-white/90 shadow-[0_0_3px_rgba(0,0,0,0.9)]"
            style={{ right: `${spreadPx + 2}px` }}
          />
          <div
            className="absolute top-1/2 -translate-y-1/2 h-[2px] w-2 bg-white/90 shadow-[0_0_3px_rgba(0,0,0,0.9)]"
            style={{ left: `${spreadPx + 2}px` }}
          />
        </div>
      )}

      {hud.phase === 'playing' && hud.hitMarkerActive && (
        <svg
          data-testid="weapon-hitmarker"
          viewBox="0 0 28 28"
          className={`fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 pointer-events-none ${
            hud.hitMarkerKill ? 'text-rose-500' : 'text-amber-300'
          }`}
        >
          <line x1="4" y1="4" x2="10" y2="10" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="24" y1="4" x2="18" y2="10" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="4" y1="24" x2="10" y2="18" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="24" y1="24" x2="18" y2="18" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      )}

      {badge && (
        <div
          data-testid="quick-weapon-badge"
          className="fixed left-1/2 top-[24%] -translate-x-1/2 flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-sm border border-white/15 shadow-xl pointer-events-none select-none transition-opacity duration-150"
          style={{
            backgroundColor: 'rgba(9, 13, 19, 0.82)',
            opacity: badge.progress01 < 0.2 ? Math.max(0.15, badge.progress01 * 5) : 1,
            transform: `scale(${hudScaleFactor})`,
          }}
          aria-label={`Arma seleccionada: ${
            badge.weapon === 'pistol'
              ? 'Pistola 9mm'
              : badge.weapon === 'molotov'
              ? 'Molotov'
              : badge.weapon === 'grenade'
              ? 'Granada'
              : 'Sin arma'
          }`}
        >
          {badge.weapon === 'pistol' ? (
            <PistolIcon className="w-7 h-4 text-amber-300 drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]" />
          ) : badge.weapon === 'molotov' ? (
            <MolotovIcon className="w-5 h-5 text-orange-300 drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]" />
          ) : badge.weapon === 'grenade' ? (
            <GrenadeIcon className="w-5 h-5 text-lime-400 drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]" />
          ) : (
            <UnarmedIcon className="w-5 h-5 text-[#f4f1ea]/90 drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]" />
          )}
          <span className="text-[9px] font-bold uppercase tracking-wider text-[#f4f1ea]/90 leading-none">
            {badge.weapon === 'pistol'
              ? 'Pistola 9mm'
              : badge.weapon === 'molotov'
              ? 'Molotov'
              : badge.weapon === 'grenade'
              ? 'Granada'
              : 'Sin arma'}
          </span>
        </div>
      )}

      {/* TOP-CENTER: Transient Zone Banner + Active Mission / GPS Strip */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 max-w-md">
        {disp.showZoneBanners && hud.zoneBanner && (
          <div
            className="px-3.5 py-1 rounded-sm border border-amber-400/45 shadow-lg flex items-center gap-2"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.9)' }}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
            <div className="text-xs font-bold uppercase tracking-wider text-[#f4f1ea] leading-tight">
              {hud.zoneBanner.title}
            </div>
            <span className="font-mono-num text-[10px] text-[#f4f1ea]/55">
              {hud.zoneBanner.altitudeM} m
            </span>
          </div>
        )}

        {hud.customWaypoint && (
          <div
            className="pointer-events-auto rounded-sm border-l-2 border-l-sky-400 border border-white/15 px-3 py-1.5 flex items-center gap-2.5 shadow-lg"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.92)' }}
          >
            <Navigation className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <div className="text-xs text-[#f4f1ea] truncate max-w-[190px]">
              GPS: <span className="font-semibold text-sky-300">{hud.customWaypoint.label}</span>
            </div>
            <span className="font-mono-num text-xs font-bold text-sky-300 shrink-0">
              {Math.round(hud.customWaypoint.distanceM)} m
            </span>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onClearWaypoint();
              }}
              className="w-5 h-5 rounded hover:bg-white/10 flex items-center justify-center text-[#f4f1ea]/70 hover:text-white cursor-pointer"
              aria-label="Cancelar destino GPS"
              title="Cancelar ruta GPS"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {hud.toastText && (
          <div
            className="rounded-sm border border-amber-400/45 px-3.5 py-1 text-xs font-semibold text-amber-200 max-w-[90vw] truncate shadow-md"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.9)' }}
          >
            {hud.toastText}
          </div>
        )}
      </div>

      {/* TOP-RIGHT: Cash + Wanted Stars + Controller Badge */}
      <div
        className="absolute top-3 right-3 flex flex-col items-end gap-2 origin-top-right"
        style={{ transform: `scale(${hudScaleFactor})` }}
      >
        <div
          className="rounded-sm border border-white/12 px-3 py-1.5 flex flex-col items-end shadow-lg"
          style={{ backgroundColor: 'rgba(9, 13, 19, 0.84)' }}
        >
          <div className="flex items-baseline gap-2.5">
            <span className="font-mono-num text-2xl font-extrabold text-emerald-400 leading-none tracking-tight">
              ${Math.round(hud.cash)}
            </span>
          </div>

          <div
            className="mt-1 flex items-center gap-0.5"
            aria-label={`Nivel de búsqueda ${hud.wantedLevel} de 6`}
          >
            {[1, 2, 3, 4, 5, 6].map((star) => {
              const active = star <= hud.wantedLevel;
              const isPassive = hud.wantedState === 'passive';
              return (
                <svg
                  key={star}
                  viewBox="0 0 20 20"
                  className={`w-3.5 h-3.5 ${
                    active
                      ? isPassive
                        ? 'text-sky-400 fill-sky-400/40 stroke-sky-300'
                        : 'text-amber-400 fill-amber-400'
                      : 'text-white/15 fill-white/10'
                  }`}
                >
                  <path d="M10 1.5l2.55 5.17 5.7.83-4.12 4.02.97 5.68L10 14.52l-5.1 2.68.97-5.68L1.75 7.5l5.7-.83L10 1.5z" />
                </svg>
              );
            })}
          </div>
          {hud.wantedLevel > 0 && (
            <div
              className={`mt-1 text-[9px] font-extrabold uppercase tracking-wider font-mono-num ${
                hud.wantedState === 'passive'
                  ? 'text-sky-300'
                  : hud.wantedDispatching
                  ? 'text-amber-300'
                  : 'text-rose-400'
              }`}
            >
              {hud.wantedState === 'passive'
                ? `PASIVO · ${Math.max(1, Math.ceil(hud.wantedCooldownLeft))}s`
                : hud.wantedDispatching
                ? 'AVISO · DESPACHANDO'
                : 'PERSECUCIÓN'}
            </div>
          )}
        </div>

        {hud.wantedLevel > 0 && hud.wantedState === 'passive' && (
          <div
            data-testid="wanted-evasion-panel"
            className="w-[236px] px-2.5 py-2 rounded-sm border border-sky-400/50 shadow-lg"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.92)' }}
          >
            <div className="flex justify-between items-center text-[10px] font-bold uppercase text-sky-300">
              <span>Búsqueda pasiva</span>
              <span className="font-mono-num text-xs">
                {Math.max(1, Math.ceil(hud.wantedCooldownLeft))}s
              </span>
            </div>
            <div className="mt-1 h-1.5 w-full bg-sky-950 overflow-hidden rounded-full">
              <div
                className="h-full bg-sky-400 transition-all duration-100"
                style={{ width: `${Math.round(hud.wantedEvadeProgress * 100)}%` }}
              />
            </div>
            <div className="mt-1 text-[9px] text-sky-200/80 leading-tight text-right">
              Evita que te vea una patrulla para perderlas
            </div>
          </div>
        )}

        {hud.gamepadConnected && (
          <div
            className="px-2 py-0.5 rounded-sm border border-emerald-400/40 text-[10px] font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-1"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.84)' }}
          >
            <Gamepad2 className="w-3 h-3 text-emerald-400" />
            <span>{hud.gamepadLabel ?? 'Control'}</span>
          </div>
        )}

      </div>

      {/* BOTTOM-LEFT: Tactical Radar + Integrated Vitality Bars */}
      <div
        className="absolute bottom-3 left-3 flex flex-col items-start gap-1.5 pointer-events-auto origin-bottom-left"
        style={{ transform: `scale(${hudScaleFactor})` }}
      >
        <div
          className="px-2 py-0.5 rounded-sm border border-white/15 text-[11px] font-semibold text-[#f4f1ea] max-w-[252px] truncate flex items-center gap-1.5"
          style={{ backgroundColor: 'rgba(9, 13, 19, 0.88)' }}
        >
          <span className="text-amber-400 shrink-0">{hud.sectorName}</span>
          {hud.roadName &&
            !hud.roadName.toLowerCase().includes(hud.sectorName.toLowerCase()) && (
              <>
                <span className="text-white/30">·</span>
                <span className="text-[#f4f1ea]/80 truncate">{hud.roadName}</span>
              </>
            )}
        </div>

        <CaldasrottenMinimap liveStateRef={minimapLiveRef} onOpenFullMap={onOpenMap} />

        <div
          className="w-[252px] grid grid-cols-2 gap-1 p-1 rounded-sm border border-white/15"
          style={{ backgroundColor: 'rgba(9, 13, 19, 0.92)' }}
        >
          <div className="h-2 bg-white/10 overflow-hidden" title={`Salud ${Math.round(hud.hp)}`}>
            <div
              className={`h-full transition-all duration-150 ${
                hpPct < 30 ? 'bg-red-500' : 'bg-emerald-500'
              }`}
              style={{ width: `${hpPct}%` }}
            />
          </div>
          <div
            className="h-2 bg-white/10 overflow-hidden"
            title={hud.inVehicle ? 'Integridad vehículo' : 'Resistencia'}
          >
            <div
              className={`h-full transition-all duration-100 ${
                hud.inVehicle
                  ? hud.vehicleOnFire || secondaryPct < 25
                    ? 'bg-orange-500'
                    : 'bg-sky-400'
                  : 'bg-amber-400'
              }`}
              style={{ width: `${secondaryPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* BOTTOM-RIGHT: Contextual Prompts & Speedometer */}
      <div
        className="absolute bottom-3 right-3 flex flex-col items-end gap-2 origin-bottom-right"
        style={{ transform: `scale(${hudScaleFactor})` }}
      >
        {hud.vehicleBanner && <VehicleHudPreview banner={hud.vehicleBanner} />}

        {disp.showControlHints && (hud.nearbyVehicleName || hud.inVehicle) && (
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onTriggerInteract();
            }}
            className="pointer-events-auto px-3 py-1.5 rounded-sm border border-amber-400/75 text-xs font-bold text-amber-300 cursor-pointer shadow-lg truncate"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.92)' }}
          >
            {hud.inVehicle
              ? `${gpLabels ? `[${pcInteractLbl} / ${gpBoardLbl}]` : `[${pcInteractLbl}]`} Bajar`
              : `${gpLabels ? `[${pcInteractLbl} / ${gpBoardLbl}]` : `[${pcInteractLbl}]`} ${hud.nearbyVehicleName}`}
          </button>
        )}

        {!hud.inVehicle && hud.zTargetActive && (() => {
          const history = hud.zTargetHistory ?? [];
          const maxTurns = hud.zTargetTurnsMax ?? 4;
          const isClosed = Boolean(hud.zTargetClosed) || history.length >= maxTurns;
          return (
            <div
              data-testid="z-target-dialogue-menu"
              data-conversation-closed={isClosed ? 'true' : 'false'}
              className="pointer-events-auto rounded-sm border border-white/15 p-1.5 shadow-xl flex flex-col gap-1.5 min-w-[148px] transition-all duration-150"
              style={{ backgroundColor: 'rgba(9, 13, 19, 0.90)' }}
              role="menu"
              aria-label="Opciones de diálogo"
            >
              {isClosed ? (
                <div
                  data-testid="z-target-conversation-closed"
                  className="px-2 py-1.5 text-[11px] font-semibold text-white/65 text-center leading-tight rounded-sm border border-white/10 bg-white/5"
                >
                  Conversación cerrada
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    tabIndex={-1}
                    data-testid="z-target-option-good"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onZTargetDialogueChoice?.('good');
                    }}
                    className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-sm border border-emerald-400/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-left transition-colors cursor-pointer"
                  >
                    {renderZTargetButtonBadge(zDialogueBtns.good, 'good')}
                    <span className="text-xs font-extrabold tracking-wide text-emerald-200 leading-none">
                      La buena
                    </span>
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    data-testid="z-target-option-bad"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onZTargetDialogueChoice?.('bad');
                    }}
                    className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-sm border border-rose-400/35 bg-rose-500/10 hover:bg-rose-500/20 text-left transition-colors cursor-pointer"
                  >
                    {renderZTargetButtonBadge(zDialogueBtns.bad, 'bad')}
                    <span className="text-xs font-extrabold tracking-wide text-rose-200 leading-none">
                      La mala
                    </span>
                  </button>
                </>
              )}
              <div className="border-t border-white/10 pt-1.5 mt-0.5 flex flex-col gap-1.5">
                <div
                  data-testid="z-target-option-punch"
                  className="flex items-center gap-2 px-2 py-1.5 rounded-sm border border-amber-400/35 bg-amber-500/10 text-left"
                >
                  {renderMeleeActionBadge(zCombatBtns.punch, 'punch')}
                  <span className="text-xs font-extrabold tracking-wide text-amber-200 leading-none">
                    Golpear
                  </span>
                </div>
                <div
                  data-testid="z-target-option-block"
                  data-guarding={hud.zTargetGuarding ? 'true' : 'false'}
                  className={`flex items-center gap-2 px-2 py-1.5 rounded-sm border text-left transition-colors ${
                    hud.zTargetGuarding
                      ? 'border-sky-300/80 bg-sky-500/30 shadow-inner'
                      : 'border-sky-400/35 bg-sky-500/10'
                  }`}
                >
                  {renderMeleeActionBadge(zCombatBtns.block, 'block')}
                  <span className="text-xs font-extrabold tracking-wide text-sky-200 leading-none">
                    Defenderse
                  </span>
                </div>
              </div>
            </div>
          );
        })()}

        {hud.inVehicle && hud.vehicleOnFire && (
          <div
            data-testid="vehicle-fire-alert"
            className="px-3 py-1.5 rounded-sm border border-orange-500/80 text-xs font-extrabold uppercase tracking-wider text-orange-300 shadow-lg animate-pulse"
            style={{ backgroundColor: 'rgba(42, 14, 6, 0.92)' }}
          >
            {`¡VEHÍCULO EN LLAMAS! SAL EN ${Math.max(1, Math.ceil(hud.vehicleFireTimeLeft ?? 5))}s`}
          </div>
        )}

        {hud.inVehicle && (
          <div
            className="rounded-sm border border-white/15 px-3.5 py-2 text-right min-w-[186px] shadow-lg"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.9)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wide text-amber-300 truncate max-w-[120px]">
                {hud.vehicleName}
              </span>
              {hud.vehicleOnFire ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-orange-500/25 text-orange-300 border border-orange-400/60">
                  EN LLAMAS
                </span>
              ) : hud.vehicleWaterDamaged ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-cyan-500/20 text-cyan-200 border border-cyan-400/50">
                  AHOGADO
                </span>
              ) : hud.motoWheelie ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                  CABALLITO
                </span>
              ) : hud.motoStoppie ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-sky-500/20 text-sky-300 border border-sky-400/40">
                  INVERTIDO
                </span>
              ) : hud.motoTuck ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-cyan-500/20 text-cyan-300 border border-cyan-400/40">
                  AERO
                </span>
              ) : hud.vehicleDrifting ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-amber-500/20 text-amber-300 border border-amber-400/40">
                  DRIFT
                </span>
              ) : hud.vehicleHandbraking ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-red-500/20 text-red-300 border border-red-400/40">
                  F. MANO
                </span>
              ) : hud.vehicleBraking ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-red-500/20 text-red-300 border border-red-400/40">
                  FRENO
                </span>
              ) : null}
            </div>
            <div className="flex items-baseline justify-end gap-2 mt-0.5">
              <span className="font-mono-num text-3xl font-extrabold text-[#f8fafc] leading-none">
                {Math.round(hud.speedKmh)}
              </span>
              <span className="text-[10px] font-bold text-[#f4f1ea]/60">KM/H</span>
              <span className="font-mono-num text-xs font-extrabold px-1.5 py-0.5 rounded-sm bg-white/10 text-amber-300 leading-none">
                {hud.vehicleGear === 0 ? 'R' : hud.vehicleGear ?? 1}
              </span>
            </div>
            <div className="mt-1.5 h-1 w-full bg-white/10 overflow-hidden rounded-full">
              <div
                className={`h-full transition-all duration-75 ${
                  (hud.vehicleRpmNorm ?? 0) > 0.84 ? 'bg-red-500' : 'bg-amber-400'
                }`}
                style={{
                  width: `${Math.round(
                    Math.max(8, Math.min(100, (hud.vehicleRpmNorm ?? 0.18) * 100))
                  )}%`,
                }}
              />
            </div>
            {disp.showControlHints && (
              <div className="mt-1.5 pt-1 border-t border-white/10 flex items-center justify-between gap-2 text-[9px] font-semibold uppercase tracking-wider text-[#f4f1ea]/65">
                <span
                  className={`flex items-center gap-1 ${
                    hud.equippedWeapon === 'molotov'
                      ? 'text-orange-300'
                      : hud.equippedWeapon === 'grenade'
                      ? 'text-lime-300'
                      : hud.equippedWeapon === 'pistol'
                      ? 'text-amber-300'
                      : ''
                  }`}
                >
                  {hud.equippedWeapon === 'molotov' && <MolotovIcon className="w-3 h-3 shrink-0" />}
                  {hud.equippedWeapon === 'grenade' && <GrenadeIcon className="w-3 h-3 shrink-0" />}
                  {hud.equippedWeapon === 'pistol'
                    ? `9mm ${hud.pistolAmmo ?? 12}/${hud.pistolMagSize ?? 12}`
                    : hud.equippedWeapon === 'molotov'
                    ? `Molotov ${hud.molotovAmmo ?? 6}/${hud.molotovMaxAmmo ?? 8}`
                    : hud.equippedWeapon === 'grenade'
                    ? `Granada ${hud.grenadeAmmo ?? 4}/${hud.grenadeMaxAmmo ?? 6}`
                    : hud.isMoto
                    ? gpLabels
                      ? 'Stick ↓↑ Caballito/Aero'
                      : '↓↑ / Ctrl·Shift Moto'
                    : 'Sin arma'}
                </span>
                <span className="truncate">
                  {gpLabels
                    ? hud.equippedWeapon !== 'unarmed'
                      ? `${gpVehAimLbl}/${gpVehFireLbl} · ${gpVehSwitchLbl} Arma`
                      : `${gpVehSwitchLbl} Arma`
                    : hud.equippedWeapon !== 'unarmed'
                    ? `${pcAimLbl}/${pcFireLbl} · ${pcKeys.quickWeaponSwitch !== 'none' ? pcQuickSwitchLbl : pcWheelLbl} Arma`
                    : `${pcKeys.quickWeaponSwitch !== 'none' ? `${pcWheelLbl}/${pcQuickSwitchLbl}` : pcWheelLbl} Arma`}
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
