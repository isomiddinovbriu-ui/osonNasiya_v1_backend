const STAFF_ROLES = new Set(['yiguvchi', 'sotuvchi', 'product_creator']);
const ROLES = new Set(['super_admin', 'org_admin', 'employee']);

function isAdmin(user) { return ['super_admin', 'org_admin'].includes(user?.role); }
function hasRole(user, role) {
  if (role === 'super_admin' || role === 'org_admin') return isAdmin(user);
  return user?.role === 'employee' && user.activeMode === role && user.roles?.includes(role);
}
function hasAnyRole(user, roles) { return roles.some((role) => hasRole(user, role)); }

module.exports = { STAFF_ROLES, ROLES, isAdmin, hasRole, hasAnyRole };
