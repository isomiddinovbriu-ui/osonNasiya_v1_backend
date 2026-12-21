const jwt = require('jsonwebtoken');
const { ObjectId } = require('mongodb');
const { ROLES } = require('../constants/roles');
const { organizationContext } = require('./organization-scope');

function createAuthMiddleware({ users, organizations, refreshSessions, payments, paymentVoidRequests, jwtSecret, logger, now = Date.now }) {
  async function authenticate(req, res, next) {
    const token = req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
    if (!token) return res.status(401).json({ message: 'Token topilmadi.' });

    try {
      const payload = jwt.verify(token, jwtSecret, { issuer: 'osonnasiya' });
      if (typeof payload === 'string' || !ObjectId.isValid(payload.sub)) {
        return res.status(401).json({ message: 'Sessiya tugadi.' });
      }
      const user = await users.findOne({ _id: new ObjectId(payload.sub) });
      if (!user || user.deletedAt || !ROLES.has(user.role) || user.role !== payload.role) {
        return res.status(401).json({ message: 'Sessiya tugadi.' });
      }
      if (payload.sid !== undefined) {
        if (!ObjectId.isValid(payload.sid)) return res.status(401).json({ message: 'Sessiya tugadi.' });
        const session = await refreshSessions.findOne({
          _id: new ObjectId(payload.sid), userId: user._id, revokedAt: null,
          expiresAt: { $gt: new Date(now()) },
        });
        if (!session || (session.credentialVersion ?? 0) !== (user.credentialVersion ?? 0)) {
          return res.status(401).json({ message: 'Sessiya tugadi.' });
        }
        if ((payload.tokenVersion ?? 0) !== (session.tokenVersion ?? 0) ||
            (user.role === 'employee' && (payload.activeMode !== (session.activeMode ?? null) ||
              (session.activeMode != null && !user.roles?.includes(session.activeMode))))) {
          return res.status(401).json({ message: 'Sessiya tugadi.' });
        }
        res.locals.session = session;
      }
      const readOnly = ['GET', 'HEAD'].includes(req.method);
      const voidMatch = req.method === 'POST' && req.path.match(/^\/customers\/([1-9]\d*)\/payments\/([a-f\d]{24})\/void\/?$/i);
      const approvalMatch = req.method === 'POST' && req.path.match(/^\/payment-void-requests\/([a-f\d]{24})\/approve\/?$/i);
      const superVoid = user.role === 'super_admin' && Boolean(voidMatch || approvalMatch);
      let organizationId = user.organizationId;
      if (user.role !== 'super_admin') {
        if (!payload.sid || !user.organizationId) return res.status(401).json({ message: 'Sessiya tugadi.' });
        const organization = await organizations.findOne({ _id: user.organizationId });
        if (!organization || organization.status !== 'active') {
          return res.status(403).json({ message: 'Tashkilot bloklangan.', reason: organization?.blockReason ?? null });
        }
        if (res.locals.session.organizationVersion !== organization.sessionVersion ||
            String(res.locals.session.organizationId) !== String(user.organizationId)) {
          return res.status(401).json({ message: 'Sessiya tugadi.' });
        }
        res.locals.organization = organization;
      } else if (!readOnly && !superVoid && !req.path.startsWith('/auth/') && !req.path.startsWith('/organizations')) {
        return res.status(403).json({ message: 'Bu amal tashkilot foydalanuvchilari uchun.' });
      }
      if (superVoid) {
        const target = voidMatch
          ? await payments.findOne({ _id: new ObjectId(voidMatch[2]), mijoz_id: Number(voidMatch[1]) })
          : await paymentVoidRequests.findOne({ _id: new ObjectId(approvalMatch[1]) });
        if (!target?.organizationId) return res.status(404).json({ message: 'To‘lov yoki so‘rov topilmadi.' });
        organizationId = target.organizationId;
        if (!await organizations.findOne({ _id: organizationId })) return res.status(404).json({ message: 'Tashkilot topilmadi.' });
      }
      const selectedOrganization = req.get('X-Organization-Id');
      if (superVoid && selectedOrganization !== undefined && selectedOrganization !== String(organizationId)) {
        return res.status(403).json({ message: 'To‘lov boshqa tashkilotga tegishli.' });
      }
      if (user.role === 'super_admin' && readOnly && selectedOrganization !== undefined) {
        if (!/^[a-f\d]{24}$/i.test(selectedOrganization)) return res.status(400).json({ message: 'X-Organization-Id noto‘g‘ri.' });
        organizationId = new ObjectId(selectedOrganization);
        if (!await organizations.findOne({ _id: organizationId })) return res.status(404).json({ message: 'Tashkilot topilmadi.' });
      } else if (user.role !== 'super_admin' && selectedOrganization !== undefined && selectedOrganization !== String(user.organizationId)) {
        return res.status(403).json({ message: 'Boshqa tashkilotni tanlash uchun ruxsat yo‘q.' });
      }
      if (user.role === 'employee' && !res.locals.session.activeMode &&
          !['/auth/me', '/auth/mode'].includes(req.path)) {
        return res.status(403).json({ message: 'Avval ish rolini tanlang.', code: 'MODE_REQUIRED' });
      }
      res.locals.currentUser = { ...user, activeMode: res.locals.session?.activeMode ?? null };
      return organizationContext.run({ organizationId,
        globalRead: user.role === 'super_admin' && readOnly,
      }, next);
    } catch (error) {
      if (error instanceof jwt.JsonWebTokenError || error instanceof jwt.TokenExpiredError) {
        return res.status(401).json({ message: 'Sessiya tugadi.' });
      }
      logger.error('Autentifikatsiya xatosi:', error);
      return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  }

  function requireSuperAdmin(_req, res, next) {
    if (res.locals.currentUser.role !== 'super_admin') {
      return res.status(403).json({ message: 'Bu amal uchun ruxsat yo‘q.' });
    }
    return next();
  }

  function requireOrgAdmin(req, res, next) {
    if (res.locals.currentUser.role === 'super_admin' && ['GET', 'HEAD'].includes(req.method)) return next();
    if (res.locals.currentUser.role !== 'org_admin') return res.status(403).json({ message: 'Bu amal tashkilot boshlig‘i uchun.' });
    return next();
  }

  return { authenticate, requireSuperAdmin, requireOrgAdmin };
}

module.exports = { createAuthMiddleware };
