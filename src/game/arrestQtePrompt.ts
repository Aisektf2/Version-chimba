import type { GamepadProfile } from './gamepad';

export type ArrestQteIconId =
  | 'ps_square'
  | 'xbox_x'
  | 'switch_y'
  | 'generic_x'
  | 'mouse_left'
  | 'keyboard_x';

export type KbmInputKind = 'mouse' | 'keyboard';

export interface ArrestQtePromptInfo {
  iconId: ArrestQteIconId;
  /** Accent color for active button highlight & ring hint */
  accentHex: string;
  /** Compact action subtitle shown under the circular QTE prompt */
  actionLabel: string;
  /** Short glyph fallback (useful for accessibility / tests) */
  glyph: string;
  /** Input family used for tests and DOM data attributes */
  device: 'playstation' | 'xbox' | 'switch' | 'generic' | 'mouse' | 'keyboard';
}

/**
 * Resolves the exact QTE icon and label matching the player's currently active
 * input device (PlayStation Square, Xbox X, Switch Pro Y, Generic button,
 * Left Mouse Click, or Keyboard X key).
 *
 * When a controller is connected but the player is actively using mouse or
 * keyboard, this strictly prefers mouse/keyboard instead of showing stale
 * controller prompts.
 */
export function resolveArrestQtePrompt(
  activeInputDevice: 'kbm' | 'gamepad',
  gamepadConnected: boolean,
  gamepadProfile: GamepadProfile | undefined,
  lastKbmKind: KbmInputKind = 'mouse'
): ArrestQtePromptInfo {
  if (activeInputDevice === 'gamepad' && gamepadConnected) {
    switch (gamepadProfile) {
      case 'playstation':
        return {
          iconId: 'ps_square',
          accentHex: '#f472b6',
          actionLabel: '¡SUÉLTATE! · □',
          glyph: '□',
          device: 'playstation',
        };
      case 'switch':
        return {
          iconId: 'switch_y',
          accentHex: '#facc15',
          actionLabel: '¡SUÉLTATE! · Y',
          glyph: 'Y',
          device: 'switch',
        };
      case 'xbox':
        return {
          iconId: 'xbox_x',
          accentHex: '#38bdf8',
          actionLabel: '¡SUÉLTATE! · X',
          glyph: 'X',
          device: 'xbox',
        };
      case 'generic':
      default:
        return {
          iconId: 'generic_x',
          accentHex: '#e2e8f0',
          actionLabel: '¡SUÉLTATE! · B3',
          glyph: 'X',
          device: 'generic',
        };
    }
  }

  return {
    iconId: 'mouse_left',
    accentHex: '#f59e0b',
    actionLabel: '¡SUÉLTATE! · CLIC IZQ',
    glyph: 'CLIC',
    device: 'mouse',
  };
}
