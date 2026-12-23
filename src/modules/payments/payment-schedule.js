const { localDate, installmentDueDate, installmentNumber, collectionWorkItem, overdueAmount } = require('../reports/reports.service');
const { allocatePayments } = require('./payment-allocations');

function scheduleSummary(customer, date = new Date()) {
  const created = localDate(customer.createdAt);
  const today = localDate(date);
  const contractEndDate = installmentDueDate(created, customer.termMonths, customer.paymentDay, customer.paymentStartMonth);
  const remaining = Array.isArray(customer.payments) ? allocatePayments(customer, customer.payments).remaining : undefined;
  const work = collectionWorkItem(customer, today, remaining);
  return {
    paymentStartMonth: customer.paymentStartMonth === 'sale_month' ? 'sale_month' : 'next_month',
    paymentDay: customer.paymentDay ?? Number(created.slice(8)),
    firstPaymentDate: installmentDueDate(created, 1, customer.paymentDay, customer.paymentStartMonth), contractEndDate,
    dueAmount: overdueAmount(customer, today, remaining),
    isOverdue: Boolean(work && work.daysOverdue > 0), daysOverdue: work?.daysOverdue ?? 0,
    isContractOverdue: customer.remainingBalance > 0 && today > contractEndDate,
  };
}

function paymentTiming(customer, payment, allocations = []) {
  const created = localDate(customer.createdAt);
  const paidDate = localDate(payment.paidAt);
  const contractEndDate = installmentDueDate(created, customer.termMonths, customer.paymentDay, customer.paymentStartMonth);
  let daysLate = 0;
  for (const item of allocations) {
    const month = installmentNumber(customer, item.month);
    const due = installmentDueDate(created, month, customer.paymentDay, customer.paymentStartMonth);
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
