const { ObjectId } = require('mongodb');

function regionSnapshot(region) {
  return {
    id: region._id.toString(), name: region.name, description: region.description ?? '',
    createdBy: region.createdBy.toString(), createdAt: region.createdAt,
    updatedBy: region.updatedBy?.toString() ?? null, updatedAt: region.updatedAt ?? null,
  };
}

function regionAudit(action, before, after, actor, date) {
  return {
    _id: new ObjectId(), entityType: 'region', entityId: (after ?? before)._id,
    action, actorId: actor._id, actorName: actor.name ?? actor.login ?? null,
    actorRole: actor.activeMode ?? actor.role, createdAt: date,
    before: before ? regionSnapshot(before) : null,
    after: after ? regionSnapshot(after) : null,
  };
}

function publicRegionAudit(row) {
  return {
    id: row._id.toString(), organizationId: row.organizationId.toString(),
    entityType: row.entityType, entityId: row.entityId.toString(), action: row.action,
    actorId: row.actorId.toString(), actorName: row.actorName, actorRole: row.actorRole,
    createdAt: row.createdAt, before: row.before, after: row.after,
  };
}

// Compare versions so concurrent edits cannot silently overwrite the snapshot
// captured by loadRegion. Legacy regions start at version zero.
function regionVersionFilter(region) {
  return { _id: region._id, auditVersion: region.auditVersion ?? { $exists: false } };
}

function restoreRegion(region) {
  const fields = ['name', 'nameKey', 'description', 'updatedAt', 'updatedBy', 'auditVersion'];
  const set = {}, unset = {};
  for (const field of fields) {
    if (region[field] === undefined) unset[field] = '';
    else set[field] = region[field];
  }
  return { $set: set, ...(Object.keys(unset).length && { $unset: unset }) };
}

module.exports = { regionAudit, publicRegionAudit, regionVersionFilter, restoreRegion };
