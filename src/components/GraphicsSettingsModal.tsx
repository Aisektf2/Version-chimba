import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  Gamepad2,
  Keyboard,
  Maximize2,
  Minimize2,
  Monitor,
  RotateCcw,
  Sliders,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  createGamepadEdgeTracker,
  decodeGamepad,
  detectPressedGamepadInput,
  getGamepadInputLabel,
  selectActiveGamepad,
  stepGamepadEdges,
  type GamepadProfile,
} from '../game/gamepad';
import {
  applyGamepadMenuEventToDom,
  getGamepadMenuHints,
  registerGamepadMenuHandler,
} from '../game/gamepadMenu';
import {
  computePs1PixelBlockSize,
  getPresetSettings,
  GRAPHICS_IMPACT_NOTES,
  GRAPHICS_PRESET_SUMMARIES,
  isExperimentalGraphicsEnabled,
  shouldUsePostProcessPipeline,
  VALID_RESOLUTION_SCALES,
  type AntiAliasingMode,
  type FpsCap,
  type GraphicsSettings,
  type ImpactTier,
  type LodQuality,
  type NpcDensity,
  type PerformanceTelemetry,
  type ShadowQuality,
  type UpscalerMode,
} from '../game/graphicsSettings';
import {
  formatPcBindingLabel,
  FULLSCREEN_RESOLUTION_OPTIONS,
  GAMEPAD_ACTION_META,
  PC_ACTION_META,
  type AudioSettings,
  type DisplaySettings,
  type GamepadActionId,
  type GamepadControlsSettings,
  type HudScaleMode,
  type PcActionId,
  type PcControlsSettings,
} from '../game/settings';

export type OptionsTabId = 'display' | 'graphics' | 'audio' | 'pc' | 'gamepad';

interface GraphicsSettingsModalProps {
  open: boolean;
  settings: GraphicsSettings;
  displaySettings: DisplaySettings;
  audioSettings: AudioSettings;
  pcControls: PcControlsSettings;
  gamepadControls: GamepadControlsSettings;
  isFullscreen: boolean;
  telemetry: PerformanceTelemetry;
  gamepadConnected?: boolean;
  gamepadProfile?: GamepadProfile;
  onChange: (next: GraphicsSettings) => void;
  onChangeDisplay: (next: DisplaySettings) => void;
  onChangeAudio: (next: AudioSettings) => void;
  onChangePcControls: (next: PcControlsSettings) => void;
  onChangeGamepadControls: (next: GamepadControlsSettings) => void;
  onTestAudio?: () => void;
  onCapturingChange?: (capturing: boolean) => void;
  onToggleFullscreen: () => void;
  onResetDefault: (tab: OptionsTabId) => void;
  onClose: () => void;
}

const TABS: ReadonlyArray<{ id: OptionsTabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'display', label: 'Pantalla', icon: Monitor },
  { id: 'graphics', label: 'Gráficos', icon: Sliders },
  { id: 'audio', label: 'Sonido', icon: Volume2 },
  { id: 'pc', label: 'Controles PC', icon: Keyboard },
  { id: 'gamepad', label: 'Controles Mando', icon: Gamepad2 },
];

const IMPACT_STYLE: Record<ImpactTier, string> = {
  high: 'text-rose-300/90',
  medium: 'text-amber-300/90',
  low: 'text-emerald-300/85',
  experimental: 'text-amber-300',
};

const ImpactTag: React.FC<{ k: keyof typeof GRAPHICS_IMPACT_NOTES }> = ({ k }) => {
  const info = GRAPHICS_IMPACT_NOTES[k];
  return (
    <span className={`text-[9px] font-bold uppercase tracking-wider ${IMPACT_STYLE[info.tier]}`}>
      {info.label}
    </span>
  );
};

const RES_SCALES: Array<{ val: number; label: string; hint: string }> = VALID_RESOLUTION_SCALES.map(
  (val) => ({
    val,
    label: `${Math.round(val * 100)}%`,
    hint:
      val <= 0.5
        ? 'Ultra Rend.'
        : val <= 0.65
        ? 'Rend.'
        : val <= 0.75
        ? 'Equil.'
        : val <= 0.85
        ? 'Calidad'
        : val === 1.0
        ? 'Nativa'
        : val <= 1.25
        ? 'SSAA'
        : 'Ultra',
  })
);

const BASIC_AA_OPTIONS: Array<{ id: Extract<AntiAliasingMode, 'off' | 'fxaa'>; label: string; desc: string }> = [
  { id: 'off', label: 'Apagado', desc: 'Directo (máx. FPS)' },
  { id: 'fxaa', label: 'FXAA', desc: 'Suavizado rápido' },
];

const UPSCALER_OPTIONS: Array<{ id: UpscalerMode; label: string; desc: string }> = [
  { id: 'off', label: 'Apagado', desc: 'Sin reescalado' },
  { id: 'cas', label: 'CAS Nitidez', desc: 'Filtro adaptativo' },
  { id: 'fsr', label: 'FSR 1.0', desc: 'Reescalado espacial' },
];

const LOD_OPTIONS: Array<{ id: LodQuality; label: string }> = [
  { id: 'aggressive', label: 'Agresivo' },
  { id: 'balanced', label: 'Equilibrado' },
  { id: 'high', label: 'Alto detalle' },
];

const SHADOW_OPTIONS: Array<{ id: ShadowQuality; label: string }> = [
  { id: 'off', label: 'Apagadas' },
  { id: 'low', label: 'Bajas' },
  { id: 'medium', label: 'Medias' },
  { id: 'high', label: 'Altas' },
];

const DENSITY_OPTIONS: Array<{ id: NpcDensity; label: string }> = [
  { id: 'low', label: 'Baja' },
  { id: 'medium', label: 'Media' },
  { id: 'high', label: 'Alta' },
  { id: 'ultra', label: 'Ultra' },
];

const ANISO_OPTIONS: Array<1 | 4 | 8 | 16> = [1, 4, 8, 16];

const FPS_CAP_OPTIONS: Array<{ val: FpsCap; label: string }> = [
  { val: 30, label: '30 FPS' },
  { val: 60, label: '60 FPS' },
  { val: 0, label: 'Ilimitado' },
];

const HUD_SCALES: Array<{ id: HudScaleMode; label: string }> = [
  { id: 'compact', label: 'Compacto' },
  { id: 'normal', label: 'Normal' },
  { id: 'large', label: 'Grande' },
];

export const GraphicsSettingsModal: React.FC<GraphicsSettingsModalProps> = ({
  open,
  settings,
  displaySettings,
  audioSettings,
  pcControls,
  gamepadControls,
  isFullscreen,
  telemetry,
  gamepadConnected = false,
  gamepadProfile = 'xbox',
  onChange,
  onChangeDisplay,
  onChangeAudio,
  onChangePcControls,
  onChangeGamepadControls,
  onTestAudio,
  onCapturingChange,
  onToggleFullscreen,
  onResetDefault,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<OptionsTabId>('display');
  const [capturingPcAction, setCapturingPcAction] = useState<PcActionId | null>(null);
  const [capturingGpAction, setCapturingGpAction] = useState<GamepadActionId | null>(null);
  const [experimentalOpen, setExperimentalOpen] = useState<boolean>(() =>
    isExperimentalGraphicsEnabled(settings)
  );

  const pcRef = useRef(pcControls);
  pcRef.current = pcControls;
  const gpRef = useRef(gamepadControls);
  gpRef.current = gamepadControls;

  const isCapturing = capturingPcAction !== null || capturingGpAction !== null;

  useEffect(() => {
    onCapturingChange?.(isCapturing);
  }, [isCapturing, onCapturingChange]);

  useEffect(() => {
    if (!open) {
      setCapturingPcAction(null);
      setCapturingGpAction(null);
    }
  }, [open]);

  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    return registerGamepadMenuHandler('graphics', (ev) => {
      if (capturingPcAction !== null || capturingGpAction !== null) return false;
      if (ev.back || ev.start) {
        onClose();
        return true;
      }
      if (ev.lb || ev.rb) {
        const delta = ev.lb ? -1 : 1;
        setActiveTab((prev) => {
          const idx = TABS.findIndex((t) => t.id === prev);
          const nextIdx = (idx + delta + TABS.length) % TABS.length;
          return TABS[nextIdx].id;
        });
        return true;
      }
      if (ev.altX) {
        onResetDefault(activeTab);
        return true;
      }
      if (ev.altY) {
        onToggleFullscreen?.();
        return true;
      }
      if (ev.dir || ev.confirm) {
        return menuRef.current ? applyGamepadMenuEventToDom(menuRef.current, ev) : false;
      }
      return false;
    });
  }, [open, capturingPcAction, capturingGpAction, activeTab, onClose, onResetDefault, onToggleFullscreen]);

  // Listen for LB / RB tab step events dispatched from CaldasWorld gamepad menu nav
  useEffect(() => {
    if (!open) return;
    const onTabStep = (ev: Event) => {
      if (capturingPcAction !== null || capturingGpAction !== null) return;
      const delta = (ev as CustomEvent<{ delta?: number }>).detail?.delta ?? 0;
      if (!delta) return;
      setActiveTab((prev) => {
        const idx = TABS.findIndex((t) => t.id === prev);
        const nextIdx = (idx + delta + TABS.length) % TABS.length;
        return TABS[nextIdx].id;
      });
    };
    window.addEventListener('caldas:options-tab-step', onTabStep);
    return () => window.removeEventListener('caldas:options-tab-step', onTabStep);
  }, [open, capturingPcAction, capturingGpAction]);

  // Interactive Keyboard / Mouse capture for PC remapping
  useEffect(() => {
    if (!open || !capturingPcAction) return;

    const onKeyCapture = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setCapturingPcAction(null);
        return;
      }
      const cur = pcRef.current;
      onChangePcControls({
        ...cur,
        bindings: {
          ...cur.bindings,
          [capturingPcAction]: e.code,
        },
      });
      setCapturingPcAction(null);
    };

    const onMouseCapture = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.button > 2) return;
      const code = `Mouse${e.button}`;
      const cur = pcRef.current;
      onChangePcControls({
        ...cur,
        bindings: {
          ...cur.bindings,
          [capturingPcAction]: code,
        },
      });
      setCapturingPcAction(null);
    };

    const onContextPrevent = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const timer = window.setTimeout(() => {
      window.addEventListener('keydown', onKeyCapture, true);
      window.addEventListener('mousedown', onMouseCapture, true);
      window.addEventListener('contextmenu', onContextPrevent, true);
    }, 60);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyCapture, true);
      window.removeEventListener('mousedown', onMouseCapture, true);
      window.removeEventListener('contextmenu', onContextPrevent, true);
    };
  }, [open, capturingPcAction, onChangePcControls]);

  // Interactive Gamepad button/trigger capture via requestAnimationFrame
  useEffect(() => {
    if (!open || !capturingGpAction) return;

    const tracker = createGamepadEdgeTracker();
    let initialized = false;
    let rafId = 0;

    const onEscCancel = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setCapturingGpAction(null);
      }
    };
    window.addEventListener('keydown', onEscCancel, true);

    const poll = () => {
      let pads: (Gamepad | null)[] = [];
      try {
        pads = navigator.getGamepads ? Array.from(navigator.getGamepads()) : [];
      } catch {
        pads = [];
      }
      const pad = selectActiveGamepad(pads, null);
      if (pad) {
        const decoded = decodeGamepad(pad, gpRef.current.deadzone);
        const edges = stepGamepadEdges(tracker, decoded);
        if (!initialized) {
          // Baseline current held buttons on frame 1 so holding A to click doesn't self-bind A
          initialized = true;
        } else {
          const detected = detectPressedGamepadInput(edges);
          if (detected) {
            const cur = gpRef.current;
            onChangeGamepadControls({
              ...cur,
              bindings: {
                ...cur.bindings,
                [capturingGpAction]: detected,
              },
            });
            setCapturingGpAction(null);
            return;
          }
        }
      }
      rafId = requestAnimationFrame(poll);
    };
    rafId = requestAnimationFrame(poll);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onEscCancel, true);
    };
  }, [open, capturingGpAction, onChangeGamepadControls]);

  if (!open) return null;

  const gpHints = gamepadConnected ? getGamepadMenuHints(gamepadProfile) : null;

  const experimentalActive = isExperimentalGraphicsEnabled(settings);
  const postProcessActive = shouldUsePostProcessPipeline(settings);

  const updateGraphicField = <K extends keyof GraphicsSettings>(
    key: K,
    value: GraphicsSettings[K]
  ) => {
    const extraSharpness =
      (key === 'upscaler' && (value === 'fsr' || value === 'cas') && settings.sharpness === 0) ||
      (key === 'antiAliasing' && value === 'taa' && settings.sharpness === 0)
        ? { sharpness: 40 }
        : key === 'upscaler' && value === 'off' && settings.antiAliasing === 'off'
        ? { sharpness: 0 }
        : {};
    onChange({
      ...settings,
      preset: key === 'showFpsCounter' || key === 'fpsCap' ? settings.preset : 'custom',
      [key]: value,
      ...extraSharpness,
    });
  };

  // Detect duplicate PC bindings so the user gets clear visual feedback
  const pcCounts = new Map<string, number>();
  for (const meta of PC_ACTION_META) {
    const code = pcControls.bindings[meta.id];
    if (!code || code === 'none') continue;
    pcCounts.set(code, (pcCounts.get(code) ?? 0) + 1);
  }

  // Detect duplicate gamepad bindings within the same context (In Vehicle vs On Foot)
  const gpVehicleCounts = new Map<string, number>();
  const gpFootCounts = new Map<string, number>();
  for (const meta of GAMEPAD_ACTION_META) {
    const btn = gamepadControls.bindings[meta.id];
    if (!btn || btn === 'none') continue;
    if (meta.category === 'En Vehículo (Drive-By y Conducción)') {
      gpVehicleCounts.set(btn, (gpVehicleCounts.get(btn) ?? 0) + 1);
    } else {
      gpFootCounts.set(btn, (gpFootCounts.get(btn) ?? 0) + 1);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(6, 9, 14, 0.86)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="graphics-modal-title"
    >
      <div
        ref={menuRef}
        data-gp-menu="graphics"
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-md border border-white/15 bg-[#0e141d] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 bg-[#090d13]">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-amber-400 shrink-0" />
            <div>
              <h2
                id="graphics-modal-title"
                className="font-display text-2xl font-extrabold uppercase tracking-wide text-[#f8fafc] leading-none"
              >
                Opciones del juego
              </h2>
              <p className="text-[11px] text-[#f4f1ea]/60 mt-1">
                Pantalla, gráficos, audio y remapeo completo de PC y mando
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setCapturingPcAction(null);
              setCapturingGpAction(null);
              onClose();
            }}
            className="w-8 h-8 rounded-sm border border-white/15 hover:border-amber-400/70 text-[#f4f1ea]/75 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
            aria-label="Cerrar opciones"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div
          role="tablist"
          aria-label="Categorías de opciones"
          className="grid grid-cols-5 border-b border-white/10 bg-[#0b1017]"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-gp-default={active ? 'true' : undefined}
                onClick={() => {
                  setCapturingPcAction(null);
                  setCapturingGpAction(null);
                  setActiveTab(tab.id);
                }}
                className={`py-2.5 px-2.5 border-b-2 text-[11px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                  active
                    ? 'border-amber-400 text-amber-300 bg-white/[0.04]'
                    : 'border-transparent text-[#f4f1ea]/65 hover:text-[#f4f1ea] hover:bg-white/[0.02]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto px-5 py-3 flex flex-col gap-3">
          {/* =============================================================== */}
          {/* TAB 1: PANTALLA                                                 */}
          {/* =============================================================== */}
          {activeTab === 'display' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/70 mb-1.5">
                    Modo de ventana
                  </div>
                  <button
                    type="button"
                    data-fullscreen-toggle="true"
                    onClick={onToggleFullscreen}
                    className={`w-full py-2.5 px-3 rounded-sm border text-xs font-bold uppercase tracking-wide flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                      isFullscreen
                        ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-300'
                        : 'bg-white/[0.04] border-white/15 text-[#f4f1ea] hover:border-amber-400/70'
                    }`}
                  >
                    {isFullscreen ? (
                      <>
                        <Minimize2 className="w-4 h-4 shrink-0" />
                        <span>Salir de pantalla completa [F11]</span>
                      </>
                    ) : (
                      <>
                        <Maximize2 className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>Activar pantalla completa [F11]</span>
                      </>
                    )}
                  </button>
                </div>

                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/70 mb-1.5">
                    Límite de FPS
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {FPS_CAP_OPTIONS.map((opt) => {
                      const active = settings.fpsCap === opt.val;
                      return (
                        <button
                          key={opt.val}
                          type="button"
                          onClick={() => updateGraphicField('fpsCap', opt.val)}
                          className={`py-2.5 px-2 rounded-sm border font-mono-num text-xs font-bold cursor-pointer transition-colors ${
                            active
                              ? 'bg-amber-500 border-amber-400 text-[#080c12]'
                              : 'bg-white/[0.04] border-white/12 text-[#f4f1ea]/85 hover:border-amber-400/60'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/70">
                    Resolución de pantalla completa
                  </span>
                  <span className="font-mono-num text-[11px] font-semibold text-amber-300">
                    {displaySettings.fullscreenResolution === 'native'
                      ? `Nativa (${telemetry.outputWidth ?? telemetry.renderWidth}×${telemetry.outputHeight ?? telemetry.renderHeight})`
                      : `${displaySettings.fullscreenResolution.replace('x', '×')} fijada`}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {FULLSCREEN_RESOLUTION_OPTIONS.map((opt) => {
                    const active = displaySettings.fullscreenResolution === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          onChangeDisplay({
                            ...displaySettings,
                            fullscreenResolution: opt.id,
                          })
                        }
                        className={`py-2 px-1 rounded-sm border cursor-pointer transition-colors flex flex-col items-center justify-center ${
                          active
                            ? 'bg-amber-500 border-amber-400 text-[#080c12]'
                            : 'bg-white/[0.04] border-white/12 text-[#f4f1ea]/85 hover:border-amber-400/60'
                        }`}
                      >
                        <span className="font-mono-num text-[11px] font-bold leading-tight">
                          {opt.label}
                        </span>
                        <span
                          className={`text-[9px] leading-tight ${
                            active ? 'text-[#080c12]/80 font-bold' : 'text-[#f4f1ea]/50'
                          }`}
                        >
                          {opt.tag}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[10px] text-[#f4f1ea]/50 mt-1.5 leading-snug">
                  Fija el tamaño exacto de salida del juego (útil en monitores 1440p/4K o escalado del sistema). Por seguridad, los navegadores no permiten cambiar la resolución física del monitor.
                </p>
              </div>

              <div className="rounded-sm border border-white/10 bg-white/[0.02] px-3.5 py-2.5 text-[11px] text-[#f4f1ea]/65">
                La escala de resolución interna (%), sombras, distancia de visionado y las opciones experimentales (TAA y reescalado inteligente) están en la pestaña{' '}
                <button
                  type="button"
                  onClick={() => setActiveTab('graphics')}
                  className="text-amber-300 font-bold underline cursor-pointer"
                >
                  Gráficos
                </button>.
              </div>

              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/70 mb-1.5">
                  Tamaño de interfaz y HUD
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {HUD_SCALES.map((item) => {
                    const active = displaySettings.hudScale === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          onChangeDisplay({ ...displaySettings, hudScale: item.id })
                        }
                        className={`py-2 rounded-sm border text-xs font-bold uppercase tracking-wide cursor-pointer transition-colors ${
                          active
                            ? 'bg-amber-500 border-amber-400 text-[#080c12]'
                            : 'bg-white/[0.04] border-white/12 text-[#f4f1ea]/85 hover:border-amber-400/60'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <label className="flex items-center justify-between px-3 py-2.5 rounded-sm border border-white/12 bg-white/[0.03] cursor-pointer hover:border-amber-400/50">
                  <span className="text-xs font-semibold text-[#f4f1ea]">Contador FPS</span>
                  <input
                    type="checkbox"
                    checked={settings.showFpsCounter}
                    onChange={(e) => updateGraphicField('showFpsCounter', e.target.checked)}
                    className="accent-amber-500 w-4 h-4 cursor-pointer"
                  />
                </label>

                <label className="flex items-center justify-between px-3 py-2.5 rounded-sm border border-white/12 bg-white/[0.03] cursor-pointer hover:border-amber-400/50">
                  <span className="text-xs font-semibold text-[#f4f1ea]">Consejos de teclas</span>
                  <input
                    type="checkbox"
                    checked={displaySettings.showControlHints}
                    onChange={(e) =>
                      onChangeDisplay({ ...displaySettings, showControlHints: e.target.checked })
                    }
                    className="accent-amber-500 w-4 h-4 cursor-pointer"
                  />
                </label>

                <label className="flex items-center justify-between px-3 py-2.5 rounded-sm border border-white/12 bg-white/[0.03] cursor-pointer hover:border-amber-400/50">
                  <span className="text-xs font-semibold text-[#f4f1ea]">Banners de sector</span>
                  <input
                    type="checkbox"
                    checked={displaySettings.showZoneBanners}
                    onChange={(e) =>
                      onChangeDisplay({ ...displaySettings, showZoneBanners: e.target.checked })
                    }
                    className="accent-amber-500 w-4 h-4 cursor-pointer"
                  />
                </label>
              </div>
            </>
          )}

          {/* =============================================================== */}
          {/* TAB 2: GRÁFICOS                                                 */}
          {/* =============================================================== */}
          {activeTab === 'graphics' && (
            <>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/70">
                    Perfil gráfico predefinido
                  </span>
                  {settings.preset === 'custom' && (
                    <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
                      Personalizado
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {GRAPHICS_PRESET_SUMMARIES.map((p) => {
                    const active = settings.preset === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          onChange({
                            ...getPresetSettings(p.id),
                            ps1Pixelation:
                              p.id === 'medium'
                                ? getPresetSettings('medium').ps1Pixelation
                                : settings.ps1Pixelation,
                            fpsCap: settings.fpsCap,
                            showFpsCounter: settings.showFpsCounter,
                          })
                        }
                        className={`py-2 px-2 rounded-sm border text-center cursor-pointer transition-colors flex flex-col items-center gap-0.5 ${
                          active
                            ? 'bg-amber-500 border-amber-400 text-[#080c12]'
                            : 'bg-white/[0.04] border-white/12 text-[#f4f1ea]/85 hover:border-amber-400/60'
                        }`}
                      >
                        <span className="text-[11px] font-bold uppercase tracking-wide whitespace-nowrap">
                          {p.label}
                        </span>
                        <span
                          className={`text-[9px] leading-tight ${
                            active ? 'text-[#080c12]/80 font-semibold' : 'text-[#f4f1ea]/50'
                          }`}
                        >
                          {p.tagline}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Section 1: High Impact (Benchmarked) */}
              <div className="rounded-sm border border-white/10 bg-white/[0.02] p-3 flex flex-col gap-3">
                <div className="flex items-center justify-between border-b border-white/8 pb-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-rose-300/90">
                    Alto impacto en rendimiento
                  </span>
                  <span className="text-[10px] text-[#f4f1ea]/45">
                    Ajusta estos primero si buscas más FPS
                  </span>
                </div>

                {/* Internal Resolution */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/80">
                      Resolución interna
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num text-[11px] text-amber-300 font-semibold">
                        {Math.round(settings.resolutionScale * 100)}% ({telemetry.renderWidth}×{telemetry.renderHeight}
                        {telemetry.outputWidth && telemetry.outputHeight && (telemetry.outputWidth !== telemetry.renderWidth || telemetry.outputHeight !== telemetry.renderHeight)
                          ? ` → ${telemetry.outputWidth}×${telemetry.outputHeight}`
                          : ''}
                        )
                      </span>
                      <ImpactTag k="resolutionScale" />
                    </div>
                  </div>
                  <div className="grid grid-cols-7 gap-1.5">
                    {RES_SCALES.map((item) => {
                      const active = Math.abs(settings.resolutionScale - item.val) < 0.01;
                      return (
                        <button
                          key={item.val}
                          type="button"
                          onClick={() => updateGraphicField('resolutionScale', item.val)}
                          className={`py-1.5 px-1 rounded-sm border cursor-pointer transition-colors flex flex-col items-center justify-center ${
                            active
                              ? 'bg-amber-500 border-amber-400 text-[#080c12]'
                              : 'bg-white/[0.04] border-white/12 text-[#f4f1ea]/85 hover:border-amber-400/60'
                          }`}
                        >
                          <span className="font-mono-num text-[11px] font-bold leading-tight">{item.label}</span>
                          <span className={`text-[9px] leading-tight ${active ? 'text-[#080c12]/80 font-bold' : 'text-[#f4f1ea]/50'}`}>
                            {item.hint}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Shadows + LOD */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/80">
                        Calidad de sombras
                      </span>
                      <ImpactTag k="shadows" />
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {SHADOW_OPTIONS.map((opt) => {
                        const active = settings.shadows === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updateGraphicField('shadows', opt.id)}
                            className={`py-1.5 px-1.5 rounded-sm border text-[11px] font-bold cursor-pointer transition-colors ${
                              active
                                ? 'bg-amber-500 border-amber-400 text-[#080c12]'
                                : 'bg-white/[0.04] border-white/12 text-[#f4f1ea]/85 hover:border-amber-400/60'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/80">
                        Nivel de detalle (LOD)
                      </span>
                      <ImpactTag k="lodBias" />
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {LOD_OPTIONS.map((opt) => {
                        const active = settings.lodBias === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updateGraphicField('lodBias', opt.id)}
                            className={`py-1.5 px-2 rounded-sm border text-[11px] font-bold cursor-pointer transition-colors ${
                              active
                                ? 'bg-amber-500 border-amber-400 text-[#080c12]'
                                : 'bg-white/[0.04] border-white/12 text-[#f4f1ea]/85 hover:border-amber-400/60'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* View Distance */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="view-distance-range"
                      className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/80"
                    >
                      Distancia de visionado (Edificios y Niebla)
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num text-xs font-bold text-amber-300">
                        {settings.viewDistanceM} m
                      </span>
                      <ImpactTag k="viewDistanceM" />
                    </div>
                  </div>
                  <input
                    id="view-distance-range"
                    type="range"
                    min={220}
                    max={1200}
                    step={10}
                    data-gp-step="20"
                    value={settings.viewDistanceM}
                    onChange={(e) => updateGraphicField('viewDistanceM', Number(e.target.value))}
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] font-mono-num text-[#f4f1ea]/45 mt-0.5">
                    <span>220 m (Máx. FPS)</span>
                    <span>710 m</span>
                    <span>1200 m (Valle completo)</span>
                  </div>
                </div>
              </div>

              {/* Section 2: Medium & Low Impact */}
              <div className="rounded-sm border border-white/10 bg-white/[0.02] p-3 flex flex-col gap-3">
                <div className="flex items-center justify-between border-b border-white/8 pb-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[#f4f1ea]/65">
                    Impacto medio y bajo
                  </span>
                  <span className="text-[10px] text-[#f4f1ea]/45">
                    Ajuste fino de densidad, luces y nitidez de texturas
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/80">
                        Densidad de NPCs y tráfico
                      </span>
                      <ImpactTag k="npcDensity" />
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {DENSITY_OPTIONS.map((opt) => {
                        const active = settings.npcDensity === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updateGraphicField('npcDensity', opt.id)}
                            className={`py-1.5 px-1.5 rounded-sm border text-[11px] font-bold cursor-pointer transition-colors ${
                              active
                                ? 'bg-amber-500 border-amber-400 text-[#080c12]'
                                : 'bg-white/[0.04] border-white/12 text-[#f4f1ea]/85 hover:border-amber-400/60'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/80">
                        Suavizado básico
                      </span>
                      <ImpactTag k="fxaa" />
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {BASIC_AA_OPTIONS.map((opt) => {
                        const active = settings.antiAliasing === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updateGraphicField('antiAliasing', opt.id)}
                            className={`py-1 px-1.5 rounded-sm border cursor-pointer transition-colors flex flex-col items-center ${
                              active
                                ? 'bg-amber-500 border-amber-400 text-[#080c12]'
                                : 'bg-white/[0.04] border-white/12 text-[#f4f1ea]/85 hover:border-amber-400/60'
                            }`}
                          >
                            <span className="text-[11px] font-bold leading-tight">{opt.label}</span>
                            <span className={`text-[9px] leading-tight ${active ? 'text-[#080c12]/80 font-semibold' : 'text-[#f4f1ea]/45'}`}>
                              {opt.desc}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {settings.antiAliasing === 'taa' && (
                      <div className="text-[9px] text-amber-300/90 mt-1">
                        TAA experimental activo abajo (anula FXAA).
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-stretch">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/80">
                        Anisotropía
                      </span>
                      <ImpactTag k="anisotropy" />
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {ANISO_OPTIONS.map((val) => {
                        const active = settings.anisotropy === val;
                        return (
                          <button
                            key={val}
                            type="button"
                            onClick={() => updateGraphicField('anisotropy', val)}
                            className={`py-1.5 rounded-sm border font-mono-num text-[11px] font-bold cursor-pointer transition-colors ${
                              active
                                ? 'bg-amber-500 border-amber-400 text-[#080c12]'
                                : 'bg-white/[0.04] border-white/12 text-[#f4f1ea]/85 hover:border-amber-400/60'
                            }`}
                          >
                            {val}x
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <label className="flex items-center justify-between px-3 py-2 rounded-sm border border-white/12 bg-white/[0.03] cursor-pointer hover:border-amber-400/50">
                    <div className="flex flex-col">
                      <span className="text-xs font-semibold text-[#f4f1ea] leading-tight">Luces dinámicas</span>
                      <ImpactTag k="dynamicLights" />
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.dynamicLights}
                      onChange={(e) => updateGraphicField('dynamicLights', e.target.checked)}
                      className="accent-amber-500 w-4 h-4 cursor-pointer shrink-0"
                    />
                  </label>

                  <label className="flex items-center justify-between px-3 py-2 rounded-sm border border-white/12 bg-white/[0.03] cursor-pointer hover:border-amber-400/50">
                    <div className="flex flex-col">
                      <span className="text-xs font-semibold text-[#f4f1ea] leading-tight">Partículas y lluvia</span>
                      <ImpactTag k="particles" />
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.particles}
                      onChange={(e) => updateGraphicField('particles', e.target.checked)}
                      className="accent-amber-500 w-4 h-4 cursor-pointer shrink-0"
                    />
                  </label>
                </div>
              </div>

              {/* Section 3: Experimental (OFF by default in all presets) */}
              <div className="rounded-sm border border-dashed border-amber-400/35 bg-amber-500/[0.03]">
                <button
                  type="button"
                  aria-expanded={experimentalOpen || experimentalActive}
                  onClick={() => setExperimentalOpen((prev) => !prev)}
                  className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-amber-500/[0.05] transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <FlaskConical className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                      Opciones experimentales
                    </span>
                    <span className="text-[10px] text-[#f4f1ea]/55 truncate">
                      {settings.antiAliasing === 'taa' || settings.upscaler !== 'off'
                        ? 'TAA / Reescalado activos'
                        : settings.ps1Pixelation > 0
                        ? `Filtro PS1 activo (${settings.ps1Pixelation}%)`
                        : 'Desactivadas (TAA · Reescalado · Filtro PS1)'}
                    </span>
                  </div>
                  {experimentalOpen || experimentalActive ? (
                    <ChevronUp className="w-4 h-4 text-amber-300/80 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-amber-300/80 shrink-0" />
                  )}
                </button>

                {(experimentalOpen || experimentalActive) && (
                  <div className="px-3 pb-3 pt-1 border-t border-amber-400/15 flex flex-col gap-3">
                    <p className="text-[10px] text-[#f4f1ea]/60 leading-snug">
                      El perfil base (Normales) usa resolución interna al 50% y filtro pixelado PS1 al 10%. TAA y reescalado vienen desactivados por defecto.
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/80">
                            TAA Temporal
                          </span>
                          <ImpactTag k="taa" />
                        </div>
                        <button
                          type="button"
                          aria-pressed={settings.antiAliasing === 'taa'}
                          onClick={() =>
                            updateGraphicField(
                              'antiAliasing',
                              settings.antiAliasing === 'taa' ? 'off' : 'taa'
                            )
                          }
                          className={`w-full py-2 px-2.5 rounded-sm border text-[11px] font-bold uppercase tracking-wide cursor-pointer transition-colors flex items-center justify-between ${
                            settings.antiAliasing === 'taa'
                              ? 'bg-amber-500 border-amber-400 text-[#080c12]'
                              : 'bg-white/[0.04] border-white/15 text-[#f4f1ea]/85 hover:border-amber-400/60'
                          }`}
                        >
                          <span>{settings.antiAliasing === 'taa' ? 'TAA activado' : 'Desactivado'}</span>
                          <span className={`text-[9px] ${settings.antiAliasing === 'taa' ? 'text-[#080c12]/80' : 'text-[#f4f1ea]/45'}`}>
                            {settings.antiAliasing === 'taa' ? '2 buffers + Depth' : 'Clic para probar'}
                          </span>
                        </button>
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/80">
                            Reescalado inteligente
                          </span>
                          <ImpactTag k="upscaler" />
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {UPSCALER_OPTIONS.map((opt) => {
                            const active = settings.upscaler === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => updateGraphicField('upscaler', opt.id)}
                                className={`py-1.5 px-1 rounded-sm border cursor-pointer transition-colors flex flex-col items-center ${
                                  active
                                    ? 'bg-amber-500 border-amber-400 text-[#080c12]'
                                    : 'bg-white/[0.04] border-white/12 text-[#f4f1ea]/85 hover:border-amber-400/60'
                                }`}
                              >
                                <span className="text-[10px] font-bold leading-tight">{opt.label}</span>
                                <span className={`text-[8px] leading-tight ${active ? 'text-[#080c12]/80 font-semibold' : 'text-[#f4f1ea]/45'}`}>
                                  {opt.desc}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <div className={postProcessActive ? '' : 'opacity-45'}>
                      <div className="flex items-center justify-between mb-1">
                        <label
                          htmlFor="sharpness-range"
                          className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/75"
                        >
                          Nitidez de reconstrucción (CAS / FSR / TAA / FXAA)
                        </label>
                        <span className="font-mono-num text-xs font-bold text-amber-300">
                          {postProcessActive ? `${settings.sharpness}%` : 'Inactiva'}
                        </span>
                      </div>
                      <input
                        id="sharpness-range"
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        disabled={!postProcessActive}
                        data-gp-step="10"
                        value={settings.sharpness}
                        onChange={(e) => updateGraphicField('sharpness', Number(e.target.value))}
                        className="w-full accent-amber-500 cursor-pointer disabled:cursor-not-allowed"
                      />
                    </div>

                    <div className="pt-2 border-t border-amber-400/15">
                      <div className="flex items-center justify-between mb-1">
                        <label
                          htmlFor="ps1-pixelation-range"
                          className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/80"
                        >
                          Filtro pixelado PS1 (Bayer 4×4 · Color 15-bit)
                        </label>
                        <div className="flex items-center gap-2">
                          <span className="font-mono-num text-xs font-bold text-amber-300">
                            {settings.ps1Pixelation > 0
                              ? `${settings.ps1Pixelation}% (${computePs1PixelBlockSize(settings.ps1Pixelation).toFixed(1)} px)`
                              : 'Apagado'}
                          </span>
                          <ImpactTag k="ps1Pixelation" />
                        </div>
                      </div>
                      <input
                        id="ps1-pixelation-range"
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        data-gp-step="10"
                        value={settings.ps1Pixelation}
                        onChange={(e) => updateGraphicField('ps1Pixelation', Number(e.target.value))}
                        className="w-full accent-amber-500 cursor-pointer"
                      />
                      <div className="flex justify-between text-[10px] font-mono-num text-[#f4f1ea]/45 mt-0.5">
                        <span>0% (Apagado)</span>
                        <span>50% (PS1 clásico)</span>
                        <span>100% (Ultra retro)</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Live Engine Telemetry */}
              <div className="grid grid-cols-5 gap-2 rounded-sm border border-white/10 bg-[#090d13] px-3 py-2.5">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#f4f1ea]/50">FPS</div>
                  <div className="font-mono-num text-sm font-bold text-emerald-400">
                    {Math.round(telemetry.fps)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#f4f1ea]/50">Draw Calls</div>
                  <div className="font-mono-num text-sm font-bold text-[#f4f1ea]">
                    {telemetry.drawCalls}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#f4f1ea]/50">Triángulos</div>
                  <div className="font-mono-num text-sm font-bold text-[#f4f1ea]">
                    {telemetry.triangles >= 1000
                      ? `${(telemetry.triangles / 1000).toFixed(1)}k`
                      : telemetry.triangles}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#f4f1ea]/50">Chunks</div>
                  <div className="font-mono-num text-sm font-bold text-amber-300">
                    {telemetry.visibleChunks}/{telemetry.totalChunks}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#f4f1ea]/50">Entidades</div>
                  <div className="font-mono-num text-sm font-bold text-[#f4f1ea]">
                    {telemetry.activeVehicles}V · {telemetry.activePeds}P
                  </div>
                </div>
              </div>
            </>
          )}

          {/* =============================================================== */}
          {/* TAB 3: SONIDO                                                   */}
          {/* =============================================================== */}
          {activeTab === 'audio' && (
            <>
              <div className="flex items-center justify-between gap-3 rounded-sm border border-white/12 bg-white/[0.03] px-4 py-3">
                <div className="flex items-center gap-2.5">
                  {audioSettings.muted ? (
                    <VolumeX className="w-5 h-5 text-rose-400 shrink-0" />
                  ) : (
                    <Volume2 className="w-5 h-5 text-emerald-400 shrink-0" />
                  )}
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-[#f4f1ea]">
                      Silenciar audio general
                    </div>
                    <div className="text-[11px] text-[#f4f1ea]/60">
                      Desactiva temporalmente todos los canales de sonido
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2.5">
                  {onTestAudio && (
                    <button
                      type="button"
                      onClick={onTestAudio}
                      className="px-3 py-1.5 rounded-sm border border-amber-400/50 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-[11px] font-bold uppercase tracking-wider cursor-pointer transition-colors"
                    >
                      Probar sonido
                    </button>
                  )}
                  <input
                    type="checkbox"
                    aria-label="Silenciar audio general"
                    checked={audioSettings.muted}
                    onChange={(e) =>
                      onChangeAudio({ ...audioSettings, muted: e.target.checked })
                    }
                    className="accent-amber-500 w-4 h-4 cursor-pointer"
                  />
                </div>
              </div>

              {(
                [
                  { key: 'masterVolume', label: 'Volumen maestro', desc: 'Nivel general de salida WebAudio' },
                  { key: 'sfxVolume', label: 'Efectos y armas (SFX)', desc: 'Disparos, impactos, colisiones y puertas' },
                  { key: 'engineVolume', label: 'Motores y vehículos', desc: 'Motor, rpm, derrapes y bocina' },
                  { key: 'ambientVolume', label: 'Ambiente y sirenas', desc: 'Lluvia, truenos y patrullas policiales' },
                  { key: 'radioVolume', label: 'Volumen de la radio', desc: 'Música y emisoras dentro de los vehículos' },
                  { key: 'uiVolume', label: 'Interfaz y avisos', desc: 'Cambio de arma, menús y notificaciones' },
                ] as const
              ).map((item) => {
                const pct = Math.round(audioSettings[item.key] * 100);
                return (
                  <div
                    key={item.key}
                    className="rounded-sm border border-white/10 bg-white/[0.02] px-4 py-3"
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <div>
                        <label
                          htmlFor={`audio-${item.key}`}
                          className="text-xs font-bold uppercase tracking-wider text-[#f4f1ea]"
                        >
                          {item.label}
                        </label>
                        <div className="text-[11px] text-[#f4f1ea]/55">{item.desc}</div>
                      </div>
                      <span className="font-mono-num text-sm font-bold text-amber-300">
                        {pct}%
                      </span>
                    </div>
                    <input
                      id={`audio-${item.key}`}
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      data-gp-step="5"
                      value={pct}
                      onChange={(e) =>
                        onChangeAudio({
                          ...audioSettings,
                          [item.key]: Number(e.target.value) / 100,
                        })
                      }
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>
                );
              })}
            </>
          )}

          {/* =============================================================== */}
          {/* TAB 4: CONTROLES PC                                             */}
          {/* =============================================================== */}
          {activeTab === 'pc' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="rounded-sm border border-white/12 bg-white/[0.03] px-3.5 py-2.5">
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="pc-mouse-sens"
                      className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/80"
                    >
                      Sensibilidad de Mouse
                    </label>
                    <span className="font-mono-num text-xs font-bold text-amber-300">
                      {pcControls.mouseSensitivity.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    id="pc-mouse-sens"
                    type="range"
                    min={0.35}
                    max={2.5}
                    step={0.05}
                    data-gp-step="0.1"
                    value={pcControls.mouseSensitivity}
                    onChange={(e) =>
                      onChangePcControls({
                        ...pcControls,
                        mouseSensitivity: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                </div>

                <label className="flex items-center justify-between px-3.5 py-2.5 rounded-sm border border-white/12 bg-white/[0.03] cursor-pointer hover:border-amber-400/50">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]">
                      Invertir eje vertical (Y)
                    </div>
                    <div className="text-[10px] text-[#f4f1ea]/55">
                      Cámara y puntería con Mouse
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={pcControls.invertY}
                    onChange={(e) =>
                      onChangePcControls({ ...pcControls, invertY: e.target.checked })
                    }
                    className="accent-amber-500 w-4 h-4 cursor-pointer"
                  />
                </label>
              </div>

              {(['Movimiento y Combate', 'Vehículo y Mundo'] as const).map((cat) => (
                <div key={cat}>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-amber-400 mb-2">
                    {cat}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {PC_ACTION_META.filter((m) => m.category === cat).map((meta) => {
                      const code = pcControls.bindings[meta.id];
                      const waiting = capturingPcAction === meta.id;
                      const duplicate = (pcCounts.get(code) ?? 0) > 1;
                      return (
                        <div
                          key={meta.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-sm border border-white/10 bg-white/[0.02]"
                        >
                          <span className="text-xs text-[#f4f1ea]/90 truncate">{meta.label}</span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {duplicate && !waiting && (
                              <span title="Tecla repetida en otra acción">
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => setCapturingPcAction(waiting ? null : meta.id)}
                              className={`min-w-[86px] px-2.5 py-1 rounded-sm border font-mono-num text-[11px] font-bold cursor-pointer transition-colors ${
                                waiting
                                  ? 'bg-amber-500 border-amber-300 text-[#080c12] animate-pulse'
                                  : 'bg-[#090d13] border-white/20 text-[#f8fafc] hover:border-amber-400/75'
                              }`}
                            >
                              {waiting ? 'Pulsa tecla...' : formatPcBindingLabel(code)}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </>
          )}

          {/* =============================================================== */}
          {/* TAB 5: CONTROLES MANDO                                          */}
          {/* =============================================================== */}
          {activeTab === 'gamepad' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="rounded-sm border border-white/12 bg-white/[0.03] px-3.5 py-2.5">
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="gp-look-sens"
                      className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/80"
                    >
                      Sensibilidad Stick Derecho
                    </label>
                    <span className="font-mono-num text-xs font-bold text-amber-300">
                      {gamepadControls.lookSensitivity.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    id="gp-look-sens"
                    type="range"
                    min={0.35}
                    max={2.5}
                    step={0.05}
                    data-gp-step="0.1"
                    value={gamepadControls.lookSensitivity}
                    onChange={(e) =>
                      onChangeGamepadControls({
                        ...gamepadControls,
                        lookSensitivity: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                </div>

                <div className="rounded-sm border border-white/12 bg-white/[0.03] px-3.5 py-2.5">
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="gp-deadzone"
                      className="text-[11px] font-bold uppercase tracking-wider text-[#f4f1ea]/80"
                    >
                      Zona muerta (Deadzone)
                    </label>
                    <span className="font-mono-num text-xs font-bold text-amber-300">
                      {Math.round(gamepadControls.deadzone * 100)}%
                    </span>
                  </div>
                  <input
                    id="gp-deadzone"
                    type="range"
                    min={6}
                    max={32}
                    step={1}
                    data-gp-step="2"
                    value={Math.round(gamepadControls.deadzone * 100)}
                    onChange={(e) =>
                      onChangeGamepadControls({
                        ...gamepadControls,
                        deadzone: Number(e.target.value) / 100,
                      })
                    }
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                </div>

                <label className="flex items-center justify-between px-3.5 py-2.5 rounded-sm border border-white/12 bg-white/[0.03] cursor-pointer hover:border-amber-400/50">
                  <span className="text-xs font-semibold text-[#f4f1ea]">Invertir eje vertical (Y)</span>
                  <input
                    type="checkbox"
                    checked={gamepadControls.invertY}
                    onChange={(e) =>
                      onChangeGamepadControls({ ...gamepadControls, invertY: e.target.checked })
                    }
                    className="accent-amber-500 w-4 h-4 cursor-pointer"
                  />
                </label>

                <label className="flex items-center justify-between px-3.5 py-2.5 rounded-sm border border-white/12 bg-white/[0.03] cursor-pointer hover:border-amber-400/50">
                  <span className="text-xs font-semibold text-[#f4f1ea]">Vibración háptica</span>
                  <input
                    type="checkbox"
                    checked={gamepadControls.vibration}
                    onChange={(e) =>
                      onChangeGamepadControls({ ...gamepadControls, vibration: e.target.checked })
                    }
                    className="accent-amber-500 w-4 h-4 cursor-pointer"
                  />
                </label>
              </div>

              {(['En Vehículo (Drive-By y Conducción)', 'A Pie y General'] as const).map((cat) => {
                const counts =
                  cat === 'En Vehículo (Drive-By y Conducción)' ? gpVehicleCounts : gpFootCounts;
                return (
                  <div key={cat}>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-amber-400 mb-2">
                      {cat}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {GAMEPAD_ACTION_META.filter((m) => m.category === cat).map((meta) => {
                        const input = gamepadControls.bindings[meta.id];
                        const waiting = capturingGpAction === meta.id;
                        const duplicate = (counts.get(input) ?? 0) > 1;
                        return (
                          <div
                            key={meta.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-sm border border-white/10 bg-white/[0.02]"
                          >
                            <span className="text-xs text-[#f4f1ea]/90 truncate">{meta.label}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {duplicate && !waiting && (
                                <span title="Botón repetido en el mismo modo">
                                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => setCapturingGpAction(waiting ? null : meta.id)}
                                className={`min-w-[96px] px-2.5 py-1 rounded-sm border font-mono-num text-[11px] font-bold cursor-pointer transition-colors ${
                                  waiting
                                    ? 'bg-amber-500 border-amber-300 text-[#080c12] animate-pulse'
                                    : 'bg-[#090d13] border-white/20 text-[#f8fafc] hover:border-amber-400/75'
                                }`}
                              >
                                {waiting
                                  ? 'Pulsa botón...'
                                  : getGamepadInputLabel(input, gamepadProfile)}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-white/10 bg-[#090d13] flex flex-col gap-2">
          {gpHints && (
            <div className="text-[10px] text-[#f4f1ea]/65 tracking-wide text-center uppercase">
              {isCapturing
                ? 'Pulsa un botón o gatillo del mando para reasignar · Esc para cancelar'
                : `${gpHints.tabPrev}/${gpHints.tabNext}: Pestaña · D-Pad/Stick: Navegar · ${gpHints.confirm}: Elegir · ${gpHints.altX}: Restablecer · ${gpHints.back}: Cerrar`}
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-gp-action="reset"
              onClick={() => {
                setCapturingPcAction(null);
                setCapturingGpAction(null);
                onResetDefault(activeTab);
              }}
              className="px-3.5 py-2 rounded-sm border border-white/15 hover:border-white/35 text-xs font-semibold text-[#f4f1ea]/80 flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restablecer pestaña</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCapturingPcAction(null);
                setCapturingGpAction(null);
                onClose();
              }}
              className="px-6 py-2 rounded-sm bg-amber-500 hover:bg-amber-400 text-[#080c12] font-bold text-xs uppercase tracking-wider cursor-pointer transition-colors"
            >
              Aplicar y cerrar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
