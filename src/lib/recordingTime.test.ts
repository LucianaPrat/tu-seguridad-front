import { describe, expect, it } from "vitest"
import {
  DAY_MS,
  formatClock,
  fractionToTime,
  snapToRecorded,
  timeOnDay,
  timeToFraction,
  zoomWindow,
  type Segment,
} from "./recordingTime"

const day = new Date(2026, 5, 15)
const at = (h: number, m = 0, s = 0) => new Date(2026, 5, 15, h, m, s)
const segments: Segment[] = [
  { start: at(0), end: at(10) },
  { start: at(10, 30), end: at(12) },
]

describe("timeToFraction / fractionToTime", () => {
  it("maps and clamps", () => {
    expect(timeToFraction(at(12), day, new Date(day.getTime() + DAY_MS))).toBe(0.5)
    expect(timeToFraction(at(5), at(6), at(8))).toBe(0)
    expect(timeToFraction(at(9), at(6), at(8))).toBe(1)
    expect(fractionToTime(0.5, at(6), at(8))).toEqual(at(7))
    expect(fractionToTime(2, at(6), at(8))).toEqual(at(8))
    expect(fractionToTime(-1, at(6), at(8))).toEqual(at(6))
  })
})

describe("snapToRecorded", () => {
  it("keeps a time inside a segment", () => {
    const t = at(11)
    expect(snapToRecorded(t, segments)).toBe(t)
  })
  it("moves a gap time to the next segment start", () => {
    expect(snapToRecorded(at(10, 10), segments)).toEqual(at(10, 30))
  })
  it("returns null after the last segment", () => {
    expect(snapToRecorded(at(13), segments)).toBeNull()
  })
})

describe("zoomWindow", () => {
  const span = 4 * 60 * 60 * 1000
  it("centres on the position", () => {
    const w = zoomWindow(day, at(12), span)
    expect(w.start).toEqual(at(10))
    expect(w.end).toEqual(at(14))
  })
  it("clamps at both day edges", () => {
    expect(zoomWindow(day, at(0, 5), span).start).toEqual(day)
    const end = zoomWindow(day, at(23, 59), span)
    expect(end.end.getTime()).toBe(day.getTime() + DAY_MS)
  })
})

describe("formatClock", () => {
  it("pads 24h", () => {
    expect(formatClock(at(7, 5, 9))).toBe("07:05:09")
    expect(formatClock(at(23, 59, 59))).toBe("23:59:59")
  })
})

describe("timeOnDay", () => {
  it("parses HH:MM and HH:MM:SS on the given day", () => {
    expect(timeOnDay(day, "07:05")).toEqual(at(7, 5))
    expect(timeOnDay(day, "07:05:09")).toEqual(at(7, 5, 9))
  })
  it("is null for invalid input", () => {
    for (const v of ["", "7:05", "24:00", "07:60", "07:05:60", "abc"])
      expect(timeOnDay(day, v)).toBeNull()
  })
})
