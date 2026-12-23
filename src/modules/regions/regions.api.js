const { isAdmin, hasRole, hasAnyRole } = require('../../constants/roles');
const { ObjectId } = require('mongodb');
const { publicRegion } = require('./regions.presenter');
const { withRollback } = require('../customers/rollback');
const { regionAudit, publicRegionAudit, regionVersionFilter, restoreRegion } = require('./region-audit');
const { notifyRegionAction } = require('../notifications/region-notifications.service');


function registerRegionRoutes(app, { regions, customers, dailyPlans, assignments, auditLogs, regionNotifications, users, authenticate, requireOrgAdmin, logger, now }) {
  async function recordAction(step, audit) {
    await step(() => auditLogs.insertOne(audit), async () => {
      if (regionNotifications) await regionNotifications.deleteMany({ auditId: audit._id });
      return auditLogs.deleteOne({ _id: audit._id });
    });
    if (regionNotifications) await notifyRegionAction({ audit, regionNotifications, users });
  }
  app.post('/regions', authenticate, async (req, res) => {
    if (!hasAnyRole(res.locals.currentUser, ['org_admin', 'sotuvchi', 'product_creator'])) {
      return res.status(403).json({ message: 'Bu amal uchun ruxsat yo‘q.' });
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = req.body?.description === undefined ? '' : req.body.description;
    if (!name || name.length > 100 || typeof description !== 'string' || description.length > 1000) {
      return res.status(400).json({ message: 'Hudud nomini to‘g‘ri kiriting (izoh 1000 belgigacha).' });
    }

    try {
      const document = {
        _id: new ObjectId(), auditVersion: 0,
        name,
        nameKey: name.toLocaleLowerCase('uz'),
        description: description.trim(),
        createdBy: res.locals.currentUser._id,
        createdAt: new Date(now()),
      };
      await withRollback(async (step) => {
        await step(() => regions.insertOne(document), () => regions.deleteOne(regionVersionFilter(document)));
        await recordAction(step, regionAudit('region.created', null, document, res.locals.currentUser, document.createdAt));
      }, logger);
      return res.status(201).json({ region: publicRegion(document) });
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ message: 'Bu hudud allaqachon mavjud.' });
      logger.error('Hudud yaratishda xatolik:', error);
      return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  });

  app.get('/regions', authenticate, async (req, res) => {
    const search = req.query.search;
    if (search !== undefined && (typeof search !== 'string' || !search.trim() || search.trim().length > 100)) {
      return res.status(400).json({ message: 'Qidiruv so‘zini to‘g‘ri kiriting (100 belgigacha).' });
    }
    try {
      const filter = search === undefined ? {} : {
        name: new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
      };
      const items = await regions.find(filter).sort({ createdAt: -1 }).toArray();
      return res.json({ regions: items.map(publicRegion) });
    } catch (error) {
      logger.error('Hududlarni olishda xatolik:', error);
      return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  });

  async function history(req, res) {
    const { page = '1', limit = '20', action, actorId, regionId } = req.query;
    if (Object.keys(req.query).some((key) => !['page', 'limit', 'action', 'actorId', 'regionId'].includes(key)) ||
        typeof page !== 'string' || typeof limit !== 'string' || !/^[1-9]\d*$/.test(page) || !/^[1-9]\d*$/.test(limit) ||
        !Number.isSafeInteger(Number(page)) || !Number.isSafeInteger(Number(limit)) || Number(limit) > 100 ||
        !Number.isSafeInteger((Number(page) - 1) * Number(limit)) ||
        (action !== undefined && !['region.created', 'region.updated', 'region.deleted'].includes(action)) ||
        [actorId, regionId, req.params.id].some((id) => id !== undefined && (typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id))) ||
        (req.params.id && regionId && req.params.id !== regionId)) {
      return res.status(400).json({ message: 'Tarix filtrlari noto‘g‘ri.' });
    }
    const id = req.params.id ?? regionId;
    if (req.params.id && !await regions.findOne({ _id: new ObjectId(id) }) &&
        !await auditLogs.findOne({ entityType: 'region', entityId: new ObjectId(id) })) {
      return res.status(404).json({ message: 'Hudud tarixi topilmadi.' });
    }
    const filter = { entityType: 'region', ...(id && { entityId: new ObjectId(id) }),
      ...(action && { action }), ...(actorId && { actorId: new ObjectId(actorId) }) };
    const [total, rows] = await Promise.all([
      auditLogs.countDocuments(filter),
      auditLogs.find(filter).sort({ createdAt: -1, _id: -1 }).skip((Number(page) - 1) * Number(limit)).limit(Number(limit)).toArray(),
    ]);
    res.set('Cache-Control', 'no-store');
    return res.json({ audits: rows.map(publicRegionAudit), total, page: Number(page), limit: Number(limit) });
  }

  app.get('/regions/audit', authenticate, requireOrgAdmin, history);
  app.get('/regions/:id/audit', authenticate, requireOrgAdmin, history);

  async function loadRegion(req, res, next) {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Hudud ID noto‘g‘ri.' });
    }
    try {
      const region = await regions.findOne({ _id: new ObjectId(req.params.id) });
      if (!region) return res.status(404).json({ message: 'Hudud topilmadi.' });
      res.locals.region = region;
      return next();
    } catch (error) {
      logger.error('Hududni olishda xatolik:', error);
      return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  }

  function requireRegionEditor(allowProductCreator = false) {
    return (_req, res, next) => {
      const currentUser = res.locals.currentUser;
      const region = res.locals.region;
      if (!isAdmin(currentUser) &&
          (!(hasRole(currentUser, 'sotuvchi') || allowProductCreator && hasRole(currentUser, 'product_creator')) ||
            !region.createdBy.equals(currentUser._id))) {
        return res.status(403).json({ message: 'Bu hududni o‘zgartirishga ruxsat yo‘q.' });
      }
      return next();
    };
  }

  app.get('/regions/:id', authenticate, loadRegion, (_req, res) => {
    return res.json({ region: publicRegion(res.locals.region) });
  });

  app.patch('/regions/:id', authenticate, loadRegion, requireRegionEditor(true), async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ message: 'O‘zgartiriladigan maydonlarni kiriting.' });
    }
    const fields = Object.keys(req.body);
    if (!fields.length || fields.some((field) => !['name', 'description'].includes(field))) {
      return res.status(400).json({ message: 'Faqat name va description maydonlarini o‘zgartirish mumkin.' });
    }

    const changes = {};
    if ('name' in req.body) {
      if (typeof req.body.name !== 'string') return res.status(400).json({ message: 'Hudud nomi noto‘g‘ri.' });
      changes.name = req.body.name.trim();
      if (!changes.name || changes.name.length > 100) return res.status(400).json({ message: 'Hudud nomi noto‘g‘ri.' });
      changes.nameKey = changes.name.toLocaleLowerCase('uz');
    }
    if ('description' in req.body) {
      if (typeof req.body.description !== 'string' || req.body.description.length > 1000) {
        return res.status(400).json({ message: 'Hudud izohi noto‘g‘ri.' });
      }
      changes.description = req.body.description.trim();
    }

    try {
      const previous = res.locals.region;
      const changed = ('name' in changes && changes.name !== previous.name) ||
        ('description' in changes && changes.description !== (previous.description ?? ''));
      if (!changed) return res.json({ region: publicRegion(previous) });
      changes.updatedAt = new Date(now());
      changes.updatedBy = res.locals.currentUser._id;
      changes.auditVersion = (previous.auditVersion ?? 0) + 1;
      const filter = regionVersionFilter(previous);
      if (!isAdmin(res.locals.currentUser)) filter.createdBy = res.locals.currentUser._id;
      let updated;
      await withRollback(async (step) => {
        updated = await step(() => regions.findOneAndUpdate(filter, { $set: changes }, { returnDocument: 'after' }),
          () => regions.updateOne({ _id: previous._id, auditVersion: changes.auditVersion }, restoreRegion(previous)));
        if (!updated) return;
        await recordAction(step, regionAudit('region.updated', previous, updated, res.locals.currentUser, changes.updatedAt));
      }, logger);
      if (!updated) return res.status(409).json({ message: 'Hudud o‘zgargan. Yangilab qayta urinib ko‘ring.' });
      return res.json({ region: publicRegion(updated) });
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ message: 'Bu hudud allaqachon mavjud.' });
      logger.error('Hududni yangilashda xatolik:', error);
      return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  });

  app.delete('/regions/:id', authenticate, loadRegion, requireRegionEditor(), async (_req, res) => {
    try {
      if (await customers.countDocuments({ regionId: res.locals.region._id }, { limit: 1 })) {
        return res.status(409).json({ message: 'Bu hududga mijozlar biriktirilgan.' });
      }
      if (dailyPlans && await dailyPlans.countDocuments({ regionId: res.locals.region._id }, { limit: 1 })) {
        return res.status(409).json({ message: 'Bu hududga kunlik rejalar biriktirilgan.' });
      }
      if (assignments && await assignments.countDocuments({ regionId: res.locals.region._id }, { limit: 1 })) {
        return res.status(409).json({ message: 'Bu hududga boshliq rejalari biriktirilgan.' });
      }
      const filter = regionVersionFilter(res.locals.region);
      if (hasRole(res.locals.currentUser, 'sotuvchi')) filter.createdBy = res.locals.currentUser._id;
      let deleted;
      await withRollback(async (step) => {
        deleted = await step(() => regions.findOneAndDelete(filter), () => regions.insertOne(deleted));
        if (!deleted) return;
        await recordAction(step, regionAudit('region.deleted', deleted, null, res.locals.currentUser, new Date(now())));
      }, logger);
      if (!deleted) return res.status(409).json({ message: 'Hudud o‘zgargan. Yangilab qayta urinib ko‘ring.' });
      return res.sendStatus(204);
    } catch (error) {
      logger.error('Hududni o‘chirishda xatolik:', error);
      return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  });
}

module.exports = { registerRegionRoutes };
