import { request } from "@/lib/http"
import { z } from "zod"
import { ALERT_FROM_API } from "@/api/cameras"
import type { RecordingMarker, Segment } from "@/lib/recordingTime"

/*
 * Recorded days and playback sessions. The server keeps one session per user:
 * creating a new one kills the previous, so a seek needs no explicit delete.
 */

export const PLAYBACK_SCALES = [1, 2, 3, 4, 8, 16] as const

const recordingDaySchema = z.object({
  timezone: z.string(),
  segments: z.array(z.object({ start: z.string(), end: z.string() })),
  markers: z.array(
    z.object({
      eventId: z.string(),
      at: z.string(),
      level: z.enum(["intruder", "suspicious"]),
    }),
  ),
})

const playbackSessionSchema = z.object({
  sessionId: z.string(),
  protocol: z.literal("hls"),
  url: z.string(),
  startedAt: z.string(),
  scale: z.number(),
})

export interface RecordingDay {
  timezone: string
  segments: Segment[]
  markers: RecordingMarker[]
}

export interface PlaybackSession {
  sessionId: string
  url: string
  startedAt: Date
  scale: number
}

/** `day` is a local `YYYY-MM-DD`. */
export async function getRecordingDay(cameraId: string, day: string): Promise<RecordingDay> {
  const data = recordingDaySchema.parse(
    await request<unknown>(`/cameras/${cameraId}/recordings?day=${day}`),
  )
  return {
    timezone: data.timezone,
    segments: data.segments.map((s) => ({ start: new Date(s.start), end: new Date(s.end) })),
    markers: data.markers.map((m) => ({
      eventId: m.eventId,
      at: new Date(m.at),
      level: ALERT_FROM_API[m.level],
    })),
  }
}

/** 404 `NO_RECORDING` = nothing recorded at `at`; 409 = streaming off or camera disabled. */
export async function createPlaybackSession(
  cameraId: string,
  at: Date,
  scale: number,
): Promise<PlaybackSession> {
  const data = playbackSessionSchema.parse(
    await request<unknown>(`/cameras/${cameraId}/playback`, {
      method: "POST",
      body: { at: at.toISOString(), scale },
    }),
  )
  return { ...data, startedAt: new Date(data.startedAt) }
}

export async function deletePlaybackSession(sessionId: string): Promise<void> {
  await request<void>(`/playback/${sessionId}`, { method: "DELETE" })
}
