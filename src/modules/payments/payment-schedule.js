const { localDate, installmentDueDate, collectionWorkItem, overdueAmount } = require('../reports/reports.service');
const { allocatePayments } = require('./payment-allocations');

function scheduleSummary(customer, date = new Date()) {
  const created = localDate(customer.createdAt);
  const today = localDate(date);
  const contractEndDate = installmentDueDate(created, customer.termMonths, customer.paymentDay);
  const remaining = Array.isArray(customer.payments) ? allocatePayments(customer, customer.payments).remaining : undefined;
  const work = collectionWorkItem(customer, today, remaining);
  return {
    paymentDay: customer.paymentDay ?? Number(created.slice(8)),
    firstPaymentDate: installmentDueDate(created, 1, customer.paymentDay), contractEndDate,
    dueAmount: overdueAmount(customer, today, remaining),
    isOverdue: Boolean(work && work.daysOverdue > 0), daysOverdue: work?.daysOverdue ?? 0,
    isContractOverdue: customer.remainingBalance > 0 && today > contractEndDate,
  };
}

function paymentTiming(customer, payment, allocations = []) {
  const created = localDate(customer.createdAt);
  const paidDate = localDate(payment.paidAt);
  const contractEndDate = installmentDueDate(created, customer.termMonths, customer.paymentDay);
  let daysLate = 0;
  for (const item of allocations) {
    const month = (Number(item.month.slice(0, 4)) - Number(created.slice(0, 4))) * 12 +
      Number(item.month.slice(5, 7)) - Number(created.slice(5, 7));
    const due = installmentDueDate(created, month, customer.paymentDay);
    daysLate = Math.max(daysLate, Math.round((Date.parse(paidDate + 'T00:00:00Z') - Date.parse(due + 'T00:00:00Z')) / 86400000));
  }
  return { isLate: daysLate > 0, daysLate, paidAfterContractEnd: paidDate > contractEndDate, contractEndDate };
}

function paymentsWithSchedule(customer, payments) {
  const allocation = allocatePayments(customer, payments);
  return payments.map((payment) => {
    const allocations = payment.status === 'voided' ? [] : allocation.allocations.get(payment._id.toString()) ?? [];
    const timing = paymentTiming(customer, payment, allocations);
    return { ...payment, allocations, ...timing,
      timingAtReceipt: payment.timingAtReceipt ?? null };
  });
}

module.exports = { scheduleSummary, paymentTiming, paymentsWithSchedule };
