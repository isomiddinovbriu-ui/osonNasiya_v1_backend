const { ObjectId } = require('mongodb');

async function ensureProductNotification(notifications, recipientId, source) {
  const filter = { recipientId, productId: source.productId };
  const document = {
    _id: new ObjectId(), ...filter, type: 'product.created',
    universalId: source.universalId, productName: source.productName, productTitle: source.productTitle,
    actorId: source.actorId, actorName: source.actorName, actorRole: source.actorRole,
    createdAt: source.createdAt, is_read: false, readAt: null, readByRole: {},
  };
  try {
    await notifications.updateOne(filter, { $setOnInsert: document }, { upsert: true });
  } catch (error) {
    // A concurrent product creation/backfill may have inserted this same recipient.
    if (error.code !== 11000 || !await notifications.findOne(filter)) throw error;
  }
}

async function backfillProductNotifications({ recipientId, productNotifications, products, users }) {
  const copied = new Set();
  const history = productNotifications.aggregate([
    { $match: { type: 'product.created' } },
    { $group: { _id: '$productId', notification: { $first: '$$ROOT' } } },
  ]);
  for await (const { notification } of history) {
    await ensureProductNotification(productNotifications, recipientId, notification);
    copied.add(notification.productId.toString());
  }
  // Include products created before notifications existed, and products whose
  // notification fan-out is still running concurrently with employee creation.
  for await (const product of products.find({})) {
    if (copied.has(product._id.toString())) continue;
    const source = await productNotifications.findOne({ productId: product._id, type: 'product.created' });
    const actor = !source && await users.findOne({ _id: product.createdBy });
    await ensureProductNotification(productNotifications, recipientId, source || {
      productId: product._id, universalId: product.universalId,
      productName: product.name, productTitle: product.title,
      actorId: product.createdBy, actorName: product.createdByName ?? actor?.name ?? actor?.login ?? null,
      actorRole: product.createdByRole ?? (actor?.role === 'org_admin' ? 'org_admin' : 'product_creator'),
      createdAt: product.createdAt,
    });
  }
}

module.exports = { ensureProductNotification, backfillProductNotifications };
