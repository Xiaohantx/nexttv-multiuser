export function isOwnerRole(role) {
  return role === "owner";
}

export function isAdminRole(role) {
  return role === "owner" || role === "admin";
}

export function getRoleLabel(role) {
  if (role === "owner") return "站长";
  if (role === "admin") return "管理员";
  return "用户";
}
