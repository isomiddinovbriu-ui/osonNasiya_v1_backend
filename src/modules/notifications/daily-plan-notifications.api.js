const { ObjectId } = require('mongodb');
const { validDate } = require('../reports/reports.service');
const { registerNotificationRoutes } = require('./notification-routes');

function registerDailyPlanNotificationRoutes(app, { authenticate, requireOrgAdmin, dailyPlanNotifications, now }) {
  const bossAuthenticate = (req, res, next) => authenticate(req, res, () => requireOrgAdmin(req, res, next));
  registerNotificationRoutes(app, { authenticate: bossAuthenticate, notifications: dailyPlanNotifications, now,
    path: '/notifications/daily-plans', queryKeys: ['date', 'regionId', 'ownerId'],
    queryFilter: ({ date, regionId, ownerId }) => {
      if (date !== undefined && !validDate(date) || [regionId, ownerId].some((value) => value !== undefined &&
          (typeof value !== 'string' || !/^[a-f\d]{24}$/i.test(value)))) throw Object.assign(new Error('Sana, hudud yoki xodim ID noto‘g‘ri.'), { status: 400 });
      return { ...(date && { date }), ...(regionId && { regionId: new ObjectId(regionId) }), ...(ownerId && { ownerId: new ObjectId(ownerId) }) };
    },
    present: (row) => ({ id: String(row._id), eventId: String(row.eventId), type: row.type,
      planId: String(row.planId), ownerId: String(row.ownerId), regionId: String(row.regionId), regionName: row.regionName,
      date: row.date, actorId: String(row.actorId), actorName: row.actorName, actorRole: row.actorRole,
      openedAt: row.openedAt, createdAt: row.createdAt, message: row.message, planUrl: `/daily-plans/${row.planId}` }),
  });
}

module.exports = { registerDailyPlanNotificationRoutes };
