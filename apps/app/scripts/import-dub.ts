import { parseArgs } from "node:util"
import { db } from "@wend/database"
import { BETTER_AUTH_URL, DUB_API_KEYS } from "~/server/env"
import { createDubClient, type DubSnapshot, parseDubApiKeys } from "~/server/importers/dub/client"
import type { ImportReport } from "~/server/importers/dub/plan"
import { previewDubImport } from "~/server/importers/dub/run"

const { values } = parseArgs({ options: { workspace: { type: "string" } } })

if (DUB_API_KEYS.length === 0) {
  throw new Error("DUB_API_KEYS is not set. Use one Dub API key per workspace, comma-separated.")
}

if (values.workspace && DUB_API_KEYS.length > 1) {
  throw new Error("--workspace compares one Dub workspace, so pass a single key.")
}

function sum(numbers: number[]) {
  return numbers.reduce((total, value) => total + value, 0)
}

function printProblems(title: string, problems: { shortLink: string; reason: string }[]) {
  if (problems.length > 0) {
    console.log(`  ${title}:`)
  }

  for (const { shortLink, reason } of problems) {
    console.log(`    ${shortLink}: ${reason}`)
  }
}

function printReport(report: ImportReport) {
  console.log(`\n${report.workspace?.name ?? "Unnamed workspace"} (${report.workspace?.slug})`)
  console.log(`  Rows from Dub: ${report.dubRows}`)

  for (const domain of report.domains) {
    console.log(
      `  ${domain.action} ${domain.hostname}: ${domain.activeLinks} active, ${domain.archivedLinks} archived, ${domain.linkClicks} link clicks, ${domain.rootClicks ?? "unknown"} root clicks`,
    )
  }

  for (const { hostname, reason, links, clicks } of report.skippedDomains) {
    console.log(`  skip ${hostname}: ${links} links, ${clicks} clicks. ${reason}`)
  }

  const { create, updateClicks, unchanged } = report.links

  console.log(`  Links: ${create} to create, ${updateClicks} to update, ${unchanged} unchanged`)
  console.log(`  Tags: ${report.tags.create} to create, ${report.tags.existing} in Wend`)
  printProblems("Collisions", report.collisions)
  printProblems("Invalid", report.invalid)

  for (const { shortLink, clicks, reason } of report.archived) {
    console.log(`  Imports as archived: ${shortLink} (${clicks} clicks). ${reason}`)
  }

  for (const shortLink of report.repaired) {
    console.log(`  Destination repaired, so check it by hand: ${shortLink}`)
  }

  for (const [feature, shortLinks] of Object.entries(report.unsupported)) {
    console.log(`  Uses ${feature}, which Wend lacks: ${shortLinks.join(", ")}`)
  }
}

function getSlugsReusedAcrossDomains(snapshots: DubSnapshot[], reports: ImportReport[]) {
  const hostnames = new Set(
    reports.flatMap(report => report.domains.map(domain => domain.hostname)),
  )
  const domainsBySlug = new Map<string, Set<string>>()

  for (const link of snapshots.flatMap(snapshot => snapshot.links)) {
    if (hostnames.has(link.domain) && link.key !== "_root") {
      const slug = link.key.toLowerCase()

      domainsBySlug.set(slug, (domainsBySlug.get(slug) ?? new Set()).add(link.domain))
    }
  }

  return [...domainsBySlug.values()].filter(domains => domains.size > 1).length
}

async function getWorkspaceId() {
  if (!values.workspace) {
    return null
  }

  const workspace = await db.workspace.findUnique({ where: { slug: values.workspace } })

  if (!workspace) {
    throw new Error(`No Wend workspace has the slug ${values.workspace}.`)
  }

  return workspace.id
}

const workspaceId = await getWorkspaceId()
const dashboardHostname = BETTER_AUTH_URL && new URL(BETTER_AUTH_URL).hostname
const snapshots: DubSnapshot[] = []
const reports: ImportReport[] = []

for (const apiKey of parseDubApiKeys(DUB_API_KEYS)) {
  const snapshot = await createDubClient({ apiKey, fetch }).getSnapshot()

  snapshots.push(snapshot)
  reports.push(await previewDubImport({ db, snapshot, workspaceId, dashboardHostname }))
}

reports.forEach(printReport)

const domains = reports.flatMap(report => report.domains)
const skipped = reports.flatMap(report => report.skippedDomains)
const rootRows = domains.filter(domain => domain.rootClicks !== null).length

console.log("\nTotal")
console.log(`  Rows from Dub: ${sum(reports.map(report => report.dubRows))}`)
console.log(`  Domains to import: ${domains.length}`)
console.log(`  Active links: ${sum(domains.map(domain => domain.activeLinks))}`)
console.log(`  Archived links: ${sum(domains.map(domain => domain.archivedLinks))}`)
console.log(`  Root rows, stored on the domain: ${rootRows}`)
console.log(`  Rows skipped with their domain: ${sum(skipped.map(domain => domain.links))}`)
console.log(`  Link clicks: ${sum(domains.map(domain => domain.linkClicks))}`)
console.log(`  Root clicks: ${sum(domains.map(domain => domain.rootClicks ?? 0))}`)
console.log(`  Clicks skipped with their domain: ${sum(skipped.map(domain => domain.clicks))}`)
console.log(`  Collisions: ${sum(reports.map(report => report.collisions.length))}`)
console.log(`  Invalid: ${sum(reports.map(report => report.invalid.length))}`)
console.log(`  Slugs reused across domains: ${getSlugsReusedAcrossDomains(snapshots, reports)}`)
console.log(
  `  Domains with no root URL from Dub: ${reports.flatMap(report => report.domainsWithoutRootUrl).join(", ") || "none"}`,
)
console.log("\nDry run: nothing was written to Dub or to Wend.")
console.log(
  "A rerun brings back any imported link you renamed or deleted in Wend, under its old slug.",
)

await db.$disconnect()
