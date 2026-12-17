const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { once } = require('node:events');
const { MongoClient, ObjectId } = require('mongodb');
const bcrypt = require('bcryptjs');
const { createApp } = require('../src/app');
const { prepareOrganizationIndexes } = require('../src/modules/organizations/organizations.indexes');
const { scopedCollection, organizationContext } = require('../src/middleware/organization-scope');
const { resetOrganizations } = require('../src/seeds/reset-organizations');
require('dotenv').config({ quiet: true });

const databaseName = `osonnasiya_test_org_${new ObjectId().toHexString()}`;
let client, db, server, base, superToken, a, b, employee, employeeToken;
const config = { superAdminLogin: 'test_root', superAdminPassword: 'test-password' };
const objects = new Map();
const storage = { async ensureBucket() {}, async putObject(name, data) { objects.set(name, data); },
  async removeObject(name) { objects.delete(name); } };

async function request(method, path, body, token) {
  const response = await fetch(`${base}${path}`, { method, headers: {
    ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }),
  }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  const value = response.status === 204 ? null : await response.json();
  return { status: response.status, body: value, headers: response.headers };
}
async function expect(method, path, body, token, status = 200) {
  const result = await request(method, path, body, token);
  assert.equal(result.status, status, JSON.stringify(result.body));
  return result.body;
}
async function login(phoneNumber, extra = {}) {
  return expect('POST', '/auth/login', { phoneNumber, password: 'test-password', ...extra });
}

before(async () => {
  client = new MongoClient(process.env.TEST_MONGODB_URI || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017', { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  db = client.db(databaseName);
  const collections = Object.fromEntries(Object.entries({ organizations: 'organizations', users: 'users', loginRequests: 'login_requests',
    refreshSessions: 'refresh_sessions', regions: 'regions', customers: 'customers', contacts: 'contact_events', payments: 'payments',
    paymentApps: 'payment_apps', paymentRequests: 'payment_requests', paymentVoidRequests: 'payment_void_requests',
    paymentEditNotifications: 'payment_edit_notifications', dailyPlans: 'daily_plans', auditLogs: 'audit_logs', counters: 'counters',
    productCategories: 'product_categories', products: 'products' }).map(([key, name]) => [key, db.collection(name)]));
  await collections.users.insertOne({ login: config.superAdminLogin, role: 'super_admin', passwordHash: await bcrypt.hash(config.superAdminPassword, 4) });
  // Include the legacy index to test its migration to phone-only identities.
  await collections.users.createIndex({ login: 1 }, { unique: true });
  await collections.users.createIndex({ organizationId: 1, role: 1 }, { unique: true,
    partialFilterExpression: { role: 'organization_admin' } });
  await prepareOrganizationIndexes(collections.users, collections.organizations);
  await collections.regions.createIndex({ organizationId: 1, nameKey: 1 }, { unique: true });
  await collections.productCategories.createIndex({ organizationId: 1, parentId: 1, nameKey: 1 }, { unique: true });
  const app = createApp({ ...collections, imageStorage: storage, jwtSecret: 'organization-test-secret-at-least-32-characters', logger: console });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  superToken = (await expect('POST', '/auth/login', { login: config.superAdminLogin, password: config.superAdminPassword })).token;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  // Never drop the configured application database.
  if (db && /^osonnasiya_test_org_[a-f\d]{24}$/.test(db.databaseName)) await db.dropDatabase();
  if (client) await client.close();
});

test('super admin creates one phone-only owner per organization; owner cannot create organizations', async () => {
  a = await expect('POST', '/organizations', { name: 'A', owner: { name: 'A owner', phoneNumber: '90 000 00 01', password: 'test-password' } }, superToken, 201);
  b = await expect('POST', '/organizations', { name: 'B', owner: { name: 'B owner', phoneNumber: '+998900000002', password: 'test-password' } }, superToken, 201);
  a.session = await login('+998900000001');
  b.session = await login('+998900000002');
  assert.equal(a.owner.role, 'org_admin');
  assert.equal(a.owner.organizationId, a.organization.id);
  assert.equal(a.owner.login, null);
  await expect('POST', '/organizations', {}, a.session.token, 403);
  await expect('POST', '/users', {}, superToken, 403);
  await expect('POST', '/organizations', { name: 'Duplicate', owner: { name: 'Duplicate', phoneNumber: '900000001', password: 'test-password' } }, superToken, 409);
  await assert.rejects(db.collection('users').insertOne({ role: 'org_admin', organizationId: new ObjectId(a.organization.id) }), { code: 11000 });
  assert.equal(await db.collection('organizations').countDocuments({}), 2);
});

test('employees receive all three capabilities; phone numbers are globally unique and roles cannot be supplied', async () => {
  employee = (await expect('POST', '/users', { name: 'Staff A', phoneNumber: '+998900000003', password: 'test-password' }, a.session.token, 201)).user;
  assert.deepEqual([...employee.roles].sort(), ['product_creator', 'sotuvchi', 'yiguvchi']);
  assert.equal(employee.role, 'employee');
  await expect('POST', '/users', { name: 'Duplicate', phoneNumber: '90 000 00 03', password: 'test-password' }, b.session.token, 409);
  await expect('POST', '/users', { name: 'Invalid', phoneNumber: '+998900000004', password: 'test-password', role: 'org_admin' }, a.session.token, 400);
  await expect('POST', '/auth/login', { login: '+998900000003', password: 'test-password' }, undefined, 401);
  const session = await login('900000003', { activeMode: 'sotuvchi' });
  employeeToken = session.token;
  assert.equal(session.activeMode, 'sotuvchi');
  assert.equal(session.expiresIn, 900);
  assert.equal(session.availableModes.length, 3);
  await expect('POST', '/users', {}, employeeToken, 403);
  await expect('PATCH', `/users/${employee.id}`, { roles: ['org_admin'] }, a.session.token, 400);
  const listed = await expect('GET', '/users', undefined, b.session.token);
  assert.equal(listed.users.length, 0);
  await expect('GET', `/users/${employee.id}`, undefined, b.session.token, 404);
  await expect('PATCH', `/users/${employee.id}`, { name: 'Stolen' }, b.session.token, 404);
});

test('organization scope isolates concurrent reads, writes, upserts, distinct and joined aggregates', async () => {
  const repo = scopedCollection(db.collection('customers'));
  assert.throws(() => repo.find({}), /konteksti/);
  const scope = (id, fn) => organizationContext.run({ organizationId: new ObjectId(id) }, fn);
  await Promise.all([scope(a.organization.id, () => repo.insertOne({ name: 'Only A', organizationId: new ObjectId(b.organization.id) })),
    scope(b.organization.id, () => repo.insertOne({ name: 'Only B' }))]);
  const [aa, bb] = await Promise.all([scope(a.organization.id, () => repo.find({}).toArray()), scope(b.organization.id, () => repo.find({}).toArray())]);
  assert.deepEqual(aa.map((row) => row.name), ['Only A']);
  assert.deepEqual(bb.map((row) => row.name), ['Only B']);
  await scope(a.organization.id, async () => {
    assert.equal(await repo.findOne({ _id: bb[0]._id }), null);
    assert.equal((await repo.deleteOne({ _id: bb[0]._id })).deletedCount, 0);
    assert.equal((await repo.updateOne({ _id: bb[0]._id }, { $set: { name: 'Stolen' } })).modifiedCount, 0);
    assert.throws(() => repo.updateOne({}, { $set: { organizationId: new ObjectId() } }), /organizationId/);
    assert.deepEqual(await repo.distinct('name', {}), ['Only A']);
    await repo.updateOne({ name: 'A upsert' }, { $set: { remainingBalance: 0 } }, { upsert: true });
    const payments = scopedCollection(db.collection('payments'));
    // Even a malformed cross-organization foreign key must not leak the foreign document.
    await payments.insertOne({ customerId: bb[0]._id, amount: 1 });
    const rows = await payments.aggregate([{ $lookup: { from: 'customers', localField: 'customerId', foreignField: '_id', as: 'customer' } }]).toArray();
    assert.deepEqual(rows[0].customer, []);
    await payments.deleteMany({});
    await repo.deleteMany({});
  });
  await scope(b.organization.id, () => repo.deleteMany({}));
});

test('seller mode permits catalog, customer creation and collection; IDs and reports cannot cross organizations', async () => {
  const category = (await expect('POST', '/product-categories', { name: 'Group' }, employeeToken, 201)).category;
  const section = (await expect('POST', '/product-categories', { name: 'Section', parentId: category.id }, employeeToken, 201)).category;
  const product = (await expect('POST', '/products', { name: 'Product', title: 'Product', categoryId: section.id,
    originalPrice: 100, minSellingPrice: 100, warrantyPeriod: 1 }, employeeToken, 201)).product;
  const region = (await expect('POST', '/regions', { name: 'Shared name' }, employeeToken, 201)).region;
  await expect('POST', '/regions', { name: 'Shared name' }, b.session.token, 201);
  const body = { name: 'Customer', phoneNumber: '+998900000009', groupId: category.id, sectionId: section.id, productId: product.id,
    regionId: region.id, lat: 41, long: 69, totalPrice: 1200, downPayment: 0, termMonths: 12 };
  const customer = (await expect('POST', '/customers', body, employeeToken, 201)).customer;
  await expect('POST', '/customers', body, b.session.token, 404);
  await expect('POST', `/customers/${customer.mijoz_id}/payments`, { amount: 100, method: 'cash' }, employeeToken, 201);
  await expect('GET', `/customers/${customer.mijoz_id}`, undefined, b.session.token, 404);
  assert.equal((await expect('GET', '/customers', undefined, b.session.token)).total, 0);
  await expect('PATCH', '/auth/mode', { activeMode: 'yiguvchi' }, employeeToken);
  await expect('POST', '/customers', { ...body, name: 'Created in collector mode' }, employeeToken, 201);
  assert.equal((await expect('GET', '/auth/me', undefined, employeeToken)).activeMode, 'yiguvchi');
  await expect('GET', '/reports/revenue', undefined, a.session.token);
  const revenue = await expect('GET', '/reports/revenue', undefined, b.session.token);
  assert.equal(revenue.rows.length, 0);
  const raw = await db.collection('customers').findOne({ mijoz_id: customer.mijoz_id });
  assert.equal(raw.organizationId.toString(), a.organization.id);
  assert.equal((await db.collection('payments').findOne({ customerId: raw._id })).organizationId.toString(), a.organization.id);
});

test('refresh rotates, logout revokes, and web sessions use HttpOnly cookies', async () => {
  const session = await login('+998900000003');
  const next = await expect('POST', '/auth/refresh', { refreshToken: session.refreshToken });
  assert.notEqual(next.refreshToken, session.refreshToken);
  await expect('POST', '/auth/refresh', { refreshToken: session.refreshToken }, undefined, 401);
  await expect('POST', '/auth/logout', { refreshToken: next.refreshToken }, undefined, 204);
  await expect('GET', '/auth/me', undefined, next.token, 401);
  const web = await request('POST', '/auth/login', { phoneNumber: '+998900000003', password: 'test-password', clientType: 'web' });
  assert.equal(web.status, 200);
  assert.equal(web.body.refreshToken, undefined);
  assert.match(web.headers.get('set-cookie'), /HttpOnly.*SameSite=Strict.*Secure/);
});

test('blocking requires a reason, denies login/access/refresh, and unblocking does not restore old sessions', async () => {
  await expect('PATCH', `/organizations/${a.organization.id}/status`, { status: 'blocked' }, superToken, 400);
  await expect('PATCH', `/organizations/${a.organization.id}/status`, { status: 'blocked', reason: 'Test block' }, b.session.token, 403);
  await expect('PATCH', `/organizations/${a.organization.id}/status`, { status: 'blocked', reason: 'Test block' }, superToken);
  const denied = await expect('POST', '/auth/login', { phoneNumber: '+998900000003', password: 'test-password' }, undefined, 403);
  assert.equal(denied.reason, 'Test block');
  await expect('GET', '/customers', undefined, employeeToken, 401);
  await expect('POST', '/auth/refresh', { refreshToken: a.session.refreshToken }, undefined, 401);
  await expect('GET', '/customers', undefined, b.session.token);
  await expect('PATCH', `/organizations/${a.organization.id}/status`, { status: 'active' }, superToken);
  await expect('GET', '/auth/me', undefined, employeeToken, 401);
  await expect('POST', '/auth/refresh', { refreshToken: a.session.refreshToken }, undefined, 401);
  await login('+998900000003');
  // A session created concurrently using the pre-block version is also invalid.
  const { createSession, signAccessToken } = require('../src/modules/auth/session.service');
  const user = await db.collection('users').findOne({ _id: new ObjectId(employee.id) });
  const raced = await createSession(db.collection('refresh_sessions'), user, 'mobile', Date.now, 'sotuvchi', 0);
  await expect('GET', '/auth/me', undefined, signAccessToken(user, raced.session._id, 'organization-test-secret-at-least-32-characters'), 401);
  await expect('POST', '/auth/refresh', { refreshToken: raced.refreshToken }, undefined, 401);
});

test('reset has a preview, preserves super admin and clears all organization data and sessions', async () => {
  const beforeAdmin = await db.collection('users').findOne({ role: 'super_admin' });
  const preview = await resetOrganizations(db, { config });
  assert.equal(preview.applied, false);
  assert.equal(await db.collection('organizations').countDocuments({}), 2);
  const result = await resetOrganizations(db, { apply: true, config, imageStorage: storage });
  assert.equal(result.applied, true);
  assert.equal(await db.collection('users').countDocuments({}), 1);
  const admin = await db.collection('users').findOne({ role: 'super_admin' });
  assert.equal(admin.passwordHash, beforeAdmin.passwordHash);
  assert.equal(admin._id.toString(), beforeAdmin._id.toString());
  assert.equal(await db.collection('organizations').countDocuments({}), 0);
  assert.equal(await db.collection('refresh_sessions').countDocuments({}), 0);
});
