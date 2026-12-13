import {
  DAY_MS,
  snapToRecorded,
  startOfDay,
  type RecordingMarker,
  type Segment,
} from "@/lib/recordingTime"

const MIN = 60_000

/** FNV-1a string hash. */
function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

/** mulberry32: small seeded PRNG, deterministic per seed. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Fake recorded day for the recordings prototype: nearly continuous, 1-3 gaps
 * of 5-40 min, 3-8 markers inside recorded time. Deterministic per camera+date.
 * ponytail: mock data, replace with the DVR search API (plan recordings)
 */
export function getMockRecordingDay(
  cameraId: string,
  day: Date,
): { segments: Segment[]; markers: RecordingMarker[] } {
  const dayStart = startOfDay(day)
  const dayMs = dayStart.getTime()
  const end = Math.min(dayMs + DAY_MS, Date.now())
  if (end <= dayMs) return { segments: [], markers: [] }

  const rand = rng(
    hash(`${cameraId}|${dayStart.getFullYear()}-${dayStart.getMonth()}-${dayStart.getDate()}`),
  )

  // Gaps over the whole day, so a day looks the same whenever it is opened.
  const gapCount = 1 + Math.floor(rand() * 3)
  const gaps: [number, number][] = []
  let cursor = 30 * MIN
  for (let i = 0; i < gapCount; i++) {
    const room = (24 * 60 * MIN - cursor) / (gapCount - i)
    const start = cursor + rand() * (room - 40 * MIN > 0 ? room - 40 * MIN : 0)
    const len = (5 + Math.floor(rand() * 36)) * MIN
    gaps.push([dayMs + start, dayMs + start + len])
    cursor = start + len + 30 * MIN
  }

  const segments: Segment[] = []
  let from = dayMs
  for (const [gs, ge] of [...gaps, [dayMs + DAY_MS, dayMs + DAY_MS] as [number, number]]) {
    const to = Math.min(gs, end)
    if (to > from) segments.push({ start: new Date(from), end: new Date(to) })
    from = ge
  }

  const markers: RecordingMarker[] = []
  const markerCount = 3 + Math.floor(rand() * 6)
  for (let i = 0; i < markerCount && segments.length > 0; i++) {
    const t = snapToRecorded(new Date(dayMs + 2 * MIN + rand() * (end - dayMs)), segments)
    // Skip anything snapped past `end` or within a minute of the day start.
    if (t && t.getTime() < end - MIN && t.getTime() > dayMs + MIN) {
      markers.push({ at: t, level: rand() < 0.4 ? "intruso" : "sospechoso" })
    }
  }
  markers.sort((a, b) => a.at.getTime() - b.at.getTime())
  return { segments, markers }
}
