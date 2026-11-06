import type { ReactNode } from "react"

interface AuthPageProps {
  children: ReactNode
}

/** The page around every step outside the dashboard: the product name, then the card. */
export function AuthPage({ children }: AuthPageProps) {
  return (
    <div className="flex min-h-dvh flex-col items-center gap-6 px-4 pt-[calc(1.5rem+env(safe-area-inset-top))] pb-6 md:pt-24">
      <p className="font-medium text-lg">Wend</p>

      <main id="main" className="flex w-full flex-col items-center">
        {children}
      </main>
    </div>
  )
}
