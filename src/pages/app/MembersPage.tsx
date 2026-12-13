import { useState } from "react"
import AppShell from "@/components/layout/AppShell"
import PageHeader from "@/components/common/PageHeader"
import Button from "@/components/common/Button"
import Badge from "@/components/common/Badge"
import InviteModal from "@/components/common/InviteModal"
import AddMemberModal from "@/components/common/AddMemberModal"
import MemberEditSheet from "@/components/members/MemberEditSheet"
import { useMembers } from "@/hooks/useMembers"
import {
  usePendingInvitations,
  useResendInvitation,
  useRevokeInvitation,
} from "@/hooks/useInvitations"
import { ROLE_LABELS, useCan } from "@/lib/permissions"
import type { MemberResponse } from "@/lib/schemas"
import { ApiError } from "@/lib/http"
import { useT } from "@/hooks/useT"
import { dateLocale, type Locale } from "@/lib/i18n"
import { accessSummary, displayName, initials } from "@/lib/members"
import { Mail, UserPlus } from "lucide-react"
import { ColumnHint } from "@/components/common/ColumnHint"

function formatDate(iso: string, locale: Locale) {
  return new Date(iso).toLocaleString(dateLocale(locale), {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

const HEAD_CELL = "text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wider"

/*
 * Below `md` the table collapses into cards: the header hides, every row is a
 * block and every cell a line labelled by its own `data-label`. It stays one
 * copy of the DOM — a separate card list beside the table would render every
 * name and email twice, and both the screen readers and the tests read them one
 * at a time.
 */
const TABLE = "w-full text-sm max-md:block"
const ROW = "hover:bg-gray-50 transition-colors max-md:block max-md:px-4 max-md:py-3"
const CELL = "px-4 py-3 max-md:block max-md:px-0 max-md:py-1"
const LABELLED =
  `${CELL} max-md:flex max-md:items-center max-md:justify-between max-md:gap-3 ` +
  "max-md:before:content-[attr(data-label)] max-md:before:shrink-0 max-md:before:text-xs " +
  "max-md:before:font-semibold max-md:before:uppercase max-md:before:tracking-wider " +
  "max-md:before:text-gray-400"

export default function MembersPage() {
  const { t, locale } = useT()
  const [inviteOpen, setInviteOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  // Inviting is admin-only on the backend, so a member gets no button rather
  // than a 403 behind one.
  const { isAdmin } = useCan()
  const members = useMembers()
  // Admin only on the backend; disabled for a plain member, so `data` stays
  // undefined there and no pending rows render.
  const invitations = usePendingInvitations()
  const [editing, setEditing] = useState<MemberResponse | null>(null)
  const revoke = useRevokeInvitation()
  const resend = useResendInvitation()
  const actionError = resend.error ?? revoke.error

  const rows = members.data?.items ?? []
  const pending = invitations.data?.items ?? []

  return (
    <AppShell>
      <PageHeader
        title={t("members.title")}
        subtitle={
          members.data ? t("members.subtitle", { count: members.data.total }) : t("members.loading")
        }
        action={
          isAdmin ? (
            <div className="flex gap-2">
              <Button
                variant="secondary"
                icon={<UserPlus size={14} />}
                onClick={() => setAddOpen(true)}
              >
                {t("members.add.title")}
              </Button>
              <Button icon={<UserPlus size={14} />} onClick={() => setInviteOpen(true)}>
                {t("members.invite.title")}
              </Button>
            </div>
          ) : undefined
        }
      />

      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        {actionError && (
          <p role="alert" className="px-4 pt-4 text-sm text-destructive">
            {actionError instanceof ApiError ? actionError.message : t("members.actionError")}
          </p>
        )}
        {members.isPending ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">{t("members.loading")}</p>
        ) : members.isError ? (
          <p role="alert" className="px-4 py-6 text-sm text-destructive">
            {members.error instanceof ApiError ? members.error.message : t("members.loadError")}
          </p>
        ) : (
          <table role="table" className={TABLE}>
            <thead role="rowgroup" className="max-md:hidden">
              <tr role="row" className="border-b border-gray-100">
                <th role="columnheader" className={HEAD_CELL}>
                  {t("members.col.member")}
                </th>
                <th role="columnheader" className={HEAD_CELL}>
                  {t("members.col.email")}
                </th>
                <th role="columnheader" className={HEAD_CELL}>
                  {t("members.col.role")}
                </th>
                {isAdmin && (
                  <th role="columnheader" className={HEAD_CELL}>
                    {t("members.col.access")}
                  </th>
                )}
                <th role="columnheader" className={HEAD_CELL}>
                  {t("members.col.status")}
                </th>
                <th role="columnheader" className={HEAD_CELL}>
                  <ColumnHint
                    label={t("members.col.lastAccess")}
                    hint={t("members.hint.lastAccess")}
                  />
                </th>
                {isAdmin && (
                  <th role="columnheader" className={HEAD_CELL}>
                    <span className="sr-only">{t("members.col.actions")}</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody role="rowgroup" className="divide-y divide-gray-50 max-md:block">
              {rows.length === 0 && pending.length === 0 && (
                <tr role="row">
                  <td
                    role="cell"
                    colSpan={isAdmin ? 7 : 5}
                    className="px-4 py-6 text-muted-foreground max-md:block"
                  >
                    {t("members.empty")}
                  </td>
                </tr>
              )}

              {rows.map((member) => (
                <tr role="row" key={`member-${member.id}`} className={ROW}>
                  <td role="cell" className={CELL}>
                    <div className="flex items-center gap-3 min-w-0">
                      {member.avatarUrl ? (
                        <img
                          src={member.avatarUrl}
                          alt={displayName(member)}
                          className="w-8 h-8 rounded-full object-cover"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-primary flex items-center justify-center text-white text-xs font-semibold shrink-0">
                          {initials(member)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p
                          className={
                            member.profileCompleted
                              ? "font-medium text-gray-900"
                              : "font-medium text-gray-400"
                          }
                        >
                          {displayName(member)}
                        </p>
                        {member.profileCompleted ? (
                          <p className="text-xs text-gray-400 truncate">{member.phone}</p>
                        ) : (
                          <Badge variant="unconfigured" label={t("members.incomplete")} />
                        )}
                      </div>
                    </div>
                  </td>
                  <td
                    role="cell"
                    data-label={t("members.col.email")}
                    className={`${LABELLED} text-gray-600 max-md:break-all`}
                  >
                    {member.email}
                  </td>
                  <td role="cell" data-label={t("members.col.role")} className={LABELLED}>
                    {t(ROLE_LABELS[member.role])}
                  </td>
                  {isAdmin && (
                    <td role="cell" data-label={t("members.col.access")} className={LABELLED}>
                      {accessSummary(member)}
                    </td>
                  )}
                  <td role="cell" data-label={t("members.col.status")} className={LABELLED}>
                    <Badge variant={member.isActive ? "active" : "inactive"} />
                  </td>
                  <td
                    role="cell"
                    data-label={t("members.col.lastAccess")}
                    className={`${LABELLED} text-gray-500 text-xs`}
                  >
                    {member.lastAccessAt
                      ? formatDate(member.lastAccessAt, locale)
                      : t("members.never")}
                  </td>
                  {isAdmin && (
                    <td role="cell" className={`${CELL} md:text-right`}>
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-label={t("members.editFor", { email: member.email })}
                        onClick={() => setEditing(member)}
                      >
                        {t("members.edit")}
                      </Button>
                    </td>
                  )}
                </tr>
              ))}

              {/* Invited and not joined yet: they are not members, so they carry
                  no state of their own beyond the pending badge. */}
              {pending.map((invitation) => (
                <tr role="row" key={`invite-${invitation.id}`} className={ROW}>
                  <td role="cell" className={CELL}>
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-400 shrink-0">
                        <Mail size={14} />
                      </div>
                      <p className="text-gray-500">{t("members.pendingInvitation")}</p>
                    </div>
                  </td>
                  <td
                    role="cell"
                    data-label={t("members.col.email")}
                    className={`${LABELLED} text-gray-600 max-md:break-all`}
                  >
                    {invitation.email}
                  </td>
                  <td role="cell" data-label={t("members.col.role")} className={LABELLED}>
                    {t(ROLE_LABELS[invitation.role])}
                  </td>
                  {isAdmin && (
                    <td role="cell" data-label={t("members.col.access")} className={LABELLED}>
                      {accessSummary(invitation)}
                    </td>
                  )}
                  <td role="cell" data-label={t("members.col.status")} className={LABELLED}>
                    <Badge variant="unconfigured" label={t("members.pending")} />
                  </td>
                  <td
                    role="cell"
                    data-label={t("members.col.lastAccess")}
                    className={`${LABELLED} text-gray-500 text-xs`}
                  >
                    {t("members.expires", { date: formatDate(invitation.expiresAt, locale) })}
                  </td>
                  {isAdmin && (
                    <td role="cell" className={`${CELL} md:text-right`}>
                      <div className="flex gap-2 md:justify-end">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t("members.resendFor", { email: invitation.email })}
                          loading={resend.isPending && resend.variables === invitation.id}
                          onClick={() => resend.mutate(invitation.id)}
                        >
                          {t("members.resend")}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          aria-label={t("members.revokeFor", { email: invitation.email })}
                          loading={revoke.isPending && revoke.variables === invitation.id}
                          onClick={() => revoke.mutate(invitation.id)}
                        >
                          {t("members.revoke")}
                        </Button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <InviteModal open={inviteOpen} onClose={() => setInviteOpen(false)} />
      <AddMemberModal open={addOpen} onClose={() => setAddOpen(false)} />
      {editing && <MemberEditSheet member={editing} onClose={() => setEditing(null)} />}
    </AppShell>
  )
}
