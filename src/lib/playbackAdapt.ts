/** Below this share of the chosen speed, the pipeline is not keeping up. */
const KEEPING_UP = 0.8

/**
 * Speed to step down to, from what playback actually sustained: media seconds
 * advanced per wall second over a window, stalls included. Bandwidth estimates
 * were tried first and misread parallel fragment fetches (each fetch looks
 * slow, the link is not), so this measures the outcome instead.
 *
 * Returns undefined while the current speed is sustained, otherwise the highest
 * speed at or below the sustained rate, or 1 when even 1x is not sustained.
 */
export function sustainableSpeed(
  speeds: number[],
  current: number,
  sustainedRate: number,
): number | undefined {
  if (!(sustainedRate >= 0) || sustainedRate >= current * KEEPING_UP) return undefined
  const fits = speeds.filter((s) => s < current && s <= sustainedRate)
  return fits.length ? Math.max(...fits) : 1
}
