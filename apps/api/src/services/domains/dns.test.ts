import { describe, expect, it } from "bun:test"
import { checkVerificationRecord, createDnsResolver, getVerificationRecord } from "./dns"

const WORKSPACE_ID = "0195f3a0-0000-7000-8000-000000000001"
const OTHER_WORKSPACE_ID = "0195f3a0-0000-7000-8000-000000000002"

function createFailingResolver(code: string) {
  return {
    resolveTxt: () => Promise.reject(Object.assign(new Error(`queryTxt ${code}`), { code })),
  }
}

describe("createDnsResolver", () => {
  it("should use a new resolver for each lookup", async () => {
    const answers = [[["first"]], [["second"]]]
    let created = 0

    const resolver = createDnsResolver(() => {
      const answer = answers[created++] ?? []
      return { resolveTxt: () => Promise.resolve(answer) }
    })

    expect(await resolver.resolveTxt("_slype-challenge.go.acme.com")).toEqual([["first"]])
    expect(await resolver.resolveTxt("_slype-challenge.go.acme.com")).toEqual([["second"]])
    expect(created).toBe(2)
  })
})

describe("getVerificationRecord", () => {
  it("should name a TXT record under the hostname", () => {
    expect(getVerificationRecord(WORKSPACE_ID, "go.acme.com")).toMatchObject({
      type: "TXT",
      name: "_slype-challenge.go.acme.com",
    })
  })

  it("should give each workspace a different value", () => {
    const first = getVerificationRecord(WORKSPACE_ID, "go.acme.com")
    const second = getVerificationRecord(OTHER_WORKSPACE_ID, "go.acme.com")

    expect(first.value).not.toBe(second.value)
  })

  it("should ignore the hostname's case", () => {
    expect(getVerificationRecord(WORKSPACE_ID, "GO.acme.com")).toEqual(
      getVerificationRecord(WORKSPACE_ID, "go.acme.com"),
    )
  })
})

describe("checkVerificationRecord", () => {
  const { value } = getVerificationRecord(WORKSPACE_ID, "go.acme.com")

  function check(resolver: Parameters<typeof checkVerificationRecord>[0]) {
    return checkVerificationRecord(resolver, WORKSPACE_ID, "go.acme.com")
  }

  it("should find the record among others", async () => {
    const result = await check({ resolveTxt: async () => [["v=spf1 -all"], [value]] })

    expect(result).toBe("found")
  })

  it("should find a record that DNS split into chunks", async () => {
    const result = await check({
      resolveTxt: async () => [[value.slice(0, 10), value.slice(10)]],
    })

    expect(result).toBe("found")
  })

  it("should report another workspace's record as missing", async () => {
    const other = getVerificationRecord(OTHER_WORKSPACE_ID, "go.acme.com")

    expect(await check({ resolveTxt: async () => [[other.value]] })).toBe("missing")
  })

  it.each(["ENOTFOUND", "ENODATA"])("should report %s as missing", async code => {
    expect(await check(createFailingResolver(code))).toBe("missing")
  })

  it.each(["ETIMEOUT", "ESERVFAIL", "ECONNREFUSED"])("should report %s as unknown", async code => {
    expect(await check(createFailingResolver(code))).toBe("unknown")
  })
})
