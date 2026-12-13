import { useEffect, useRef, useState } from "react"
import { Maximize, Pause, Play, RotateCcw, RotateCw, Square, VideoOff } from "lucide-react"
import { useT } from "@/hooks/useT"
import { dateLocale } from "@/lib/i18n"
import {
  formatClock,
  isRecorded,
  secondsOfDay,
  snapToRecorded,
  type Segment,
} from "@/lib/recordingTime"
import { cn } from "@/lib/utils"

export const SPEEDS = [1, 2, 3, 4, 8]

/** Length of the placeholder clip; wall-clock position wraps with it. */
const CLIP_SECONDS = 600
const JUMP_MS = 10_000

interface Props {
  segments: Segment[]
  /** A new object is a new request: seek there. Also the position the player starts at. */
  seek: { at: Date }
  onPositionChange: (position: Date) => void
}

const BTN =
  "size-10 grid place-items-center rounded-full text-white hover:bg-white/15 disabled:opacity-40 disabled:hover:bg-transparent transition-colors"

/*
 * Position model: an anchor { wall, videoTime } pins a wall-clock moment to a
 * moment of the clip; position = anchor.wall + (currentTime - anchor.videoTime).
 */
export default function RecordingPlayer({ segments, seek, onPositionChange }: Props) {
  const { t, locale } = useT()
  const boxRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const anchor = useRef({ wall: seek.at, videoTime: 0 })
  const lastVideoTime = useRef(0)
  const selected = useRef(seek.at)
  const [position, setPosition] = useState(seek.at)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)

  const recorded = isRecorded(position, segments)

  function move(to: Date) {
    const video = videoRef.current
    if (video) {
      // ponytail: placeholder mp4, replace with hls.js playback session (plan recordings)
      const videoTime = secondsOfDay(to) % CLIP_SECONDS
      video.currentTime = videoTime
      anchor.current = { wall: to, videoTime }
      lastVideoTime.current = videoTime
    }
    setPosition(to)
    onPositionChange(to)
  }

  /** A user-chosen moment: the one Stop comes back to. */
  function select(to: Date) {
    selected.current = to
    move(to)
  }

  function jump(ms: number) {
    const target = snapToRecorded(new Date(position.getTime() + ms), segments)
    if (target) select(target)
  }

  function togglePlay() {
    const video = videoRef.current
    if (!video) return
    if (video.paused) video.play().catch(() => {})
    else video.pause()
  }

  function stop() {
    videoRef.current?.pause()
    move(selected.current)
  }

  function onTimeUpdate() {
    const video = videoRef.current!
    const now = video.currentTime
    // Loop wrap: the clip jumped back, so pin the wall clock where it was.
    if (now < lastVideoTime.current - 1) {
      anchor.current = { wall: position, videoTime: now }
    }
    lastVideoTime.current = now
    const next = new Date(anchor.current.wall.getTime() + (now - anchor.current.videoTime) * 1000)
    setPosition(next)
    onPositionChange(next)
    // Ran off the end of a segment into a gap: nothing to play.
    if (!isRecorded(next, segments)) video.pause()
  }

  function changeSpeed(value: number) {
    setSpeed(value)
    // ponytail: placeholder mp4, replace with hls.js playback session (plan recordings)
    // Real playback opens a new session with rtspScale=value as well as playbackRate.
    if (videoRef.current) videoRef.current.playbackRate = value
  }

  useEffect(() => select(seek.at), [seek])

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
          src="/placeholder/recording-placeholder.mp4"
          muted
          playsInline
          loop
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={onTimeUpdate}
          className="size-full object-contain"
        />
        <span className="absolute left-3 top-3 rounded-full bg-amber-400 px-3 py-1 text-xs font-semibold text-black">
          {t("recordings.placeholder")}
        </span>
        {!recorded && (
          <div
            role="status"
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 text-center"
          >
            <VideoOff size={36} className="text-white/70" />
            <p className="text-sm font-medium">{t("recordings.noRecording")}</p>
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
            disabled={!recorded}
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
