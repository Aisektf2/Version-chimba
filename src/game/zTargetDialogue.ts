import type { GamepadProfile } from './gamepad';
import {
  isPedInFearState,
  pickFearPlayerPrompt,
  resolveFearDialogueReaction,
} from './npcFear';
import { NPC_RESUME_TURN_MIN_SEC } from './npcHeadLook';
import type { Pedestrian } from './types';
import { clamp } from './mathUtils';

export type ZTargetDialogueChoice = 'good' | 'bad';
export type NpcSocialMood = 'happy' | 'angry' | 'sad' | 'hostile';
export type NpcPersonality = 'sociable' | 'busy' | 'reserved' | 'hothead';
export type NpcSocialStyle = 'stop' | 'walk_glance';

export type ZTargetPromptGlyphKind =
  | 'key'
  | 'triangle'
  | 'circle'
  | 'xbox-y'
  | 'xbox-b'
  | 'switch-x'
  | 'switch-a';

export interface ZTargetDialogueButtonDescriptor {
  kind: ZTargetPromptGlyphKind;
  label: string;
  ariaLabel: string;
}

export interface ZTargetDialogueButtonPair {
  good: ZTargetDialogueButtonDescriptor;
  bad: ZTargetDialogueButtonDescriptor;
}

export type ConversationArc =
  | 'open_good'
  | 'open_bad'
  | 'build_good'
  | 'escalate_bad'
  | 'betray_to_bad'
  | 'redeem_to_good'
  | 'streak_good'
  | 'streak_bad'
  | 'whiplash_good'
  | 'whiplash_bad'
  | 'late_betrayal'
  | 'late_apology'
  | 'spiral_bad'
  | 'reconcile_good'
  | 'finale_besties'
  | 'finale_brawl'
  | 'finale_chaos_bad'
  | 'finale_chaos_good'
  | 'finale_forgiven'
  | 'finale_skeptical_close'
  | 'finale_disappointed_close'
  | 'finale_fed_up';

export interface PlayerSpeechState {
  active: boolean;
  text: string;
  choice: ZTargetDialogueChoice | null;
  targetPedId: string | null;
  timer: number;
  durationSec: number;
  utteranceId: number;
  turnNumber: number;
  maxTurns: number;
  arc: ConversationArc | null;
  lastGoodText: string | null;
  lastBadText: string | null;
}

export const MAX_CONVERSATION_TURNS = 4; // Initial message + 3 follow-ups
export const CONVERSATION_IDLE_RESET_SEC = 28.0;
export const CONVERSATION_CLOSE_COOLDOWN_SEC = 18.0;
export const PLAYER_SPEECH_DURATION_SEC = 4.0;
export const DIALOGUE_BUBBLE_POP_SEC = 0.2;
export const DIALOGUE_TYPEWRITER_START_SEC = 0.18;
export const DIALOGUE_TYPEWRITER_CHARS_PER_SEC = 68;
export const DIALOGUE_TYPEWRITER_COMMA_PAUSE_SEC = 0.03;
export const DIALOGUE_TYPEWRITER_STOP_PAUSE_SEC = 0.055;
export const DIALOGUE_BUBBLE_EXIT_SEC = 0.32;

export interface DialogueBubbleRevealState {
  phase: 'popping' | 'typing' | 'complete';
  visibleText: string;
  visibleChars: number;
  totalChars: number;
  bubbleScale: number;
  bubbleOffsetY: number;
  opacity: number;
  isPopping: boolean;
  isTyping: boolean;
  isComplete: boolean;
  showCursor: boolean;
}

export interface TypewriterCache {
  text: string;
  codePoints: string[];
  charTimes: number[];
}

export function buildTypewriterCache(text: string): TypewriterCache {
  const codePoints = Array.from(text);
  const charTimes: number[] = new Array(codePoints.length);
  const baseCharSec = 1 / DIALOGUE_TYPEWRITER_CHARS_PER_SEC;
  let t = DIALOGUE_TYPEWRITER_START_SEC;
  for (let i = 0; i < codePoints.length; i++) {
    t += baseCharSec;
    charTimes[i] = t;
    if (i < codePoints.length - 1) {
      const ch = codePoints[i];
      if (ch === ',') {
        t += DIALOGUE_TYPEWRITER_COMMA_PAUSE_SEC;
      } else if (ch === '.' || ch === '!' || ch === '?' || ch === '…') {
        t += DIALOGUE_TYPEWRITER_STOP_PAUSE_SEC;
      }
    }
  }
  return { text, codePoints, charTimes };
}

function easeOutCubic(t: number): number {
  const inv = 1 - t;
  return 1 - inv * inv * inv;
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/**
 * Pure, deterministic animation controller for conversation speech bubbles:
 *  1. Phase 'popping'  (0 .. ~0.26s): bubble animates in via scale-overshoot & slide while text stays empty.
 *  2. Phase 'typing'   (>= 0.26s):     characters appear one-by-one with subtle punctuation pauses and a caret.
 *  3. Phase 'complete' (all shown):    full line stays crisp and steady until gentle exit shrink/fade.
 */
export function computeDialogueBubbleReveal(
  text: string,
  elapsedSec: number,
  remainingSec: number,
  reducedMotion = false,
  cache?: TypewriterCache
): DialogueBubbleRevealState {
  const resolvedCache = cache && cache.text === text ? cache : buildTypewriterCache(text);
  const totalChars = resolvedCache.codePoints.length;
  const safeElapsed = Math.max(0, Number.isFinite(elapsedSec) ? elapsedSec : 0);
  const safeRemaining = Math.max(0, Number.isFinite(remainingSec) ? remainingSec : 0);

  if (reducedMotion) {
    const fadeOut = clamp(safeRemaining / DIALOGUE_BUBBLE_EXIT_SEC, 0, 1);
    return {
      phase: 'complete',
      visibleText: text,
      visibleChars: totalChars,
      totalChars,
      bubbleScale: 1,
      bubbleOffsetY: 0,
      opacity: fadeOut,
      isPopping: false,
      isTyping: false,
      isComplete: true,
      showCursor: false,
    };
  }

  const popU = clamp(safeElapsed / DIALOGUE_BUBBLE_POP_SEC, 0, 1);
  const popScale = 0.56 + 0.44 * easeOutBack(popU);
  const popOffsetY = (1 - easeOutCubic(popU)) * 11;
  const fadeIn = clamp(safeElapsed / 0.14, 0, 1);

  const fadeOut = clamp(safeRemaining / DIALOGUE_BUBBLE_EXIT_SEC, 0, 1);
  const exitScale = 0.94 + 0.06 * fadeOut;

  const bubbleScale = safeElapsed < DIALOGUE_BUBBLE_POP_SEC ? popScale : exitScale;
  const bubbleOffsetY = safeElapsed < DIALOGUE_BUBBLE_POP_SEC ? popOffsetY : 0;
  const opacity = clamp(Math.min(fadeIn, fadeOut), 0, 1);

  const isPopping = safeElapsed < DIALOGUE_TYPEWRITER_START_SEC;
  let visibleChars = 0;
  if (!isPopping && totalChars > 0) {
    const times = resolvedCache.charTimes;
    for (let i = 0; i < totalChars; i++) {
      if (safeElapsed >= times[i]) {
        visibleChars = i + 1;
      } else {
        break;
      }
    }
  }

  const isComplete = !isPopping && visibleChars >= totalChars;
  const isTyping = !isPopping && !isComplete;
  const phase: DialogueBubbleRevealState['phase'] = isPopping
    ? 'popping'
    : isComplete
    ? 'complete'
    : 'typing';

  let visibleText = '';
  if (visibleChars >= totalChars) {
    visibleText = text;
  } else if (visibleChars > 0) {
    visibleText = resolvedCache.codePoints.slice(0, visibleChars).join('');
  }

  return {
    phase,
    visibleText,
    visibleChars,
    totalChars,
    bubbleScale,
    bubbleOffsetY,
    opacity,
    isPopping,
    isTyping,
    isComplete,
    showCursor: isTyping,
  };
}

export function resolveNpcSocialBubbleColors(
  mood: Pedestrian['socialMood']
): { border: string; accent: string } {
  switch (mood) {
    case 'happy':
      return { border: 'rgba(52, 211, 153, 0.72)', accent: '#6ee7b7' };
    case 'sad':
      return { border: 'rgba(125, 211, 252, 0.70)', accent: '#7dd3fc' };
    case 'hostile':
      return { border: 'rgba(251, 113, 133, 0.78)', accent: '#fb7185' };
    case 'angry':
      return { border: 'rgba(251, 191, 36, 0.76)', accent: '#fbbf24' };
    default:
      return { border: 'rgba(252, 211, 77, 0.45)', accent: '#fbbf24' };
  }
}

export const Z_TARGET_GOOD_QUOTES = [
  'Qué pinta tan bacana, parce.',
  'Buenos días, vecino, qué energía.',
  'Bien ahí, me cae bien su estilo.',
  'Todo bien por acá, siga así.',
  'Qué elegancia la de Francia, jefe.',
  'Un saludo grande, que le rinda hoy.',
] as const;

export const Z_TARGET_BAD_QUOTES = [
  '¿Y esa cara de lunes qué, pues?',
  'Aprenda a caminar por la acera, mano.',
  'Usted sí estorba bonito hoy.',
  '¿Salió de pelear con la almohada?',
  'Qué actitud tan aburrida, socio.',
  'Mejor siga derecho antes de hablar.',
] as const;

export const Z_TARGET_NPC_GOOD_REPLIES = [
  '¡Gracias, parce! Igual usted.',
  '¡Qué buena onda, vecino!',
  'Así da gusto saludar, todo bien.',
  '¡Muchas gracias, que le vaya excelente!',
  '¡Qué detalle, buena energía siempre!',
] as const;

export const Z_TARGET_NPC_ANGRY_REPLIES = [
  '¿Y a usted qué le pasa, pues?',
  'Más respeto, mano, no se pase.',
  '¡No sea grosero! ¿Qué se cree?',
  'Bájele dos rayitas si no quiere problema.',
] as const;

export const Z_TARGET_NPC_SAD_REPLIES = [
  'Uy… qué pesar que me hable así.',
  'Hoy ha sido un día duro, no hacía falta.',
  '¿En serio? Yo no le he hecho nada…',
  'Qué feo tratar así a la gente…',
] as const;

export const Z_TARGET_NPC_HOSTILE_REPLIES = [
  '¡Ah sí?! ¡Venga pa\' acá pues!',
  '¡Conmigo no se mete nadie, tome!',
  '¡Se buscó su golpiza, mano!',
  '¡Pa\' que aprenda a respetar!',
] as const;

export const Z_TARGET_NPC_BAD_REPLIES = Z_TARGET_NPC_ANGRY_REPLIES;

/**
 * Classifies any 1..4-turn Good/Bad sequence into a specific, logical emotional arc
 * (e.g. G-G-G, B-B-B, G-B-G, B-G-B, G-B-G-B, B-G-B-G, etc.).
 */
export function classifyConversationArc(
  history: readonly ZTargetDialogueChoice[]
): ConversationArc {
  const len = history.length;
  if (len <= 0) return 'open_good';

  const key = history.map((c) => (c === 'good' ? 'G' : 'B')).join('');
  if (len === 1) {
    return key === 'G' ? 'open_good' : 'open_bad';
  }
  if (len === 2) {
    if (key === 'GG') return 'build_good';
    if (key === 'BB') return 'escalate_bad';
    if (key === 'GB') return 'betray_to_bad';
    return 'redeem_to_good'; // BG
  }
  if (len === 3) {
    if (key === 'GGG') return 'streak_good';
    if (key === 'BBB') return 'streak_bad';
    if (key === 'GBG') return 'whiplash_good';
    if (key === 'BGB') return 'whiplash_bad';
    if (key === 'GGB') return 'late_betrayal';
    if (key === 'BBG') return 'late_apology';
    if (key === 'GBB') return 'spiral_bad';
    return 'reconcile_good'; // BGG
  }

  // Turn 4 (final closing exchange)
  if (key === 'GGGG') return 'finale_besties';
  if (key === 'BBBB') return 'finale_brawl';
  if (key === 'GBGB') return 'finale_chaos_bad';
  if (key === 'BGBG') return 'finale_chaos_good';

  const last = history[history.length - 1];
  const goodCount = history.reduce((n, c) => n + (c === 'good' ? 1 : 0), 0);
  if (last === 'good') {
    return goodCount >= 3 ? 'finale_forgiven' : 'finale_skeptical_close';
  }
  return goodCount >= 2 ? 'finale_disappointed_close' : 'finale_fed_up';
}

export const PLAYER_ARC_QUOTES: Record<ConversationArc, readonly string[]> = {
  open_good: Z_TARGET_GOOD_QUOTES,
  open_bad: Z_TARGET_BAD_QUOTES,
  build_good: [
    'De verdad, gente como usted alegra la cuadra.',
    'Ojalá todos saludaran con esa energía.',
    'Se le nota la buena vibra de lejos, parce.',
  ],
  escalate_bad: [
    '¿Y todavía me mira así? Qué personajes.',
    'No me mire feo que no le estoy haciendo nada.',
    'Cada vez me cae peor su actitud, mano.',
  ],
  betray_to_bad: [
    'Mentira, ya vi bien y qué pinta tan fea.',
    'Retiro lo dicho, mejor quédese callado.',
    'Nah, estaba molestando… sí tiene cara de amargado.',
  ],
  redeem_to_good: [
    'Epa, perdón, me levanté cruzado hoy.',
    'Tranquilo, socio, solo era broma. Todo bien.',
    'Mala mía, no era pa\' hablarle así.',
  ],
  streak_good: [
    'Definitivamente somos panas de barrio ya.',
    '¡Qué conversación tan bacana, jefe!',
    'Si todo el mundo fuera así, esto sería un paraíso.',
  ],
  streak_bad: [
    '¡Sí, con usted es! ¿Cuál es el problema pues?',
    'Me tiene mamado su cara, hágale si quiere.',
    'Usted sigue buscando pelea gratis, socio.',
  ],
  whiplash_good: [
    'Ya, ya, perdón otra vez… en serio me cae bien.',
    'Es que tengo humor pesado, parce. Buena onda.',
    'Tranquilo que era un chiste malo, siga tranquilo.',
  ],
  whiplash_bad: [
    '¡Jaja, cayó! Ni me importa lo que piense.',
    '¿En serio me creyó? Qué ingenuo, mano.',
    'Mejor ni hablo bien con usted, no vale la pena.',
  ],
  late_betrayal: [
    'Bueno, ya suficiente amabilidad… qué pereza usted.',
    'Le di dos elogios y ni así mejora esa cara.',
    'Me arrepiento de haberlo saludado, qué aburrido.',
  ],
  late_apology: [
    'Bueno ya, perdón de verdad. Me pasé dos veces.',
    'Tiene razón, fui grosero. Mis disculpas, vecino.',
    'Olvide todo lo anterior, empecemos de cero.',
  ],
  spiral_bad: [
    'De buenas a malas rapidito, ¿y qué?',
    'Definitivamente no me equivoqué con usted.',
    'Siga con esa actitud tan maluca pues.',
  ],
  reconcile_good: [
    'Gracias por no guardarme rencor, parce.',
    'Qué bacano que me entendió. Buena energía.',
    'Ahí sí estamos hablando claro. Todo bien.',
  ],
  finale_besties: [
    'Bueno jefe, me voy feliz. ¡Un abrazo pues!',
    '¡Cuídese mucho, socio! Nos vemos por el parque.',
  ],
  finale_brawl: [
    '¡Se le acabó el cuento! ¡Dígale a su mamá pues!',
    '¡Listo, ya me hartó del todo!',
  ],
  finale_chaos_bad: [
    'Ya me aburrí de jugar con usted. Bye.',
    'Jaja qué fácil se enoja, chao pues.',
  ],
  finale_chaos_good: [
    'Bueno ya en serio, perdón por el relajo. Suerte.',
    'Ya paro las bromas, que le vaya bien pues.',
  ],
  finale_forgiven: [
    'Listo vecino, gracias por la paciencia. Buena suerte.',
    'Bueno, nos entendimos al final. ¡Que le rinda!',
  ],
  finale_skeptical_close: [
    'Dejémoslo ahí en paz, pues. Buen día.',
    'Bueno… gracias por escucharme igual. Chao.',
  ],
  finale_disappointed_close: [
    'Ya qué… me voy que no vale la pena.',
    'Lástima, pensé que caía bien. Ahí queda.',
  ],
  finale_fed_up: [
    'Suerte con su vida, qué persona tan insufrible.',
    'Ya ni le contesto más, qué pérdida de tiempo.',
  ],
};

export const NPC_ARC_REPLIES: Record<ConversationArc, readonly string[]> = {
  open_good: Z_TARGET_NPC_GOOD_REPLIES,
  open_bad: Z_TARGET_NPC_ANGRY_REPLIES,
  build_good: [
    '¡Así es, parce! Da gusto toparse con gente buena.',
    '¡Qué energía tan bonita la suya hoy!',
    'Jaja, me va a hacer sonrojar, vecino.',
  ],
  escalate_bad: [
    '¡Bueno ya, bájese de esa nube! ¿Qué busca?',
    'Dos veces ya… siga así y se lleva su sorpresa.',
    '¡No me tiente la paciencia, mano!',
  ],
  betray_to_bad: [
    '¿Y eso qué? Primero tan amable y ahora me insulta…',
    'Uy, qué cambio tan raro. ¿Era pura hipocresía?',
    '¡Conmigo no juegue así, decídase!',
  ],
  redeem_to_good: [
    'Ah bueno… así cambia la cosa. Igual qué susto.',
    'Bueno, se la acepto esta vez, pero más suave.',
    'Mmm… bueno, todo bien, no pasó nada.',
  ],
  streak_good: [
    '¡Usted es un sol, parce! Ya somos parceros.',
    '¡Qué maravilla! Hacía rato no me reía así.',
    '¡Todo el cariño pa\' usted, mi llave!',
  ],
  streak_bad: [
    '¡YA ME COLMÓ LA PACIENCIA! ¡Tome pa\' que aprenda!',
    '¡Tres veces buscando pleito! ¡Ahora sí nos vamos a dar!',
    '¡Hasta aquí llegué con usted, mano!',
  ],
  whiplash_good: [
    'Decídase, parce, ¡me tiene mareado!',
    'Bueno… pero deje esa montadera rara.',
    'Usted sí está medio loco, jaja, pero todo bien.',
  ],
  whiplash_bad: [
    '¡Ah no! ¡Usted se burla de uno en la cara!',
    '¡Me pidió perdón solo pa\' volver a molestar! ¡Ahora verá!',
    '¡Qué falta de respeto tan grande, mano!',
  ],
  late_betrayal: [
    '¡Qué decepción! Yo creyendo que usted era chévere…',
    '¡Tanto elogio pa\' salir con esa grosería al final!',
    'Uy no… yo pensé que hablábamos en serio.',
  ],
  late_apology: [
    'Mmm… después de dos groserías no es tan fácil.',
    'Bueno… lo escucho, pero me deja pensándolo.',
    'Está bien, pero cuide mejor cómo le habla a la gente.',
  ],
  spiral_bad: [
    'Primero me engaña y ahora sigue grosero. ¡Qué joya!',
    '¡Ya estuvo bueno! No me dirija más la palabra.',
    '¡Sigamos así y va a acabar mal, mano!',
  ],
  reconcile_good: [
    'Bueno, todos tenemos malos ratos. Todo en paz.',
    'Qué buen gesto insistir en disculparse. ¡Bien ahí!',
    'Ya quedó olvidado, parce. Buena energía.',
  ],
  finale_besties: [
    '¡Qué parche tan bueno! Que Dios me lo bendiga, parce.',
    '¡Nos vemos pronto, amigo! Siempre buena energía.',
  ],
  finale_brawl: [
    '¡SE LO BUSCÓ COMPLETICO! ¡VENGA PA\' ACÁ!',
    '¡YA NO ME AGUANTO UNA MÁS! ¡TOME!',
  ],
  finale_chaos_bad: [
    '¡Usted no tiene arreglo! ¡Piérdase o se la cobro!',
    '¡Qué fastidio de persona! ¡No me hable nunca más!',
  ],
  finale_chaos_good: [
    'Uf… usted sí es una montaña rusa. Que le vaya bien pues.',
    'No entendí nada de esta charla, pero chao, suerte.',
  ],
  finale_forgiven: [
    'Bueno, al final se arregló. ¡Que tenga un gran día!',
    'Todo bien ya, vecino. ¡Cuídese por ahí!',
  ],
  finale_skeptical_close: [
    'Bueno… dejémoslo así. Cada quien por su lado.',
    'Ajá, está bien… mejor sigamos cada uno en lo suyo.',
  ],
  finale_disappointed_close: [
    'Qué lástima terminar así… cuídese.',
    'Bueno, si eso piensa, no hay nada más que hablar.',
  ],
  finale_fed_up: [
    '¡Ya estuvo! ¡No me siga hablando que me prende!',
    '¡Ábrase de acá pues antes de que me arrepienta!',
  ],
};

export function canContinueNpcConversation(
  ped: Pick<Pedestrian, 'state' | 'conversationHistory' | 'conversationClosed'> | null | undefined
): boolean {
  if (!ped || ped.state === 'ko') return false;
  if (ped.conversationClosed) return false;
  return (ped.conversationHistory?.length ?? 0) < MAX_CONVERSATION_TURNS;
}

export function resetNpcConversation(ped: Pedestrian): void {
  ped.conversationHistory = [];
  ped.conversationClosed = false;
  ped.conversationCooldownTimer = 0;
  ped.conversationIdleTimer = 0;
}

export const Z_TARGET_NPC_WALK_GOOD_REPLIES: Record<NpcPersonality, readonly string[]> = {
  sociable: [
    '¡Gracias, parce! Ahí nos vemos.',
    '¡Qué buena onda, que le vaya bien!',
  ],
  busy: [
    '¡Todo bien, parce, voy de afán!',
    '¡Gracias, vecino! Sigo volando.',
    '¡De una! Voy tarde, cuídese.',
  ],
  reserved: [
    'Gracias… que tenga buen día.',
    'Ah, qué amable… con permiso.',
  ],
  hothead: [
    'Ajá, gracias. Siga su camino.',
    'Todo bien, pues. Voy de paso.',
  ],
};

export const Z_TARGET_NPC_WALK_ANGRY_REPLIES: Record<NpcPersonality, readonly string[]> = {
  sociable: [
    'Uy no, mano, mejor ni sigo oyendo.',
    'Vaya con calma, que yo voy tranquilo.',
  ],
  busy: [
    'No tengo tiempo pa\' sus vainas.',
    'Siga derecho, mano, estoy ocupado.',
  ],
  reserved: [
    'Déjeme tranquilo, por favor…',
    'Mejor sigo caminando…',
  ],
  hothead: [
    'Agradezca que voy de afán, mano.',
    'Siga buscando lío y verá…',
  ],
};

export const Z_TARGET_NPC_WALK_SAD_REPLIES: Record<NpcPersonality, readonly string[]> = {
  sociable: ['Qué pesar, mano… siga bien.', 'Bueno… yo sigo en lo mío.'],
  busy: ['De verdad hoy no, parce…', 'Ay, qué necesidad… sigo mejor.'],
  reserved: ['Mmm… mejor me voy.', 'No hacía falta decir eso…'],
  hothead: ['Qué aburrido usted… chao.', 'Ni me molesto, siga pues.'],
};

function hashPedId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const PLAYER_DISPLAY_NAME = 'Juan Pablo';

export const NPC_TEMP_FIRST_NAMES = [
  'Andrés',
  'Camila',
  'Mateo',
  'Sofía',
  'Julián',
  'Laura',
  'Santiago',
  'Valentina',
  'Felipe',
  'Daniela',
  'Camilo',
  'Mariana',
  'Sebastián',
  'Carolina',
  'David',
  'Sara',
] as const;

/**
 * Returns a clean display name for speech bubbles (never appends mood labels).
 */
export function resolveNpcDisplayName(ped: Pick<Pedestrian, 'id' | 'role'>): string {
  if (ped.role === 'police') return 'Policía';
  if (ped.role === 'vendor') return 'Vendedor';
  return NPC_TEMP_FIRST_NAMES[hashPedId(ped.id) % NPC_TEMP_FIRST_NAMES.length];
}

/**
 * Returns a stable personality for each NPC based on explicit override, role bias, and ID hash.
 */
export function resolveNpcPersonality(
  ped: Pick<Pedestrian, 'id' | 'role' | 'personality'>
): NpcPersonality {
  if (ped.personality) return ped.personality;
  const roll = (hashPedId(ped.id) % 100) / 100;
  if (ped.role === 'vendor') {
    if (roll < 0.50) return 'sociable';
    if (roll < 0.72) return 'reserved';
    if (roll < 0.90) return 'busy';
    return 'hothead';
  }
  if (ped.role === 'police') {
    if (roll < 0.36) return 'hothead';
    if (roll < 0.68) return 'busy';
    if (roll < 0.88) return 'sociable';
    return 'reserved';
  }
  if (roll < 0.28) return 'sociable';
  if (roll < 0.56) return 'busy';
  if (roll < 0.78) return 'reserved';
  return 'hothead';
}

export interface NpcDialogueReaction {
  mood: NpcSocialMood;
  reply: string;
  replyDelaySec: number;
  pauseSec: number;
  dialogueKind: 'calm' | 'danger';
  style: NpcSocialStyle;
  personality: NpcPersonality;
  walkSpeedMult: number;
}

function clampRng(v: number): number {
  return Math.max(0, Math.min(0.9999, v));
}

function pickFrom<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(clampRng(rng()) * arr.length)];
}

export function resolveNpcSocialStyle(
  personality: NpcPersonality,
  choice: ZTargetDialogueChoice,
  mood: NpcSocialMood,
  styleRng: () => number
): { style: NpcSocialStyle; walkSpeedMult: number } {
  if (mood === 'hostile') {
    return { style: 'stop', walkSpeedMult: 0 };
  }
  const walkProbMap: Record<NpcPersonality, { good: number; bad: number }> = {
    sociable: { good: 0.24, bad: 0.26 },
    busy: { good: 0.74, bad: 0.68 },
    reserved: { good: 0.62, bad: 0.72 },
    hothead: { good: 0.56, bad: 0.32 },
  };
  const walkProb = choice === 'good' ? walkProbMap[personality].good : walkProbMap[personality].bad;
  const style: NpcSocialStyle = styleRng() < walkProb ? 'walk_glance' : 'stop';
  if (style === 'stop') {
    return { style: 'stop', walkSpeedMult: 0 };
  }
  if (personality === 'busy') {
    return { style, walkSpeedMult: choice === 'bad' ? 1.2 : 1.12 };
  }
  if (personality === 'reserved') {
    return { style, walkSpeedMult: choice === 'bad' ? 1.24 : 0.96 };
  }
  if (personality === 'hothead') {
    return { style, walkSpeedMult: 1.06 };
  }
  return { style, walkSpeedMult: choice === 'good' ? 0.84 : 0.94 };
}

export function resolveNpcDialogueReaction(
  choice: ZTargetDialogueChoice,
  rng: () => number = Math.random,
  personality?: NpcPersonality,
  styleRng?: () => number,
  history?: readonly ZTargetDialogueChoice[]
): NpcDialogueReaction {
  const resolvedPersonality: NpcPersonality = personality ?? 'sociable';
  const effectiveStyleRng = styleRng ?? (personality ? rng : () => 0.99);
  const effectiveHistory: readonly ZTargetDialogueChoice[] =
    history && history.length > 0 ? history : [choice];
  const arc = classifyConversationArc(effectiveHistory);

  // Follow-up turns (2..4) use context-aware replies & escalation matching the exact history!
  if (effectiveHistory.length >= 2) {
    let mood: NpcSocialMood = 'happy';
    let hostileProb = 0;
    let sadProb = 0;
    let walkScale = 0.7; // Walk-glance stays natural on follow-ups too

    switch (arc) {
      case 'build_good':
      case 'streak_good':
      case 'reconcile_good':
      case 'finale_besties':
      case 'finale_forgiven':
        mood = 'happy';
        walkScale = arc === 'streak_good' || arc === 'finale_besties' ? 0.45 : 0.8;
        break;
      case 'redeem_to_good':
      case 'whiplash_good':
      case 'finale_chaos_good':
        mood =
          resolvedPersonality === 'hothead' && arc === 'whiplash_good'
            ? 'angry'
            : rng() < 0.65
            ? 'happy'
            : 'sad';
        walkScale = 0.85;
        break;
      case 'late_apology':
      case 'finale_skeptical_close':
        mood =
          resolvedPersonality === 'hothead'
            ? 'angry'
            : resolvedPersonality === 'reserved'
            ? 'sad'
            : rng() < 0.5
            ? 'happy'
            : 'sad';
        walkScale = 0.9;
        break;
      case 'betray_to_bad':
      case 'late_betrayal':
      case 'finale_disappointed_close':
        sadProb = resolvedPersonality === 'reserved' ? 0.7 : 0.42;
        hostileProb = resolvedPersonality === 'hothead' ? 0.35 : 0.05;
        {
          const r = rng();
          mood = r < hostileProb ? 'hostile' : r < hostileProb + sadProb ? 'sad' : 'angry';
        }
        walkScale = 0.65;
        break;
      case 'escalate_bad':
      case 'spiral_bad':
        hostileProb =
          resolvedPersonality === 'hothead'
            ? 0.55
            : resolvedPersonality === 'reserved'
            ? 0.08
            : 0.25;
        sadProb = resolvedPersonality === 'reserved' ? 0.52 : 0.18;
        {
          const r = rng();
          mood = r < hostileProb ? 'hostile' : r < hostileProb + sadProb ? 'sad' : 'angry';
        }
        walkScale = 0.6;
        break;
      case 'whiplash_bad':
      case 'finale_chaos_bad':
        hostileProb =
          resolvedPersonality === 'hothead'
            ? 0.78
            : resolvedPersonality === 'reserved'
            ? 0.15
            : 0.48;
        {
          const r = rng();
          mood = r < hostileProb ? 'hostile' : 'angry';
        }
        walkScale = 0.5;
        break;
      case 'streak_bad':
      case 'finale_fed_up':
        hostileProb =
          resolvedPersonality === 'hothead'
            ? 0.92
            : resolvedPersonality === 'reserved'
            ? 0.28
            : 0.68;
        {
          const r = rng();
          mood = r < hostileProb ? 'hostile' : 'angry';
        }
        walkScale = 0.4;
        break;
      case 'finale_brawl':
        mood = resolvedPersonality === 'reserved' ? 'angry' : 'hostile';
        walkScale = 0.25;
        break;
      default:
        mood = choice === 'good' ? 'happy' : 'angry';
        break;
    }

    const rawStyle = resolveNpcSocialStyle(
      resolvedPersonality,
      choice,
      mood,
      () => Math.min(0.9999, effectiveStyleRng() / Math.max(0.25, walkScale))
    );
    const replyPool = NPC_ARC_REPLIES[arc];
    const dialogueKind: 'calm' | 'danger' =
      mood === 'angry' || mood === 'hostile' ? 'danger' : 'calm';
    return {
      mood,
      reply: pickFrom(replyPool, rng),
      replyDelaySec: mood === 'hostile' ? 0.75 : rawStyle.style === 'walk_glance' ? 0.68 : 0.92,
      pauseSec: mood === 'hostile' ? 1.4 : rawStyle.style === 'walk_glance' ? 4.8 : 5.2,
      dialogueKind,
      style: mood === 'hostile' ? 'stop' : rawStyle.style,
      personality: resolvedPersonality,
      walkSpeedMult: mood === 'hostile' ? 0 : rawStyle.walkSpeedMult,
    };
  }

  if (choice === 'good') {
    const { style, walkSpeedMult } = resolveNpcSocialStyle(
      resolvedPersonality,
      choice,
      'happy',
      effectiveStyleRng
    );
    const pool =
      style === 'walk_glance'
        ? Z_TARGET_NPC_WALK_GOOD_REPLIES[resolvedPersonality]
        : Z_TARGET_NPC_GOOD_REPLIES;
    return {
      mood: 'happy',
      reply: pickFrom(pool, rng),
      replyDelaySec: style === 'walk_glance' ? 0.75 : 1.05,
      pauseSec: style === 'walk_glance' ? 4.8 : 5.2,
      dialogueKind: 'calm',
      style,
      personality: resolvedPersonality,
      walkSpeedMult,
    };
  }

  // Personality-weighted reaction odds on Turn 1 'bad'
  const thresholds =
    resolvedPersonality === 'hothead'
      ? { angry: 0.36, sad: 0.46 }
      : resolvedPersonality === 'busy'
      ? { angry: 0.58, sad: 0.84 }
      : resolvedPersonality === 'reserved'
      ? { angry: 0.28, sad: 0.92 }
      : { angry: 0.40, sad: 0.72 };

  const roll = rng();
  if (roll < thresholds.angry) {
    const { style, walkSpeedMult } = resolveNpcSocialStyle(
      resolvedPersonality,
      choice,
      'angry',
      effectiveStyleRng
    );
    const pool =
      style === 'walk_glance'
        ? Z_TARGET_NPC_WALK_ANGRY_REPLIES[resolvedPersonality]
        : Z_TARGET_NPC_ANGRY_REPLIES;
    return {
      mood: 'angry',
      reply: pickFrom(pool, rng),
      replyDelaySec: style === 'walk_glance' ? 0.65 : 0.95,
      pauseSec: style === 'walk_glance' ? 5.0 : 5.4,
      dialogueKind: 'danger',
      style,
      personality: resolvedPersonality,
      walkSpeedMult,
    };
  }
  if (roll < thresholds.sad) {
    const { style, walkSpeedMult } = resolveNpcSocialStyle(
      resolvedPersonality,
      choice,
      'sad',
      effectiveStyleRng
    );
    const pool =
      style === 'walk_glance'
        ? Z_TARGET_NPC_WALK_SAD_REPLIES[resolvedPersonality]
        : Z_TARGET_NPC_SAD_REPLIES;
    return {
      mood: 'sad',
      reply: pickFrom(pool, rng),
      replyDelaySec: style === 'walk_glance' ? 0.9 : 1.35,
      pauseSec: style === 'walk_glance' ? 5.4 : 6.0,
      dialogueKind: 'calm',
      style,
      personality: resolvedPersonality,
      walkSpeedMult,
    };
  }
  return {
    mood: 'hostile',
    reply: pickFrom(Z_TARGET_NPC_HOSTILE_REPLIES, rng),
    replyDelaySec: 0.85,
    pauseSec: 1.45,
    dialogueKind: 'danger',
    style: 'stop',
    personality: resolvedPersonality,
    walkSpeedMult: 0,
  };
}

/**
 * Reacts to player Z-target dialogue according to the NPC's personality and conversation history:
 *  - 'stop': stops to face the player, pauses while listening, then replies.
 *  - 'walk_glance': keeps walking at a personality-matched pace while glancing sideways (de reojo)
 *    and replying on the move.
 *  - 'hostile': squares up briefly, shouts, then enters unarmed melee combat.
 */
export function applyNpcSocialReaction(
  ped: Pedestrian,
  choice: ZTargetDialogueChoice,
  rng: () => number = Math.random,
  styleRng: () => number = rng,
  history?: readonly ZTargetDialogueChoice[]
): NpcDialogueReaction | null {
  if (ped.state === 'ko') return null;

  const isArmedPoliceInCombat =
    ped.role === 'police' && ped.state === 'combat' && ped.equippedWeapon === 'pistol';
  const personality = resolveNpcPersonality(ped);
  ped.personality = personality;

  // Scared/fleeing/hiding NPCs give fear-based replies and NEVER stop running to talk.
  if (ped.role !== 'police' && isPedInFearState(ped)) {
    const fearReply = resolveFearDialogueReaction(ped, choice, rng);
    ped.socialMood = fearReply.mood;
    ped.socialStyle = 'walk_glance';
    ped.dialogueText = null;
    ped.dialogueTimer = 0;
    ped.dialogueCooldown = fearReply.replyDelaySec + 1.1;
    ped.pendingDialogueText = fearReply.reply;
    ped.pendingDialogueKind = fearReply.dialogueKind;
    ped.pendingDialogueTimer = fearReply.replyDelaySec;
    ped.pendingDialogueDuration = fearReply.durationSec;
    ped.pendingDialogueTypewriter = true;
    ped.socialPauseTimer = 0;
    ped.socialResumeTimer = 0;
    ped.socialResumeDuration = undefined;
    ped.socialResumeTargetHeading = undefined;
    ped.socialWalkGlanceTimer = Math.max(ped.socialWalkGlanceTimer ?? 0, 2.2);
    if (ped.fearState !== 'hiding') {
      ped.state = 'flee';
      ped.fearState = 'fleeing';
      ped.panicTimer = Math.max(ped.panicTimer ?? 0, 4.5);
    }
    return {
      mood: fearReply.mood,
      reply: fearReply.reply,
      replyDelaySec: fearReply.replyDelaySec,
      pauseSec: fearReply.durationSec,
      dialogueKind: fearReply.dialogueKind,
      style: 'walk_glance',
      personality,
      walkSpeedMult: 1.0,
    };
  }

  const reaction = resolveNpcDialogueReaction(choice, rng, personality, styleRng, history);

  // Listen beat: clear stale text and queue typewriter reply
  ped.socialMood = reaction.mood;
  ped.socialStyle = reaction.style;
  ped.dialogueText = null;
  ped.dialogueTimer = 0;
  ped.dialogueCooldown = reaction.replyDelaySec + 1.5;
  ped.pendingDialogueText = reaction.reply;
  ped.pendingDialogueKind = reaction.dialogueKind;
  ped.pendingDialogueTimer = reaction.replyDelaySec;
  ped.pendingDialogueDuration =
    reaction.mood === 'hostile' ? 4.8 : Math.max(3.6, reaction.pauseSec - reaction.replyDelaySec + 0.4);
  ped.pendingDialogueTypewriter = true;

  if (isArmedPoliceInCombat) {
    return reaction;
  }

  const wasStopped = (ped.socialPauseTimer ?? 0) > 0;
  const wasResuming = (ped.socialResumeTimer ?? 0) > 0;

  if (reaction.mood === 'hostile') {
    ped.state = 'combat';
    ped.equippedWeapon = 'unarmed';
    ped.playerStartedFight = false;
    ped.panicTimer = 0;
    ped.waitAtSignal = false;
    ped.isCrossing = false;
    ped.combatAggroTimer = 18;
    ped.combatReactionTimer = reaction.pauseSec;
    ped.fireCooldown = 0.65;
    ped.socialPauseTimer = reaction.pauseSec;
    ped.socialWalkGlanceTimer = 0;
    ped.socialResumeTimer = 0;
    ped.socialResumeDuration = undefined;
    ped.socialResumeTargetHeading = undefined;
    ped.socialWalkSpeedMult = undefined;
    ped.speed = 0;
    ped.combatMoveSpeed = 0;
  } else if (reaction.style === 'walk_glance') {
    ped.state = 'walk';
    ped.panicTimer = 0;
    ped.combatAggroTimer = 0;
    ped.combatReactionTimer = 0;
    ped.combatMoveSpeed = 0;
    ped.socialPauseTimer = 0;
    ped.socialWalkSpeedMult = reaction.walkSpeedMult;
    if (wasStopped || wasResuming) {
      // Smooth hold-gaze -> dynamic leg pivot -> ramp-to-walk exit instead of instant walk snap
      if (!wasResuming) {
        ped.socialResumeTimer = NPC_RESUME_TURN_MIN_SEC;
        ped.socialResumeDuration = undefined;
        ped.socialResumeTargetHeading = undefined;
        ped.speed = 0;
      }
      ped.socialWalkGlanceTimer = Math.max(reaction.pauseSec, NPC_RESUME_TURN_MIN_SEC + 2.5);
    } else {
      ped.socialResumeTimer = 0;
      ped.socialResumeDuration = undefined;
      ped.socialResumeTargetHeading = undefined;
      ped.socialBodyTurning = false;
      ped.socialTurnVel = 0;
      ped.socialWalkGlanceTimer = reaction.pauseSec;
      ped.speed = (ped.walkSpeed || 1.65) * reaction.walkSpeedMult;
    }
  } else {
    ped.state = 'walk';
    ped.panicTimer = 0;
    ped.waitAtSignal = false;
    ped.combatAggroTimer = 0;
    ped.combatReactionTimer = 0;
    ped.combatMoveSpeed = 0;
    ped.socialPauseTimer = reaction.pauseSec;
    ped.socialWalkGlanceTimer = 0;
    ped.socialResumeTimer = 0;
    ped.socialResumeDuration = undefined;
    ped.socialResumeTargetHeading = undefined;
    ped.socialWalkSpeedMult = undefined;
    ped.speed = 0;
  }

  return reaction;
}

export function resolveZTargetDialogueButtons(
  inputDevice: 'kbm' | 'gamepad',
  profile: GamepadProfile = 'xbox'
): ZTargetDialogueButtonPair {
  if (inputDevice === 'kbm') {
    return {
      good: { kind: 'key', label: 'G', ariaLabel: 'Tecla G' },
      bad: { kind: 'key', label: 'F', ariaLabel: 'Tecla F' },
    };
  }
  switch (profile) {
    case 'playstation':
      return {
        good: { kind: 'triangle', label: '△', ariaLabel: 'Triángulo' },
        bad: { kind: 'circle', label: '○', ariaLabel: 'Círculo' },
      };
    case 'switch':
      return {
        good: { kind: 'switch-x', label: 'X', ariaLabel: 'Botón X' },
        bad: { kind: 'switch-a', label: 'A', ariaLabel: 'Botón A' },
      };
    case 'xbox':
    case 'generic':
    default:
      return {
        good: { kind: 'xbox-y', label: 'Y', ariaLabel: 'Botón Y' },
        bad: { kind: 'xbox-b', label: 'B', ariaLabel: 'Botón B' },
      };
  }
}

export function createPlayerSpeechState(): PlayerSpeechState {
  return {
    active: false,
    text: '',
    choice: null,
    targetPedId: null,
    timer: 0,
    durationSec: PLAYER_SPEECH_DURATION_SEC,
    utteranceId: 0,
    turnNumber: 0,
    maxTurns: MAX_CONVERSATION_TURNS,
    arc: null,
    lastGoodText: null,
    lastBadText: null,
  };
}

export function resetPlayerSpeechState(state: PlayerSpeechState): void {
  state.active = false;
  state.text = '';
  state.choice = null;
  state.targetPedId = null;
  state.timer = 0;
  state.durationSec = PLAYER_SPEECH_DURATION_SEC;
  state.turnNumber = 0;
  state.maxTurns = MAX_CONVERSATION_TURNS;
  state.arc = null;
}

function pickAvoidingRepeat(
  pool: readonly string[],
  lastText: string | null,
  rng: () => number
): string {
  if (pool.length === 0) return '';
  if (pool.length === 1) return pool[0];
  let idx = Math.floor(rng() * pool.length) % pool.length;
  if (idx < 0) idx = 0;
  if (pool[idx] === lastText) {
    idx = (idx + 1) % pool.length;
  }
  return pool[idx];
}

export function triggerZTargetDialogueChoice(
  state: PlayerSpeechState,
  choice: ZTargetDialogueChoice,
  targetPedId: string | null,
  rng: () => number = Math.random,
  durationSec = PLAYER_SPEECH_DURATION_SEC
): { playerText: string; npcReply: string } {
  const pool = choice === 'good' ? Z_TARGET_GOOD_QUOTES : Z_TARGET_BAD_QUOTES;
  const replyPool = choice === 'good' ? Z_TARGET_NPC_GOOD_REPLIES : Z_TARGET_NPC_BAD_REPLIES;
  const lastText = choice === 'good' ? state.lastGoodText : state.lastBadText;

  const playerText = pickAvoidingRepeat(pool, lastText, rng);
  const npcReply = pickAvoidingRepeat(replyPool, null, rng);

  state.active = true;
  state.text = playerText;
  state.choice = choice;
  state.targetPedId = targetPedId;
  state.durationSec = Math.max(0.5, durationSec);
  state.timer = state.durationSec;
  state.utteranceId = (state.utteranceId ?? 0) + 1;
  state.turnNumber = 1;
  state.maxTurns = MAX_CONVERSATION_TURNS;
  state.arc = choice === 'good' ? 'open_good' : 'open_bad';

  if (choice === 'good') {
    state.lastGoodText = playerText;
  } else {
    state.lastBadText = playerText;
  }

  return { playerText, npcReply };
}

export interface ContextualDialogueResult {
  playerText: string;
  reaction: NpcDialogueReaction;
  arc: ConversationArc;
  history: ZTargetDialogueChoice[];
  turnNumber: number;
  closed: boolean;
}

/**
 * Advances a 4-turn (initial + 3 follow-ups) Good/Bad conversation with an NPC,
 * remembering everything previously said and choosing coherent player lines & NPC replies.
 */
export function triggerContextualZTargetDialogue(
  state: PlayerSpeechState,
  choice: ZTargetDialogueChoice,
  targetPed: Pedestrian,
  rng: () => number = Math.random,
  styleRng: () => number = rng,
  durationSec = PLAYER_SPEECH_DURATION_SEC
): ContextualDialogueResult | null {
  if (!canContinueNpcConversation(targetPed)) return null;

  const nextHistory: ZTargetDialogueChoice[] = [
    ...(targetPed.conversationHistory ?? []),
    choice,
  ];
  const arc = classifyConversationArc(nextHistory);
  const playerPool = PLAYER_ARC_QUOTES[arc];
  const lastText = choice === 'good' ? state.lastGoodText : state.lastBadText;
  const playerText =
    targetPed.role !== 'police' && isPedInFearState(targetPed)
      ? pickFearPlayerPrompt(choice, lastText, rng)
      : pickAvoidingRepeat(playerPool, lastText, rng);

  targetPed.conversationHistory = nextHistory;
  targetPed.conversationIdleTimer = CONVERSATION_IDLE_RESET_SEC;

  state.active = true;
  state.text = playerText;
  state.choice = choice;
  state.targetPedId = targetPed.id;
  state.durationSec = Math.max(0.5, durationSec);
  state.timer = state.durationSec;
  state.utteranceId = (state.utteranceId ?? 0) + 1;
  state.turnNumber = nextHistory.length;
  state.maxTurns = MAX_CONVERSATION_TURNS;
  state.arc = arc;

  if (choice === 'good') {
    state.lastGoodText = playerText;
  } else {
    state.lastBadText = playerText;
  }

  const reaction = applyNpcSocialReaction(targetPed, choice, rng, styleRng, nextHistory);
  if (!reaction) return null;

  const closed = nextHistory.length >= MAX_CONVERSATION_TURNS || reaction.mood === 'hostile';
  if (closed) {
    targetPed.conversationClosed = true;
    targetPed.conversationCooldownTimer = CONVERSATION_CLOSE_COOLDOWN_SEC;
    targetPed.conversationIdleTimer = 0;
  } else {
    targetPed.conversationClosed = false;
  }

  return {
    playerText,
    reaction,
    arc,
    history: [...nextHistory],
    turnNumber: nextHistory.length,
    closed,
  };
}

export function stepPlayerSpeechState(state: PlayerSpeechState, dt: number): boolean {
  if (!state.active) return false;
  state.timer -= Math.max(0, dt);
  if (state.timer <= 0) {
    resetPlayerSpeechState(state);
    return false;
  }
  return true;
}

export interface PlayerBubbleScreenPosParams {
  playerScreenX: number;
  playerScreenY: number;
  targetScreenY: number | null;
  vpW: number;
  vpH: number;
  timer: number;
  durationSec: number;
  bubbleHalfW?: number;
  bubbleEstH?: number;
  minBelowTargetPx?: number;
  playerDropPx?: number;
  playerOffsetX?: number;
}

export interface PlayerBubbleScreenPosResult {
  x: number;
  y: number;
  tailOffsetX: number;
  opacity: number;
}

/**
 * Anchors the player's speech bubble to the player horizontally (nudged slightly right for
 * clearer readability alongside the character) and vertically near the player's torso/body,
 * while keeping the pointer tail aimed at the player and staying below the Z-target NPC.
 */
export function resolvePlayerBubbleScreenPos(
  params: PlayerBubbleScreenPosParams
): PlayerBubbleScreenPosResult {
  const marginX = 16;
  const marginTop = 16;
  const marginBottom = 22;
  const halfW = params.bubbleHalfW ?? 150;
  const estH = params.bubbleEstH ?? 74;
  const minBelowTarget = params.minBelowTargetPx ?? 48;
  const playerDrop = params.playerDropPx ?? 16;
  const playerOffsetX = params.playerOffsetX ?? 76;

  const minX = Math.min(params.vpW * 0.5, halfW + marginX);
  const maxX = Math.max(params.vpW * 0.5, params.vpW - halfW - marginX);
  const x = clamp(params.playerScreenX + playerOffsetX, minX, maxX);

  let desiredTopY = params.playerScreenY + playerDrop;
  if (params.targetScreenY !== null && Number.isFinite(params.targetScreenY)) {
    desiredTopY = Math.max(desiredTopY, params.targetScreenY + minBelowTarget);
  }
  const maxTopY = Math.max(marginTop, params.vpH - estH - marginBottom);
  const y = clamp(desiredTopY, marginTop, maxTopY);

  const tailOffsetX = clamp(params.playerScreenX - x, -(halfW - 22), halfW - 22);

  const elapsed = Math.max(0, params.durationSec - params.timer);
  const fadeIn = Math.min(1, elapsed / 0.14);
  const fadeOut = Math.min(1, Math.max(0, params.timer) / 0.42);
  const opacity = clamp(Math.min(fadeIn, fadeOut), 0, 1);

  return { x, y, tailOffsetX, opacity };
}
