const { ObjectId } = require('mongodb');

const CUSTOMER_ACTIONS = ['customer.created', 'customer.updated', 'customer.terms_updated'];

function customerNotificationSnapshot(customer, audit) {
  return {
    customerName: audit.after?.name ?? customer?.name ?? audit.before?.name ?? null,
    phoneNumber: audit.after?.phoneNumber ?? customer?.phoneNumber ?? audit.before?.phoneNumber ?? null,
    productName: customer?.productName ?? null, regionId: customer?.regionId?.toString() ?? null,
    totalPrice: audit.after?.totalPrice ?? customer?.totalPrice ?? null,
    termMonths: audit.after?.termMonths ?? customer?.termMonths ?? null,
    changedFields: audit.action === 'customer.created' ? [] : Object.keys(audit.after ?? {})
      .filter((key) => JSON.stringify(audit.before?.[key]) !== JSON.stringify(audit.after[key])),
  };
}

async function ensureCustomerNotification(notifications, recipientId, audit, customer) {
  const filter = { recipientId, auditId: audit._id };
  const document = {
    _id: new ObjectId(), ...filter, type: audit.action, customerId: audit.customerId ?? audit.entityId,
    mijoz_id: audit.mijoz_id, ...(audit.notificationSnapshot ?? customerNotificationSnapshot(customer, audit)),
    actorId: audit.actorId, actorName: audit.actorName,
    actorRole: audit.notificationActorRole ?? audit.actorRole, createdAt: audit.createdAt,
    is_read: false, readAt: null, readByRole: {},
  };
  try {
    await notifications.updateOne(filter, { $setOnInsert: document }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000 || !await notifications.findOne(filter)) throw error;
  }
}

async function notifyCustomerAction({ audit, customerNotifications, users }) {
  const recipients = users.find({ role: { $in: ['org_admin', 'employee'] }, deletedAt: { $exists: false } }).project({ _id: 1 });
  for await (const user of recipients) await ensureCustomerNotification(customerNotifications, user._id, audit);
}

async function backfillCustomerNotifications({ recipientId, customerNotifications, auditLogs, customers }) {
  const history = auditLogs.find({ entityType: 'customer', action: { $in: CUSTOMER_ACTIONS } });
  for await (const audit of history) {
    const customer = !audit.notificationSnapshot && await customers.findOne({ _id: audit.customerId ?? audit.entityId });
    await ensureCustomerNotification(customerNotifications, recipientId, audit, customer);
  }
}

module.exports = { customerNotificationSnapshot, notifyCustomerAction, backfillCustomerNotifications };
