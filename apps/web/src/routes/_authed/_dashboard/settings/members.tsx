import type { InferRouterOutputs } from "@orpc/server"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { EntityAvatar } from "@underpin/ui/entity-avatar"
import { SectionHeader } from "@underpin/ui/section-header"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@underpin/ui/select"
import {
  Table,
  type TableColumn,
  TableBody,
  TableCell,
  TableIdentityCell,
  TableMessage,
  TableRow,
  TableSkeletonRow,
} from "@underpin/ui/table"
import { getErrorMessage } from "@underpin/utils"
import { canManageMember, getGrantableRoles, hasRole, type MemberRole } from "@wend/core/members"
import type { AppRouter } from "api/orpc"
import { useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "~/components/confirm-dialog"
import { PlusIcon, RefreshIcon } from "~/components/icons"
import { InviteDialog } from "~/components/settings/invite-dialog"
import { orpc } from "~/lib/api"
import { getApiKeysQuery } from "~/lib/api-key-queries"
import { sessionQuery } from "~/lib/auth"
import { getRemovalNote, getRoleWithArticle, ROLE_LABELS } from "~/lib/members"
import { findActiveWorkspace, useActiveWorkspace, workspacesQuery } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/settings/members")({
  // Not awaited, so a click navigates at once and the page reads the warm cache.
  loader: ({ context: { queryClient } }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace) {
      void queryClient.prefetchQuery(membersQuery(workspace.id))
    }
  },
  component: MembersPage,
})

// The person, their role, then what the caller can do to them. The last two take their content's
// width, so a phone keeps the most room for the name.
const COLUMNS: TableColumn[] = [
  { width: "minmax(0,1fr)" },
  { width: "auto" },
  { width: "auto", align: "end", skeleton: false },
]

const SKELETON_ROWS = 3

function membersQuery(workspaceId: string) {
  return orpc.members.list.queryOptions({ input: { workspaceId } })
}

type Member = InferRouterOutputs<AppRouter>["members"]["list"][number]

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
      <SelectTrigger
        size="sm"
        aria-label={`Role of ${member.name}`}
        className="w-28 shrink-0 self-center max-sm:w-24"
      >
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
  const options = membersQuery(workspace.id)
  const members = useQuery(options)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [isInviteOpen, setIsInviteOpen] = useState(false)
  const [memberToRemove, setMemberToRemove] = useState<Member | null>(null)
  const [ownRoleChange, setOwnRoleChange] = useState<OwnRoleChange | null>(null)
  const [workspaceToLeave, setWorkspaceToLeave] = useState<typeof workspace | null>(null)

  const updateRole = useMutation(orpc.members.updateRole.mutationOptions())
  const remove = useMutation(orpc.members.remove.mutationOptions())
  const leave = useMutation(orpc.members.leave.mutationOptions())

  const ownerCount = members.data?.filter(({ role }) => role === "owner").length ?? 0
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

      <Table layout="list" aria-label="Members" columns={COLUMNS}>
        <TableBody>
          {members.isPending &&
            Array.from({ length: SKELETON_ROWS }, (_, index) => (
              <TableSkeletonRow key={index} size="identity" index={index} />
            ))}

          {/* A failed refetch keeps the rows. */}
          {members.isError && !members.data && (
            <TableMessage
              kind="error"
              title="Members did not load"
              description={getErrorMessage(members.error)}
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  prefix={<RefreshIcon />}
                  onClick={() => void members.refetch()}
                >
                  Try again
                </Button>
              }
            />
          )}

          {members.data?.map(member => {
            const isSelf = member.userId === session?.user.id
            const isLastOwner = member.role === "owner" && ownerCount === 1
            const isManageable = canManageMember(workspace.role, member.role) && !isLastOwner

            return (
              <TableRow key={member.userId} size="identity">
                <TableIdentityCell
                  // The narrowest table gives the avatar's room to the name.
                  leading={
                    <EntityAvatar size="md" name={member.name} className="size-7 @max-xs:hidden" />
                  }
                  title={
                    <>
                      {member.name}
                      {isSelf && <span className="text-ink-muted"> (you)</span>}
                    </>
                  }
                  detail={member.email}
                />

                <TableCell>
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
                </TableCell>

                <TableCell align="end">
                  {isSelf && !isLastOwner && (
                    <Button
                      variant="secondary"
                      tone="danger"
                      size="sm"
                      onClick={() => setWorkspaceToLeave(workspace)}
                    >
                      Leave
                    </Button>
                  )}

                  {!isSelf && isManageable && (
                    <Button
                      variant="secondary"
                      tone="danger"
                      size="sm"
                      onClick={() => setMemberToRemove(member)}
                    >
                      Remove
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>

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
