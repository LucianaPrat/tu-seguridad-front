import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import userEvent from "@testing-library/user-event"
import { screen, within } from "@testing-library/react"
import RecordingsPage from "./RecordingsPage"
import { getMockRecordingDay } from "@/data/mockRecordings"
import { formatClock, snapToRecorded } from "@/lib/recordingTime"
import { meResponse } from "@/test/fixtures"
import { renderWithProviders } from "@/test/renderWithProviders"
import { useSessionStore } from "@/stores/sessionStore"

function camera(id: string, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    externalId: id,
    name,
    location: null,
    status: "online",
    isConfigured: true,
    isEnabled: true,
    monitorMode: "full",
    alertType: "intruder",
    lastSnapshotAt: null,
    latestSnapshotUrl: null,
    ...overrides,
  }
}

const CAMERAS = [
  camera("cam-01", "Frente"),
  camera("cam-02", "Patio"),
  camera("cam-03", "Apagada", { isEnabled: false }),
  camera("cam-04", "Sin configurar", { isConfigured: false }),
]

describe("RecordingsPage", () => {
  beforeEach(() => {
    // Only the clock: fake timers for everything would stall findBy*.
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(2026, 5, 15, 15, 0, 0))
    // jsdom has no media playback.
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue()
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {})
    useSessionStore.setState({ isLoggedIn: true, accessToken: "token", user: meResponse() })
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify(CAMERAS), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("lists only active cameras", async () => {
    renderWithProviders(<RecordingsPage />, { route: "/recordings" })

    const list = await screen.findByRole("navigation", { name: "Cámaras" })
    expect(within(list).getByRole("button", { name: /Frente/ })).toBeInTheDocument()
    expect(within(list).getByRole("button", { name: /Patio/ })).toBeInTheDocument()
    expect(within(list).queryByText("Apagada")).not.toBeInTheDocument()
    expect(within(list).queryByText("Sin configurar")).not.toBeInTheDocument()
  })

  it("applies the chosen speed to the video", async () => {
    const user = userEvent.setup()
    const { container } = renderWithProviders(<RecordingsPage />, { route: "/recordings" })

    await user.click(await screen.findByRole("button", { name: "4x" }))

    expect(container.querySelector("video")!.playbackRate).toBe(4)
    expect(screen.getByRole("button", { name: "4x" })).toHaveAttribute("aria-pressed", "true")
  })

  it("seeks ten seconds before a clicked marker", async () => {
    const user = userEvent.setup()
    renderWithProviders(<RecordingsPage />, { route: "/recordings" })

    const { segments, markers } = getMockRecordingDay("cam-01", new Date())
    const marker = markers[0]
    const expected = snapToRecorded(new Date(marker.at.getTime() - 10_000), segments) ?? marker.at

    await user.click(
      await screen.findByRole("button", { name: new RegExp(formatClock(marker.at)) }),
    )

    expect(screen.getByRole("timer")).toHaveTextContent(formatClock(expected))
  })
})
