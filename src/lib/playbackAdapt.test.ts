import { describe, expect, it } from "vitest"
import { sustainableSpeed } from "./playbackAdapt"

const SPEEDS = [1, 2, 3, 4, 8, 16]

describe("sustainableSpeed", () => {
  it("keeps the speed while it is sustained", () => {
    expect(sustainableSpeed(SPEEDS, 8, 7.4)).toBeUndefined()
    expect(sustainableSpeed(SPEEDS, 16, 12.8)).toBeUndefined()
  })

  it("steps down to the highest speed the measured rate covers", () => {
    expect(sustainableSpeed(SPEEDS, 16, 5.6)).toBe(4)
    expect(sustainableSpeed(SPEEDS, 8, 3.1)).toBe(3)
  })

  it("falls back to 1x when even 1x is not sustained", () => {
    expect(sustainableSpeed(SPEEDS, 4, 0.3)).toBe(1)
    expect(sustainableSpeed(SPEEDS, 1, 0.3)).toBe(1)
  })

  it("ignores unusable input", () => {
    expect(sustainableSpeed(SPEEDS, 8, Number.NaN)).toBeUndefined()
  })
})
