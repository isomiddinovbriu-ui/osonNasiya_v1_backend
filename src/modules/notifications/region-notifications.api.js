const { registerNotificationRoutes } = require('./notification-routes');

function publicRegionNotification(row) {
  return {
    id: row._id.toString(), type: row.type, regionId: row.regionId.toString(),
    regionName: row.regionName, previousRegionName: row.previousRegionName,
    auditId: row.auditId.toString(), actorId: row.actorId.toString(),
    actorName: row.actorName, actorRole: row.actorRole, createdAt: row.createdAt,
  };
}

function registerRegionNotificationRoutes(app, { authenticate, regionNotifications, now }) {
  registerNotificationRoutes(app, { authenticate, notifications: regionNotifications, now,
    path: '/notifications/regions', present: publicRegionNotification });
}

module.exports = { registerRegionNotificationRoutes };
