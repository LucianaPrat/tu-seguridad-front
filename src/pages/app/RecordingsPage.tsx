import { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react"
import AppShell from "@/components/layout/AppShell"
import PageHeader from "@/components/common/PageHeader"
import Badge from "@/components/common/Badge"
import RecordingPlayer from "@/components/recordings/RecordingPlayer"
import RecordingTimeline, { ZOOMS } from "@/components/recordings/RecordingTimeline"
import type { Camera } from "@/api/cameras"
import { useCameras } from "@/hooks/useCameras"
import { useRecordingDay } from "@/hooks/useRecordings"
import type { RecordingDay } from "@/api/recordings"
import { useT } from "@/hooks/useT"
import { dateLocale } from "@/lib/i18n"
import { formatClock, snapToRecorded, startOfDay, timeOnDay } from "@/lib/recordingTime"
import { cn } from "@/lib/utils"

const DAY_MS = 24 * 60 * 60 * 1000

function toInputValue(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function fromInputValue(value: string) {
  const [y, m, d] = value.split("-").map(Number)
  return new Date(y, m - 1, d)
}

const INPUT =
  "px-3 min-h-9 text-base sm:text-sm border rounded-lg bg-card focus:outline-none focus:ring-2 focus:ring-primary/30"

export default function RecordingsPage() {
  const { t } = useT()
  const { data: cameras } = useCameras()
  const [params, setParams] = useSearchParams()
  const [day, setDay] = useState(() => startOfDay(new Date()))

  // Same bucket as CameraLivePage and the dashboard grid.
  const active = (cameras ?? []).filter((c) => c.isConfigured && c.isEnabled)
  const camera = active.find((c) => c.id === params.get("camera")) ?? active[0]

  const today = startOfDay(new Date())
  const isToday = day.getTime() >= today.getTime()
  const shiftDay = (n: number) =>
    setDay(new Date(day.getFullYear(), day.getMonth(), day.getDate() + n))

  function pickCamera(id: string) {
    setParams({ camera: id }, { replace: true })
  }

  return (
    <AppShell>
      <PageHeader title={t("recordings.title")} subtitle={t("recordings.subtitle")} />

      {!camera ? (
        <p className="rounded-2xl border bg-card px-4 py-6 text-sm text-muted-foreground">
          {cameras ? t("recordings.noCameras") : ""}
        </p>
      ) : (
        <div className="flex flex-col gap-4 md:flex-row md:items-start">
          <CameraList cameras={active} currentId={camera.id} onPick={pickCamera} />

          <div className="min-w-0 flex-1 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-lg font-semibold">{camera.name}</h2>
                {camera.location && (
                  <p className="truncate text-sm text-muted-foreground">{camera.location}</p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-label={t("recordings.prevDay")}
                  onClick={() => shiftDay(-1)}
                  className="size-9 grid place-items-center rounded-lg border bg-card hover:border-ring"
                >
                  <ChevronLeft size={16} />
                </button>
                <input
                  type="date"
                  aria-label={t("recordings.day")}
                  value={toInputValue(day)}
                  max={toInputValue(today)}
                  onChange={(e) => e.target.value && setDay(fromInputValue(e.target.value))}
                  className={INPUT}
                />
                <button
                  type="button"
                  aria-label={t("recordings.nextDay")}
                  disabled={isToday}
                  onClick={() => shiftDay(1)}
                  className="size-9 grid place-items-center rounded-lg border bg-card hover:border-ring disabled:opacity-40"
                >
                  <ChevronRight size={16} />
                </button>
                <button
                  type="button"
                  disabled={isToday}
                  onClick={() => setDay(today)}
                  className={cn(INPUT, "font-medium hover:border-ring disabled:opacity-40")}
                >
                  {t("recordings.today")}
                </button>
              </div>
            </div>

            {/* Camera or day changed: remount so position and zoom start over. */}
            <RecordingView key={`${camera.id}|${toInputValue(day)}`} camera={camera} day={day} />
          </div>
        </div>
      )}
    </AppShell>
  )
}

function CameraList({
  cameras,
  currentId,
  onPick,
}: {
  cameras: Camera[]
  currentId: string
  onPick: (id: string) => void
}) {
  const { t } = useT()
  return (
    <>
      <select
        aria-label={t("recordings.cameras")}
        value={currentId}
        onChange={(e) => onPick(e.target.value)}
        className={cn(INPUT, "md:hidden")}
      >
        {cameras.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <nav
        aria-label={t("recordings.cameras")}
        className="hidden md:block w-56 shrink-0 space-y-1 rounded-2xl border bg-card p-2 shadow-sm"
      >
        {cameras.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-current={c.id === currentId ? "true" : undefined}
            onClick={() => onPick(c.id)}
            className={cn(
              "w-full rounded-lg px-3 py-2 text-left transition-colors",
              c.id === currentId ? "bg-primary text-primary-foreground" : "hover:bg-muted",
            )}
          >
            <span className="block truncate text-sm font-medium">{c.name}</span>
            <span
              className={cn(
                "block truncate text-xs",
                c.id === currentId ? "text-primary-foreground/70" : "text-muted-foreground",
              )}
            >
              {c.location ?? t("cameras.channelN", { id: c.externalId })}
            </span>
          </button>
        ))}
      </nav>
    </>
  )
}

/** Fetches the day; the player and timeline mount once there are segments to show. */
function RecordingView({ camera, day }: { camera: Camera; day: Date }) {
  const { t } = useT()
  const { data, isError, refetch } = useRecordingDay(camera.id, toInputValue(day))

  if (isError) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border bg-card px-4 py-6 text-sm text-destructive">
        {t("recordings.loadError")}
        <button
          type="button"
          onClick={() => refetch()}
          className={cn(INPUT, "font-medium text-foreground hover:border-ring")}
        >
          {t("recordings.retry")}
        </button>
      </div>
    )
  }
  if (!data) {
    return (
      <div
        role="status"
        aria-label={t("recordings.loading")}
        className="grid aspect-video place-items-center rounded-2xl border bg-card"
      >
        <Loader2 size={32} className="animate-spin text-muted-foreground" />
      </div>
    )
  }
  return <RecordingDayView camera={camera} day={day} data={data} />
}

function RecordingDayView({
  camera,
  day,
  data,
}: {
  camera: Camera
  day: Date
  data: RecordingDay
}) {
  const { t, locale } = useT()
  const { segments, markers } = data
  const [span, setSpan] = useState(ZOOMS[0].span)
  const [position, setPosition] = useState<Date | null>(null)
  // First recorded moment of the day; for today, the last 15 minutes before now.
  const [seek, setSeek] = useState(() => {
    const isToday = day.getTime() + DAY_MS > Date.now()
    const from = isToday ? new Date(Date.now() - 15 * 60_000) : day
    const at = snapToRecorded(from, segments) ?? segments[0]?.start ?? day
    return { at }
  })

  function goToTime(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = new FormData(event.currentTarget).get("time")
    const at = timeOnDay(day, typeof value === "string" ? value : "")
    if (at) setSeek({ at: snapToRecorded(at, segments) ?? at })
  }

  function seekMarker(at: Date) {
    const before = new Date(at.getTime() - 10_000)
    setSeek({ at: snapToRecorded(before, segments) ?? at })
  }

  return (
    <>
      <RecordingPlayer
        cameraId={camera.id}
        segments={segments}
        seek={seek}
        onPositionChange={setPosition}
      />
      <div className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm">
        <form onSubmit={goToTime} className="flex flex-wrap items-center gap-2">
          <input
            type="time"
            step="1"
            name="time"
            aria-label={t("recordings.goToTime")}
            onFocus={(e) => {
              if (!e.currentTarget.value && position) e.currentTarget.value = formatClock(position)
            }}
            className={INPUT}
          />
          <button type="submit" className={cn(INPUT, "font-medium hover:border-ring")}>
            {t("recordings.go")}
          </button>
        </form>
        <RecordingTimeline
          dayStart={day}
          segments={segments}
          markers={markers}
          position={position}
          onSeek={(at) => setSeek({ at })}
          span={span}
          onSpanChange={setSpan}
        />
      </div>
      <section className="rounded-2xl border bg-card p-4 shadow-sm">
        <h3 className="mb-2 text-sm font-semibold">
          {t("recordings.markers")}
          <span className="ml-2 font-normal text-muted-foreground">
            {day.toLocaleDateString(dateLocale(locale))}
          </span>
        </h3>
        {markers.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("recordings.noMarkers")}</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {markers.map((m) => (
              <li key={m.eventId}>
                <button
                  type="button"
                  onClick={() => seekMarker(m.at)}
                  className="flex min-h-9 items-center gap-2 rounded-lg border px-3 text-sm hover:border-ring"
                >
                  <span className="font-mono tabular-nums">{formatClock(m.at)}</span>
                  <Badge variant={m.level} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}
