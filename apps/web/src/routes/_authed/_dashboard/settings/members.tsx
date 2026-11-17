import { getErrorMessage } from "@dirstack/utils"
import type { InferRouterOutputs } from "@orpc/server"
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { Card } from "@underpin/ui/card"
import { EntityAvatar } from "@underpin/ui/entity-avatar"
import { SectionHeader } from "@underpin/ui/section-header"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@underpin/ui/select"
import { Skeleton } from "@underpin/ui/skeleton"
import { cn } from "@underpin/ui/variants"
import { canManageMember, getGrantableRoles, hasRole, type MemberRole } from "@wend/core/members"
import type { AppRouter } from "api/orpc"
import { Suspense, useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "~/components/confirm-dialog"
import { PlusIcon } from "~/components/icons"
import { ListRowText, ListSkeleton } from "~/components/list-row"
import { InviteDialog } from "~/components/settings/invite-dialog"
import { orpc } from "~/lib/api"
import { getApiKeysQuery } from "~/lib/api-key-queries"
import { sessionQuery } from "~/lib/auth"
import { listRowClasses } from "~/lib/list-row"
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

const TITLE = "Members"
const DESCRIPTION = "Everyone who can work in this workspace."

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
        className="w-28 shrink-0 self-center"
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

function MembersSkeleton() {
  return (
    <>
      <SectionHeader size="card" title={TITLE} description={DESCRIPTION} />

      <ListSkeleton
        rows={3}
        label="Loading members"
        detailClassName="w-36"
        trailing={
          <>
            <Skeleton className="h-7 w-28 shrink-0" />
            <Skeleton className="h-7 w-16 shrink-0" />
          </>
        }
      />
    </>
  )
}

function MembersPage() {
  return (
    <Suspense fallback={<MembersSkeleton />}>
      <MembersList />
    </Suspense>
  )
}

function MembersList() {
  const workspace = useActiveWorkspace()
  const { data: session } = useQuery(sessionQuery)
  const options = membersQuery(workspace.id)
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
        title={TITLE}
        description={DESCRIPTION}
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
            <div key={member.userId} className={cn(listRowClasses, "flex-wrap")}>
              <EntityAvatar size="md" name={member.name} className="size-8" />

              <ListRowText
                className="basis-40"
                title={
                  <>
                    {member.name}
                    {isSelf && <span className="text-ink-muted"> (you)</span>}
                  </>
                }
                detail={member.email}
              />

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
