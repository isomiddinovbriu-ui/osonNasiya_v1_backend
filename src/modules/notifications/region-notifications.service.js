const { ObjectId } = require('mongodb');

async function ensureRegionNotification(notifications, recipientId, audit) {
  const filter = { recipientId, auditId: audit._id };
  const document = {
    _id: new ObjectId(), ...filter, type: audit.action, regionId: audit.entityId,
    regionName: (audit.after ?? audit.before).name,
    previousRegionName: audit.action === 'region.updated' ? audit.before.name : null,
    actorId: audit.actorId, actorName: audit.actorName, actorRole: audit.actorRole,
    createdAt: audit.createdAt, is_read: false, readAt: null, readByRole: {},
  };
  try {
    await notifications.updateOne(filter, { $setOnInsert: document }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000 || !await notifications.findOne(filter)) throw error;
  }
}

async function notifyRegionAction({ audit, regionNotifications, users }) {
  const recipients = users.find({ role: { $in: ['org_admin', 'employee'] }, deletedAt: { $exists: false } }).project({ _id: 1 });
  for await (const user of recipients) await ensureRegionNotification(regionNotifications, user._id, audit);
}

async function backfillRegionNotifications({ recipientId, regionNotifications, auditLogs }) {
  const history = auditLogs.find({ entityType: 'region', action: { $in: ['region.created', 'region.updated', 'region.deleted'] } });
  for await (const audit of history) await ensureRegionNotification(regionNotifications, recipientId, audit);
}

module.exports = { ensureRegionNotification, notifyRegionAction, backfillRegionNotifications };
