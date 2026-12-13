import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useSessionStore } from "@/stores/sessionStore"
import { createFragmentPrefetch } from "./hlsPrefetch"

const baseLoad = vi.hoisted(() => vi.fn())

vi.mock("hls.js", () => {
  class Loader {
    stats = { loading: { start: 0, first: 0, end: 0 }, loaded: 0, total: 0 }
    context: unknown = null
    load(...args: unknown[]) {
      baseLoad(...args)
    }
    abort() {}
    destroy() {}
  }
  return {
    default: {
      DefaultConfig: { loader: Loader },
      Events: { LEVEL_LOADED: "lvl", LEVEL_UPDATED: "lvlu", DESTROYING: "destroying" },
    },
  }
})

const frag = (sn: number) => ({
  sn,
  start: sn,
  duration: 1,
  url: `http://m/f${sn}.mp4`,
  byteRange: [] as [],
})
const details = (n: number) => ({ fragments: Array.from({ length: n }, (_, i) => frag(i)) })

function setup(scale = 2, maxBufferLength = 60) {
  const prefetch = createFragmentPrefetch({ scale, maxBufferLength })
  const handlers: Record<string, (e: string, d: unknown) => void> = {}
  prefetch.attach({ on: (e: string, cb: never) => (handlers[e] = cb) } as never)
  const emit = (n: number) => handlers.lvlu("lvlu", { details: details(n) })
  return { prefetch, handlers, emit }
}

describe("hlsPrefetch", () => {
  let fetchMock: ReturnType<typeof vi.fn>
  let resolvers: Array<() => void>

  beforeEach(() => {
    baseLoad.mockClear()
    resolvers = []
    useSessionStore.setState({ accessToken: "tok" })
    fetchMock = vi.fn(
      (url: string, init: RequestInit) =>
        new Promise((resolve, reject) => {
          init.signal!.addEventListener("abort", () => reject(new Error("aborted")))
          resolvers.push(() => resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(100) }))
        }),
    )
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("prefetches the next K fragments with the bearer token", () => {
    const { emit } = setup(2) // K = 4
    emit(20)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(fetchMock.mock.calls[0][0]).toBe("http://m/f0.mp4")
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ Authorization: "Bearer tok" })
  })

  it("serves a cached fragment without refetching, with real stats", async () => {
    const { prefetch, emit } = setup(2)
    emit(20)
    resolvers[0]()
    const Loader = prefetch.fLoader as never as new () => {
      load: (c: unknown, cfg: unknown, cb: unknown) => void
    }
    const onSuccess = vi.fn()
    // As hls.js 1.7 sends it: whole fragment = range 0..0, URL may differ from the playlist's.
    new Loader().load(
      { url: `${frag(0).url}?x=1`, frag: frag(0), rangeStart: 0, rangeEnd: 0 },
      {},
      { onSuccess },
    )
    await vi.waitFor(() => expect(onSuccess).toHaveBeenCalled())
    const [response, stats] = onSuccess.mock.calls[0]
    expect(response.data.byteLength).toBe(100)
    expect(stats.loaded).toBe(100)
    expect(stats.total).toBe(100)
    expect(stats.loading.end).toBeGreaterThanOrEqual(stats.loading.first)
    expect(baseLoad).not.toHaveBeenCalled()
    // Consuming frees a slot: the next fragment gets fetched, f0 never twice.
    expect(fetchMock.mock.calls.filter(([u]) => u === frag(0).url)).toHaveLength(1)
  })

  it("falls back to the default loader when the prefetch failed or is missing", async () => {
    fetchMock.mockImplementation(() => Promise.resolve({ ok: false, status: 500 }))
    const { prefetch, emit } = setup(2)
    emit(20)
    const Loader = prefetch.fLoader as never as new () => {
      load: (c: unknown, cfg: unknown, cb: unknown) => void
    }
    const cb = { onSuccess: vi.fn() }
    new Loader().load({ url: frag(0).url, frag: frag(0) }, {}, cb)
    await vi.waitFor(() => expect(baseLoad).toHaveBeenCalledTimes(1))
    new Loader().load({ url: "http://m/init.mp4", frag: { sn: "initSegment" } }, {}, cb)
    expect(baseLoad).toHaveBeenCalledTimes(2)
    expect(cb.onSuccess).not.toHaveBeenCalled()
  })

  it("aborts in-flight fetches on teardown", () => {
    const { handlers, emit } = setup(2)
    emit(20)
    const signals = fetchMock.mock.calls.map(([, init]) => init.signal as AbortSignal)
    handlers.destroying("destroying", undefined)
    expect(signals.every((s) => s.aborted)).toBe(true)
    emit(20)
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })
})
