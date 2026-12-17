function publicUser(user) {
  return {
    id: user._id.toString(),
    login: user.login ?? null,
    phoneNumber: user.phoneNumber ?? null,
    role: user.role,
    roles: user.roles ?? [],
    organizationId: user.organizationId?.toString() ?? null,
    name: user.name || '',
    description: user.description || '',
    avatarUrl: user.avatar ? `/api/public/avatars/${user._id}` : null,
    createdAt: user.createdAt || null,
    updatedAt: user.updatedAt || null,
  };
}

module.exports = { publicUser };
