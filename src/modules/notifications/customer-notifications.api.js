const { registerNotificationRoutes } = require('./notification-routes');

function publicCustomerNotification(row) {
  return {
    id: row._id.toString(), type: row.type, customerId: row.customerId.toString(), mijoz_id: row.mijoz_id,
    customerName: row.customerName, phoneNumber: row.phoneNumber, productName: row.productName,
    regionId: row.regionId, totalPrice: row.totalPrice, termMonths: row.termMonths,
    changedFields: row.changedFields, auditId: row.auditId.toString(), actorId: row.actorId.toString(),
    actorName: row.actorName, actorRole: row.actorRole, createdAt: row.createdAt,
  };
}

function registerCustomerNotificationRoutes(app, { authenticate, customerNotifications, now }) {
  registerNotificationRoutes(app, { authenticate, notifications: customerNotifications, now,
    path: '/notifications/customers', present: publicCustomerNotification });
}

module.exports = { registerCustomerNotificationRoutes };
