export type RampRiseQuery = (x: number, z: number) => number;

let activeRampRiseQuery: RampRiseQuery = () => 0;

/**
 * Registers the ramp elevation query provider from `ramps.ts` so `geo.ts`
 * can evaluate ramp rise without introducing a circular module import.
 */
export function registerRampRiseQuery(fn: RampRiseQuery): void {
  activeRampRiseQuery = fn;
}

/**
 * Zero-allocation hot query returning the registered stunt ramp rise (m)
 * above `groundHeightAtXZ(x, z)`, or 0 when not on a ramp deck.
 */
export function queryRampRiseAtXZ(x: number, z: number): number {
  return activeRampRiseQuery(x, z);
}
