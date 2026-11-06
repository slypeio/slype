import { Badge } from "@dirstack/ui/badge"
import { Button } from "@dirstack/ui/button"
import { Card } from "@dirstack/ui/card"
import { EntityAvatar } from "@dirstack/ui/entity-avatar"
import { SectionHeader } from "@dirstack/ui/section-header"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@dirstack/ui/select"
import { getErrorMessage } from "@dirstack/utils"
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import { toast } from "sonner"
import { canManageMember, getGrantableRoles, hasRole, type MemberRole } from "~/shared/members"
import { PlusIcon } from "~/web/components/icons"
import { ConfirmDialog } from "~/web/components/settings/confirm-dialog"
import { InviteDialog } from "~/web/components/settings/invite-dialog"
import { orpc } from "~/web/lib/api"
import { getApiKeysQuery } from "~/web/lib/api-key-queries"
import { sessionQuery } from "~/web/lib/auth"
import { getRemovalNote, getRoleWithArticle, ROLE_LABELS } from "~/web/lib/members"
import { useActiveWorkspace, workspacesQuery } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/settings/members")({
  component: MembersPage,
})

interface Member {
  userId: string
  name: string
  email: string
  role: MemberRole
  apiKeyCount: number
}

interface OwnRoleChange {
  member: Member
  role: MemberRole
}

interface RoleSelectProps {
  member: Member
  roles: MemberRole[]
  onChange: (role: MemberRole) => void
}

function RoleSelect({ member, roles, onChange }: RoleSelectProps) {
  return (
    <Select
      items={ROLE_LABELS}
      value={member.role}
      onValueChange={role => role !== null && role !== member.role && onChange(role)}
    >
      <SelectTrigger aria-label={`Role of ${member.name}`} className="w-28 shrink-0 self-center">
        <SelectValue />
      </SelectTrigger>

      <SelectContent>
        {roles.map(role => (
          <SelectItem key={role} value={role} label={ROLE_LABELS[role]}>
            {ROLE_LABELS[role]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function MembersPage() {
  const workspace = useActiveWorkspace()
  const { data: session } = useQuery(sessionQuery)
  const options = orpc.members.list.queryOptions({ input: { workspaceId: workspace.id } })
  const { data: members } = useSuspenseQuery(options)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [isInviteOpen, setIsInviteOpen] = useState(false)
  const [memberToRemove, setMemberToRemove] = useState<Member | null>(null)
  const [ownRoleChange, setOwnRoleChange] = useState<OwnRoleChange | null>(null)
  const [workspaceToLeave, setWorkspaceToLeave] = useState<typeof workspace | null>(null)

  const updateRole = useMutation(orpc.members.updateRole.mutationOptions())
  const remove = useMutation(orpc.members.remove.mutationOptions())
  const leave = useMutation(orpc.members.leave.mutationOptions())

  const ownerCount = members.filter(({ role }) => role === "owner").length
  const canManage = hasRole(workspace.role, "admin")

  /** Workspaces carry the caller's role, which a change to their own row alters. */
  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: options.queryKey }),
      queryClient.invalidateQueries({ queryKey: workspacesQuery.queryKey }),
    ])
  }

  function handleRoleChange(member: Member, role: MemberRole) {
    updateRole.mutate(
      { workspaceId: workspace.id, userId: member.userId, role },
      {
        onSuccess: refresh,
        onError: error => toast.error(getErrorMessage(error)),
      },
    )
  }

  async function handleOwnRoleChange({ member, role }: OwnRoleChange) {
    await updateRole.mutateAsync({ workspaceId: workspace.id, userId: member.userId, role })
    await refresh()
  }

  async function handleRemove({ userId }: Member) {
    await remove.mutateAsync({ workspaceId: workspace.id, userId })
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: options.queryKey }),
      queryClient.invalidateQueries({ queryKey: getApiKeysQuery(workspace.id).queryKey }),
    ])
    toast.success("Member removed")
  }

  async function handleLeave() {
    await leave.mutateAsync({ workspaceId: workspace.id })

    // The route guards read the workspace list, which may have no observer by now.
    await queryClient.invalidateQueries({ refetchType: "all" })
    await navigate({ to: "/" })
  }

  return (
    <>
      <SectionHeader
        size="card"
        title="Members"
        description="Everyone who can work in this workspace."
        actions={
          canManage && (
            <Button variant="secondary" prefix={<PlusIcon />} onClick={() => setIsInviteOpen(true)}>
              Invite member…
            </Button>
          )
        }
      />

      <Card divided>
        {members.map(member => {
          const isSelf = member.userId === session?.user.id
          const isLastOwner = member.role === "owner" && ownerCount === 1
          const isManageable = canManageMember(workspace.role, member.role) && !isLastOwner

          return (
            <div
              key={member.userId}
              className="flex flex-wrap items-center gap-3 px-4 py-3 md:px-5"
            >
              <EntityAvatar name={member.name} />

              <div className="flex min-w-0 flex-1 basis-40 flex-col">
                <span className="truncate font-medium text-sm">
                  {member.name}
                  {isSelf && <span className="text-ink-muted"> (you)</span>}
                </span>
                <span className="truncate text-ink-muted text-xs">{member.email}</span>
              </div>

              {isManageable ? (
                <RoleSelect
                  member={member}
                  roles={getGrantableRoles(workspace.role)}
                  onChange={role => {
                    if (isSelf) {
                      setOwnRoleChange({ member, role })
                    } else {
                      handleRoleChange(member, role)
                    }
                  }}
                />
              ) : (
                <Badge>{ROLE_LABELS[member.role]}</Badge>
              )}

              {isSelf && !isLastOwner && (
                <Button
                  variant="secondary"
                  tone="danger"
                  onClick={() => setWorkspaceToLeave(workspace)}
                >
                  Leave
                </Button>
              )}

              {!isSelf && isManageable && (
                <Button variant="secondary" tone="danger" onClick={() => setMemberToRemove(member)}>
                  Remove
                </Button>
              )}
            </div>
          )
        })}
      </Card>

      <InviteDialog open={isInviteOpen} onOpenChange={setIsInviteOpen} />

      <ConfirmDialog
        item={memberToRemove}
        title="Remove member"
        description={member => `Remove ${member.name}? ${getRemovalNote(member)}`}
        action="Remove member"
        onClose={() => setMemberToRemove(null)}
        onConfirm={handleRemove}
      />

      <ConfirmDialog
        item={ownRoleChange}
        title="Change your role"
        description={({ role }) =>
          `You become ${getRoleWithArticle(role)} at once. You can't undo this yourself.`
        }
        action="Change my role"
        onClose={() => setOwnRoleChange(null)}
        onConfirm={handleOwnRoleChange}
      />

      <ConfirmDialog
        item={workspaceToLeave}
        title="Leave workspace"
        description={({ name }) =>
          `Leave ${name}? You lose access at once, and any API keys you created stop working. You need a new invite to come back.`
        }
        action="Leave workspace"
        onClose={() => setWorkspaceToLeave(null)}
        onConfirm={handleLeave}
      />
    </>
  )
}
