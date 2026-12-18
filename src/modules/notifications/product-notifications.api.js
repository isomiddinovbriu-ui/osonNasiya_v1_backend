const { registerNotificationRoutes } = require('./notification-routes');

function publicProductNotification(row) {
  return {
    id: row._id.toString(), type: row.type,
    productId: row.productId.toString(), universalId: row.universalId,
    productName: row.productName, productTitle: row.productTitle,
    actorId: row.actorId.toString(), actorName: row.actorName,
    actorRole: row.actorRole, createdAt: row.createdAt,
  };
}

function registerProductNotificationRoutes(app, { authenticate, productNotifications, now }) {
  registerNotificationRoutes(app, { authenticate, notifications: productNotifications, now,
    path: '/notifications/products', present: publicProductNotification });
}

module.exports = { registerProductNotificationRoutes };
