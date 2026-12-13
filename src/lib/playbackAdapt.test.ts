import { describe, expect, it } from "vitest"
import { maxFeasibleSpeed } from "./playbackAdapt"

const SPEEDS = [1, 2, 3, 4, 8, 16]

describe("maxFeasibleSpeed", () => {
  it("picks the highest speed that fits with headroom", () => {
    expect(maxFeasibleSpeed(SPEEDS, 1.3e6, 20e6)).toBe(8)
    expect(maxFeasibleSpeed(SPEEDS, 1.3e6, 9e6)).toBe(4)
    expect(maxFeasibleSpeed(SPEEDS, 1.3e6, 1.6e6)).toBe(1)
  })

  it("is exclusive of the headroom boundary", () => {
    expect(maxFeasibleSpeed(SPEEDS, 1e6, 2.3e6)).toBe(2)
    expect(maxFeasibleSpeed(SPEEDS, 1e6, 2.29e6)).toBe(1)
  })

  it("is null when 1x does not fit or inputs are unusable", () => {
    expect(maxFeasibleSpeed(SPEEDS, 1.3e6, 1e6)).toBeNull()
    expect(maxFeasibleSpeed(SPEEDS, 0, 10e6)).toBeNull()
    expect(maxFeasibleSpeed(SPEEDS, 1e6, Number.NaN)).toBeNull()
  })
})
