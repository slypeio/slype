import { createFileRoute, notFound } from "@tanstack/react-router"
import { ButtonLink } from "~/components/button-link"
import { ArrowRightIcon } from "~/components/icons"
import {
  COMPARISONS,
  CUSTOM_DOMAINS_URL,
  DUB_IMPORT_URL,
  GITHUB_URL,
  SELF_HOSTING_URL,
  SITE_URL,
} from "~/lib/links"

const reviewDate = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" })

export const Route = createFileRoute("/compare/$slug")({
  loader: async ({ params }) => {
    const product = COMPARISONS.find(item => item.slug === params.slug)
    if (!product) {
      throw notFound()
    }
    const { COMPARISON_DETAILS } = await import("~/lib/comparisons")
    return { ...product, ...COMPARISON_DETAILS[product.slug] }
  },
  head: ({ loaderData }) => {
    if (!loaderData) {
      return {}
    }
    const { name, slug, summary } = loaderData
    const title = `Slype vs ${name} | Link shorteners compared`
    const url = `${SITE_URL}/compare/${slug}`
    return {
      meta: [
        { title },
        { name: "description", content: summary },
        { property: "og:title", content: title },
        { property: "og:description", content: summary },
        { property: "og:url", content: url },
      ],
      links: [{ rel: "canonical", href: url }],
    }
  },
  component: ComparisonPage,
})

function ComparisonPage() {
  const { name, slug, summary, rows, chooseSlype, chooseCompetitor, migration, reviewed, sources } =
    Route.useLoaderData()
  const isDub = slug === "dub"

  return (
    <article className="site-container">
      <div className="mx-auto max-w-4xl py-14 md:py-20">
        <header className="mx-auto flex max-w-2xl flex-col items-center text-center">
          <h1 className="font-display text-site-display-mobile text-balance text-ink md:text-site-display">
            Slype <span className="text-ink-muted">vs</span> {name}
          </h1>
          <p className="mt-5 text-site-lead-section text-pretty text-ink-secondary md:text-site-lead">
            {summary}
          </p>
          <ButtonLink href={SELF_HOSTING_URL} variant="primary" className="mt-7">
            Self-host with Docker
          </ButtonLink>
        </header>

        <div className="mt-12 overflow-x-auto rounded-2xl border bg-surface md:mt-16">
          <table className="w-full text-left text-site-note text-ink-secondary md:table-fixed md:text-site-body">
            <caption className="sr-only">Self-hosted Slype and {name} features</caption>
            <thead className="border-b text-ink">
              <tr>
                <th
                  scope="col"
                  className="md:w-[30%] px-2 py-3 text-site-label md:text-site-title-small sm:p-5"
                >
                  Feature
                </th>
                <th
                  scope="col"
                  className="bg-brand-subtle px-2 py-3 text-site-label md:text-site-title-small text-brand-ink sm:p-5"
                >
                  Slype
                </th>
                <th
                  scope="col"
                  className="px-2 py-3 text-site-label md:text-site-title-small sm:p-5"
                >
                  {name}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map(([feature, slype, competitor]) => (
                <tr key={feature} className="align-top">
                  <th scope="row" className="px-2 py-3 text-site-label text-ink sm:p-5">
                    {feature}
                  </th>
                  <td className="bg-brand-subtle px-2 py-3 text-ink sm:p-5">{slype}</td>
                  <td className="px-2 py-3 sm:p-5">{competitor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-10 grid gap-8 sm:grid-cols-2 md:mt-14 md:gap-12">
          {[
            ["Slype", chooseSlype],
            [name, chooseCompetitor],
          ].map(([product, reason]) => (
            <section key={product}>
              <h2 className="font-display text-site-subheading text-ink">
                When to choose {product}
              </h2>
              <p className="mt-3 text-site-prose text-ink-secondary">{reason}</p>
            </section>
          ))}
        </div>

        <section className="mt-10 rounded-2xl border bg-surface p-6 md:mt-14 md:p-9">
          <h2 className="font-display text-site-subheading text-ink">
            Moving from {name} to Slype
          </h2>
          {!isDub && (
            <p className="mt-3 text-site-prose text-ink-secondary">
              Slype has no direct importer for {name}. You can recreate links by hand or through the
              API.
            </p>
          )}
          <ol className="mt-5 flex list-decimal flex-col gap-3 pl-5 text-site-body text-ink-secondary marker:text-brand-ink">
            {migration.map(step => (
              <li key={step} className="pl-1">
                {step}
              </li>
            ))}
            {!isDub && (
              <li className="pl-1">
                For a domain you control, verify it in Slype and recreate each path and destination.
                Check for paths that differ only by case. Slype treats them as the same link. Point
                the domain at your server, then test the redirects.
              </li>
            )}
          </ol>
          <a
            href={isDub ? DUB_IMPORT_URL : CUSTOM_DOMAINS_URL}
            className="mt-6 inline-flex items-center gap-1.5 text-site-label text-brand-ink hover:underline"
          >
            {isDub ? "Read the Dub import guide" : "Set up a custom domain"}
            <ArrowRightIcon className="size-3.5" />
          </a>
        </section>

        <aside className="mt-8 text-site-note text-ink-secondary">
          <h2 className="text-site-label text-ink">
            Sources checked on{" "}
            <time dateTime={reviewed}>{reviewDate.format(new Date(reviewed))}</time>
          </h2>
          <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
            {[["Slype on GitHub", GITHUB_URL], ...sources].map(([label, url]) => (
              <li key={url}>
                <a
                  className="underline decoration-current/40 underline-offset-2 hover:text-ink"
                  href={url}
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </article>
  )
}
