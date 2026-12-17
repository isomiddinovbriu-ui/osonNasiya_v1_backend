async function prepareOrganizationIndexes(users, organizations) {
  // The old login index treated all phone-only accounts as the same null login.
  for (const index of await users.listIndexes().toArray()) {
    if (index.key.login === 1 && !index.partialFilterExpression) await users.dropIndex(index.name);
    if (index.key.organizationId === 1 && index.key.role === 1 &&
        index.partialFilterExpression?.role !== 'org_admin') await users.dropIndex(index.name);
  }
  await users.createIndex({ login: 1 }, { unique: true, partialFilterExpression: { login: { $type: 'string' } } });
  await users.createIndex({ phoneNumber: 1 }, { unique: true, partialFilterExpression: { phoneNumber: { $type: 'string' } } });
  await users.createIndex({ organizationId: 1, role: 1 }, { unique: true, partialFilterExpression: { role: 'org_admin' } });
  await users.createIndex({ organizationId: 1, createdAt: -1 });
  await organizations.createIndex({ status: 1, createdAt: -1 });
}

module.exports = { prepareOrganizationIndexes };
