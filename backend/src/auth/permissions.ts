// Role -> permission mapping for LeadOS.
// admin: everything · manager: run the pipeline + configure · rep: work leads · viewer: read-only
export type Role = "admin" | "manager" | "rep" | "viewer";

export const ROLE_PERMISSIONS: Record<Role, string[]> = {
  admin: [
    "org:manage",
    "member:invite",
    "member:manage",
    "team:manage",
    "lead:read",
    "lead:write",
    "lead:delete",
    "finder:run",
    "finder:configure",
    "capture:manage",
    "outreach:manage",
    "compliance:manage",
    "report:view",
  ],
  manager: [
    "team:view",
    "lead:read",
    "lead:write",
    "finder:run",
    "finder:configure",
    "capture:manage",
    "outreach:manage",
    "compliance:manage",
    "report:view",
  ],
  rep: ["lead:read", "lead:write", "finder:run", "outreach:manage", "report:view"],
  viewer: ["lead:read", "report:view"],
};

export function getPermissionsForRole(role: string): string[] {
  return ROLE_PERMISSIONS[role as Role] ?? [];
}

export function hasPermission(role: string, permission: string): boolean {
  const perms = getPermissionsForRole(role);
  return perms.includes(permission) || perms.includes("org:manage");
}
