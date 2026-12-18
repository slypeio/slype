import { it } from "bun:test"
import { expectRouterNaming } from "@underpin/orpc"
import { appRouter, restRouter } from "."

it("should follow the API naming convention", () => {
  expectRouterNaming(
    { appRouter, restRouter },
    {
      verbs: { switch: "Changes the session's active workspace. No shared verb means that." },
      singletons: ["instance"],
    },
  )
})
