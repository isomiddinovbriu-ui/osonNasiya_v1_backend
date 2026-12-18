const { ObjectId } = require('mongodb');

function publicProductNotification(row) {
  return {
    id: row._id.toString(), type: row.type,
    productId: row.productId.toString(), universalId: row.universalId,
    productName: row.productName, productTitle: row.productTitle,
    actorId: row.actorId.toString(), actorName: row.actorName,
    actorRole: row.actorRole, createdAt: row.createdAt,
    is_read: row.is_read, readAt: row.readAt,
  };
}

function registerProductNotificationRoutes(app, { authenticate, productNotifications, now }) {
  function recipient(_req, res, next) {
    if (!['org_admin', 'employee'].includes(res.locals.currentUser.role)) {
      return res.status(403).json({ message: 'Bu bildirishnomalar tashkilot foydalanuvchilari uchun.' });
    }
    res.set('Cache-Control', 'no-store');
    next();
  }

  app.get('/notifications/products', authenticate, recipient, async (req, res) => {
    const { page = '1', limit = '20', is_read } = req.query;
    if (Object.keys(req.query).some((key) => !['page', 'limit', 'is_read'].includes(key)) ||
        typeof page !== 'string' || typeof limit !== 'string' ||
        !/^[1-9]\d*$/.test(page) || !/^[1-9]\d*$/.test(limit) ||
        !Number.isSafeInteger(Number(page)) || !Number.isSafeInteger(Number(limit)) || Number(limit) > 100 ||
        !Number.isSafeInteger((Number(page) - 1) * Number(limit)) ||
        (is_read !== undefined && !['true', 'false'].includes(is_read))) {
      return res.status(400).json({ message: 'page, limit yoki is_read noto‘g‘ri.' });
    }
    const own = { recipientId: res.locals.currentUser._id };
    const filter = { ...own, ...(is_read !== undefined && { is_read: is_read === 'true' }) };
    const [total, unreadCount, rows] = await Promise.all([
      productNotifications.countDocuments(filter),
      productNotifications.countDocuments({ ...own, is_read: false }),
      productNotifications.find(filter).sort({ createdAt: -1, _id: -1 })
        .skip((Number(page) - 1) * Number(limit)).limit(Number(limit)).toArray(),
    ]);
    return res.json({ notifications: rows.map(publicProductNotification), total, unreadCount,
      page: Number(page), limit: Number(limit) });
  });

  app.patch('/notifications/products/read-all', authenticate, recipient, async (_req, res) => {
    const result = await productNotifications.updateMany({ recipientId: res.locals.currentUser._id, is_read: false },
      { $set: { is_read: true, readAt: new Date(now()) } });
    return res.json({ markedCount: result.modifiedCount });
  });

  app.patch('/notifications/products/:id/read', authenticate, recipient, async (req, res) => {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) {
      return res.status(400).json({ message: 'Bildirishnoma ID noto‘g‘ri.' });
    }
    const own = { _id: new ObjectId(req.params.id), recipientId: res.locals.currentUser._id };
    const row = await productNotifications.findOneAndUpdate({ ...own, is_read: false },
      { $set: { is_read: true, readAt: new Date(now()) } }, { returnDocument: 'after' }) ||
      await productNotifications.findOne(own);
    if (!row) return res.status(404).json({ message: 'Bildirishnoma topilmadi.' });
    return res.json({ notification: publicProductNotification(row) });
  });
}

module.exports = { registerProductNotificationRoutes };
