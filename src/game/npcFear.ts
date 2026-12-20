import { latToZ, lngToX } from './geo';
import type { BuildingFootprint, Pedestrian } from './types';

export type NpcFearPhase = NonNullable<Pedestrian['fearState']>;
export type NpcFearReason = NonNullable<Pedestrian['fearReason']>;

export const GUNSHOT_FEAR_RADIUS_M = 34;
export const GUNSHOT_FEAR_CLOSE_RADIUS_M = 16;
export const EXPLOSION_FEAR_RADIUS_M = 46;
export const COVER_SEARCH_RADIUS_M = 32;
export const COVER_WALL_CLEARANCE_M = 1.35;
export const HIDE_ARRIVE_DIST_M = 2.6;
export const HIDE_SAFE_DISTANCE_M = 13.5;
export const HIDE_THREAT_REPANIC_DIST_M = 9.0;
export const FEAR_CALM_SAFE_DIST_M = 12.0;
export const FEAR_SPRINT_SPEED_MPS = 5.45;
export const RECKLESS_NPC_VEH_MIN_SPEED_MPS = 8.0;

export const NPC_GUNSHOT_FEAR_QUOTES = [
  '¡ESTÁN DISPARANDO! ¡CORRAN!',
  '¡UN TIROTEO! ¡A ESCONDERSE!',
  '¡AUXILIO, HAY BALACERA!',
  '¡CUIDADO, ESE MAN ESTÁ DISPARANDO!',
] as const;

export const PLAYER_GUNSHOT_FEAR_QUOTES = [
  '¡AYYY, DISPAROS! ¡NO DISPARE!',
  '¡CORRAN, ESTÁ ARMADO!',
  '¡POLICÍA, ESTÁN TIRANDO BALA!',
  '¡NO ME HAGA DAÑO, POR FAVOR!',
] as const;

export const NPC_RECKLESS_DRIVER_QUOTES = [
  '¡ESE LOCO DEL CARRO NOS VA A MATAR!',
  '¡APÁRTENSE! ¡ESE CONDUCTOR ESTÁ LOCO!',
  '¡FRENA, ANIMAL! ¡CORRAN!',
  '¡CUIDADO, SE SUBIÓ A TODA!',
] as const;

export const PLAYER_RECKLESS_DRIVER_QUOTES = [
  '¡EY, CUIDADO QUE VIENE CON TODO!',
  '¡APÁRTENSE! ¡ESE MAN NO VA A FRENAR!',
  '¡LOCO, BAJE LA VELOCIDAD!',
  '¡AYYY! ¡ME VA A TIRAR EL CARRO ENCIMA!',
] as const;

export const EXPLOSION_FEAR_QUOTES = [
  '¡DIOS MÍO, UNA EXPLOSIÓN! ¡CORRAN!',
  '¡EXPLOTÓ UN CARRO! ¡ESCONDÁMONOS!',
  '¡AUXILIO, TODO VA A VOLAR!',
] as const;

export const PLAYER_FEAR_GOOD_QUOTES = [
  '¡Tranquilo! ¿Qué pasó? ¿Está bien?',
  '¡Cálmese, parce! ¿Quién le asustó?',
  'Respire hondo, ¿todo bien?',
  '¡Tranquilo, yo no le voy a hacer nada!',
] as const;

export const PLAYER_FEAR_BAD_QUOTES = [
  '¡Siga corriendo, cobarde!',
  '¿Tanto susto por nada? ¡Corra pues!',
  '¡Jaja, qué nervios tan flojos!',
  '¡Quítese del medio si le da miedo!',
] as const;

const FEAR_REPLY_GOOD_BY_REASON: Record<NpcFearReason, readonly string[]> = {
  npc_gunshot: [
    '¡Escóndase usted también, están disparando!',
    '¡No puedo parar, hay un tiroteo ahí atrás!',
    '¡Gracias, parce, pero busque refugio ya!',
    '¡Me dio pánico esa balacera! ¡Corra!',
  ],
  gunshot: [
    '¡Por favor, guarde el arma, no me dispare!',
    '¡Déjeme ir, solo escuché los tiros y corrí!',
    '¡No quiero problemas, estoy huyendo de la bala!',
    '¡Tranquilo, no me apunte, solo busco dónde esconderme!',
  ],
  npc_reckless_driver: [
    '¡Ese conductor loco casi me aplasta! ¡Sigo corriendo!',
    '¡Casi nos atropella ese carro! ¡Cuidado!',
    '¡Qué susto tan bravo, no podía quedarme ahí!',
    '¡Gracias, pero tengo que salir de la calle ya!',
  ],
  reckless_driver: [
    '¡Casi me mata con ese carro! ¡Déjeme respirar!',
    '¡No vuelvo a cruzar por ahí, vaya susto!',
    '¡Está bien, pero maneje con más cuidado!',
    '¡No me pare ahora, todavía estoy temblando!',
  ],
  aimed_weapon: [
    '¡Por favor, no me haga daño! ¡Ya me voy!',
    '¡Tranquilo, no vi nada, déjeme correr!',
    '¡No dispare, por favor, no dispare!',
  ],
  witness_kill: [
    '¡Acabo de ver una muerte! ¡No puedo hablar ahora!',
    '¡Déjeme ir, tengo que alejarme de aquí ya!',
    '¡Por Dios, qué horror! ¡Váyase!',
  ],
  explosion: [
    '¡Eso explotó durísimo! ¡Sigo buscando refugio!',
    '¡Puede haber otra explosión! ¡Corra, parce!',
    '¡Ayuda, todavía me pitan los oídos!',
  ],
  violence: [
    '¡Por favor, no quiero líos, déjeme en paz!',
    '¡Estoy muerto del susto, no me siga!',
  ],
};

const FEAR_REPLY_BAD_BY_REASON: Record<NpcFearReason, readonly string[]> = {
  npc_gunshot: [
    '¡¿Usted está loco?! ¡Están tirando bala y se burla!',
    '¡Déjeme en paz, tengo que esconderme!',
    '¡No me moleste ahora, están disparando!',
  ],
  gunshot: [
    '¡No me joda más! ¡Aléjese de mí!',
    '¡Auxilio! ¡Me está amenazando!',
    '¡Déjeme correr, déjeme en paz!',
  ],
  npc_reckless_driver: [
    '¡Casi me mata ese carro loco y usted riéndose!',
    '¡Qué falta de empatía! ¡Déjeme salir de aquí!',
    '¡No estoy pa\' bromas, casi me atropellan!',
  ],
  reckless_driver: [
    '¡Encima de casi atropellarme me insulta! ¡Loco!',
    '¡Váyase al diablo! ¡Casi me parte en dos!',
    '¡Déjeme en paz, demente al volante!',
  ],
  aimed_weapon: [
    '¡SOCORRO! ¡POLICÍA! ¡NO ME SIGA!',
    '¡Déjeme vivir, por favor, apártese!',
  ],
  witness_kill: [
    '¡Asesino! ¡No se me acerque!',
    '¡AUXILIO! ¡ALÉJESE DE MÍ!',
  ],
  explosion: [
    '¡Estalló todo y usted se ríe?! ¡Está demente!',
    '¡Cállese y corra antes de que vuele otra cosa!',
  ],
  violence: [
    '¡Aléjese de mí! ¡Auxilio!',
    '¡Déjeme tranquilo, ya tuve suficiente!',
  ],
};

const FEAR_HIDING_GOOD_ADDONS = [
  '¡Shhh! Quédese agachado, todavía no es seguro.',
  'No me delate, me escondí aquí atrás.',
] as const;

const FEAR_HIDING_BAD_ADDONS = [
  '¡Cállese que nos van a ver aquí escondidos!',
  '¡Váyase de mi escondite, no me meta en líos!',
] as const;

function pickQuote(quotes: readonly string[], seed = 0, rng: () => number = Math.random): string {
  const idx = Math.abs(seed + Math.floor(rng() * quotes.length)) % quotes.length;
  return quotes[idx];
}

export function isPedInFearState(
  ped: Pick<Pedestrian, 'state' | 'panicTimer' | 'fearState'> | null | undefined
): boolean {
  if (!ped || ped.state === 'ko') return false;
  if (ped.fearState === 'alerted' || ped.fearState === 'fleeing' || ped.fearState === 'hiding') {
    return true;
  }
  return ped.state === 'flee' || (ped.panicTimer ?? 0) > 0;
}

export function clearNpcFearState(ped: Pedestrian): void {
  ped.fearState = 'none';
  ped.fearReason = undefined;
  ped.fearSourceIsNpc = undefined;
  ped.fearCoverX = undefined;
  ped.fearCoverZ = undefined;
  ped.fearHideTimer = 0;
  ped.panicTimer = 0;
}

export interface CoverSpotResult {
  x: number;
  z: number;
  buildingId: string;
}

/**
 * Finds a nearby building facade spot on the opposite side from (threatX, threatZ)
 * so scared NPCs run toward believable shelter and hide behind cover.
 */
export function pickCoverSpotAwayFromThreat(
  pedX: number,
  pedZ: number,
  threatX: number,
  threatZ: number,
  buildings?: ReadonlyArray<BuildingFootprint>,
  searchRadiusM = COVER_SEARCH_RADIUS_M
): CoverSpotResult | null {
  if (!buildings || buildings.length === 0) return null;

  let awayX = pedX - threatX;
  let awayZ = pedZ - threatZ;
  const awayLen = Math.hypot(awayX, awayZ) || 1;
  awayX /= awayLen;
  awayZ /= awayLen;

  let bestScore = Infinity;
  let bestSpot: CoverSpotResult | null = null;
  const maxSq = searchRadiusM * searchRadiusM;

  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const bdx = b.x - pedX;
    const bdz = b.z - pedZ;
    const bDistSq = bdx * bdx + bdz * bdz;
    if (bDistSq > maxSq) continue;

    // Require the building to sit generally ahead/sideways relative to the flee vector
    const bToThreatX = b.x - threatX;
    const bToThreatZ = b.z - threatZ;
    const btLen = Math.hypot(bToThreatX, bToThreatZ) || 1;
    const dirX = bToThreatX / btLen;
    const dirZ = bToThreatZ / btLen;

    // Project building half-extent along dirX/dirZ (rotated rectangle approximation)
    const cosR = Math.cos(-(b.rotationY || 0));
    const sinR = Math.sin(-(b.rotationY || 0));
    const localDx = dirX * cosR - dirZ * sinR;
    const localDz = dirX * sinR + dirZ * cosR;
    const halfExt =
      Math.abs(localDx) * (b.width * 0.5) + Math.abs(localDz) * (b.depth * 0.5);
    const coverDist = halfExt + COVER_WALL_CLEARANCE_M;

    const spotX = b.x + dirX * coverDist;
    const spotZ = b.z + dirZ * coverDist;

    // Reject spots that are closer to the threat than the NPC already is
    const spotThreatDist = Math.hypot(spotX - threatX, spotZ - threatZ);
    const pedThreatDist = Math.hypot(pedX - threatX, pedZ - threatZ);
    if (spotThreatDist < pedThreatDist + 1.5) continue;

    // Prefer nearby buildings aligned with the flee direction and far from threat
    const runDist = Math.hypot(spotX - pedX, spotZ - pedZ);
    if (runDist < 2.0 || runDist > searchRadiusM + 8) continue;

    const runDirX = (spotX - pedX) / runDist;
    const runDirZ = (spotZ - pedZ) / runDist;
    const alignDot = runDirX * awayX + runDirZ * awayZ;
    if (alignDot < -0.15) continue;

    const score = runDist - alignDot * 8.0 - Math.min(12, spotThreatDist * 0.25);
    if (score < bestScore) {
      bestScore = score;
      bestSpot = { x: spotX, z: spotZ, buildingId: b.id };
    }
  }

  return bestSpot;
}

export interface TriggerFearOptions {
  reason: NpcFearReason;
  originX: number;
  originZ: number;
  sourceIsNpc: boolean;
  durationSec?: number;
  buildings?: ReadonlyArray<BuildingFootprint>;
  quoteOverride?: string;
  seed?: number;
  rng?: () => number;
  /** Optional callback to set speech bubble without circular import with pedDialogue.ts */
  onDialogue?: (ped: Pedestrian, text: string, durationSec: number, cooldownSec: number) => void;
}

function getDefaultFearQuotes(reason: NpcFearReason): readonly string[] {
  switch (reason) {
    case 'npc_gunshot':
      return NPC_GUNSHOT_FEAR_QUOTES;
    case 'gunshot':
      return PLAYER_GUNSHOT_FEAR_QUOTES;
    case 'npc_reckless_driver':
      return NPC_RECKLESS_DRIVER_QUOTES;
    case 'reckless_driver':
      return PLAYER_RECKLESS_DRIVER_QUOTES;
    case 'explosion':
      return EXPLOSION_FEAR_QUOTES;
    case 'aimed_weapon':
      return PLAYER_GUNSHOT_FEAR_QUOTES;
    case 'witness_kill':
      return NPC_GUNSHOT_FEAR_QUOTES;
    case 'violence':
    default:
      return NPC_GUNSHOT_FEAR_QUOTES;
  }
}

export function triggerNpcFearOnPed(ped: Pedestrian, opts: TriggerFearOptions): boolean {
  if (ped.role === 'police' || ped.state === 'ko' || (ped.hp ?? 100) <= 0) {
    return false;
  }

  const rng = opts.rng ?? Math.random;
  const durationSec = Math.max(4.5, opts.durationSec ?? 9.5);
  const px = lngToX(ped.lng);
  const pz = latToZ(ped.lat);

  ped.state = 'flee';
  ped.fearState = 'fleeing';
  ped.fearReason = opts.reason;
  ped.fearSourceIsNpc = opts.sourceIsNpc;
  ped.fearHideTimer = 0;
  ped.panicTimer = Math.max(ped.panicTimer ?? 0, durationSec);
  ped.panicOriginX = opts.originX;
  ped.panicOriginZ = opts.originZ;
  ped.isCrossing = false;
  ped.waitAtSignal = false;
  ped.socialPauseTimer = 0;
  ped.socialResumeTimer = 0;
  ped.socialResumeDuration = undefined;
  ped.socialResumeTargetHeading = undefined;
  ped.socialBodyTurning = false;
  ped.socialTurnVel = 0;
  ped.combatAggroTimer = 0;
  ped.combatReactionTimer = 0;

  if (opts.buildings && opts.buildings.length > 0) {
    const cover = pickCoverSpotAwayFromThreat(px, pz, opts.originX, opts.originZ, opts.buildings);
    if (cover) {
      ped.fearCoverX = cover.x;
      ped.fearCoverZ = cover.z;
    } else {
      ped.fearCoverX = undefined;
      ped.fearCoverZ = undefined;
    }
  }

  const quote =
    opts.quoteOverride ?? pickQuote(getDefaultFearQuotes(opts.reason), opts.seed ?? 0, rng);
  if (opts.onDialogue) {
    opts.onDialogue(ped, quote, 5.5, 2.2);
  } else {
    const alreadyDanger =
      ped.dialogueText && (ped.dialogueTimer ?? 0) > 0 && ped.dialogueKind === 'danger';
    if (!alreadyDanger && (ped.dialogueCooldown ?? 0) <= 0) {
      ped.dialogueText = quote;
      ped.dialogueKind = 'danger';
      ped.dialogueTimer = 5.5;
      ped.dialogueCooldown = Math.max(ped.dialogueCooldown ?? 0, 2.2);
    }
  }

  return true;
}

export interface AreaFearOptions {
  isNpcShooter: boolean;
  shooterPedId?: string | null;
  radiusM?: number;
  closeRadiusM?: number;
  durationSec?: number;
  buildings?: ReadonlyArray<BuildingFootprint>;
  isLineBlockedFn?: (ax: number, az: number, bx: number, bz: number) => boolean;
  rng?: () => number;
  onDialogue?: (ped: Pedestrian, text: string, durationSec: number, cooldownSec: number) => void;
}

/**
 * Triggers alarm/fear/cover-seeking on nearby civilians whenever ANY weapon is fired
 * (whether by the player OR by another NPC / police officer).
 */
export function triggerGunshotFear(
  originX: number,
  originZ: number,
  peds: Pedestrian[],
  opts: AreaFearOptions
): number {
  const radiusM = opts.radiusM ?? GUNSHOT_FEAR_RADIUS_M;
  const closeRadiusM = opts.closeRadiusM ?? GUNSHOT_FEAR_CLOSE_RADIUS_M;
  const maxSq = radiusM * radiusM;
  const closeSq = closeRadiusM * closeRadiusM;
  const reason: NpcFearReason = opts.isNpcShooter ? 'npc_gunshot' : 'gunshot';
  let alarmed = 0;

  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    if (opts.shooterPedId && ped.id === opts.shooterPedId) continue;
    if (ped.role === 'police' || ped.state === 'ko' || (ped.hp ?? 100) <= 0) continue;

    const px = lngToX(ped.lng);
    const pz = latToZ(ped.lat);
    const dx = px - originX;
    const dz = pz - originZ;
    const dSq = dx * dx + dz * dz;
    if (dSq > maxSq) continue;

    if (
      dSq > closeSq &&
      opts.isLineBlockedFn &&
      opts.isLineBlockedFn(originX, originZ, px, pz)
    ) {
      // Blocked gunfire beyond close range only alarms within ~23m
      if (dSq > 23 * 23) continue;
    }

    if (
      triggerNpcFearOnPed(ped, {
        reason,
        originX,
        originZ,
        sourceIsNpc: opts.isNpcShooter,
        durationSec: opts.durationSec ?? 10.5,
        buildings: opts.buildings,
        seed: i,
        rng: opts.rng,
        onDialogue: opts.onDialogue,
      })
    ) {
      alarmed++;
    }
  }

  return alarmed;
}

export function triggerExplosionFear(
  originX: number,
  originZ: number,
  peds: Pedestrian[],
  opts: Omit<AreaFearOptions, 'isNpcShooter' | 'shooterPedId'> = {}
): number {
  const radiusM = opts.radiusM ?? EXPLOSION_FEAR_RADIUS_M;
  const maxSq = radiusM * radiusM;
  let alarmed = 0;

  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    if (ped.role === 'police' || ped.state === 'ko' || (ped.hp ?? 100) <= 0) continue;

    const px = lngToX(ped.lng);
    const pz = latToZ(ped.lat);
    const dx = px - originX;
    const dz = pz - originZ;
    if (dx * dx + dz * dz > maxSq) continue;

    if (
      triggerNpcFearOnPed(ped, {
        reason: 'explosion',
        originX,
        originZ,
        sourceIsNpc: false,
        durationSec: opts.durationSec ?? 12.5,
        buildings: opts.buildings,
        seed: i,
        rng: opts.rng,
        onDialogue: opts.onDialogue,
      })
    ) {
      alarmed++;
    }
  }

  return alarmed;
}

/**
 * Transitions a fearful NPC cleanly between 'fleeing', 'hiding' (crouched at cover),
 * and 'none' (calm) based on threat distance, cover arrival, and panic timer.
 */
export function stepNpcFearTransition(
  ped: Pedestrian,
  pedX: number,
  pedZ: number,
  threatX: number,
  threatZ: number,
  dt: number,
  threatBlockedByBuilding = false
): NpcFearPhase {
  if (ped.role === 'police' || ped.state === 'ko' || (ped.hp ?? 100) <= 0) {
    clearNpcFearState(ped);
    return 'none';
  }

  const distToThreat = Math.hypot(pedX - threatX, pedZ - threatZ);
  const panicLeft = ped.panicTimer ?? 0;
  const phase: NpcFearPhase =
    ped.fearState && ped.fearState !== 'none'
      ? ped.fearState
      : ped.state === 'flee' || panicLeft > 0
      ? 'fleeing'
      : 'none';

  if (phase === 'none') return 'none';

  if (panicLeft <= 0 && (distToThreat >= FEAR_CALM_SAFE_DIST_M || threatBlockedByBuilding)) {
    clearNpcFearState(ped);
    return 'none';
  }

  const hasCover = ped.fearCoverX !== undefined && ped.fearCoverZ !== undefined;
  const distToCover = hasCover
    ? Math.hypot(pedX - (ped.fearCoverX ?? 0), pedZ - (ped.fearCoverZ ?? 0))
    : Infinity;

  if (phase === 'hiding') {
    ped.fearHideTimer = (ped.fearHideTimer ?? 0) + dt;
    // Re-panic and bolt again if threat closes in directly on their hiding spot
    if (distToThreat < HIDE_THREAT_REPANIC_DIST_M && !threatBlockedByBuilding) {
      ped.fearState = 'fleeing';
      ped.fearHideTimer = 0;
      ped.fearCoverX = undefined;
      ped.fearCoverZ = undefined;
      ped.panicTimer = Math.max(ped.panicTimer ?? 0, 5.5);
      return 'fleeing';
    }
    return 'hiding';
  }

  // Transition from fleeing -> hiding once tucked near cover and out of immediate danger
  if (
    hasCover &&
    distToCover <= HIDE_ARRIVE_DIST_M &&
    (threatBlockedByBuilding || distToThreat >= HIDE_SAFE_DISTANCE_M)
  ) {
    ped.fearState = 'hiding';
    ped.fearHideTimer = 0;
    return 'hiding';
  }

  ped.fearState = 'fleeing';
  return 'fleeing';
}

export interface FearDialogueReplyResult {
  reply: string;
  replyDelaySec: number;
  durationSec: number;
  mood: 'sad' | 'angry';
  dialogueKind: 'danger';
}

/**
 * Generates an alarmed/scared Spanish response for La buena / La mala without ever
 * stopping the NPC from running or hiding.
 */
export function resolveFearDialogueReaction(
  ped: Pick<Pedestrian, 'fearReason' | 'fearState'>,
  choice: 'good' | 'bad',
  rng: () => number = Math.random
): FearDialogueReplyResult {
  const reason: NpcFearReason = ped.fearReason ?? 'gunshot';
  const basePool =
    choice === 'good' ? FEAR_REPLY_GOOD_BY_REASON[reason] : FEAR_REPLY_BAD_BY_REASON[reason];
  const isHiding = ped.fearState === 'hiding';
  const pool = isHiding
    ? [
        ...basePool,
        ...(choice === 'good' ? FEAR_HIDING_GOOD_ADDONS : FEAR_HIDING_BAD_ADDONS),
      ]
    : basePool;

  return {
    reply: pickQuote(pool, 0, rng),
    replyDelaySec: isHiding ? 0.32 : 0.42,
    durationSec: 4.4,
    mood: choice === 'good' ? 'sad' : 'angry',
    dialogueKind: 'danger',
  };
}

export function pickFearPlayerPrompt(
  choice: 'good' | 'bad',
  lastText: string | null,
  rng: () => number = Math.random
): string {
  const pool = choice === 'good' ? PLAYER_FEAR_GOOD_QUOTES : PLAYER_FEAR_BAD_QUOTES;
  if (pool.length <= 1) return pool[0];
  let idx = Math.floor(rng() * pool.length) % pool.length;
  if (idx < 0) idx = 0;
  if (pool[idx] === lastText) {
    idx = (idx + 1) % pool.length;
  }
  return pool[idx];
}

export const MELEE_KO_RECOVERY_MIN_SEC = 60;
export const MELEE_KO_RECOVERY_MAX_SEC = 120;
export const MELEE_KO_RECOVERY_SEC = 90;
export const MELEE_KO_RECOVERY_HP = 42;
export const FIGHT_SPECTATE_RADIUS_M = 9.5;
export const FIGHT_SPECTATE_MAX_SPECTATORS = 6;
export const FIGHT_SPECTATE_RING_MIN_M = 3.2;
export const FIGHT_SPECTATE_RING_MAX_M = 4.6;
export const FIGHT_SPECTATE_ACTIVE_DURATION_SEC = 12.0;
export const FIGHT_SPECTATE_POST_KO_SEC = 4.5;
export const FIGHT_SPECTATE_DURATION_SEC = FIGHT_SPECTATE_POST_KO_SEC;
export const FIGHT_SPECTATE_DISPERSE_SEC = 5.0;

/**
 * Picks a realistic knockout recovery duration between 1 and 2 minutes (60–120s).
 */
export function pickMeleeKoRecoverySec(rng: () => number = Math.random): number {
  const r = Math.max(0, Math.min(0.999999, rng()));
  return (
    MELEE_KO_RECOVERY_MIN_SEC +
    Math.floor(r * (MELEE_KO_RECOVERY_MAX_SEC - MELEE_KO_RECOVERY_MIN_SEC + 1))
  );
}

export const MELEE_KO_LOSER_QUOTES = [
  '¡Ya, ya estuvo! ¡Me rindo, qué mano tan pesada!',
  '¡Me agarró desprevenido! ¡La próxima me desquito!',
  '¡Uf, me dejó viendo estrellas! ¡Ya me voy!',
  '¡Con usted no se puede, mejor me abro!',
  '¡Hoy no era mi día! ¡Adiós pues!',
] as const;

export const FIGHT_SPECTATOR_STOP_QUOTES = [
  '¡Sepárense!',
  '¡Oigan, sepárense ya!',
  '¡Cálmense, dejen de pelear!',
  '¡Ya estuvo bueno, sepárense!',
  '¡Basta pues, sepárense!',
  '¡Ey, no se maten por bobadas!',
  '¡Tranquilos pues, déjenlo así!',
] as const;

export const FIGHT_SPECTATOR_CHEER_QUOTES = [
  '¡Sí, dale más fuerte!',
  '¡Eso, péguele más duro!',
  '¡No se deje, dale!',
  '¡Dale, dale que ya cae!',
  '¡Qué buen golpe, dele otro!',
  '¡Uy, qué manotazo!',
  '¡Vamos, que se ponga buena!',
] as const;

export const FIGHT_SPECTATOR_END_STOP_QUOTES = [
  '¡Bueno, ya se acabó, vámonos!',
  '¡Al fin se calmó eso, mejor sigo!',
  '¡Listo, ya terminó el lío, sigamos!',
  '¡Qué bueno que pararon, me voy pues!',
] as const;

export const FIGHT_SPECTATOR_END_CHEER_QUOTES = [
  '¡Uff, ya terminó, qué golpe!',
  '¡Bueno, ya quedó listo, vámonos!',
  '¡Se acabó el show, abrámonos antes de la tomba!',
  '¡Vaya pelea, ya fue suficiente!',
] as const;

export const FIGHT_SPECTATOR_END_QUOTES = [
  ...FIGHT_SPECTATOR_END_STOP_QUOTES,
  ...FIGHT_SPECTATOR_END_CHEER_QUOTES,
] as const;

export const FIGHT_SPECTATOR_QUOTES = [
  ...FIGHT_SPECTATOR_STOP_QUOTES,
  ...FIGHT_SPECTATOR_CHEER_QUOTES,
  ...FIGHT_SPECTATOR_END_QUOTES,
] as const;

export type SpectatorAnimMood = 'shock' | 'cheer' | 'stop' | 'leave' | 'watch';

export function pickFightSpectatorQuote(
  role: 'stop' | 'cheer',
  seedIdx: number,
  rng: () => number = Math.random
): string {
  const pool = role === 'stop' ? FIGHT_SPECTATOR_STOP_QUOTES : FIGHT_SPECTATOR_CHEER_QUOTES;
  return pickQuote(pool, seedIdx, rng);
}

export function pickFightSpectatorEndQuote(
  role: 'stop' | 'cheer',
  seedIdx: number,
  rng: () => number = Math.random
): string {
  const pool = role === 'stop' ? FIGHT_SPECTATOR_END_STOP_QUOTES : FIGHT_SPECTATOR_END_CHEER_QUOTES;
  return pickQuote(pool, seedIdx, rng);
}

/**
 * Maps what a spectator is currently saying (and their stance) to a matching
 * body/arm/head animation mood so bystanders visibly act out their words.
 */
export function classifySpectatorAnimMood(
  dialogueText: string | null | undefined,
  role?: 'stop' | 'cheer'
): SpectatorAnimMood {
  if (dialogueText) {
    if ((FIGHT_SPECTATOR_END_QUOTES as readonly string[]).includes(dialogueText)) {
      return 'leave';
    }
    const lower = dialogueText.toLowerCase();
    if (
      lower.includes('manotazo') ||
      lower.includes('buen golpe') ||
      lower.includes('qué golpe') ||
      lower.includes('ya cayó') ||
      lower.includes('noque')
    ) {
      return 'shock';
    }
    if ((FIGHT_SPECTATOR_STOP_QUOTES as readonly string[]).includes(dialogueText)) {
      return 'stop';
    }
    if ((FIGHT_SPECTATOR_CHEER_QUOTES as readonly string[]).includes(dialogueText)) {
      return 'cheer';
    }
  }
  return role === 'cheer' ? 'watch' : 'watch';
}

export interface FightSpectatorOptions {
  excludePedId?: string | null;
  radiusM?: number;
  maxSpectators?: number;
  durationSec?: number;
  isKnockout?: boolean;
  maxSpeakers?: number;
  isLineBlockedFn?: (ax: number, az: number, bx: number, bz: number) => boolean;
  rng?: () => number;
  onDialogue?: (ped: Pedestrian, text: string, durationSec: number, cooldownSec: number) => void;
}

/**
 * Nearby civilian bystanders gather in a ring around a fistfight, splitting naturally
 * between peacemakers ("¡Sepárense!") and instigators ("¡Sí, dale más fuerte!").
 * After a knockout, they linger briefly and then disperse away from the spot.
 */
export function triggerFightSpectators(
  fightX: number,
  fightZ: number,
  peds: Pedestrian[],
  opts: FightSpectatorOptions = {}
): number {
  const radiusM = opts.radiusM ?? FIGHT_SPECTATE_RADIUS_M;
  const maxSpectators = opts.maxSpectators ?? FIGHT_SPECTATE_MAX_SPECTATORS;
  const maxSq = radiusM * radiusM;
  const activeDur = opts.durationSec ?? FIGHT_SPECTATE_ACTIVE_DURATION_SEC;
  const postKoDur = opts.durationSec ?? FIGHT_SPECTATE_POST_KO_SEC;
  const maxSpeakers = opts.maxSpeakers ?? (opts.isKnockout ? 3 : 2);
  const rng = opts.rng ?? Math.random;

  const candidates: Array<{ ped: Pedestrian; idx: number; px: number; pz: number; angle: number; distSq: number }> = [];
  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    if (opts.excludePedId && ped.id === opts.excludePedId) continue;
    if (ped.role === 'police' || ped.state !== 'walk') continue;
    if (isPedInFearState(ped)) continue;

    const px = lngToX(ped.lng);
    const pz = latToZ(ped.lat);
    const dx = px - fightX;
    const dz = pz - fightZ;
    const dSq = dx * dx + dz * dz;
    if (dSq > maxSq) continue;

    if (
      dSq > 10 * 10 &&
      opts.isLineBlockedFn &&
      opts.isLineBlockedFn(fightX, fightZ, px, pz)
    ) {
      continue;
    }

    candidates.push({ ped, idx: i, px, pz, angle: Math.atan2(dz, dx), distSq: dSq });
  }

  // Keep only the closest bystanders so far-away NPCs never run across the block
  candidates.sort((a, b) => a.distSq - b.distSq);
  if (candidates.length > maxSpectators) {
    candidates.length = maxSpectators;
  }

  // Sort the chosen witnesses by angle so assigned ring spots spread evenly without clumping
  candidates.sort((a, b) => a.angle - b.angle);

  let spectators = 0;
  let spoken = 0;
  let spokeStop = false;
  let spokeCheer = false;
  const count = candidates.length;

  for (let k = 0; k < count; k++) {
    const c = candidates[k];
    const ped = c.ped;
    const spreadOffset = count > 1 ? ((k - (count - 1) * 0.5) / count) * 0.55 : 0;
    const spotAngle = c.angle + spreadOffset;
    const ringT = count > 1 ? (k % 2 === 0 ? 0.25 : 0.78) : 0.35;
    const ringRadius =
      FIGHT_SPECTATE_RING_MIN_M + (FIGHT_SPECTATE_RING_MAX_M - FIGHT_SPECTATE_RING_MIN_M) * ringT;

    ped.spectateFightX = fightX;
    ped.spectateFightZ = fightZ;
    ped.spectateSpotX = fightX + Math.cos(spotAngle) * ringRadius;
    ped.spectateSpotZ = fightZ + Math.sin(spotAngle) * ringRadius;
    ped.spectateDisperseTimer = 0;

    if (opts.isKnockout) {
      // Linger only a few seconds after the knockdown, then disperse and leave
      const prev = ped.spectateFightTimer ?? 0;
      ped.spectateFightTimer = prev > 0 ? Math.min(prev, postKoDur) : postKoDur;
    } else {
      ped.spectateFightTimer = Math.max(ped.spectateFightTimer ?? 0, activeDur);
    }

    if (!ped.spectateRole) {
      ped.spectateRole =
        ped.personality === 'hothead' || spectators % 2 === 0 ? 'cheer' : 'stop';
    }
    const role = ped.spectateRole;

    ped.waitAtSignal = false;
    ped.isCrossing = false;
    ped.socialPauseTimer = 0;
    ped.socialWalkGlanceTimer = 0;
    ped.socialResumeTimer = 0;
    ped.socialResumeDuration = undefined;
    ped.socialResumeTargetHeading = undefined;
    ped.pendingDialogueText = null;
    ped.pendingDialogueTimer = 0;
    ped.pendingDialogueKind = undefined;
    ped.pendingDialogueDuration = undefined;
    const isShowingTypicalLine =
      Boolean(ped.dialogueText) &&
      (ped.dialogueText === ped.calmQuote || ped.dialogueKind !== 'danger');
    const isAlreadyFightQuote =
      Boolean(ped.dialogueText) &&
      (FIGHT_SPECTATOR_QUOTES as readonly string[]).includes(ped.dialogueText as string);
    if (isShowingTypicalLine && !isAlreadyFightQuote) {
      ped.dialogueText = null;
      ped.dialogueTimer = 0;
      ped.dialogueCooldown = 0;
    }
    spectators++;

    if (spoken < maxSpeakers && !isAlreadyFightQuote && (ped.dialogueCooldown ?? 0) <= 0) {
      // Prefer getting at least one "sepárense" and one "dale más fuerte" voice when multiple gather
      let quoteRole: 'stop' | 'cheer' = role;
      if (count >= 2 && spoken === 1) {
        if (spokeCheer && !spokeStop) quoteRole = 'stop';
        else if (spokeStop && !spokeCheer) quoteRole = 'cheer';
      }
      if (quoteRole === 'stop') spokeStop = true;
      else spokeCheer = true;

      const quote = pickFightSpectatorQuote(quoteRole, c.idx, rng);
      const lineDur = opts.isKnockout ? Math.min(4.0, postKoDur) : 4.2;
      if (opts.onDialogue) {
        opts.onDialogue(ped, quote, lineDur, 4.2);
      } else {
        ped.dialogueText = quote;
        ped.dialogueKind = 'calm';
        ped.dialogueTimer = lineDur;
        ped.dialogueCooldown = 4.2;
      }
      spoken++;
    }
  }

  return spectators;
}

/**
 * Recovers a civilian who was knocked out by punches: restores non-lethal HP,
 * delivers a typical sore-loser line, and sends them running away.
 */
export function completeMeleeKnockoutRecovery(
  ped: Pedestrian,
  threatX: number,
  threatZ: number,
  buildings?: ReadonlyArray<BuildingFootprint>,
  rng: () => number = Math.random,
  onDialogue?: (ped: Pedestrian, text: string, durationSec: number, cooldownSec: number) => void
): boolean {
  if (ped.role === 'police') return false;
  ped.knockedOutByMelee = false;
  ped.playerStartedFight = undefined;
  ped.hp = Math.max(ped.hp ?? 0, MELEE_KO_RECOVERY_HP);
  ped.koTimer = 0;
  ped.state = 'flee';
  ped.spectateFightTimer = 0;
  ped.spectateFightX = undefined;
  ped.spectateFightZ = undefined;
  ped.spectateSpotX = undefined;
  ped.spectateSpotZ = undefined;
  ped.spectateDisperseTimer = 0;
  ped.spectateRole = undefined;
  if (ped.ragdoll) {
    ped.ragdoll.alive = true;
  }
  const quote = pickQuote(MELEE_KO_LOSER_QUOTES, 0, rng);
  return triggerNpcFearOnPed(ped, {
    reason: 'violence',
    originX: threatX,
    originZ: threatZ,
    sourceIsNpc: false,
    durationSec: 9.0,
    buildings,
    quoteOverride: quote,
    rng,
    onDialogue,
  });
}

