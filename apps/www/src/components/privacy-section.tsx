import { SectionHeader } from "~/components/section-header"

// Each fact is a rule in the repo's `AGENTS.md`, so the page stays true as the code changes.
const FACTS = [
  { title: "No raw IP addresses", body: "The IP gives a country, then Slype drops it." },
  { title: "Bots left out", body: "Known bots never reach a chart." },
  { title: "302 redirects", body: "Browsers never cache an old destination." },
  { title: "Clicks after the redirect", body: "Counting a click never slows a visitor down." },
]

export function PrivacySection() {
  return (
    <section className="py-16 md:py-24">
      <div className="site-container">
        <SectionHeader
          eyebrow="Privacy"
          title="Stats without the tracking."
          subtitle="Four rules in the code."
        />
        <ul className="mt-10 grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
          {FACTS.map(fact => (
            <li key={fact.title} className="border-t-2 border-ink pt-4">
              <h3 className="font-display font-semibold text-ink">{fact.title}</h3>
              <p className="mt-1 text-sm text-ink-secondary">{fact.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
