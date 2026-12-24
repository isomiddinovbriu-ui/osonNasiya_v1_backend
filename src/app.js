const express = require('express');
const { createAuthMiddleware } = require('./middleware/auth.middleware');
const { scopedCollection } = require('./middleware/organization-scope');
const { registerOrganizationRoutes } = require('./modules/organizations/organizations.api');
const { registerAuthRoutes } = require('./modules/auth/auth.api');
const { registerUserRoutes } = require('./modules/users/users.api');
const { registerRegionRoutes } = require('./modules/regions/regions.api');
const { registerCustomerRoutes } = require('./modules/customers/customers.api');
const { registerContactRoutes } = require('./modules/contacts/contacts.api');
const { registerWorklistRoutes } = require('./modules/collections/worklist.api');
const { registerDailyPlanRoutes } = require('./modules/collections/daily-plans.api');
const { registerAssignmentRoutes } = require('./modules/collections/assignments.api');
const { registerCatalogRoutes } = require('./modules/catalog/catalog.api');
const { registerPaymentRoutes } = require('./modules/payments/payments.api');
const { registerPaymentScheduleRoutes } = require('./modules/payments/payment-schedule.api');
const { registerPaymentEditNotificationRoutes } = require('./modules/payments/payment-edit-notifications.api');
const { registerMonthlyPaymentNotificationRoutes } = require('./modules/notifications/monthly-payment.api');
const { registerProductNotificationRoutes } = require('./modules/notifications/product-notifications.api');
const { registerRegionNotificationRoutes } = require('./modules/notifications/region-notifications.api');
const { registerCustomerNotificationRoutes } = require('./modules/notifications/customer-notifications.api');
const { registerVoidRequestRoutes } = require('./modules/payments/void-requests.api');
const { registerReportRoutes } = require('./modules/reports/reports.api');
const { registerSellerSalesRoutes } = require('./modules/reports/seller-sales.api');
const { registerDashboardRoutes } = require('./modules/dashboard/dashboard.api');
const { registerPaymentNotificationRoutes } = require('./modules/notifications/payment-notifications.api');
const { registerDailyPlanNotificationRoutes } = require('./modules/notifications/daily-plan-notifications.api');
const openapi = require('./openapi.json');

const docsHtml = `<!doctype html>
<html lang="uz">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>OsonNasiya API — Swagger</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.33.0/swagger-ui.css">
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.33.0/swagger-ui-bundle.js"></script>
  <script>
    window.onload = () => SwaggerUIBundle({
      url: '/openapi.json',
      dom_id: '#swagger-ui',
      deepLinking: true,
      persistAuthorization: false
    });
  </script>
</body>
</html>`;

function createApp({ organizations, users, loginRequests, refreshSessions, regions, customers, contacts, payments, paymentApps, paymentRequests, paymentVoidRequests, paymentNotifications, paymentEditNotifications, productNotifications, regionNotifications, customerNotifications, dailyPlanNotifications, dailyPlans, assignments, assignmentEvents, assignmentNotifications, auditLogs, counters, productCategories, products, imageStorage, jwtSecret, logger = console, now = Date.now }) {
  if (!organizations) throw new Error('organizations collection kerak.');
  if ([assignments, assignmentEvents, assignmentNotifications].some(Boolean) &&
      ![assignments, assignmentEvents, assignmentNotifications].every(Boolean)) throw new Error('assignments, assignmentEvents va assignmentNotifications birga kerak.');
  if (!users || !loginRequests || !refreshSessions || !regions || !customers || !payments || !paymentApps || !paymentRequests || !auditLogs || !jwtSecret) throw new Error('users, loginRequests, refreshSessions, regions, customers, payments, paymentApps, paymentRequests, auditLogs va jwtSecret kerak.');

  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const origin = req.get('Origin');
    if (origin) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key, X-Organization-Id');
      res.set('Access-Control-Allow-Credentials', 'true');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: '16kb' }));

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/openapi.json', (_req, res) => res.json(openapi));
  app.get('/docs', (_req, res) => res.type('html').send(docsHtml));

  const { authenticate, requireSuperAdmin, requireOrgAdmin } = createAuthMiddleware({ users, organizations, refreshSessions, payments, paymentVoidRequests, jwtSecret, logger, now });
  registerAuthRoutes(app, { users, organizations, loginRequests, refreshSessions, jwtSecret, authenticate, logger, now });
  registerOrganizationRoutes(app, { users, organizations, refreshSessions, authenticate, requireSuperAdmin, logger, now });
  // Authentication and organization management use global identity repositories.
  // Every business repository is scoped by the authenticated organization.
  [users, regions, customers, contacts, payments, paymentRequests, paymentVoidRequests,
    paymentNotifications, paymentEditNotifications, productNotifications, regionNotifications, customerNotifications, dailyPlanNotifications, dailyPlans, assignments, assignmentEvents, assignmentNotifications, auditLogs, productCategories, products] =
    [users, regions, customers, contacts, payments, paymentRequests, paymentVoidRequests,
      paymentNotifications, paymentEditNotifications, productNotifications, regionNotifications, customerNotifications, dailyPlanNotifications, dailyPlans, assignments, assignmentEvents, assignmentNotifications, auditLogs, productCategories, products].map(scopedCollection);
  registerUserRoutes(app, { users, customers, products, productNotifications, regionNotifications, customerNotifications, auditLogs, authenticate, requireOrgAdmin, imageStorage, logger, now });
  registerRegionRoutes(app, { regions, customers, dailyPlans, assignments, auditLogs, regionNotifications, users, authenticate, requireOrgAdmin, logger, now });
  registerCustomerRoutes(app, { authenticate, users, customers, payments, paymentApps, paymentRequests, paymentVoidRequests, paymentNotifications, paymentEditNotifications, customerNotifications, dailyPlanNotifications, dailyPlans, assignments, assignmentEvents, assignmentNotifications, auditLogs, counters, regions, productCategories, products, jwtSecret, logger, now });
  if (contacts) registerContactRoutes(app, { authenticate, users, customers, contacts, payments, logger, now });
  registerWorklistRoutes(app, { authenticate, customers, payments, logger, now });
  if (dailyPlans) registerDailyPlanRoutes(app, { authenticate, dailyPlans, regions, customers, users, dailyPlanNotifications, logger, now });
  if (assignments) registerAssignmentRoutes(app, { assignments, assignmentEvents, assignmentNotifications, users, regions, payments, authenticate, requireOrgAdmin, now, logger });
  if (dailyPlanNotifications) registerDailyPlanNotificationRoutes(app, { authenticate, requireOrgAdmin, dailyPlanNotifications, now });
  if (paymentNotifications) registerPaymentNotificationRoutes(app, { authenticate, requireOrgAdmin, paymentNotifications, regions, payments, now, logger });
  registerPaymentRoutes(app, { authenticate, paymentApps, logger });
  registerPaymentScheduleRoutes(app, { authenticate, customers, payments, logger, now });
  if (paymentEditNotifications) registerPaymentEditNotificationRoutes(app, { authenticate, requireSuperAdmin: requireOrgAdmin, paymentEditNotifications, logger, now });
  registerMonthlyPaymentNotificationRoutes(app, { authenticate, customers, payments, logger, now });
  if (productNotifications) registerProductNotificationRoutes(app, { authenticate, productNotifications, now });
  if (regionNotifications) registerRegionNotificationRoutes(app, { authenticate, regionNotifications, now });
  if (customerNotifications) registerCustomerNotificationRoutes(app, { authenticate, customerNotifications, now });
  if (paymentVoidRequests && dailyPlans) registerVoidRequestRoutes(app, { authenticate, paymentVoidRequests, payments, dailyPlans, logger, now });
  registerReportRoutes(app, { authenticate, customers, payments, regions, users, logger, now });
  registerSellerSalesRoutes(app, { authenticate, customers, users, logger, now });
  registerDashboardRoutes(app, { authenticate, customers, payments, logger, now });
  if (productCategories && products && imageStorage) {
    if (!productNotifications) throw new Error('productNotifications collection kerak.');
    registerCatalogRoutes(app, { authenticate, productCategories, products, productNotifications, users, customers, counters, imageStorage, logger, now });
  }

  app.use((_req, res) => res.status(404).json({ message: 'Manzil topilmadi.' }));
  app.use(async (error, req, res, _next) => {
    if (error instanceof SyntaxError && 'body' in error) {
      if (req.method === 'POST' && req.path === '/auth/login') {
        try {
          await loginRequests.insertOne({
            createdAt: new Date(now()),
            login: '',
            ip: req.ip,
            userAgent: req.get('User-Agent') || null,
            status: 400,
            userId: null,
          });
        } catch (logError) {
          logger.error('Login so‘rovini yozishda xatolik:', logError);
          return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
        }
      }
      return res.status(400).json({ message: 'So‘rov formati noto‘g‘ri.' });
    }
    logger.error('So‘rov xatosi:', error);
    return res.status(error.status || 500).json({ message: error.status ? error.message : 'Serverda xatolik yuz berdi.' });
  });

  return app;
}

module.exports = { createApp };
