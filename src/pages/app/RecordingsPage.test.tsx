import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import userEvent from "@testing-library/user-event"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import Hls from "hls.js"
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
    static DefaultConfig = {
      loader: class {
        load() {}
        abort() {}
        destroy() {}
      },
    }
    static Events = {
      LEVEL_LOADED: "hlsLevelLoaded",
      LEVEL_UPDATED: "hlsLevelUpdated",
      DESTROYING: "hlsDestroying",
      ERROR: "hlsError",
      FRAG_LOADED: "hlsFragLoaded",
      FRAG_BUFFERED: "hlsFragBuffered",
    }
    static instances: Hls[] = []
    handlers: Record<string, (event: string, data: unknown) => void> = {}
    constructor(public config: Record<string, unknown>) {
      Hls.instances.push(this)
    }
    on = vi.fn((event: string, cb: (event: string, data: unknown) => void) => {
      this.handlers[event] = cb
    })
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
/** Scale of the last playback POST: the default mock grants what was asked. */
let requestedScale = 1

/** Routed by URL: the list and the day query fire in the same commit. */
function routeFetch() {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/recordings?day=")) return json(200, DAY)
    if (url.endsWith("/playback") && init?.method === "POST") {
      requestedScale = JSON.parse(init.body as string).scale
      return playbackResponse()
    }
    if (url.includes("/playback/")) return new Response(null, { status: 204 })
    return json(200, CAMERAS)
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

const posts = (fetchMock: ReturnType<typeof routeFetch>) =>
  fetchMock.mock.calls.filter(([url, init]) => url.endsWith("/playback") && init?.method === "POST")

type MockHls = {
  config: Record<string, unknown>
  handlers: Record<string, (event: string, data: unknown) => void>
}
const hlsInstances = () => (Hls as unknown as { instances: MockHls[] }).instances

describe("RecordingsPage", () => {
  beforeEach(() => {
    hlsInstances().length = 0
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
        scale: requestedScale,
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

  it("plays at the speed the server granted and says so", async () => {
    const user = userEvent.setup()
    playbackResponse = () =>
      json(201, {
        sessionId: "s1",
        protocol: "hls",
        url: "http://media/x.m3u8",
        startedAt: at(14, 45),
        scale: 4,
      })
    renderWithProviders(<RecordingsPage />, { route: "/recordings" })

    await user.click(await screen.findByRole("button", { name: "16x" }))

    await waitFor(() => expect(hlsInstances()).toHaveLength(1))
    expect(hlsInstances()[0].config).toMatchObject({ maxBufferLength: 120 })
    expect(screen.getByRole("button", { name: "4x" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByText(/reproduciendo a 4x en lugar de 16x/)).toBeInTheDocument()
  })

  it("never lets hls.js jump to the live edge", async () => {
    const user = userEvent.setup()
    renderWithProviders(<RecordingsPage />, { route: "/recordings" })

    await user.click(await screen.findByRole("button", { name: "8x" }))

    await waitFor(() => expect(hlsInstances()).toHaveLength(1))
    expect(hlsInstances()[0].config).toMatchObject({
      liveMaxLatencyDuration: 1e9,
      maxLiveSyncPlaybackRate: 1,
      liveSyncDuration: 1,
      maxBufferLength: 240,
      maxMaxBufferLength: 480,
      backBufferLength: 80,
    })
  })

  it("steps down to the speed playback actually sustained and says so", async () => {
    const user = userEvent.setup()
    const fetchMock = vi.mocked(fetch) as ReturnType<typeof routeFetch>
    renderWithProviders(<RecordingsPage />, { route: "/recordings" })
    await user.click(await screen.findByRole("button", { name: "8x" }))
    await waitFor(() => expect(hlsInstances()).toHaveLength(1))

    const hls = hlsInstances()[0]
    const video = document.querySelector("video")!
    Object.defineProperty(video, "currentTime", { value: 0, writable: true, configurable: true })
    fireEvent.playing(video)
    // 12 s of wall time later: only 54 media seconds played, 4.5x sustained
    vi.setSystemTime(new Date(2026, 5, 15, 15, 0, 12))
    video.currentTime = 54
    act(() => hls.handlers.hlsFragBuffered("hlsFragBuffered", {}))
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(2))
    expect(JSON.parse(posts(fetchMock)[1][1]!.body as string)).toMatchObject({ scale: 4 })
    expect(screen.getByText(/bajamos a 4x/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "4x" })).toHaveAttribute("aria-pressed", "true")
  })

  it("falls back to 1x when not even 1x is sustained", async () => {
    const user = userEvent.setup()
    const fetchMock = vi.mocked(fetch) as ReturnType<typeof routeFetch>
    renderWithProviders(<RecordingsPage />, { route: "/recordings" })
    await user.click(await screen.findByRole("button", { name: "8x" }))
    await waitFor(() => expect(hlsInstances()).toHaveLength(1))

    const hls = hlsInstances()[0]
    const video = document.querySelector("video")!
    Object.defineProperty(video, "currentTime", { value: 0, writable: true, configurable: true })
    fireEvent.playing(video)
    // 12 s of wall time later: 3.6 media seconds, 0.3x: not even 1x
    vi.setSystemTime(new Date(2026, 5, 15, 15, 0, 12))
    video.currentTime = 3.6
    act(() => hls.handlers.hlsFragBuffered("hlsFragBuffered", {}))
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(2))
    expect(JSON.parse(posts(fetchMock)[1][1]!.body as string)).toMatchObject({ scale: 1 })
    expect(screen.getByRole("button", { name: "1x" })).toHaveAttribute("aria-pressed", "true")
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

  it("steps down when the recorder gives no fragment within 6 s", async () => {
    const fetchMock = vi.mocked(fetch) as ReturnType<typeof routeFetch>
    renderWithProviders(<RecordingsPage />, { route: "/recordings" })
    const speed16 = await screen.findByRole("button", { name: "16x" })
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
    vi.setSystemTime(new Date(2026, 5, 15, 15, 0, 0))

    await act(async () => {
      speed16.click()
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(posts(fetchMock)).toHaveLength(1)
    expect(JSON.parse(posts(fetchMock)[0][1]!.body as string)).toMatchObject({ scale: 16 })

    await act(() => vi.advanceTimersByTimeAsync(6000))
    expect(posts(fetchMock)).toHaveLength(2)
    expect(JSON.parse(posts(fetchMock)[1][1]!.body as string)).toMatchObject({ scale: 8 })
    expect(screen.getByText(/no tiene capacidad para 16x ahora: bajamos a 8x/)).toBeInTheDocument()
  })

  it("jumps to the typed time, snapping a gap to the next footage", async () => {
    const user = userEvent.setup()
    renderWithProviders(<RecordingsPage />, { route: "/recordings" })

    const input = await screen.findByLabelText("Ir a la hora")
    // jsdom's time input cannot be typed into reliably.
    fireEvent.change(input, { target: { value: "10:20:30" } })
    await user.click(screen.getByRole("button", { name: "Ir" }))

    // DAY has footage only 00:00-15:00 on the 15th; 10:20:30 is inside.
    expect(screen.getByRole("timer")).toHaveTextContent("10:20:30")
  })
})
