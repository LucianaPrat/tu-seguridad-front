export type Segment = { start: Date; end: Date }
export type RecordingMarker = { eventId: string; at: Date; level: "intruso" | "sospechoso" }

export const DAY_MS = 24 * 60 * 60 * 1000

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

export function timeToFraction(t: Date, windowStart: Date, windowEnd: Date): number {
  const span = windowEnd.getTime() - windowStart.getTime()
  return clamp01((t.getTime() - windowStart.getTime()) / span)
}

export function fractionToTime(f: number, windowStart: Date, windowEnd: Date): Date {
  const span = windowEnd.getTime() - windowStart.getTime()
  return new Date(windowStart.getTime() + clamp01(f) * span)
}

/** Inside a segment: unchanged. In a gap: start of the next segment. After the last: null. */
export function snapToRecorded(t: Date, segments: Segment[]): Date | null {
  const ms = t.getTime()
  const sorted = [...segments].sort((a, b) => a.start.getTime() - b.start.getTime())
  for (const s of sorted) {
    if (ms < s.start.getTime()) return s.start
    if (ms < s.end.getTime()) return t
  }
  return null
}

export function isRecorded(t: Date, segments: Segment[]): boolean {
  return segments.some((s) => t >= s.start && t < s.end)
}

/** Window of `spanMs` centred on `center`, kept inside the day. */
export function zoomWindow(dayStart: Date, center: Date, spanMs: number): Segment {
  const span = Math.min(spanMs, DAY_MS)
  const latest = dayStart.getTime() + DAY_MS - span
  const start = Math.min(latest, Math.max(dayStart.getTime(), center.getTime() - span / 2))
  return { start: new Date(start), end: new Date(start + span) }
}

const pad = (n: number) => String(n).padStart(2, "0")

/** HH:MM:SS, 24h, local time. */
export function formatClock(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** Seconds since local midnight, fractional. */
export function secondsOfDay(d: Date): number {
  return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/** `HH:MM` or `HH:MM:SS` on the local day of `dayStart`; null if malformed. Calendar math, so DST-safe. */
export function timeOnDay(dayStart: Date, hhmmss: string): Date | null {
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(hhmmss)
  if (!m) return null
  const [h, mi, s] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)]
  if (h > 23 || mi > 59 || s > 59) return null
  return new Date(dayStart.getFullYear(), dayStart.getMonth(), dayStart.getDate(), h, mi, s)
}
