// Who may be mentioned in a message (D164): one of the project's people who reads that message. Shared by the thread
// service (validating a post or edit, and listing whom to offer) and the email dispatcher (rechecking before sending).
import { activeMembershipSql, holdsActiveRoleSql } from '../projects/access-sql';
import { audienceVisibleSql, replyScopeVisibleSql } from './audience';

const ANY_ROLE = ['pm', 'deputy_pm', 'owner', 'sponsor', 'member'] as const;

/**
 * SQL: the person `userExpr` (a uuid expression; `u` is their users row) reads a message whose reply scope is held by the
 * row `scope` (a discussion_messages row, or any row with `reply_scope_project_id`), in the thread `t` with the
 * audience `a`, today (`todayParam`). Only people in the project count: an Active role on it, or, in a parent's
 * announcements space, an Active membership in one of its open sub-projects. Audit and Oversight grants read threads
 * but are not mentioned, and a disabled or invited account never is. A mention never widens access: this is the
 * thread's own audience rule and the reply-scope rule, nothing else.
 */
export function mentionReaderSql(userExpr: string, u: string, scope: string, t: string, a: string, todayParam: string): string {
  return `(${u}.status = 'active'
    AND (${holdsActiveRoleSql(`${t}.project_id`, userExpr, todayParam, ANY_ROLE, 'mrr')}
         OR (${a}.mode = 'parent_wide' AND EXISTS (
               SELECT 1 FROM projects mrs JOIN memberships mrm ON mrm.project_id = mrs.id
                WHERE mrs.parent_id = ${t}.project_id AND mrs.status IN ('draft', 'planned', 'active')
                  AND mrm.user_id = ${userExpr}::uuid AND ${activeMembershipSql('mrm', todayParam)})))
    AND ${audienceVisibleSql(a, userExpr, todayParam)}
    AND ${replyScopeVisibleSql(scope, `${t}.project_id`, userExpr, todayParam)})`;
}
