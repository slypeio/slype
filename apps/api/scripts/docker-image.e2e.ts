// Builds the Docker image and tests it the way a self-hoster runs it: with only `DATABASE_URL` and
// the app's own secrets, against an empty database. Run it with `bun run test:docker`. It creates
// its own database on the server in `DATABASE_URL`, and removes everything it creates. With
// `SLYPE_IMAGE` set, it tests that image instead of building one, and leaves it in place, so CI can
// publish the image it tested.
import { strict as assert } from "node:assert"
import { connect, type Socket } from "node:net"
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { startConnection } from "@underpin/mcp/testing/oauth"
import { sum } from "@underpin/utils"
import { $, Glob, SQL } from "bun"

const { DATABASE_URL } = Bun.env
// An empty variable counts as unset, as it does for the app.
const givenImage = Bun.env.SLYPE_IMAGE === "" ? undefined : Bun.env.SLYPE_IMAGE

const API_PORT = 6771
const DASHBOARD_HOSTNAME = "dashboard.localhost"
const SHORT_HOSTNAME = "short.test"
const DESTINATION = "https://example.com/from-the-docker-test"
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36"
const COUNTRY_DATABASE_PATH = "/app/data/country.mmdb"
const HEALTHY_TIMEOUT_MS = 90_000
// A Highseat site id, such as `site_abc123`. The tracker code holds only the bare prefix.
const SITE_ID_PATTERN = "site_[A-Za-z0-9]"
const STOP_TIMEOUT_MS = 10_000 // The default wait of `docker stop` before it sends SIGKILL.

if (!DATABASE_URL) {
  throw new Error("DATABASE_URL is not set. Run `cp .env.example .env`, or set the variable.")
}

const runId = crypto.randomUUID().replaceAll("-", "").slice(0, 12)
const image = givenImage ?? `slype-image-test:${runId}`
const container = `slype-image-test-${runId}`
const databaseName = `slype_image_test_${runId}`

const server = new SQL(DATABASE_URL)
const databaseUrl = new URL(DATABASE_URL)
databaseUrl.pathname = `/${databaseName}`
const database = new SQL(databaseUrl.toString())

// The container reaches a Postgres published on this machine through the Docker host.
const containerDatabaseUrl = new URL(databaseUrl)
containerDatabaseUrl.hostname = "host.docker.internal"

let baseUrl = ""

function log(message: string) {
  console.log(`[docker test] ${message}`)
}

function inspect(format: string) {
  return $`docker inspect --format ${format} ${container}`.quiet().text()
}

function execute(command: string[]) {
  return $`docker exec ${container} ${command}`.quiet().text()
}

function request(hostname: string, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set("host", hostname)

  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  })
}

/** Waits for the image's own health check, and fails at once if the container exits. */
async function waitUntilHealthy() {
  const deadline = Date.now() + HEALTHY_TIMEOUT_MS

  while (Date.now() < deadline) {
    const [state, health] = (await inspect("{{.State.Status}} {{.State.Health.Status}}"))
      .trim()
      .split(" ")

    if (state !== "running") {
      throw new Error(`The container stopped during boot. Its state is ${state}.`)
    }

    if (health === "healthy") {
      const port = await $`docker port ${container} ${API_PORT}/tcp`.quiet().text()
      baseUrl = `http://${port.trim().split("\n")[0]}`
      return
    }

    await Bun.sleep(500)
  }

  throw new Error(`The container was not healthy after ${HEALTHY_TIMEOUT_MS} ms.`)
}

async function startContainer() {
  await $`docker run --detach --name ${container} --publish 127.0.0.1::${API_PORT} --add-host host.docker.internal:host-gateway --env DATABASE_URL --env BETTER_AUTH_SECRET --env BETTER_AUTH_URL ${image}`
    .env({
      ...Bun.env,
      DATABASE_URL: containerDatabaseUrl.toString(),
      BETTER_AUTH_SECRET: crypto.randomUUID(),
      BETTER_AUTH_URL: `http://${DASHBOARD_HOSTNAME}`,
    })
    .quiet()

  await waitUntilHealthy()
}

async function checkContainerSetup() {
  const environment = await inspect("{{json .Config.Env}}")

  assert.doesNotMatch(environment, /CLOUDFLARE|STRIPE|GOOGLE|HIGHSEAT/)
  assert.notEqual((await execute(["id", "-u"])).trim(), "0", "The container runs as root")
  assert.equal((await execute(["printenv", "NODE_ENV"])).trim(), "production")
  assert.equal((await execute(["cat", "/proc/1/comm"])).trim(), "bun", "Bun is not PID 1")
}

/**
 * A DB-IP outage during the build only leaves the file out, so it must not fail unrelated work. The
 * `::warning` prefix is a GitHub Actions annotation. A file that exists must load.
 */
async function checkCountryDatabase() {
  const { exitCode } = await $`docker exec ${container} test -s ${COUNTRY_DATABASE_PATH}`
    .quiet()
    .nothrow()

  if (exitCode !== 0) {
    console.log("::warning title=Country database::The build could not download the file.")
    return
  }

  const logs = await $`docker logs ${container}`.quiet()

  assert.doesNotMatch(`${logs.stderr.toString()}${logs.stdout.toString()}`, /No country database/)
}

function runPrisma(command: string[]) {
  return $`docker exec --workdir /app/packages/database ${container} bun run prisma ${command}`
    .quiet()
    .nothrow()
}

const REPO_ROOT = new URL("../../..", import.meta.url)

interface Manifest {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}

async function readDependencies(path: string) {
  const { dependencies = {}, devDependencies = {} } = (await Bun.file(
    new URL(path, REPO_ROOT),
  ).json()) as Manifest

  return [...Object.keys(dependencies), ...Object.keys(devDependencies)]
}

/**
 * The marketing site in `apps/www` runs on Cloudflare, so the image carries none of it: no file
 * from its folder, none of the packages only it uses, and none of its code in the server bundle.
 * `.dockerignore` lets only its manifest into the build, for `bun install --frozen-lockfile`.
 */
async function checkNoMarketingSite() {
  const otherManifests = new Glob("{apps,packages}/*/package.json")
  const shared = new Set<string>()

  for await (const path of otherManifests.scan(REPO_ROOT.pathname)) {
    if (path === "apps/www/package.json") {
      continue
    }
    for (const name of await readDependencies(path)) {
      shared.add(name)
    }
  }

  const siteOnly = (await readDependencies("apps/www/package.json")).filter(
    name => !shared.has(name),
  )
  // Each top-level package, such as `zod` or `@underpin/ui`, and each copy in Bun's store, such
  // as `@underpin+ui@2.23.0`.
  const listing = await execute([
    "sh",
    "-c",
    "cd /app/node_modules && ls -d * @*/* .bun/* 2>/dev/null || true",
  ])
  const installed = listing.split("\n").map(entry => entry.replace(/^\.bun\//, ""))
  const found = siteOnly.filter(name =>
    installed.some(entry => entry === name || entry.startsWith(`${name.replace("/", "+")}@`)),
  )

  assert.ok(siteOnly.length > 0, "The site's manifest names no package of its own")
  assert.deepEqual(found, [], `The image holds the site's packages: ${found.join(", ")}`)

  const siteFiles = await $`docker exec ${container} find / -xdev -path "*/apps/www*"`
    .quiet()
    .nothrow()

  assert.equal(siteFiles.stdout.toString().trim(), "", "The image holds files from apps/www")

  const bundle = await execute(["cat", "/app/server.js"])

  assert.doesNotMatch(bundle, /cloud-waitlist|challenges\.cloudflare\.com/)
}

/** Operators recover with these commands, and only the boot runs `migrate deploy`. */
async function checkMigrateCommands() {
  const status = await runPrisma(["migrate", "status"])

  assert.equal(status.exitCode, 0, status.stderr.toString())
  assert.match(status.stdout.toString(), /Database schema is up to date/)

  const migrations = await execute(["ls", "/app/packages/database/prisma/migrations"])
  const [migration = ""] = migrations.split("\n")

  // `resolve` refuses a migration that succeeded, and that answer needs a working command.
  const resolve = await runPrisma(["migrate", "resolve", "--applied", migration])

  assert.match(`${resolve.stderr.toString()}${resolve.stdout.toString()}`, /P3008/)
}

/** The health check reports the commit the image was built from, and nothing when it has none. */
async function checkHealthEndpoint() {
  const response = await request(DASHBOARD_HOSTNAME, "/api/health")
  const environment = await inspect("{{json .Config.Env}}")
  const revision = (JSON.parse(environment) as string[])
    .find(variable => variable.startsWith("REVISION="))
    ?.slice("REVISION=".length)

  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), revision ? { status: "ok", revision } : { status: "ok" })
}

/** Loads the sign-in page the way a browser does: the page, then the script it names. */
async function checkSignInPage() {
  const page = await request(DASHBOARD_HOSTNAME, "/sign-in")
  const html = await page.text()

  assert.equal(page.status, 200)
  assert.match(page.headers.get("content-type") ?? "", /^text\/html/)
  assert.match(html, /<div id="root"><\/div>/)

  const script = html.match(/<script type="module"[^>]* src="(\/assets\/[^"]+\.js)"/)?.[1]

  assert.ok(script, "The page names no script")

  const asset = await request(DASHBOARD_HOSTNAME, script)

  assert.equal(asset.status, 200)
  assert.match(asset.headers.get("content-type") ?? "", /^text\/javascript/)
  assert.match(asset.headers.get("cache-control") ?? "", /immutable/)
  assert.match(await asset.text(), /sign-in/)
}

/** A deep link opens the app, while `/api` and the short domain keep their own answers. */
async function checkDashboardRoutes() {
  const deepLink = await request(DASHBOARD_HOSTNAME, `/links/${crypto.randomUUID()}`)

  assert.equal(deepLink.status, 200)
  assert.match(await deepLink.text(), /<div id="root"><\/div>/)

  const missingApi = await request(DASHBOARD_HOSTNAME, "/api/missing")

  assert.equal(missingApi.status, 404)
  assert.doesNotMatch(await missingApi.text(), /<div id="root">/)

  const shortDomain = await request(SHORT_HOSTNAME, "/sign-in")

  assert.doesNotMatch(await shortDomain.text(), /<div id="root">/)
}

/**
 * Loads every icon the page and its web manifest name. Vite copies them from `apps/web/public`,
 * so a build context without that folder ships a page whose icons answer 404.
 */
async function checkPublicFiles() {
  async function checkFile(path: string) {
    const response = await request(DASHBOARD_HOSTNAME, path)

    assert.equal(response.status, 200, `The image has no ${path}`)

    return response
  }

  const html = await (await request(DASHBOARD_HOSTNAME, "/")).text()
  const links = html.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)" href="([^"]+)"/g)
  const paths = [...links].map(([, href = ""]) => href)
  const manifestPath = paths.find(path => path.endsWith(".webmanifest"))

  assert.ok(manifestPath, "The page names no web manifest")

  const manifest = await checkFile(manifestPath)
  const { icons } = (await manifest.json()) as { icons: { src: string }[] }

  for (const path of [...paths, ...icons.map(icon => icon.src)]) {
    await (await checkFile(path)).body?.cancel()
  }
}

/**
 * Slype Cloud and every self-hoster run this image, so it must name no Highseat site of its own. The
 * dashboard asks the server instead, and an install with no site set loads no tracker.
 */
async function checkAnalyticsOff() {
  const siteIds = await $`docker exec ${container} grep -rlE ${SITE_ID_PATTERN} /app/dashboard`
    .quiet()
    .nothrow()

  assert.equal(siteIds.exitCode, 1, `A Highseat site id is in ${siteIds.stdout.toString()}`)
  const instance = await callRpc<{ highseatSite: unknown }>("", "instance/get", null)

  assert.equal(instance.highseatSite, null)
}

async function signUp() {
  const response = await request(DASHBOARD_HOSTNAME, "/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: `http://${DASHBOARD_HOSTNAME}` },
    body: JSON.stringify({
      name: "Docker Test",
      email: `${runId}@example.com`,
      password: crypto.randomUUID(),
    }),
  })

  assert.equal(response.status, 200, await response.clone().text())

  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(";")[0])
    .join("; ")
}

async function callRpc<Output>(cookie: string, path: string, input: unknown) {
  const response = await request(DASHBOARD_HOSTNAME, `/api/rpc/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-csrf-token": "orpc", cookie },
    body: JSON.stringify({ json: input }),
  })

  assert.equal(response.status, 200, await response.clone().text())

  const { json } = (await response.json()) as { json: Output }

  return json
}

/** A real domain proves itself through DNS, which this test cannot do for a test hostname. */
async function createVerifiedDomain(cookie: string, workspaceId: string) {
  const { id } = await callRpc<{ id: string }>(cookie, "domains/create", {
    workspaceId,
    hostname: SHORT_HOSTNAME,
  })

  await database`
    UPDATE "Domain"
    SET "verificationStatus" = 'verified', "verifiedAt" = now(), "lastCheckedAt" = now()
    WHERE "id" = ${id}
  `

  return id
}

async function checkMcp(key: string, domainId: string) {
  const client = new Client({ name: "slype-docker-test", version: "1" })
  const transport = new StreamableHTTPClientTransport(new URL("/mcp", baseUrl), {
    requestInit: { headers: { host: DASHBOARD_HOSTNAME, authorization: `Bearer ${key}` } },
  })

  async function call(name: string, args: Record<string, string>) {
    const result = await client.callTool({ name, arguments: args })
    const [block] = result.content
    assert.ok(block?.type === "text" && !result.isError)
    return JSON.parse(block.text)
  }

  try {
    await client.connect(transport)
    const domains = await call("listDomains", {})
    assert.equal(domains[0].id, domainId)
    const links = await call("listLinks", { search: "mcp", domainId })
    assert.equal(links.items[0].slug, "mcp")
    const linkId = links.items[0].id
    const stats = await call("getStats", { report: "link", linkId })
    assert.equal(stats.link.slug, "mcp")
  } finally {
    await client.close()
  }
}

async function createLink(cookie: string) {
  const workspace = await callRpc<{ id: string }>(cookie, "workspaces/create", {
    name: "Docker Test",
    slug: "docker-test",
  })
  const domainId = await createVerifiedDomain(cookie, workspace.id)
  const { key } = await callRpc<{ key: string }>(cookie, "apiKeys/create", {
    workspaceId: workspace.id,
    name: "Docker test",
    scopes: ["links:write", "links:read", "domains:read", "stats:read"],
  })

  const retryKey = crypto.randomUUID()
  function send() {
    return request(DASHBOARD_HOSTNAME, `/api/v1/workspaces/${workspace.id}/links`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${key}`,
        "Idempotency-Key": retryKey,
      },
      body: JSON.stringify({ domainId, slug: "mcp", destination: DESTINATION }),
    })
  }

  const response = await send()
  assert.equal(response.status, 201)
  const original = await response.text()
  log("reading domains, links and stats through MCP")
  await checkMcp(key, domainId)

  const origin = `http://${DASHBOARD_HOSTNAME}`
  const { target, finish } = await startConnection(
    { resource: `${origin}/mcp`, issuer: `${origin}/api/auth` },
    (url, init) => {
      const target = new URL(url)
      assert.equal(target.origin, origin)
      return request(DASHBOARD_HOSTNAME, target.pathname + target.search, init)
    },
  )
  const page = await request(DASHBOARD_HOSTNAME, target.pathname + target.search, {
    headers: { cookie, accept: "text/html" },
  })
  const connect = new URL(page.headers.get("location") ?? "", origin)
  assert.equal(connect.pathname, "/oauth/connect")
  const { redirect } = await callRpc<{ redirect: string }>(cookie, "oauth/decide", {
    query: connect.search.slice(1),
    grants: [
      {
        workspaceId: workspace.id,
        domainId: null,
        scopes: ["links:read", "stats:read", "domains:read"],
      },
    ],
  })
  const tokens = await finish(redirect)
  await checkMcp(tokens.access_token, domainId)

  return async function checkReplay() {
    const replay = await send()
    assert.equal(replay.status, 201)
    assert.equal(replay.headers.get("Idempotent-Replayed"), "true")
    assert.equal(await replay.text(), original)
  }
}

function followLink() {
  return request(SHORT_HOSTNAME, "/mcp", { headers: { "user-agent": BROWSER_USER_AGENT } })
}

async function checkRedirect() {
  const response = await followLink()

  assert.equal(response.status, 302)
  assert.equal(response.headers.get("location"), DESTINATION)
}

/** `better-auth` limits sign-ins only under `NODE_ENV=production`, so this proves that setting. */
async function checkSignInRateLimit() {
  const statuses: number[] = []

  for (let attempt = 0; attempt < 6; attempt++) {
    const response = await request(DASHBOARD_HOSTNAME, "/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: `http://${DASHBOARD_HOSTNAME}` },
      body: JSON.stringify({ email: `${runId}@example.com`, password: "wrong-password" }),
    })

    statuses.push(response.status)
  }

  assert.ok(statuses.includes(429), `No sign-in was limited: ${statuses.join(", ")}`)
}

/**
 * pg-boss creates its schema at start with no setup. Only the jobs a self-hosted install needs are
 * scheduled. The outbox and receipt purges run at startup.
 */
async function checkJobRunner() {
  for (let attempt = 0; attempt < 40; attempt++) {
    const [{ exists }] = await database`SELECT to_regclass('pgboss.job') IS NOT NULL AS exists`

    if (exists) {
      const schedules = await database`SELECT name FROM pgboss.schedule ORDER BY name`
      const [{ count }] = await database`
        SELECT count(DISTINCT name)::int AS count FROM pgboss.job
        WHERE name IN ('outbox-purge', 'receipt-purge') AND state = 'completed'
      `

      if (count === 2) {
        assert.deepEqual(
          schedules.map(({ name }: { name: string }) => name),
          ["domain-checks", "oauth-cleanup", "outbox-purge", "receipt-purge"],
        )
        return
      }
    }

    await Bun.sleep(250)
  }

  assert.fail("The job runner did not complete both cleanup jobs")
}

async function countClicks() {
  const [{ count }] = await database`SELECT count(*)::int AS count FROM "Click"`

  return count as number
}

/** Follows the link until the server stops answering, and counts the redirects it received. */
async function followLinkUntilStopped() {
  let redirects = 0

  try {
    while (true) {
      const response = await followLink()
      assert.equal(response.status, 302)
      redirects++
    }
  } catch (error) {
    if (error instanceof assert.AssertionError) {
      throw error
    }
  }

  return redirects
}

/** Opens a connection and writes `text` to it. An empty `text` leaves it silent. */
function openConnection(text: string) {
  const { hostname, port } = new URL(baseUrl)

  return new Promise<Socket>((resolve, reject) => {
    const socket = connect(Number(port), hostname, () => {
      socket.write(text)
      resolve(socket)
    })

    socket.once("error", reject)
  })
}

async function stopContainer() {
  const startedAt = Date.now()
  await $`docker stop ${container}`.quiet()
  const stopTime = Date.now() - startedAt

  assert.ok(stopTime < STOP_TIMEOUT_MS, "The server ignored SIGTERM until SIGKILL")
  assert.equal((await inspect("{{.State.ExitCode}}")).trim(), "0")

  return stopTime
}

/**
 * Stops the container during live traffic, with nothing to hold up the shutdown. The flush timer
 * cannot run in that time, so the last clicks are saved only by the SIGTERM handler.
 */
async function checkStopKeepsClicks() {
  const clicksBefore = await countClicks()
  const followers = Array.from({ length: 4 }, () => followLinkUntilStopped())

  await Bun.sleep(300)

  const stopTime = await stopContainer()
  const redirects = sum(await Promise.all(followers))
  const saved = (await countClicks()) - clicksBefore

  log(`docker stop took ${stopTime} ms, ${redirects} redirects, ${saved} clicks saved`)

  assert.ok(redirects > 0, "No redirect was served during the stop test")
  // A request can be saved after its response is lost, so more rows than redirects is fine.
  assert.ok(saved >= redirects, `Lost clicks: ${redirects} redirects, ${saved} saved`)
}

/** Browsers and proxies leave connections open, and none of these may outlast the shutdown. */
async function checkStopWithOpenConnections() {
  const connections = await Promise.all([
    openConnection(""),
    openConnection(`GET /api/health HTTP/1.1\r\nHost: ${DASHBOARD_HOSTNAME}\r\n\r\n`),
    openConnection("GET /api/health HTTP/1.1\r\nHost: "),
  ])

  try {
    const stopTime = await stopContainer()

    log(`docker stop took ${stopTime} ms with open connections`)
  } finally {
    for (const connection of connections) {
      connection.destroy()
    }
  }
}

/** A second boot finds every migration applied, and the data survives. */
async function checkRestart() {
  await $`docker start ${container}`.quiet()
  await waitUntilHealthy()
  await checkRedirect()
}

async function runChecks() {
  if (givenImage) {
    log(`testing ${image}`)
  } else {
    log(`building ${image}`)
    await $`docker build --file apps/api/Dockerfile --tag ${image} .`.cwd(REPO_ROOT.pathname)
  }

  await server.unsafe(`CREATE DATABASE "${databaseName}"`)

  log("starting the container against an empty database")
  await startContainer()
  await checkContainerSetup()
  await checkNoMarketingSite()
  await checkCountryDatabase()
  await checkMigrateCommands()
  await checkHealthEndpoint()
  await checkSignInPage()
  await checkDashboardRoutes()
  await checkPublicFiles()
  await checkAnalyticsOff()
  await checkJobRunner()

  log("signing up, creating a link and following its redirect")
  const cookie = await signUp()
  const checkReplay = await createLink(cookie)
  await checkRedirect()
  await checkSignInRateLimit()

  log("stopping the container during live traffic")
  await checkStopKeepsClicks()

  log("restarting the container")
  await checkRestart()
  await checkReplay()

  log("stopping the container with open connections")
  await checkStopWithOpenConnections()
}

async function removeEverything() {
  await $`docker rm --force ${container}`.quiet().nothrow()
  if (!givenImage) {
    await $`docker image rm --force ${image}`.quiet().nothrow()
  }
  await database.close()
  await server.unsafe(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`)
  await server.close()
}

try {
  await runChecks()
  log("passed")
} catch (error) {
  console.error(error)
  console.error("Container logs:")
  await $`docker logs ${container}`.nothrow()
  process.exitCode = 1
} finally {
  await removeEverything()
}
