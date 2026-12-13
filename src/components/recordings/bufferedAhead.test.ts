import { describe, expect, it } from "vitest"
import { bufferedAhead } from "./RecordingPlayer"

function video(ranges: [number, number][], currentTime: number) {
  return {
    currentTime,
    buffered: {
      length: ranges.length,
      start: (i: number) => ranges[i][0],
      end: (i: number) => ranges[i][1],
    } as TimeRanges,
  }
}

describe("bufferedAhead", () => {
  it("counts the range under the playhead", () => {
    expect(bufferedAhead(video([[0, 10]], 4))).toBe(6)
  })

  it("joins ranges split by a small hole", () => {
    expect(
      bufferedAhead(
        video(
          [
            [0, 10],
            [10.4, 20],
          ],
          4,
        ),
      ),
    ).toBe(16)
  })

  it("stops at a real hole", () => {
    expect(
      bufferedAhead(
        video(
          [
            [0, 10],
            [15, 20],
          ],
          4,
        ),
      ),
    ).toBe(6)
  })

  it("treats a playhead in a small hole as on the next range", () => {
    expect(
      bufferedAhead(
        video(
          [
            [0, 10],
            [10.5, 20],
          ],
          10.2,
        ),
      ),
    ).toBeCloseTo(9.8)
  })

  it("is zero with nothing near the playhead", () => {
    expect(bufferedAhead(video([[20, 30]], 4))).toBe(0)
    expect(bufferedAhead(video([], 4))).toBe(0)
  })
})
