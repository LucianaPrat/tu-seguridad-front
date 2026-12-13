import { useEffect, useRef, useState } from "react"
import Hls from "hls.js"
import { Loader2, Maximize, Pause, Play, RotateCcw, RotateCw, Square, VideoOff } from "lucide-react"
import { ApiError } from "@/lib/http"
import { createPlaybackSession, deletePlaybackSession } from "@/hooks/useRecordings"
import { useT } from "@/hooks/useT"
import { dateLocale } from "@/lib/i18n"
import { formatClock, isRecorded, snapToRecorded, type Segment } from "@/lib/recordingTime"
import { useSessionStore } from "@/stores/sessionStore"
import { cn } from "@/lib/utils"

export const SPEEDS = [1, 2, 3, 4, 8]

const JUMP_MS = 10_000
const SEEK_DEBOUNCE_MS = 300
/** Paused longer than this and the server has closed the path: resume needs a new session. */
const RESUME_MAX_MS = 15_000

interface Props {
  cameraId: string
  segments: Segment[]
  /** A new object is a new request: seek there. Also the position the player starts at. */
  seek: { at: Date }
  onPositionChange: (position: Date) => void
}

type Failure = "none" | "conflict" | "stream" | null

const BTN =
  "size-10 grid place-items-center rounded-full text-white hover:bg-white/15 disabled:opacity-40 disabled:hover:bg-transparent transition-colors"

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
  const pausedAt = useRef(0)
  const lastSeek = useRef(seek)
  const selected = useRef(seek.at)
  const [position, setPosition] = useState(seek.at)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [failure, setFailure] = useState<Failure>(null)
  const [speed, setSpeed] = useState(1)

  const recorded = isRecorded(position, segments) && failure !== "none"

  function destroyHls() {
    hlsRef.current?.destroy()
    hlsRef.current = null
  }

  /** Drops the player and the server session. Best effort: the server also reaps idle ones. */
  function teardown() {
    clearTimeout(debounce.current)
    token.current++
    destroyHls()
    if (session.current) deletePlaybackSession(session.current.id).catch(() => {})
    session.current = null
    base.current = null
  }

  async function start(at: Date, scale: number) {
    clearTimeout(debounce.current)
    const mine = ++token.current
    destroyHls()
    videoRef.current?.pause()
    base.current = null
    setFailure(null)
    setLoading(true)
    let created
    try {
      created = await createPlaybackSession(cameraId, at, scale)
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
    session.current = { id: created.sessionId, startedAt: created.startedAt, scale }
    const video = videoRef.current
    if (!video || !Hls.isSupported()) {
      setLoading(false)
      setFailure("stream")
      return
    }
    const hls = new Hls({
      xhrSetup: (xhr) => {
        // Per request, not closed over: a token refresh mid-stream must apply.
        const { accessToken } = useSessionStore.getState()
        if (accessToken) xhr.setRequestHeader("Authorization", `Bearer ${accessToken}`)
      },
    })
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal || hlsRef.current !== hls) return
      destroyHls()
      setLoading(false)
      setPlaying(false)
      setFailure("stream")
    })
    hlsRef.current = hls
    hls.loadSource(created.url)
    hls.attachMedia(video)
    video.play().catch(() => {})
  }

  function move(to: Date) {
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
    else if (!video.paused) {
      pausedAt.current = Date.now()
      video.pause()
    } else if (Date.now() - pausedAt.current > RESUME_MAX_MS) start(position, speed)
    else video.play().catch(() => {})
  }

  function stop() {
    teardown()
    videoRef.current?.pause()
    setLoading(false)
    setPlaying(false)
    setFailure(null)
    move(selected.current)
  }

  function onPlayingEvent() {
    const video = videoRef.current!
    if (base.current === null) {
      base.current = video.currentTime
      video.playbackRate = session.current?.scale ?? 1
    }
    setLoading(false)
    setPlaying(true)
  }

  function onTimeUpdate() {
    const video = videoRef.current!
    if (!session.current || base.current === null) return
    const ms = session.current.startedAt.getTime() + (video.currentTime - base.current) * 1000
    const next = new Date(ms)
    setPosition(next)
    onPositionChange(next)
    // Ran off the end of a segment into a gap: nothing to play.
    if (!isRecorded(next, segments)) video.pause()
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

        <div className="flex items-center gap-3">
          <div role="group" aria-label={t("recordings.speed")} className="flex gap-1">
            {SPEEDS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={speed === value}
                onClick={() => changeSpeed(value)}
                className={cn(
                  "min-w-9 rounded-md px-2 py-1.5 text-sm font-medium transition-colors",
                  speed === value ? "bg-primary text-white" : "text-white/70 hover:bg-white/15",
                )}
              >
                {value}x
              </button>
            ))}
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
