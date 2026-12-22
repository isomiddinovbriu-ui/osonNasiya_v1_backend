const { localDate } = require('../reports/reports.service');

// Call inside the payment's rollback scope. A plan is an accounting dimension,
// never a requirement for accepting an otherwise valid payment.
async function attachPaymentToDailyPlan(dailyPlans, payment, customer, step) {
  if (!dailyPlans) return null;
  const eligible = {
    ownerId: payment.receivedBy, regionId: customer.regionId,
    date: localDate(payment.paidAt), status: 'open', createdAt: { $lte: payment.paidAt },
    $or: [{ openedAt: { $lte: payment.paidAt } }, { openedAt: { $exists: false } }],
  };
  const plan = await dailyPlans.findOne(eligible);
  if (!plan) return null;
  const result = await step(() => dailyPlans.updateOne({ _id: plan._id, ...eligible }, {
    $push: { payments: { paymentId: payment._id, customerId: customer._id,
      mijoz_id: customer.mijoz_id, amount: payment.amount, type: payment.type,
      receivedBy: payment.receivedBy, paidAt: payment.paidAt, status: 'active' } },
    $inc: { paymentCount: 1, totalAmount: payment.amount },
  }), () => dailyPlans.updateOne({ _id: plan._id, 'payments.paymentId': payment._id }, {
    $pull: { payments: { paymentId: payment._id } }, $inc: { paymentCount: -1, totalAmount: -payment.amount },
  }));
  return result.matchedCount === 1 ? plan._id : null;
}

async function prepareDailyPlanIndexes(dailyPlans) {
  // Install the replacement before removing the old one. Existing plans keep
  // their IDs, totals and payment links; no historical payment is reassigned.
  await dailyPlans.createIndex({ organizationId: 1, ownerId: 1, regionId: 1, date: 1 }, { unique: true });
  for (const index of await dailyPlans.listIndexes().toArray()) {
    if (index.unique && index.key.regionDateKey === 1) await dailyPlans.dropIndex(index.name);
  }
}

module.exports = { attachPaymentToDailyPlan, prepareDailyPlanIndexes };
