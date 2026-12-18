const bcrypt = require('bcryptjs');
const { ROLES } = require('../../constants/roles');
const { publicUser } = require('../users/users.presenter');
const { normalizePhone } = require('./phone');
const {
  ACCESS_SECONDS, COOKIE_NAME, signAccessToken, refreshCookie,
  createSession, rotateSession, revokeSession,
} = require('./session.service');

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;

function registerAuthRoutes(app, { users, organizations, loginRequests, refreshSessions, jwtSecret, authenticate, logger, now }) {
  const attempts = new Map();

  function cookieToken(req) {
    const part = req.get('Cookie')?.split(';').map((value) => value.trim())
      .find((value) => value.startsWith(`${COOKIE_NAME}=`));
    return part?.slice(COOKIE_NAME.length + 1) || null;
  }

  function tokenResponse(res, user, session, refreshToken) {
    const accessToken = signAccessToken(user, session._id, jwtSecret, session);
    res.set('Cache-Control', 'no-store');
    if (session.clientType === 'web' && refreshToken) res.set('Set-Cookie', refreshCookie(refreshToken));
    return res.json({
      token: accessToken, accessToken, expiresIn: ACCESS_SECONDS,
      refreshExpiresAt: session.expiresAt,
      activeMode: session.activeMode ?? null,
      availableModes: user.role === 'employee' ? user.roles : [],
      ...(session.clientType === 'mobile' && refreshToken && { refreshToken }),
      user: publicUser(user),
    });
  }

  app.post('/auth/login', async (req, res) => {
    const login = typeof req.body?.login === 'string' ? req.body.login.trim().toLowerCase() : '';
    const phoneNumber = normalizePhone(req.body?.phoneNumber);
    const activeMode = req.body?.activeMode ?? null;
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const clientType = req.body?.clientType ?? 'mobile';
    let recordAttempted = false;
    const record = async (status, userId = null) => {
      recordAttempted = true;
      await loginRequests.insertOne({
        createdAt: new Date(now()),
        login,
        phoneNumber,
        ip: req.ip,
        userAgent: req.get('User-Agent') || null,
        status,
        userId,
      });
    };
    if ((!login && !phoneNumber) || (login && req.body?.phoneNumber !== undefined) || !password || login.length > 100 || password.length > 1024 ||
        !['mobile', 'web'].includes(clientType)) {
      await record(400);
      return res.status(400).json({ message: 'Login va parolni kiriting.' });
    }

    const key = `${req.ip}:${phoneNumber || login}`;
    const previous = attempts.get(key);
    if (previous && previous.until > now() && previous.count >= MAX_FAILURES) {
      await record(429);
      return res.status(429).json({ message: 'Urinishlar ko‘payib ketdi. 15 daqiqadan keyin qayta urinib ko‘ring.' });
    }

    try {
      const user = await users.findOne(phoneNumber ? { phoneNumber, role: { $in: ['org_admin', 'employee'] } } : { login, role: 'super_admin' });
      const valid = user && !user.deletedAt && ROLES.has(user.role) && await bcrypt.compare(password, user.passwordHash);
      if (!valid) {
        const current = attempts.get(key);
        attempts.set(key, current && current.until > now()
          ? { count: current.count + 1, until: current.until }
          : { count: 1, until: now() + WINDOW_MS });
        await record(401);
        return res.status(401).json({ message: 'Login yoki parol noto‘g‘ri.' });
      }

      let organizationVersion = null;
      if (user.role !== 'super_admin') {
        const organization = user.organizationId && await organizations.findOne({ _id: user.organizationId });
        if (!organization || organization.status !== 'active') {
          await record(403, user._id);
          return res.status(403).json({ message: 'Tashkilot bloklangan.', reason: organization?.blockReason ?? null });
        }
        organizationVersion = organization.sessionVersion;
      }
      if (activeMode !== null && (user.role !== 'employee' || !user.roles?.includes(activeMode))) {
        await record(400, user._id);
        return res.status(400).json({ message: 'Ish rejimi noto‘g‘ri.' });
      }

      attempts.delete(key);
      const { refreshToken, session } = await createSession(refreshSessions, user, clientType, now, activeMode, organizationVersion);
      await record(200, user._id);
      return tokenResponse(res, user, session, refreshToken);
    } catch (error) {
      logger.error('Login xatosi:', error);
      if (!recordAttempted) {
        try {
          await record(500);
        } catch (logError) {
          logger.error('Login so‘rovini yozishda xatolik:', logError);
        }
      }
      return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  });

  app.post('/auth/refresh', async (req, res) => {
    const fromCookie = cookieToken(req);
    const refreshToken = fromCookie || req.body?.refreshToken;
    if (!refreshToken) return res.status(401).json({ message: 'Sessiya tugadi.' });
    try {
      const rotated = await rotateSession(refreshSessions, users, refreshToken, now, organizations);
      if (!rotated) return res.status(401).json({ message: 'Sessiya tugadi.' });
      return tokenResponse(res, rotated.user, rotated.session, rotated.refreshToken);
    } catch (error) {
      logger.error('Sessiyani yangilashda xatolik:', error);
      return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  });

  app.post('/auth/logout', async (req, res) => {
    const fromCookie = cookieToken(req);
    try {
      await revokeSession(refreshSessions, fromCookie || req.body?.refreshToken, now);
      res.set('Cache-Control', 'no-store');
      if (fromCookie) res.set('Set-Cookie', refreshCookie('', { maxAge: 0 }));
      return res.sendStatus(204);
    } catch (error) {
      logger.error('Sessiyadan chiqishda xatolik:', error);
      return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  });

  app.get('/auth/me', authenticate, (_req, res) => {
    res.set('Cache-Control', 'no-store');
    return res.json({ user: publicUser(res.locals.currentUser), activeMode: res.locals.session?.activeMode ?? null });
  });

  app.patch('/auth/mode', authenticate, async (req, res) => {
    const user = res.locals.currentUser;
    const mode = req.body?.activeMode;
    if (user.role !== 'employee' || !user.roles?.includes(mode) || !res.locals.session ||
        Object.keys(req.body || {}).some((key) => key !== 'activeMode')) {
      return res.status(400).json({ message: 'Ish rejimi noto‘g‘ri.' });
    }
    const current = res.locals.session;
    const session = await refreshSessions.findOneAndUpdate({
      _id: current._id, revokedAt: null, expiresAt: { $gt: new Date(now()) },
      tokenVersion: current.tokenVersion ?? { $exists: false },
    }, {
      $set: { activeMode: mode }, $inc: { tokenVersion: 1 },
    }, { returnDocument: 'after' });
    if (!session) return res.status(401).json({ message: 'Sessiya tugadi.' });
    return tokenResponse(res, user, session);
  });
}

module.exports = { registerAuthRoutes };
