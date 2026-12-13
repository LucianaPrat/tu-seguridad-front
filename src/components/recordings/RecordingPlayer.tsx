import { useEffect, useRef, useState } from "react"
import Hls from "hls.js"
import {
  Loader2,
  Maximize,
  X,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Square,
  VideoOff,
} from "lucide-react"
import { ApiError } from "@/lib/http"
import { createPlaybackSession, deletePlaybackSession } from "@/hooks/useRecordings"
import { useT } from "@/hooks/useT"
import { dateLocale } from "@/lib/i18n"
import { createFragmentPrefetch } from "@/lib/hlsPrefetch"
import { sustainableSpeed } from "@/lib/playbackAdapt"
import { formatClock, isRecorded, snapToRecorded, type Segment } from "@/lib/recordingTime"
import { useSessionStore } from "@/stores/sessionStore"
import { cn } from "@/lib/utils"

export const SPEEDS = [1, 2, 3, 4, 8, 16]

const JUMP_MS = 10_000
const SEEK_DEBOUNCE_MS = 300
/** Media seconds buffered ahead = this many wall seconds of playback, before (re)starting. */
const START_AHEAD_WALL_S = 2
/** Adaptation waits for this many fragments and this long into a session. */
/** How long playback runs before its sustained speed is judged. */
const ADAPT_WINDOW_MS = 12_000
/** Paused longer than this and the server has closed the path: resume needs a new session. */
const RESUME_MAX_MS = 15_000
/** Faster than 1x with no buffered fragment after this long: the recorder refused the speed. */
const FIRST_FRAG_TIMEOUT_MS = 6000

interface Props {
  cameraId: string
  segments: Segment[]
  /** A new object is a new request: seek there. Also the position the player starts at. */
  seek: { at: Date }
  onPositionChange: (position: Date) => void
}

type Failure = "none" | "conflict" | "stream" | null
type Notice =
  | { kind: "downgraded"; from: number; to: number }
  | { kind: "capacity"; from: number; to: number }
  | { kind: "granted"; from: number; to: number }
  | { kind: "slow" }
  | null

/** Holes up to this size between buffered ranges are stepped over, not waited on. */
const MAX_GAP_S = 1

/**
 * Media seconds playable from the playhead without a hole: ranges separated by
 * less than MAX_GAP_S count as one. A playhead outside any range has nothing.
 */
export function bufferedAhead(video: Pick<HTMLVideoElement, "buffered" | "currentTime">): number {
  const { buffered, currentTime } = video
  let end = -1
  for (let i = 0; i < buffered.length; i++) {
    const start = buffered.start(i)
    if (end < 0) {
      if (start <= currentTime + MAX_GAP_S && buffered.end(i) > currentTime) end = buffered.end(i)
    } else if (start - end < MAX_GAP_S) end = buffered.end(i)
    else break
  }
  return end < 0 ? 0 : end - currentTime
}

/** Playhead sitting in a small hole before the next range: move it in. */
function stepOverGap(video: HTMLVideoElement) {
  const { buffered, currentTime } = video
  for (let i = 0; i < buffered.length; i++) {
    const start = buffered.start(i)
    if (start <= currentTime && buffered.end(i) > currentTime) return
    if (start > currentTime && start - currentTime < MAX_GAP_S) {
      video.currentTime = start + 0.01
      return
    }
  }
}

const BTN =
  "size-10 shrink-0 grid place-items-center rounded-full text-white hover:bg-white/15 disabled:opacity-40 disabled:hover:bg-transparent transition-colors"

/*
 * Position model: position = session.startedAt + (currentTime - base), where
 * base is currentTime at the first `playing` of the session (HLS live
 * currentTime does not start at 0). Holds at any scale: timestamps are media
 * time.
 */
export default function RecordingPlayer({ cameraId, segments, seek, onPositionChange }: Props) {
  const { t, locale } = useT()
  const boxRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const session = useRef<{ id: string; startedAt: Date; scale: number } | null>(null)
  const base = useRef<number | null>(null)
  const token = useRef(0)
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined)
  const firstFrag = useRef<ReturnType<typeof setTimeout>>(undefined)
  const pausedAt = useRef(0)
  /** False while the user has paused (or nothing should play): internal rebuffer pauses don't touch it. */
  const wantPlay = useRef(false)
  const adapt = useRef({ firstAt: 0, firstCt: 0, done: false })
  const lastSeek = useRef(seek)
  const selected = useRef(seek.at)
  const positionRef = useRef(seek.at)
  const [position, setPosition] = useState(seek.at)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [failure, setFailure] = useState<Failure>(null)
  const [speed, setSpeed] = useState(1)
  const [maxFeasible, setMaxFeasible] = useState<number | null | undefined>(undefined)
  const [notice, setNotice] = useState<Notice>(null)

  const recorded = isRecorded(position, segments) && failure !== "none"

  function destroyHls() {
    hlsRef.current?.destroy()
    hlsRef.current = null
  }

  /** Drops the player and the server session. Best effort: the server also reaps idle ones. */
  function teardown() {
    clearTimeout(debounce.current)
    clearTimeout(firstFrag.current)
    token.current++
    destroyHls()
    if (session.current) deletePlaybackSession(session.current.id).catch(() => {})
    session.current = null
    base.current = null
  }

  async function start(at: Date, requested: number) {
    clearTimeout(debounce.current)
    clearTimeout(firstFrag.current)
    const mine = ++token.current
    destroyHls()
    videoRef.current?.pause()
    base.current = null
    wantPlay.current = true
    adapt.current = { firstAt: 0, firstCt: 0, done: false }
    setFailure(null)
    setLoading(true)
    let created
    try {
      created = await createPlaybackSession(cameraId, at, requested)
    } catch (error) {
      if (mine !== token.current) return
      session.current = null
      setLoading(false)
      setFailure(
        error instanceof ApiError && error.code === "NO_RECORDING"
          ? "none"
          : error instanceof ApiError && error.status === 409
            ? "conflict"
            : "stream",
      )
      return
    }
    // Superseded or unmounted while the request flew: the new session already
    // killed the old one server-side, so only an orphan needs deleting.
    if (mine !== token.current) {
      deletePlaybackSession(created.sessionId).catch(() => {})
      return
    }
    // The recorder's budget is shared between viewers: the server may grant less.
    const scale = Math.min(requested, created.scale)
    if (scale < requested) {
      setNotice({ kind: "granted", from: requested, to: scale })
      setSpeed(scale)
    }
    session.current = { id: created.sessionId, startedAt: created.startedAt, scale }
    const video = videoRef.current
    if (!video || !Hls.isSupported()) {
      setLoading(false)
      setFailure("stream")
      return
    }
    // A playback path is a finite recording streamed N times faster than real
    // time, not a live feed: never chase the live edge (it would skip footage),
    // start at the oldest segment, and prefetch in media seconds so it is
    // roughly the same wall-clock depth at every speed.
    // Fragments are fetched in parallel: one-by-one loading caps throughput at
    // fragment size / RTT, which starves high speeds on a long link.
    const prefetch = createFragmentPrefetch({ scale, maxBufferLength: 30 * scale })
    const hls = new Hls({
      fLoader: prefetch.fLoader,
      liveSyncDuration: 1,
      liveMaxLatencyDuration: 1e9,
      maxLiveSyncPlaybackRate: 1,
      maxBufferLength: 30 * scale,
      maxMaxBufferLength: 60 * scale,
      backBufferLength: 10 * scale,
      autoStartLoad: true,
      xhrSetup: (xhr) => {
        // Per request, not closed over: a token refresh mid-stream must apply.
        const { accessToken } = useSessionStore.getState()
        if (accessToken) xhr.setRequestHeader("Authorization", `Bearer ${accessToken}`)
      },
    })
    prefetch.attach(hls)
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal || hlsRef.current !== hls) return
      destroyHls()
      setLoading(false)
      setPlaying(false)
      setFailure("stream")
    })
    // Playback starts (and resumes after a stall) only once there is enough
    // buffered: fewer, longer stalls beat many micro-stalls.
    hls.on(Hls.Events.FRAG_BUFFERED, () => {
      if (hlsRef.current !== hls) return
      clearTimeout(firstFrag.current)
      if (!wantPlay.current) return
      const video = videoRef.current
      // Also judged here: timeupdate does not fire while stalled.
      if (video) checkSustained(video)
      if (video?.paused && bufferedAhead(video) >= START_AHEAD_WALL_S * scale) {
        stepOverGap(video)
        video.play().catch(() => {})
      }
    })
    hlsRef.current = hls
    // The DVR shares its playback budget between sessions and may refuse a high
    // speed (453) forever: step down instead of waiting.
    const lower = SPEEDS.filter((s) => s < scale).at(-1)
    if (lower !== undefined) {
      firstFrag.current = setTimeout(() => {
        if (mine !== token.current) return
        setNotice({ kind: "capacity", from: scale, to: lower })
        setSpeed(lower)
        start(positionRef.current, lower)
      }, FIRST_FRAG_TIMEOUT_MS)
    }
    hls.loadSource(created.url)
    hls.attachMedia(video)
  }

  /**
   * Once per session, ADAPT_WINDOW_MS after the first frame: if playback did not
   * sustain the chosen speed (stalls included), step down to what it did sustain.
   */
  function checkSustained(video: HTMLVideoElement) {
    const a = adapt.current
    const scale = session.current?.scale
    if (a.done || a.firstAt === 0 || !scale) return
    const elapsed = (Date.now() - a.firstAt) / 1000
    if (elapsed * 1000 < ADAPT_WINDOW_MS) return
    a.done = true
    const target = sustainableSpeed(SPEEDS, scale, (video.currentTime - a.firstCt) / elapsed)
    if (target === undefined) return
    setMaxFeasible(target)
    if (target >= scale) {
      // Already at 1x and still not keeping up: nothing lower to try.
      setNotice({ kind: "slow" })
      return
    }
    setNotice(target === 1 ? { kind: "slow" } : { kind: "downgraded", from: scale, to: target })
    // The callback outlives the render that created it: read the live position.
    setSpeed(target)
    start(positionRef.current, target)
  }

  function move(to: Date) {
    positionRef.current = to
    setPosition(to)
    onPositionChange(to)
  }

  /** A user-chosen moment: the one Stop comes back to. Debounced so a drag opens one session. */
  function select(to: Date) {
    selected.current = to
    move(to)
    clearTimeout(debounce.current)
    token.current++
    setFailure(null)
    if (!isRecorded(to, segments)) {
      // Nothing to fetch here: the overlay says so.
      wantPlay.current = false
      teardown()
      videoRef.current?.pause()
      setLoading(false)
      return
    }
    debounce.current = setTimeout(() => start(to, speed), SEEK_DEBOUNCE_MS)
  }

  function jump(ms: number) {
    const target = snapToRecorded(new Date(position.getTime() + ms), segments)
    if (target) select(target)
  }

  function togglePlay() {
    const video = videoRef.current
    if (!video || loading) return
    if (!session.current || failure) start(position, speed)
    else if (wantPlay.current && !video.paused) {
      wantPlay.current = false
      pausedAt.current = Date.now()
      // A user pause would read as a stall: don't judge this session.
      adapt.current.done = true
      video.pause()
    } else if (Date.now() - pausedAt.current > RESUME_MAX_MS) start(position, speed)
    else {
      wantPlay.current = true
      video.play().catch(() => {})
    }
  }

  function stop() {
    wantPlay.current = false
    teardown()
    videoRef.current?.pause()
    setLoading(false)
    setPlaying(false)
    setFailure(null)
    move(selected.current)
  }

  function onPlayingEvent() {
    const video = videoRef.current!
    if (base.current === null) base.current = video.currentTime
    if (adapt.current.firstAt === 0)
      adapt.current = { firstAt: Date.now(), firstCt: video.currentTime, done: false }
    // Every time: hls.js and browsers can reset it.
    video.playbackRate = session.current?.scale ?? 1
    setLoading(false)
    setPlaying(true)
  }

  function onTimeUpdate() {
    const video = videoRef.current!
    if (!session.current || base.current === null) return
    const ms = session.current.startedAt.getTime() + (video.currentTime - base.current) * 1000
    const next = new Date(ms)
    positionRef.current = next
    setPosition(next)
    onPositionChange(next)
    checkSustained(video)
    // Ran off the end of a segment into a gap: nothing to play.
    if (!isRecorded(next, segments)) {
      wantPlay.current = false
      video.pause()
    }
  }

  /** Stalled while the user wants playback: wait for a proper buffer instead of stuttering. */
  function onWaiting() {
    const video = videoRef.current!
    if (!session.current || !wantPlay.current || video.paused) return
    // Data is there (a decoder hiccup at high speed, or a small hole between
    // fragments): step over and keep going. Pausing here would wait for a
    // fragment that may already be buffered — the "frame, spinner, frame" loop.
    if (bufferedAhead(video) >= 1) {
      stepOverGap(video)
      return
    }
    video.pause()
    setLoading(true)
  }

  function changeSpeed(value: number) {
    setSpeed(value)
    start(position, value)
  }

  useEffect(() => {
    if (seek === lastSeek.current) return
    lastSeek.current = seek
    select(seek.at)
  }, [seek])

  useEffect(() => teardown, [])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const el = event.target as HTMLElement
      if (el.closest("input, select, textarea, [role=slider]")) return
      if (event.key === " " && !el.closest("button")) {
        event.preventDefault()
        if (recorded) togglePlay()
      } else if (event.key === "ArrowLeft") jump(-JUMP_MS)
      else if (event.key === "ArrowRight") jump(JUMP_MS)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  return (
    <div ref={boxRef} className="overflow-hidden rounded-2xl bg-black text-white shadow-sm">
      <div className="relative aspect-video bg-black">
        <video
          ref={videoRef}
          muted
          playsInline
          onPlaying={onPlayingEvent}
          onWaiting={onWaiting}
          onPause={() => setPlaying(false)}
          onTimeUpdate={onTimeUpdate}
          className="size-full object-contain"
        />
        {loading && (
          <div
            role="status"
            aria-label={t("recordings.loading")}
            className="absolute inset-0 grid place-items-center bg-black/40"
          >
            <Loader2 size={36} className="animate-spin text-white/80" />
          </div>
        )}
        {(!recorded || failure === "conflict" || failure === "stream") && (
          <div
            role="status"
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 px-4 text-center"
          >
            <VideoOff size={36} className="text-white/70" />
            <p className="text-sm font-medium">
              {failure === "conflict"
                ? t("recordings.unavailable")
                : failure === "stream"
                  ? t("recordings.streamError")
                  : t("recordings.noRecording")}
            </p>
            {failure === "stream" && (
              <button
                type="button"
                onClick={() => start(position, speed)}
                className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium"
              >
                {t("recordings.retry")}
              </button>
            )}
          </div>
        )}
      </div>

      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 bg-amber-500/20 px-4 py-2 text-sm text-amber-100"
        >
          <p>
            {notice.kind === "slow"
              ? t("recordings.slowConnection")
              : t(
                  notice.kind === "capacity"
                    ? "recordings.speedNoCapacity"
                    : notice.kind === "granted"
                      ? "recordings.speedGranted"
                      : "recordings.speedDowngraded",
                  { from: notice.from, to: notice.to },
                )}
          </p>
          <button
            type="button"
            aria-label={t("recordings.dismissNotice")}
            onClick={() => setNotice(null)}
            className="rounded p-1 hover:bg-white/15"
          >
            <X size={14} />
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
        <div role="timer" aria-label={t("recordings.position")} className="leading-tight">
          <p className="text-xs text-white/60">
            {position.toLocaleDateString(dateLocale(locale), {
              weekday: "short",
              day: "numeric",
              month: "short",
              year: "numeric",
            })}
          </p>
          <p className="font-mono text-2xl font-semibold tabular-nums">{formatClock(position)}</p>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={t("recordings.back10")}
            title={t("recordings.back10")}
            onClick={() => jump(-JUMP_MS)}
            className={BTN}
          >
            <RotateCcw size={18} />
          </button>
          <button
            type="button"
            aria-label={playing ? t("recordings.pause") : t("recordings.play")}
            title={playing ? t("recordings.pause") : t("recordings.play")}
            disabled={!recorded || failure === "conflict"}
            onClick={togglePlay}
            className={cn(BTN, "bg-primary hover:bg-primary/90")}
          >
            {playing ? <Pause size={20} /> : <Play size={20} />}
          </button>
          <button
            type="button"
            aria-label={t("recordings.stop")}
            title={t("recordings.stop")}
            onClick={stop}
            className={BTN}
          >
            <Square size={16} />
          </button>
          <button
            type="button"
            aria-label={t("recordings.forward10")}
            title={t("recordings.forward10")}
            onClick={() => jump(JUMP_MS)}
            className={BTN}
          >
            <RotateCw size={18} />
          </button>
        </div>

        <div className="flex w-full items-center justify-between gap-3 md:w-auto md:justify-start">
          <div
            role="group"
            aria-label={t("recordings.speed")}
            className="flex min-w-0 gap-0.5 sm:gap-1"
          >
            {SPEEDS.map((value) => {
              const tooFast = maxFeasible !== undefined && value > (maxFeasible ?? 1)
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={speed === value}
                  title={tooFast ? t("recordings.speedTooFast") : undefined}
                  onClick={() => changeSpeed(value)}
                  className={cn(
                    "min-h-9 min-w-9 rounded-md px-1.5 py-1.5 text-sm sm:px-2 font-medium transition-colors",
                    speed === value ? "bg-primary text-white" : "text-white/70 hover:bg-white/15",
                    tooFast && "text-amber-300/80",
                  )}
                >
                  {value}x
                </button>
              )
            })}
          </div>
          <button
            type="button"
            aria-label={t("recordings.fullscreen")}
            title={t("recordings.fullscreen")}
            onClick={() => boxRef.current?.requestFullscreen?.()}
            className={BTN}
          >
            <Maximize size={18} />
          </button>
        </div>
      </div>
    </div>
  )
}
