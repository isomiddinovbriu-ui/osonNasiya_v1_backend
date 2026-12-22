const { ObjectId } = require('mongodb');
const { STAFF_ROLES } = require('../../constants/roles');

function readFilter(role, isRead) {
  return role === 'org_admin' ? { is_read: isRead } : { [`readByRole.${role}`]: { $exists: isRead } };
}

function readUpdate(role, date) {
  return { $set: role === 'org_admin' ? { is_read: true, readAt: date } : { [`readByRole.${role}`]: date } };
}

function registerNotificationRoutes(app, { authenticate, notifications, now, path, present, queryKeys = [], queryFilter = () => ({}) }) {
  function publicNotification(row, role) {
    const readAt = role === 'org_admin' ? row.readAt : row.readByRole?.[role] ?? null;
    return { ...present(row), recipientRole: role, is_read: role === 'org_admin' ? row.is_read : readAt !== null, readAt };
  }

  function recipient(_req, res, next) {
    const user = res.locals.currentUser;
    const role = user.role === 'org_admin' ? 'org_admin' : user.activeMode;
    if (user.role !== 'org_admin' && (user.role !== 'employee' || !STAFF_ROLES.has(role) || !user.roles?.includes(role))) {
      return res.status(403).json({ message: 'Bu bildirishnomalar tashkilot foydalanuvchilari uchun.' });
    }
    res.locals.notificationRole = role;
    res.set('Cache-Control', 'no-store');
    next();
  }

  app.get(path, authenticate, recipient, async (req, res) => {
    const { page = '1', limit = '20', is_read } = req.query;
    if (Object.keys(req.query).some((key) => !['page', 'limit', 'is_read', ...queryKeys].includes(key)) ||
        typeof page !== 'string' || typeof limit !== 'string' ||
        !/^[1-9]\d*$/.test(page) || !/^[1-9]\d*$/.test(limit) ||
        !Number.isSafeInteger(Number(page)) || !Number.isSafeInteger(Number(limit)) || Number(limit) > 100 ||
        !Number.isSafeInteger((Number(page) - 1) * Number(limit)) ||
        (is_read !== undefined && !['true', 'false'].includes(is_read))) {
      return res.status(400).json({ message: 'page, limit yoki is_read noto‘g‘ri.' });
    }
    const own = { recipientId: res.locals.currentUser._id };
    const role = res.locals.notificationRole;
    const filter = { ...queryFilter(req.query), ...own, ...(is_read !== undefined && readFilter(role, is_read === 'true')) };
    const [total, unreadCount, rows] = await Promise.all([
      notifications.countDocuments(filter),
      notifications.countDocuments({ ...own, ...readFilter(role, false) }),
      notifications.find(filter).sort({ createdAt: -1, _id: -1 })
        .skip((Number(page) - 1) * Number(limit)).limit(Number(limit)).toArray(),
    ]);
    return res.json({ notifications: rows.map((row) => publicNotification(row, role)), total, unreadCount,
      page: Number(page), limit: Number(limit) });
  });

  app.patch(`${path}/read-all`, authenticate, recipient, async (_req, res) => {
    const role = res.locals.notificationRole;
    const result = await notifications.updateMany({ recipientId: res.locals.currentUser._id, ...readFilter(role, false) },
      readUpdate(role, new Date(now())));
    return res.json({ markedCount: result.modifiedCount });
  });

  app.patch(`${path}/:id/read`, authenticate, recipient, async (req, res) => {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) {
      return res.status(400).json({ message: 'Bildirishnoma ID noto‘g‘ri.' });
    }
    const own = { _id: new ObjectId(req.params.id), recipientId: res.locals.currentUser._id };
    const role = res.locals.notificationRole;
    const row = await notifications.findOneAndUpdate({ ...own, ...readFilter(role, false) },
      readUpdate(role, new Date(now())), { returnDocument: 'after' }) ||
      await notifications.findOne(own);
    if (!row) return res.status(404).json({ message: 'Bildirishnoma topilmadi.' });
    return res.json({ notification: publicNotification(row, role) });
  });
}

module.exports = { registerNotificationRoutes };
