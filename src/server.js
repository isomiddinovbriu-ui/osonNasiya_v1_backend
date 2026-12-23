require('dotenv').config();

const { MongoClient } = require('mongodb');
const { createApp } = require('./app');
const { seedSuperAdmin } = require('./modules/auth/auth.service');
const { readConfig } = require('./config/config');
const { createProductStorage } = require('./config/product-storage');
const { prepareCustomerIds } = require('./modules/customers/customer-id.service');
const { prepareProductIds } = require('./modules/catalog/product-id.service');
const { migrateCatalogGroups } = require('./modules/catalog/catalog-groups.migrate');
const { migratePayments } = require('./modules/payments/payments.migrate');
const { backfillPaymentAllocations } = require('./modules/payments/payment-allocations');
const { seedPaymentApps } = require('./modules/payments/payment-apps.seed');
const { closeExpiredPlans } = require('./modules/collections/daily-plans.api');
const { prepareDailyPlanIndexes } = require('./modules/collections/daily-plans.service');
const { closeExpiredAssignments } = require('./modules/collections/assignments.service');
const { prepareOrganizationIndexes } = require('./modules/organizations/organizations.indexes');

async function start() {
  const config = readConfig();
  const client = new MongoClient(config.mongoUri);
  try {
    await client.connect();
    const users = client.db().collection('users');
    const organizations = client.db().collection('organizations');
    const loginRequests = client.db().collection('login_requests');
    const refreshSessions = client.db().collection('refresh_sessions');
    const regions = client.db().collection('regions');
    const customers = client.db().collection('customers');
    const contacts = client.db().collection('contact_events');
    const counters = client.db().collection('counters');
    const productCategories = client.db().collection('product_categories');
    const products = client.db().collection('products');
    const payments = client.db().collection('payments');
    const paymentRequests = client.db().collection('payment_requests');
    const paymentVoidRequests = client.db().collection('payment_void_requests');
    const paymentNotifications = client.db().collection('payment_notifications');
    const paymentEditNotifications = client.db().collection('payment_edit_notifications');
    const productNotifications = client.db().collection('product_notifications');
    const regionNotifications = client.db().collection('region_notifications');
    const customerNotifications = client.db().collection('customer_notifications');
    const dailyPlanNotifications = client.db().collection('daily_plan_notifications');
    const dailyPlans = client.db().collection('daily_plans');
    const assignments = client.db().collection('assignments');
    const assignmentEvents = client.db().collection('assignment_events');
    const assignmentNotifications = client.db().collection('assignment_notifications');
    const auditLogs = client.db().collection('audit_logs');
    const paymentApps = client.db().collection('payment_apps');
    const imageStorage = createProductStorage(config);
    await seedSuperAdmin(users, config);
    if (await users.countDocuments({ role: { $ne: 'super_admin' }, organizationId: { $exists: false } })) {
      throw new Error('Eski ma’lumotlar bor. API serverni to‘xtatib, npm run reset:organizations -- --apply buyrug‘ini bajaring.');
    }
    await prepareOrganizationIndexes(users, organizations);
    await loginRequests.createIndex({ createdAt: -1 });
    await refreshSessions.createIndex({ tokenHash: 1 }, { unique: true });
    await refreshSessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await refreshSessions.createIndex({ userId: 1, revokedAt: 1 });
    await regions.createIndex({ organizationId: 1, nameKey: 1 }, { unique: true });
    await customers.createIndex({ regionId: 1, createdAt: -1 });
    await customers.createIndex({ assignedTo: 1, createdAt: -1 });
    await customers.createIndex({ assignedTo: 1, remainingBalance: 1, mijoz_id: 1 });
    await customers.createIndex({ createdBy: 1, regionId: 1 });
    await contacts.createIndex({ customerId: 1, contactedAt: -1, _id: -1 });
    await contacts.createIndex({ contactedAt: -1, _id: -1 });
    await contacts.createIndex({ promisedDate: 1, customerId: 1 });
    await customers.createIndex({ productId: 1 });
    await customers.createIndex({ createdAt: 1 });
    await customers.createIndex({ organizationId: 1, createdBy: 1, createdAt: -1, _id: -1 });
    await customers.createIndex({ remainingBalance: 1 });
    await customers.createIndex({ lat: 1 });
    await prepareCustomerIds(customers, counters);
    await payments.createIndex({ customerId: 1, paidAt: 1 });
    await payments.createIndex({ forMonth: 1, customerId: 1 });
    await payments.createIndex({ paidAt: -1 });
    await payments.createIndex({ receivedBy: 1, paidAt: 1, status: 1 });
    await paymentRequests.createIndex({ actorId: 1, key: 1 }, { unique: true });
    await paymentVoidRequests.createIndex({ paymentId: 1 },
      { unique: true, partialFilterExpression: { status: 'pending' } });
    await dailyPlanNotifications.createIndex({ organizationId: 1, recipientId: 1, createdAt: -1, _id: -1 });
    await dailyPlanNotifications.createIndex({ organizationId: 1, recipientId: 1, date: 1, regionId: 1, ownerId: 1 });
    await dailyPlanNotifications.createIndex({ organizationId: 1, eventId: 1, recipientId: 1 }, { unique: true });
    await dailyPlans.createIndex({ ownerId: 1, date: -1, regionId: 1 });
    await prepareDailyPlanIndexes(dailyPlans);
    await assignments.createIndex({ organizationId: 1, date: 1, status: 1, regionId: 1 });
    await payments.createIndex({ organizationId: 1, assignmentId: 1, status: 1, receivedBy: 1 });
    await assignments.createIndex({ organizationId: 1, 'participants.employeeId': 1, date: 1 });
    await assignmentEvents.createIndex({ organizationId: 1, assignmentId: 1, createdAt: -1, _id: -1 });
    await assignmentNotifications.createIndex({ organizationId: 1, recipientId: 1, createdAt: -1, _id: -1 });
    await assignmentNotifications.createIndex({ organizationId: 1, eventId: 1, recipientId: 1 }, { unique: true });
    const assignmentDeps = { assignments, assignmentEvents, assignmentNotifications, users, payments, now: Date.now, logger: console };
    await closeExpiredAssignments(assignmentDeps);
    await payments.createIndex({ dailyPlanId: 1, paidAt: 1 });
    await closeExpiredPlans(dailyPlans, new Date());
    await auditLogs.createIndex({ mijoz_id: 1, createdAt: -1, _id: -1 });
    await auditLogs.createIndex({ entityType: 1, entityId: 1, createdAt: -1 });
    await auditLogs.createIndex({ organizationId: 1, entityType: 1, createdAt: -1, _id: -1 });
    await paymentNotifications.createIndex({ organizationId: 1, recipientId: 1, createdAt: -1, _id: -1 });
    await paymentNotifications.createIndex({ organizationId: 1, recipientId: 1, regionId: 1, date: 1 });
    await paymentNotifications.createIndex({ organizationId: 1, paymentId: 1, recipientId: 1 }, { unique: true });
    await payments.createIndex({ organizationId: 1, regionId: 1, paidAt: -1 });
    await paymentEditNotifications.createIndex({ createdAt: -1, _id: -1 });
    await paymentEditNotifications.createIndex({ is_read: 1, createdAt: -1, _id: -1 });
    await productNotifications.createIndex({ organizationId: 1, recipientId: 1, createdAt: -1, _id: -1 });
    await productNotifications.createIndex({ organizationId: 1, recipientId: 1, is_read: 1, createdAt: -1, _id: -1 });
    await productNotifications.createIndex({ organizationId: 1, productId: 1, recipientId: 1 }, { unique: true });
    await regionNotifications.createIndex({ organizationId: 1, recipientId: 1, createdAt: -1, _id: -1 });
    await regionNotifications.createIndex({ organizationId: 1, recipientId: 1, is_read: 1, createdAt: -1, _id: -1 });
    await regionNotifications.createIndex({ organizationId: 1, auditId: 1, recipientId: 1 }, { unique: true });
    await customerNotifications.createIndex({ organizationId: 1, recipientId: 1, createdAt: -1, _id: -1 });
    await customerNotifications.createIndex({ organizationId: 1, recipientId: 1, is_read: 1, createdAt: -1, _id: -1 });
    await customerNotifications.createIndex({ organizationId: 1, auditId: 1, recipientId: 1 }, { unique: true });
    await migratePayments(customers, payments);
    await backfillPaymentAllocations(customers, payments);
    await seedPaymentApps(paymentApps);
    await productCategories.createIndex({ organizationId: 1, parentId: 1, nameKey: 1 }, { unique: true });
    await products.createIndex({ categoryId: 1, createdAt: -1 });
    await products.createIndex({ organizationId: 1, createdBy: 1, createdAt: -1, _id: -1 });
    await migrateCatalogGroups(productCategories, products);
    await prepareProductIds(products, counters);

    const app = createApp({
      organizations,
      users,
      loginRequests,
      refreshSessions,
      regions,
      customers,
      contacts,
      payments,
      paymentRequests,
      paymentVoidRequests,
      paymentNotifications,
      paymentEditNotifications,
      productNotifications,
      regionNotifications,
      customerNotifications,
      dailyPlanNotifications,
      dailyPlans,
      assignments,
      assignmentEvents,
      assignmentNotifications,
      auditLogs,
      paymentApps,
      counters,
      productCategories,
      products,
      imageStorage,
      jwtSecret: config.jwtSecret,
    });
    const server = app.listen(config.port, '0.0.0.0', () => {
      console.log(`OsonNasiya API ${config.port}-portda ishlayapti. Swagger: http://localhost:${config.port}/docs`);
    });
    let closingDay = false;
    const dayCloseTimer = setInterval(async () => {
      if (closingDay) return;
      closingDay = true;
      try { await Promise.all([closeExpiredPlans(dailyPlans, new Date()), closeExpiredAssignments(assignmentDeps)]); }
      catch (error) { console.error('Kunlik rejalarni yopishda xatolik:', error); }
      finally { closingDay = false; }
    }, 60_000);
    dayCloseTimer.unref();

    async function shutdown() {
      clearInterval(dayCloseTimer);
      server.close();
      await client.close();
    }
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    return server;
  } catch (error) {
    await client.close();
    throw error;
  }
}

if (require.main === module) {
  start().catch((error) => {
    console.error('Server ishga tushmadi:', error);
    process.exitCode = 1;
  });
}

module.exports = { start, seedSuperAdmin };
