import { useRef, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { useT } from "@/hooks/useT"
import {
  DAY_MS,
  formatClock,
  fractionToTime,
  secondsOfDay,
  snapToRecorded,
  timeToFraction,
  zoomWindow,
  type RecordingMarker,
  type Segment,
} from "@/lib/recordingTime"
import { cn } from "@/lib/utils"

const MIN = 60_000

/** Zoom levels: window span and the distance between hour labels. */
export const ZOOMS = [
  { label: "24 h", span: DAY_MS, tick: 180 * MIN },
  { label: "4 h", span: 240 * MIN, tick: 30 * MIN },
  { label: "1 h", span: 60 * MIN, tick: 10 * MIN },
  { label: "15 min", span: 15 * MIN, tick: 2 * MIN },
]

interface Props {
  dayStart: Date
  segments: Segment[]
  markers: RecordingMarker[]
  position: Date | null
  onSeek: (t: Date) => void
  span: number
  onSpanChange: (span: number) => void
}

const pct = (f: number) => `${f * 100}%`

export default function RecordingTimeline({
  dayStart,
  segments,
  markers,
  position,
  onSeek,
  span,
  onSpanChange,
}: Props) {
  const { t } = useT()
  const barRef = useRef<HTMLDivElement>(null)
  // null = the window follows the position; set by the pan buttons until the next seek or zoom.
  const [panCenter, setPanCenter] = useState<Date | null>(null)
  // Time under the pointer while hovering or dragging; `dragging` is the drag in progress.
  const [pointer, setPointer] = useState<Date | null>(null)
  const [dragging, setDragging] = useState(false)

  const center = panCenter ?? position ?? new Date(dayStart.getTime() + DAY_MS / 2)
  const win = zoomWindow(dayStart, center, span)
  const frac = (d: Date) => timeToFraction(d, win.start, win.end)
  const zoom = ZOOMS.find((z) => z.span === span) ?? ZOOMS[0]

  const ticks: Date[] = []
  const first = Math.ceil((win.start.getTime() - dayStart.getTime()) / zoom.tick) * zoom.tick
  for (let ms = dayStart.getTime() + first; ms <= win.end.getTime(); ms += zoom.tick) {
    ticks.push(new Date(ms))
  }

  function timeAt(clientX: number) {
    const rect = barRef.current!.getBoundingClientRect()
    return fractionToTime((clientX - rect.left) / rect.width, win.start, win.end)
  }

  function seek(target: Date | null) {
    if (!target) return
    setPanCenter(null)
    onSeek(target)
  }

  function pan(direction: 1 | -1) {
    setPanCenter(new Date(center.getTime() + (direction * span) / 2))
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
    if (!position) return
    event.preventDefault()
    const step = (event.shiftKey ? 60_000 : 10_000) * (event.key === "ArrowRight" ? 1 : -1)
    seek(snapToRecorded(new Date(position.getTime() + step), segments))
  }

  const pointerFrac = pointer ? frac(pointer) : 0

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label={t("recordings.zoom")} className="flex flex-wrap gap-1">
          {ZOOMS.map((z) => (
            <button
              key={z.label}
              type="button"
              aria-pressed={z.span === span}
              onClick={() => {
                setPanCenter(null)
                onSpanChange(z.span)
              }}
              className={cn(
                "px-3 min-h-9 rounded-lg border text-sm font-medium transition-colors",
                z.span === span
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-card text-muted-foreground hover:border-ring",
              )}
            >
              {z.label}
            </button>
          ))}
        </div>
        {span < DAY_MS && (
          <div className="flex gap-1">
            <button
              type="button"
              aria-label={t("recordings.panBack")}
              onClick={() => pan(-1)}
              className="size-9 grid place-items-center rounded-lg border bg-card hover:border-ring"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              aria-label={t("recordings.panForward")}
              onClick={() => pan(1)}
              className="size-9 grid place-items-center rounded-lg border bg-card hover:border-ring"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>

      <div className="pt-7">
        <div
          ref={barRef}
          role="slider"
          tabIndex={0}
          aria-label={t("recordings.timeline")}
          aria-valuemin={0}
          aria-valuemax={86400}
          aria-valuenow={Math.round(position ? secondsOfDay(position) : 0)}
          aria-valuetext={position ? formatClock(position) : ""}
          onKeyDown={onKeyDown}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture?.(e.pointerId)
            setDragging(true)
            setPointer(timeAt(e.clientX))
          }}
          onPointerMove={(e) => setPointer(timeAt(e.clientX))}
          onPointerUp={(e) => {
            if (!dragging) return
            setDragging(false)
            seek(snapToRecorded(timeAt(e.clientX), segments))
          }}
          onPointerCancel={() => setDragging(false)}
          onPointerLeave={() => !dragging && setPointer(null)}
          className="relative h-12 rounded-lg border bg-muted cursor-pointer touch-none select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          style={{
            // Gaps read as striped: this shows through wherever no segment is painted.
            backgroundImage:
              "repeating-linear-gradient(135deg, transparent 0 5px, rgb(0 0 0 / 0.07) 5px 10px)",
          }}
        >
          {segments.map((s) => {
            const a = frac(s.start)
            const b = frac(s.end)
            if (b <= a) return null
            return (
              <div
                key={s.start.getTime()}
                className="absolute inset-y-0 bg-primary/35"
                style={{ left: pct(a), width: pct(b - a) }}
              />
            )
          })}

          {markers.map((m) => {
            const inside = m.at >= win.start && m.at <= win.end
            if (!inside) return null
            return (
              <div
                key={m.at.getTime()}
                className={cn(
                  "absolute top-1 bottom-1 w-0.5 -translate-x-1/2 rounded-full",
                  m.level === "intruso" ? "bg-intruso" : "bg-sospechoso",
                )}
                style={{ left: pct(frac(m.at)) }}
              />
            )
          })}

          {position && position >= win.start && position <= win.end && (
            <div
              className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-foreground"
              style={{ left: pct(frac(position)) }}
            >
              <div className="absolute -top-1 left-1/2 size-2.5 -translate-x-1/2 rounded-full bg-foreground" />
            </div>
          )}

          {pointer && (
            <>
              <div
                className="absolute inset-y-0 w-px -translate-x-1/2 bg-foreground/50"
                style={{ left: pct(pointerFrac) }}
              />
              <div
                className="absolute -top-8 -translate-x-1/2 rounded bg-foreground px-1.5 py-0.5 text-xs font-mono tabular-nums text-background pointer-events-none"
                style={{ left: pct(pointerFrac) }}
              >
                {formatClock(pointer)}
              </div>
            </>
          )}
        </div>

        <div className="relative mt-1 h-4 text-[11px] text-muted-foreground" aria-hidden="true">
          {ticks.map((d, i) => (
            <span
              key={d.getTime()}
              className={cn("absolute -translate-x-1/2 tabular-nums", i % 2 && "hidden sm:block")}
              style={{ left: pct(frac(d)) }}
            >
              {formatClock(d).slice(0, 5)}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
