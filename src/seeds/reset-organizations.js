require('dotenv').config({ quiet: true });
const { MongoClient } = require('mongodb');
const { readConfig } = require('../config/config');
const { seedSuperAdmin } = require('../modules/auth/auth.service');
const { prepareOrganizationIndexes } = require('../modules/organizations/organizations.indexes');
const { createProductStorage } = require('../config/product-storage');

const COLLECTIONS = ['organizations', 'login_requests', 'refresh_sessions', 'regions', 'customers', 'contact_events',
  'counters', 'product_categories', 'products', 'payments', 'payment_requests', 'payment_void_requests',
  'payment_notifications', 'payment_edit_notifications', 'product_notifications', 'region_notifications', 'customer_notifications', 'daily_plan_notifications', 'daily_plans',
  'assignments', 'assignment_events', 'assignment_notifications', 'audit_logs', 'payment_apps'];

async function resetOrganizations(db, { apply = false, imageStorage, config }) {
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((row) => row.name);
  const unknown = names.filter((name) => name !== 'users' && !COLLECTIONS.includes(name));
  if (unknown.length) throw new Error(`Noma’lum collectionlar bor; tozalash to‘xtatildi: ${unknown.join(', ')}`);
  const users = db.collection('users');
  const summary = { database: db.databaseName, deletedUsers: await users.countDocuments({ role: { $ne: 'super_admin' } }), collections: {} };
  for (const name of COLLECTIONS.filter((item) => names.includes(item))) summary.collections[name] = await db.collection(name).countDocuments({});
  if (!apply) return { ...summary, applied: false };
  await seedSuperAdmin(users, config);
  // Revoke sessions before removing domain data. Run with the API server stopped.
  await db.collection('refresh_sessions').deleteMany({});
  const objectNames = new Set();
  for await (const user of users.find({ role: { $ne: 'super_admin' } })) {
    if (user.avatar?.objectName) objectNames.add(user.avatar.objectName);
  }
  for await (const product of db.collection('products').find({})) {
    for (const image of product.images || []) if (image.objectName) objectNames.add(image.objectName);
  }
  if (objectNames.size && !imageStorage) throw new Error('Rasmlarni tozalash uchun MinIO kerak.');
  for (const name of objectNames) await imageStorage.removeObject(name);
  await users.deleteMany({ role: { $ne: 'super_admin' } });
  for (const name of COLLECTIONS.filter((item) => names.includes(item))) await db.collection(name).drop();
  await prepareOrganizationIndexes(users, db.collection('organizations'));
  return { ...summary, deletedFiles: objectNames.size, applied: true };
}

async function main() {
  const config = readConfig();
  if (process.argv.includes('--apply')) {
    const listening = await new Promise((resolve) => {
      const socket = require('node:net').connect(config.port, '127.0.0.1');
      socket.setTimeout(1500);
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('error', () => { socket.destroy(); resolve(false); });
      socket.once('timeout', () => { socket.destroy(); resolve(false); });
    });
    if (listening) throw new Error('Avval API serverni to‘xtating. Tozalash vaqtida server ishlamasligi kerak.');
  }
  const client = new MongoClient(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    console.log(JSON.stringify(await resetOrganizations(client.db(), {
      apply: process.argv.includes('--apply'), config, imageStorage: createProductStorage(config),
    }), null, 2));
  } finally { await client.close(); }
}

if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { resetOrganizations, COLLECTIONS };
