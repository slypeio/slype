import { createFileRoute } from "@tanstack/react-router"
import { ClosingCta } from "~/components/closing-cta"
import { DubBand } from "~/components/dub-band"
import { FeaturesSection } from "~/components/features-section"
import { Hero } from "~/components/hero"
import { HostingSection } from "~/components/hosting-section"
import { PrivacySection } from "~/components/privacy-section"
import { SelfHostSection } from "~/components/self-host-section"

export const Route = createFileRoute("/")({
  head: () => ({ links: [{ rel: "canonical", href: "https://slype.io" }] }),
  component: HomePage,
})

function HomePage() {
  return (
    <>
      <Hero />
      <FeaturesSection />
      <PrivacySection />
      <SelfHostSection />
      <HostingSection />
      <DubBand />
      <ClosingCta />
    </>
  )
}
