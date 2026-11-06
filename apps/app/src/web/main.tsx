import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

const root = document.querySelector("#root")

if (!root) {
  throw new Error("index.html has no #root element")
}

createRoot(root).render(
  <StrictMode>
    <h1>Wend</h1>
  </StrictMode>,
)
