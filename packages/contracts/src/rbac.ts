import type { Role } from './domain.js';

/**
 * Server-enforced capability matrix. Routes ask for a permission, never a role,
 * so adding a role never silently widens a route.
 */
export type Permission =
  | 'workspace:read' // view projects, findings, reports
  | 'research:run' // audits, keyword research, probes, loops (may spend budget)
  | 'content:write' // draft content, briefs, propose changes
  | 'content:approve' // approve/reject external mutations & publications
  | 'projects:manage' // create/configure client projects and budgets
  | 'integrations:manage' // secrets, webhooks, provider connections
  | 'members:manage' // invite, change roles, remove members
  | 'tenant:admin'; // backup/restore, licensing, destructive tenant operations

export const ROLE_RANK: Record<Role, number> = { client: -1, viewer: 0, analyst: 1, editor: 2, admin: 3, owner: 4 };

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  client: new Set(['workspace:read']),
  viewer: new Set(['workspace:read']),
  analyst: new Set(['workspace:read', 'research:run']),
  editor: new Set(['workspace:read', 'research:run', 'content:write']),
  admin: new Set([
    'workspace:read', 'research:run', 'content:write', 'content:approve', 'projects:manage', 'integrations:manage',
    'members:manage',
  ]),
  owner: new Set([
    'workspace:read', 'research:run', 'content:write', 'content:approve', 'projects:manage', 'integrations:manage',
    'members:manage', 'tenant:admin',
  ]),
};

export const ROLES: readonly Role[] = ['owner', 'admin', 'editor', 'analyst', 'viewer', 'client'];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

/** The weaker of two roles — used to cap API tokens by their creator's live membership. */
export function minRole(a: Role, b: Role): Role {
  return ROLE_RANK[a] <= ROLE_RANK[b] ? a : b;
}

/** A member may only grant roles at or below their own; only owners grant owner. */
export function canGrantRole(actor: Role, target: Role): boolean {
  if (!hasPermission(actor, 'members:manage')) return false;
  return ROLE_RANK[target] <= ROLE_RANK[actor];
}

/** Owners may manage any member (subject to last-owner protection); admins may only modify/remove lower-ranked roles. */
export function canManageMember(actor: Role, targetCurrentRole: Role): boolean {
  if (!hasPermission(actor, 'members:manage')) return false;
  if (actor === 'owner') return true;
  return ROLE_RANK[targetCurrentRole] < ROLE_RANK[actor];
}
