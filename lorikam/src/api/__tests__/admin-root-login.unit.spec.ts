import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { request, type Server } from "node:http"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createBrowserRouter, redirect } from "react-router-dom"

const SHOP_HOST = "magazin.lorikam.com"
const OTHER_HOST = "api.lorikam.com"

function browserAt(url: string) {
  let location = new URL(url)
  let state: unknown = null

  function updateHistory(value: unknown, _title: string, url?: string | URL | null) {
    state = value
    if (url != null) {
      location = new URL(url, location)
    }
  }

  return {
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    get location() {
      return location
    },
    history: {
      get state() {
        return state
      },
      go: jest.fn(),
      pushState: updateHistory,
      replaceState: updateHistory,
    },
  }
}

function startRouter(host: string, pathname: string) {
  const dashboardDist = dirname(require.resolve("@medusajs/dashboard"))
  const adapter = join(dashboardDist, "lorikam-root-login.cjs")
  const { lorikamDashboardWindow } = require(adapter)
  const browser = browserAt(`https://${host}${pathname}`)
  let authenticated = false
  const router = createBrowserRouter(
    [
      { path: "login" },
      { path: "reset-password" },
      { path: "invite" },
      {
        path: "orders",
        loader: () => (authenticated ? null : redirect("/login")),
      },
    ],
    { basename: "/app", hydrationData: {}, window: lorikamDashboardWindow(browser) }
  )

  return {
    browser,
    router,
    authenticate: () => { authenticated = true },
  }
}

describe("Medusa dashboard login history", () => {
  it("maps login to the shop root and keeps session transitions inside the same host", async () => {
    const { browser, router, authenticate } = startRouter(SHOP_HOST, "/")
    try {
      expect(router.state.location.pathname).toBe("/app/login")
      expect(browser.location.href).toBe(`https://${SHOP_HOST}/`)

      await router.navigate("/orders")
      expect(router.state.location.pathname).toBe("/app/login")
      expect(browser.location.pathname).toBe("/")

      authenticate()
      await router.navigate("/orders", { replace: true })
      expect(browser.location.pathname).toBe("/app/orders")

      await router.navigate("/login")
      expect(browser.location.pathname).toBe("/")

      await router.navigate("/reset-password?token=sample")
      expect(browser.location.pathname + browser.location.search).toBe(
        "/app/reset-password?token=sample"
      )
      await router.navigate("/invite?token=sample")
      expect(browser.location.pathname + browser.location.search).toBe(
        "/app/invite?token=sample"
      )
      await router.navigate("/login?auth_provider=sample#callback", { replace: true })
      expect(browser.location.href).toBe(`https://${SHOP_HOST}/?auth_provider=sample#callback`)
    } finally {
      router.dispose()
    }
  })

  it("keeps the standard login URL on another host", async () => {
    const { browser, router } = startRouter(OTHER_HOST, "/app/login")
    try {
      await router.navigate("/orders")
      expect(browser.location.href).toBe(`https://${OTHER_HOST}/app/login`)
    } finally {
      router.dispose()
    }
  })
})

describe("Medusa admin entry points", () => {
  let rootDirectory: string
  let server: Server

  beforeAll(async () => {
    const express = require("express")
    const loadAdmin = require("@medusajs/medusa/loaders/admin").default
    rootDirectory = await mkdtemp(join(tmpdir(), "lorikam-admin-root-"))
    const adminDir = join(rootDirectory, "public", "admin")
    await mkdir(adminDir, { recursive: true })
    await writeFile(join(adminDir, "index.html"), "<div>admin shell</div>")
    const app = express()
    app.get("/health", (_req: unknown, res: { sendStatus: (status: number) => void }) =>
      res.sendStatus(200)
    )
    await loadAdmin({
      app,
      configModule: { admin: { path: "/app" } },
      rootDirectory,
      plugins: [],
    })
    await new Promise<void>((resolve, reject) => {
      server = app.listen(0, "127.0.0.1", resolve)
      server.once("error", reject)
    })
  }, 30_000)

  afterAll(async () => {
    if (server?.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    if (rootDirectory) {
      await rm(rootDirectory, { recursive: true, force: true })
    }
  })

  function get(path: string, host: string, forwardedHost = host) {
    const address = server.address()
    if (typeof address !== "object" || !address) {
      throw new Error("Local admin test server has no TCP address")
    }
    return new Promise<{ status: number | undefined; location: string | undefined; body: string }>(
      (resolve, reject) => {
        const req = request({
          host: "127.0.0.1",
          port: address.port,
          path,
          headers: { Host: host, "X-Forwarded-Host": forwardedHost },
        }, (res) => {
          let body = ""
          res.setEncoding("utf8")
          res.on("data", (chunk: string) => { body += chunk })
          res.on("end", () => resolve({
            status: res.statusCode,
            location: res.headers.location,
            body,
          }))
          res.on("error", reject)
        })
        req.on("error", reject)
        req.end()
      }
    )
  }

  it("serves the dashboard at the shop root and keeps other entry points available", async () => {
    expect(await get("/", `${SHOP_HOST}:9000`)).toEqual({
      status: 200,
      location: undefined,
      body: "<div>admin shell</div>",
    })
    expect(await get("/app/login?auth_provider=sample", SHOP_HOST)).toMatchObject({
      status: 302,
      location: "/?auth_provider=sample",
    })
    expect((await get("/", OTHER_HOST, SHOP_HOST)).status).toBe(404)
    expect((await get("/app/login", OTHER_HOST)).status).toBe(200)
    expect((await get("/app/reset-password", SHOP_HOST)).status).toBe(200)
    expect((await get("/app/invite", SHOP_HOST)).status).toBe(200)
    expect((await get("/health", SHOP_HOST)).status).toBe(200)
  })
})
