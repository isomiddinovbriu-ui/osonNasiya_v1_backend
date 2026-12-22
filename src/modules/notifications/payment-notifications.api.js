const { ObjectId } = require('mongodb');
const { validDate, localDate } = require('../reports/reports.service');
const { registerNotificationRoutes } = require('./notification-routes');

const id = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
const invalid = (message) => Object.assign(new Error(message), { status: 400 });
const paymentsUrl = (regionId, date) => `/notifications/payments/${regionId}/payments?date=${date}`;

function registerPaymentNotificationRoutes(app, deps) {
  const { authenticate, requireOrgAdmin, paymentNotifications, regions, payments, now, logger } = deps;
  const bossAuthenticate = (req, res, next) => authenticate(req, res, () => requireOrgAdmin(req, res, next));
  registerNotificationRoutes(app, {
    authenticate: bossAuthenticate, notifications: paymentNotifications, now, path: '/notifications/payments',
    queryKeys: ['regionId', 'date'],
    queryFilter: ({ regionId, date }) => {
      if (regionId !== undefined && !id(regionId) || date !== undefined && !validDate(date)) throw invalid('regionId yoki date noto‘g‘ri.');
      return { ...(regionId && { regionId: new ObjectId(regionId) }), ...(date && { date }) };
    },
    present: (row) => ({ id: String(row._id), type: row.type, paymentId: String(row.paymentId),
      regionId: String(row.regionId), regionName: row.regionName, date: row.date,
      customerId: String(row.customerId), mijoz_id: row.mijoz_id, customerName: row.customerName,
      amount: row.amount, method: row.method, paymentType: row.paymentType,
      actorId: String(row.actorId), actorName: row.actorName, actorRole: row.actorRole,
      assignmentId: row.assignmentId?.toString() ?? null, assignmentContextId: row.assignmentContextId?.toString() ?? null,
      assignmentWarning: row.assignmentWarning, createdAt: row.createdAt,
      paymentsUrl: paymentsUrl(row.regionId, row.date) }),
  });

  app.get('/notifications/payments/:regionId/payments', authenticate, requireOrgAdmin, async (req, res) => {
    try {
      const { date = localDate(new Date(now())), page = '1', limit = '20' } = req.query;
      if (Object.keys(req.query).some((key) => !['date', 'page', 'limit'].includes(key)) || !id(req.params.regionId) || !validDate(date) ||
          typeof page !== 'string' || typeof limit !== 'string' || !/^[1-9]\d*$/.test(page) || !/^[1-9]\d*$/.test(limit) ||
          !Number.isSafeInteger(Number(page)) || !Number.isSafeInteger(Number(limit)) || Number(limit) > 100 ||
          !Number.isSafeInteger((Number(page) - 1) * Number(limit))) throw invalid('Hudud, sana yoki sahifalash noto‘g‘ri.');
      const regionId = new ObjectId(req.params.regionId);
      const region = await regions.findOne({ _id: regionId });
      if (!region) return res.status(404).json({ message: 'Hudud topilmadi.' });
      const start = new Date(`${date}T00:00:00+05:00`), end = new Date(start.getTime() + 86400000);
      const [data] = await payments.aggregate([
        { $match: { paidAt: { $gte: start, $lt: end }, status: { $ne: 'voided' }, amount: { $gt: 0 } } },
        { $lookup: { from: 'customers', localField: 'customerId', foreignField: '_id', as: 'customer' } },
        { $unwind: { path: '$customer', preserveNullAndEmptyArrays: true } },
        // Legacy receipts do not have regionId; use their customer's region.
        { $match: { $or: [{ regionId }, { regionId: null, 'customer.regionId': regionId }] } },
        { $facet: {
          summary: [{ $group: { _id: null, total: { $sum: 1 }, totalAmount: { $sum: '$amount' } } }],
          rows: [{ $sort: { paidAt: -1, _id: -1 } }, { $skip: (Number(page) - 1) * Number(limit) }, { $limit: Number(limit) },
            { $lookup: { from: 'users', localField: 'receivedBy', foreignField: '_id', as: 'receiver' } },
            { $project: { _id: 1, customerId: 1, mijoz_id: 1, 'customer.name': 1, 'customer.mijoz_id': 1,
              amount: 1, method: 1, type: 1, paidAt: 1, receivedBy: 1, receivedByRole: 1,
              'receiver.name': 1, status: 1, assignmentId: 1, dailyPlanId: 1, assignmentContextId: 1, assignmentWarning: 1 } }],
        } },
      ]).toArray();
      res.set('Cache-Control', 'no-store');
      return res.json({ regionId: String(regionId), regionName: region.name, date, timezone: 'Asia/Tashkent',
        total: data?.summary[0]?.total ?? 0, totalAmount: data?.summary[0]?.totalAmount ?? 0, page: Number(page), limit: Number(limit),
        payments: (data?.rows ?? []).map((p) => ({ paymentId: String(p._id), customerId: p.customerId?.toString() ?? null,
          mijoz_id: p.mijoz_id ?? p.customer?.mijoz_id ?? null, customerName: p.customer?.name ?? null,
          amount: p.amount, method: p.method, type: p.type, paidAt: p.paidAt,
          receivedBy: p.receivedBy?.toString() ?? null, receivedByName: p.receiver[0]?.name ?? null,
          receivedByRole: p.receivedByRole ?? null, status: p.status ?? 'active',
          assignmentId: p.assignmentId?.toString() ?? null, dailyPlanId: p.dailyPlanId?.toString() ?? null,
          assignmentContextId: p.assignmentContextId?.toString() ?? null, assignmentWarning: p.assignmentWarning ?? null })) });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ message: error.message });
      logger.error('Hudud to‘lovlari xatosi:', error);
      return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  });
}

module.exports = { registerPaymentNotificationRoutes };
