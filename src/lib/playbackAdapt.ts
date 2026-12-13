/** Headroom over the raw media bitrate: container overhead, bandwidth jitter. */
const HEADROOM = 1.15

/**
 * Highest speed whose media rate (bitrate x speed x headroom) fits the measured
 * bandwidth, both in bits/s. null when not even the lowest speed fits or an
 * input is unusable.
 */
export function maxFeasibleSpeed(
  speeds: number[],
  bitrate: number,
  bandwidth: number,
): number | null {
  if (!(bitrate > 0) || !(bandwidth > 0)) return null
  const fits = speeds.filter((s) => s * bitrate * HEADROOM <= bandwidth)
  return fits.length ? Math.max(...fits) : null
}
