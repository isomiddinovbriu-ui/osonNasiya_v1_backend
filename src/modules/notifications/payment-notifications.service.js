const { ObjectId } = require('mongodb');
const { localDate } = require('../reports/reports.service');

async function notifyPaymentReceived({ paymentNotifications, users, regions }, step, payment, customer, actor) {
  // The receipt retains its region even if customer data changes later.
  payment.regionId = customer.regionId;
  if (!paymentNotifications) return;
  const region = await regions.findOne({ _id: customer.regionId });
  const date = localDate(payment.paidAt);
  const owners = users.find({ role: 'org_admin', deletedAt: { $exists: false } }).project({ _id: 1 });
  for await (const owner of owners) {
    const row = {
      _id: new ObjectId(), recipientId: owner._id, paymentId: payment._id,
      type: 'payment.received', regionId: customer.regionId, regionName: region?.name ?? null, date,
      customerId: customer._id, mijoz_id: customer.mijoz_id, customerName: customer.name,
      amount: payment.amount, method: payment.method, paymentType: payment.type,
      actorId: actor._id, actorName: actor.name ?? null, actorRole: actor.activeMode ?? actor.role,
      assignmentId: payment.assignmentId ?? null, assignmentContextId: payment.assignmentContextId ?? null,
      assignmentWarning: payment.assignmentWarning ?? null, createdAt: payment.paidAt,
      is_read: false, readAt: null, readByRole: {},
    };
    await step(() => paymentNotifications.insertOne(row), () => paymentNotifications.deleteOne({ _id: row._id }));
  }
}

module.exports = { notifyPaymentReceived };
