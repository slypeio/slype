import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { WORKSPACE_ICON_MAX_BYTES } from "@slype/core/workspace"
import type { MembershipRole } from "@slype/database/client"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { createTestApp } from "../../test-app"

// The first bytes decide an image's type, so a PNG signature with filler is enough here.
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff, 0xe0]
const WEBP_SIGNATURE = [
  ...new TextEncoder().encode("RIFF"),
  0,
  0,
  0,
  0,
  ...new TextEncoder().encode("WEBP"),
]

function createImage(signature: number[], type: string, filler = 32) {
  return new Blob([new Uint8Array([...signature, ...Array.from({ length: filler }, () => 1)])], {
    type,
  })
}

function createPng(filler = 32) {
  return createImage(PNG_SIGNATURE, "image/png", filler)
}

describe.skipIf(skipWithoutPostgres)("workspace icons", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let sequence = 0

  async function createUser() {
    sequence += 1
    const email = `icon-user-${sequence}@acme.com`
    const { cookie } = await testApp.signUp(email)
    const { id } = await testApp.db.user.findUniqueOrThrow({ where: { email } })

    return { id, cookie }
  }

  /** A user who holds `role` in a new workspace, with the owner's cookie beside it. */
  async function createMember(role: MembershipRole) {
    const owner = await createUser()
    sequence += 1
    const { body } = await testApp.call(
      "workspaces/create",
      { name: "Acme", slug: `icon-workspace-${sequence}` },
      owner.cookie,
    )
    const workspaceId = String(body.id)

    if (role === "owner") {
      return { cookie: owner.cookie, ownerCookie: owner.cookie, workspaceId }
    }

    const user = await createUser()
    await testApp.db.membership.create({ data: { userId: user.id, workspaceId, role } })

    return { cookie: user.cookie, ownerCookie: owner.cookie, workspaceId }
  }

  function setIcon(workspaceId: string, icon: Blob, cookie: string) {
    return testApp.callWithFile("workspaces/updateIcon", { workspaceId }, "icon", icon, cookie)
  }

  function getIcon(workspaceId: string, cookie: string, version = "") {
    return testApp.app.request(`/api/workspaces/${workspaceId}/icon?v=${version}`, {
      headers: { cookie },
    })
  }

  beforeAll(async () => {
    testApp = await createTestApp()
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  describe("happy paths", () => {
    it("should let an admin upload an icon", async () => {
      const { cookie, workspaceId } = await createMember("admin")

      const { status, body } = await setIcon(workspaceId, createPng(), cookie)

      expect(status).toBe(200)
      expect(body.iconHash).toMatch(/^[0-9a-f]{16}$/)
    })

    it("should serve the icon to a member with a long cache", async () => {
      const { cookie, ownerCookie, workspaceId } = await createMember("member")
      const { body } = await setIcon(workspaceId, createPng(), ownerCookie)

      const response = await getIcon(workspaceId, cookie, String(body.iconHash))

      expect(response.status).toBe(200)
      expect(response.headers.get("content-type")).toBe("image/png")
      expect(response.headers.get("cache-control")).toContain("immutable")
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(
        new Uint8Array(await createPng().arrayBuffer()),
      )
    })

    it("should list the icon's hash with the workspace", async () => {
      const { cookie, workspaceId } = await createMember("owner")

      const { body } = await setIcon(workspaceId, createPng(), cookie)
      const list = await testApp.call<{ iconHash: string | null }[]>(
        "workspaces/listOwn",
        undefined,
        cookie,
      )

      expect(list.body[0]?.iconHash).toBe(String(body.iconHash))
    })

    it("should replace the icon and change its hash", async () => {
      const { cookie, workspaceId } = await createMember("admin")

      const first = await setIcon(workspaceId, createPng(32), cookie)
      const second = await setIcon(workspaceId, createPng(64), cookie)

      expect(second.body.iconHash).not.toBe(first.body.iconHash)
      expect(await testApp.db.workspaceIcon.count({ where: { workspaceId } })).toBe(1)
    })

    it.each([
      ["JPEG", JPEG_SIGNATURE, "image/jpeg"],
      ["WebP", WEBP_SIGNATURE, "image/webp"],
    ])("should accept a %s", async (_name, signature, type) => {
      const { cookie, workspaceId } = await createMember("admin")

      const { status, body } = await setIcon(workspaceId, createImage(signature, type), cookie)
      const response = await getIcon(workspaceId, cookie, String(body.iconHash))

      expect(status).toBe(200)
      expect(response.headers.get("content-type")).toBe(type)
    })

    it("should remove the icon", async () => {
      const { cookie, workspaceId } = await createMember("admin")
      await setIcon(workspaceId, createPng(), cookie)

      const { status } = await testApp.call("workspaces/deleteIcon", { workspaceId }, cookie)
      const response = await getIcon(workspaceId, cookie)

      expect(status).toBe(200)
      expect(response.status).toBe(404)
    })
  })

  describe("sad paths", () => {
    it("should refuse an upload from a member", async () => {
      const { cookie, workspaceId } = await createMember("member")

      const { status } = await setIcon(workspaceId, createPng(), cookie)

      expect(status).toBe(403)
    })

    it("should refuse an SVG, whatever type it claims", async () => {
      const { cookie, workspaceId } = await createMember("admin")
      const svg = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: "image/png" })

      const { status } = await setIcon(workspaceId, svg, cookie)

      expect(status).toBe(400)
    })

    it("should refuse a GIF", async () => {
      const { cookie, workspaceId } = await createMember("admin")
      const gif = new Blob([new TextEncoder().encode("GIF89a")], { type: "image/gif" })

      const { status } = await setIcon(workspaceId, gif, cookie)

      expect(status).toBe(400)
    })

    it("should refuse an icon over the size limit", async () => {
      const { cookie, workspaceId } = await createMember("admin")

      const { status } = await setIcon(workspaceId, createPng(WORKSPACE_ICON_MAX_BYTES), cookie)

      expect(status).toBe(400)
    })

    it("should hide the icon from a user outside the workspace", async () => {
      const { cookie, workspaceId } = await createMember("admin")
      await setIcon(workspaceId, createPng(), cookie)
      const stranger = await createUser()

      const response = await getIcon(workspaceId, stranger.cookie)

      expect(response.status).toBe(404)
    })

    it("should answer 401 without a session", async () => {
      const { cookie, workspaceId } = await createMember("admin")
      await setIcon(workspaceId, createPng(), cookie)

      const response = await getIcon(workspaceId, "")

      expect(response.status).toBe(401)
    })
  })

  describe("edge cases", () => {
    it("should accept an icon of exactly the size limit", async () => {
      const { cookie, workspaceId } = await createMember("admin")
      const icon = createPng(WORKSPACE_ICON_MAX_BYTES - PNG_SIGNATURE.length)

      const { status } = await setIcon(workspaceId, icon, cookie)

      expect(status).toBe(200)
    })

    it("should not cache an icon requested with an old hash", async () => {
      const { cookie, workspaceId } = await createMember("admin")
      await setIcon(workspaceId, createPng(), cookie)

      const response = await getIcon(workspaceId, cookie, "stale")

      expect(response.status).toBe(200)
      expect(response.headers.get("cache-control")).toBe("private, no-cache")
    })

    it("should delete the icon with its workspace", async () => {
      const { cookie, workspaceId } = await createMember("owner")
      await setIcon(workspaceId, createPng(), cookie)

      await testApp.call("workspaces/delete", { workspaceId }, cookie)

      expect(await testApp.db.workspaceIcon.count({ where: { workspaceId } })).toBe(0)
    })
  })
})
