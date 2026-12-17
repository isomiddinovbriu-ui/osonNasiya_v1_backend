const bcrypt = require('bcryptjs');
const { ObjectId } = require('mongodb');
const { normalizePhone, validPassword } = require('../auth/phone');
const { publicUser } = require('../users/users.presenter');

function publicOrganization(value) {
  return { id: value._id.toString(), name: value.name, ownerId: value.ownerId?.toString() ?? null,
    status: value.status, blockReason: value.blockReason ?? null, blockedAt: value.blockedAt ?? null,
    createdAt: value.createdAt, updatedAt: value.updatedAt ?? null };
}

function registerOrganizationRoutes(app, { organizations, users, refreshSessions, authenticate, requireSuperAdmin, logger, now }) {
  app.post('/organizations', authenticate, requireSuperAdmin, async (req, res) => {
    const body = req.body;
    const owner = body?.owner;
    const phoneNumber = normalizePhone(owner?.phoneNumber);
    if (!body || Object.keys(body).some((key) => !['name', 'owner'].includes(key)) ||
        typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 100 ||
        !owner || Object.keys(owner).some((key) => !['name', 'phoneNumber', 'password'].includes(key)) ||
        typeof owner.name !== 'string' || !owner.name.trim() || owner.name.trim().length > 100 ||
        !phoneNumber || !validPassword(owner.password)) {
      return res.status(400).json({ message: 'Tashkilot nomi, boshliq ismi, telefon va parolni kiriting (parol kamida 5 belgi, ko‘pi bilan 72 bayt).' });
    }
    const organizationId = new ObjectId();
    const ownerId = new ObjectId();
    const createdAt = new Date(now());
    let organizationInserted = false;
    let ownerInserted = false;
    try {
      if (await users.findOne({ phoneNumber })) return res.status(409).json({ message: 'Bu telefon raqami band.' });
      const organization = { _id: organizationId, name: body.name.trim(), ownerId, status: 'provisioning',
        sessionVersion: 0, createdAt, createdBy: res.locals.currentUser._id };
      const user = { _id: ownerId, name: owner.name.trim(), phoneNumber, role: 'org_admin', roles: [],
        organizationId, passwordHash: await bcrypt.hash(owner.password, 12), createdAt, createdBy: res.locals.currentUser._id };
      await organizations.insertOne(organization);
      organizationInserted = true;
      await users.insertOne(user);
      ownerInserted = true;
      await organizations.updateOne({ _id: organizationId, status: 'provisioning' }, { $set: { status: 'active' } });
      return res.status(201).json({ organization: publicOrganization({ ...organization, status: 'active' }), owner: publicUser(user) });
    } catch (error) {
      // Delete only records created by this request; never another owner's account.
      try {
        if (ownerInserted) await users.deleteOne({ _id: ownerId, organizationId });
        if (organizationInserted) await organizations.deleteOne({ _id: organizationId });
      } catch (rollbackError) { logger.error('Tashkilot yaratish rollback xatoligi:', rollbackError); }
      if (error.code === 11000) return res.status(409).json({ message: 'Bu telefon raqami band.' });
      logger.error('Tashkilot yaratishda xatolik:', error);
      return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  });

  app.get('/organizations', authenticate, requireSuperAdmin, async (req, res) => {
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 20);
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
        !Number.isSafeInteger((page - 1) * limit)) return res.status(400).json({ message: 'page yoki limit noto‘g‘ri.' });
    const list = await organizations.find({}).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray();
    return res.json({ organizations: list.map(publicOrganization), total: await organizations.countDocuments({}), page, limit });
  });

  app.get('/organizations/:id', authenticate, requireSuperAdmin, async (req, res) => {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ message: 'Tashkilot ID noto‘g‘ri.' });
    const organization = await organizations.findOne({ _id: new ObjectId(req.params.id) });
    if (!organization) return res.status(404).json({ message: 'Tashkilot topilmadi.' });
    const owner = await users.findOne({ _id: organization.ownerId, organizationId: organization._id });
    return res.json({ organization: publicOrganization(organization), owner: owner ? publicUser(owner) : null });
  });

  app.patch('/organizations/:id/status', authenticate, requireSuperAdmin, async (req, res) => {
    const body = req.body;
    if (!/^[a-f\d]{24}$/i.test(req.params.id) || !body ||
        Object.keys(body).some((key) => !['status', 'reason'].includes(key)) || !['active', 'blocked'].includes(body.status) ||
        body.status === 'blocked' && (typeof body.reason !== 'string' || !body.reason.trim() || body.reason.trim().length > 500)) {
      return res.status(400).json({ message: 'Tashkilot ID, status va bloklash sababini kiriting (1–500 belgi).' });
    }
    const _id = new ObjectId(req.params.id);
    const blocked = body.status === 'blocked';
    const date = new Date(now());
    const organization = await organizations.findOneAndUpdate({ _id, status: { $in: ['active', 'blocked'] } }, {
      $set: { status: body.status, blockReason: blocked ? body.reason.trim() : null,
        blockedAt: blocked ? date : null, blockedBy: blocked ? res.locals.currentUser._id : null, updatedAt: date },
      ...(blocked && { $inc: { sessionVersion: 1 } }),
    }, { returnDocument: 'after' });
    if (!organization) return res.status(404).json({ message: 'Tashkilot topilmadi.' });
    if (blocked) await refreshSessions.updateMany({ organizationId: _id, revokedAt: null }, { $set: { revokedAt: date } });
    return res.json({ organization: publicOrganization(organization) });
  });
}

module.exports = { registerOrganizationRoutes, publicOrganization };
