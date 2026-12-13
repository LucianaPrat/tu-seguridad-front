import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import userEvent from "@testing-library/user-event"
import { screen, waitFor, within } from "@testing-library/react"
import RecordingsPage from "./RecordingsPage"
import { formatClock } from "@/lib/recordingTime"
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

vi.mock("hls.js", () => {
  class Hls {
    static isSupported = () => true
    static Events = { ERROR: "hlsError" }
    on = vi.fn()
    loadSource = vi.fn()
    attachMedia = vi.fn()
    destroy = vi.fn()
  }
  return { default: Hls }
})

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

const at = (h: number, m = 0, s = 0) => new Date(2026, 5, 15, h, m, s).toISOString()

const DAY = {
  timezone: "America/Argentina/Buenos_Aires",
  segments: [{ start: at(0), end: at(15) }],
  markers: [{ eventId: "ev-1", at: at(10, 0, 30), level: "intruder" }],
}

let playbackResponse: () => Response

/** Routed by URL: the list and the day query fire in the same commit. */
function routeFetch() {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/recordings?day=")) return json(200, DAY)
    if (url.endsWith("/playback") && init?.method === "POST") return playbackResponse()
    if (url.includes("/playback/")) return new Response(null, { status: 204 })
    return json(200, CAMERAS)
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

const posts = (fetchMock: ReturnType<typeof routeFetch>) =>
  fetchMock.mock.calls.filter(([url, init]) => url.endsWith("/playback") && init?.method === "POST")

describe("RecordingsPage", () => {
  beforeEach(() => {
    // Only the clock: fake timers for everything would stall findBy*.
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(2026, 5, 15, 15, 0, 0))
    // jsdom has no media playback.
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue()
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {})
    useSessionStore.setState({ isLoggedIn: true, accessToken: "token", user: meResponse() })
    routeFetch()
    playbackResponse = () =>
      json(201, {
        sessionId: "s1",
        protocol: "hls",
        url: "http://media/x.m3u8",
        startedAt: at(14, 45),
        scale: 1,
      })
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

  it("renders the markers of the fetched day", async () => {
    const fetchMock = vi.mocked(fetch) as ReturnType<typeof routeFetch>
    renderWithProviders(<RecordingsPage />, { route: "/recordings" })

    expect(await screen.findByRole("button", { name: /10:00:30/ })).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(([url]) =>
        url.includes("/cameras/cam-01/recordings?day=2026-06-15"),
      ),
    ).toBe(true)
  })

  it("opens a playback session at the chosen speed", async () => {
    const user = userEvent.setup()
    const fetchMock = vi.mocked(fetch) as ReturnType<typeof routeFetch>
    renderWithProviders(<RecordingsPage />, { route: "/recordings" })

    await user.click(await screen.findByRole("button", { name: "4x" }))

    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
    const [url, init] = posts(fetchMock)[0]
    expect(url).toContain("/cameras/cam-01/playback")
    expect(JSON.parse(init!.body as string)).toMatchObject({ scale: 4 })
    expect(screen.getByRole("button", { name: "4x" })).toHaveAttribute("aria-pressed", "true")
  })

  it("shows the overlay when there is no footage at that instant", async () => {
    const user = userEvent.setup()
    playbackResponse = () => json(404, { statusCode: 404, code: "NO_RECORDING", message: "none" })
    renderWithProviders(<RecordingsPage />, { route: "/recordings" })

    await user.click(await screen.findByRole("button", { name: "2x" }))

    expect(await screen.findByText("Sin grabación en este momento")).toBeInTheDocument()
  })

  it("says playback is unavailable on a 409", async () => {
    const user = userEvent.setup()
    playbackResponse = () => json(409, { statusCode: 409, code: "CONFLICT", message: "off" })
    renderWithProviders(<RecordingsPage />, { route: "/recordings" })

    await user.click(await screen.findByRole("button", { name: "2x" }))

    expect(await screen.findByText(/no está disponible en este despliegue/)).toBeInTheDocument()
  })

  it("seeks ten seconds before a clicked marker", async () => {
    const user = userEvent.setup()
    renderWithProviders(<RecordingsPage />, { route: "/recordings" })

    await user.click(await screen.findByRole("button", { name: /10:00:30/ }))

    expect(screen.getByRole("timer")).toHaveTextContent(
      formatClock(new Date(2026, 5, 15, 10, 0, 20)),
    )
  })
})
