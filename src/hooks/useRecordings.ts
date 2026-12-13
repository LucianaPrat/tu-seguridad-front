import { useQuery } from "@tanstack/react-query"
import * as recordingsApi from "@/api/recordings"

export { createPlaybackSession, deletePlaybackSession } from "@/api/recordings"

export const recordingKeys = {
  day: (cameraId: string, day: string) => ["cameras", cameraId, "recordings", day] as const,
}

/** `day` is a local `YYYY-MM-DD`. */
export function useRecordingDay(cameraId: string, day: string) {
  return useQuery({
    queryKey: recordingKeys.day(cameraId, day),
    queryFn: () => recordingsApi.getRecordingDay(cameraId, day),
  })
}
