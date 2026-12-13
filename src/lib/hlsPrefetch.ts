import Hls from "hls.js"
import type {
  FragmentLoaderConstructor,
  FragmentLoaderContext,
  HlsConfig,
  Loader,
  LoaderCallbacks,
  LoaderConfiguration,
  LoaderContext,
  LevelDetails,
} from "hls.js"
import { useSessionStore } from "@/stores/sessionStore"

/*
 * hls.js loads fragments one at a time: with a high RTT each costs a full round
 * trip, which caps throughput (1 s fragments at 150 ms RTT: ~6/s, so 16x
 * starves). This keeps up to K fetches of the next fragments in flight and
 * hands the bytes to hls.js through a custom fragment loader as it asks.
 */

interface Fetched {
  data: ArrayBuffer
  start: number
  first: number
  end: number
}

interface Entry {
  sn: number
  controller: AbortController
  promise: Promise<Fetched>
  settled: boolean
}

export interface FragmentPrefetch {
  fLoader: FragmentLoaderConstructor
  /** Starts listening to playlist updates; tears itself down when `hls` is destroyed. */
  attach(hls: Hls): void
  destroy(): void
}

export function createFragmentPrefetch({
  scale,
  maxBufferLength,
}: {
  scale: number
  maxBufferLength: number
}): FragmentPrefetch {
  const K = Math.min(16, Math.max(2, scale * 2))
  // Keyed by sequence number: hls.js may rewrite a fragment URL between the
  // playlist and the load (MediaMTX adds query parameters), so URLs don't match.
  const entries = new Map<number, Entry>()
  let details: LevelDetails | null = null
  let lastSn = -1
  /** Media time where the last requested fragment ends: the prefetch horizon starts here. */
  let lastEnd: number | null = null
  let destroyed = false

  function fetchFragment(url: string, controller: AbortController): Promise<Fetched> {
    return (async () => {
      const { accessToken } = useSessionStore.getState()
      const start = performance.now()
      const res = await fetch(url, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
        signal: controller.signal,
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const first = performance.now()
      const data = await res.arrayBuffer()
      return { data, start, first, end: performance.now() }
    })()
  }

  function pump() {
    if (destroyed || !details) return
    const frags = details.fragments
    if (!frags.length) return
    const horizon = (lastEnd ?? frags[0].start) + maxBufferLength
    let inflight = 0
    for (const e of entries.values()) if (!e.settled) inflight++
    for (const frag of frags) {
      // ponytail: total entries capped at 2K to bound memory; hls.js drains them in order.
      if (inflight >= K || entries.size >= 2 * K) return
      if (frag.sn <= lastSn) continue
      if (frag.start >= horizon) return
      // Byte-range fragments go through the default loader.
      if (frag.byteRange.length) continue
      if (entries.has(frag.sn)) continue
      const controller = new AbortController()
      const promise = fetchFragment(frag.url, controller)
      const entry: Entry = { sn: frag.sn, controller, promise, settled: false }
      entries.set(frag.sn, entry)
      inflight++
      const done = () => {
        entry.settled = true
        pump()
      }
      promise.then(done, done)
    }
  }

  function onLevel(_event: string, data: { details: LevelDetails }) {
    details = data.details
    pump()
  }

  function destroy() {
    destroyed = true
    for (const e of entries.values()) e.controller.abort()
    entries.clear()
    details = null
  }

  const Base = Hls.DefaultConfig.loader as unknown as new (
    config: HlsConfig,
  ) => Loader<LoaderContext>

  class PrefetchLoader extends Base {
    private cancelled = false

    load(
      context: LoaderContext,
      config: LoaderConfiguration,
      callbacks: LoaderCallbacks<LoaderContext>,
    ) {
      this.cancelled = false
      const frag = (context as Partial<FragmentLoaderContext>).frag
      if (frag && typeof frag.sn === "number") {
        lastSn = frag.sn
        lastEnd = frag.start + frag.duration
        // Anything behind the request (a seek) is stale.
        for (const [sn, e] of entries) {
          if (sn < frag.sn) {
            e.controller.abort()
            entries.delete(sn)
          }
        }
      }
      const sn = frag && typeof frag.sn === "number" ? frag.sn : undefined
      // hls.js sends rangeStart/rangeEnd 0 for whole fragments: only a real
      // byte range (never prefetched) bypasses the cache.
      const ranged = !!context.rangeEnd
      const entry = sn !== undefined && !ranged ? entries.get(sn) : undefined
      if (!entry) {
        pump()
        return super.load(context, config, callbacks)
      }
      entries.delete(sn!)
      pump()
      entry.promise.then(
        ({ data, start, first, end }) => {
          if (this.cancelled) return
          this.context = context
          const stats = this.stats
          stats.loading = { start, first, end }
          stats.loaded = stats.total = data.byteLength
          callbacks.onSuccess({ url: context.url, data }, stats, context, null)
        },
        () => {
          if (!this.cancelled) super.load(context, config, callbacks)
        },
      )
    }

    abort() {
      this.cancelled = true
      super.abort()
    }

    destroy() {
      this.cancelled = true
      super.destroy()
    }
  }

  return {
    fLoader: PrefetchLoader as unknown as FragmentLoaderConstructor,
    attach(hls) {
      hls.on(Hls.Events.LEVEL_LOADED, onLevel)
      hls.on(Hls.Events.LEVEL_UPDATED, onLevel)
      hls.on(Hls.Events.DESTROYING, destroy)
    },
    destroy,
  }
}
