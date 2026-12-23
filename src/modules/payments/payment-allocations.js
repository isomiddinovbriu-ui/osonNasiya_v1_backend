const { localDate, installmentDueDate, monthlyExpected } = require('../reports/reports.service');

function allocationError(message, code = 'PAYMENT_ALLOCATION_CONFLICT', status = 409) {
  return Object.assign(new Error(message), { status, code });
}

function installmentSchedule(customer) {
  const remaining = new Map();
  const created = localDate(customer.createdAt);
  for (let installment = 1; installment <= customer.termMonths; installment++) {
    const month = installmentDueDate(created, installment, customer.paymentDay, customer.paymentStartMonth).slice(0, 7);
    const expected = monthlyExpected(customer, month);
    if (expected) remaining.set(month, expected.amount);
  }
  return remaining;
}

function allocatePayments(customer, payments) {
  const remaining = installmentSchedule(customer);
  const months = [...remaining.keys()];
  const allocations = new Map();
  const active = payments.filter((payment) => payment.type === 'installment' && payment.status !== 'voided' &&
    Number.isSafeInteger(payment.amount) && payment.amount > 0);
  active.sort((a, b) => a.paidAt - b.paidAt || a._id.toString().localeCompare(b._id.toString()));
  // Version 2 receipts retain the employee's accepted allocation. Reserve them
  // before applying legacy records that have not yet been frozen.
  for (const payment of active.filter((p) => p.allocationVersion === 2)) {
    const applied = payment.allocations ?? [];
    if (!Array.isArray(applied) || applied.some((item) => !item || typeof item !== 'object') ||
        applied.reduce((sum, item) => sum + item.amount, 0) !== payment.amount ||
        new Set(applied.map((item) => item.month)).size !== applied.length) throw allocationError('Saqlangan taqsimot summasi mos emas.');
    for (const item of applied) {
      if (!Number.isSafeInteger(item.amount) || item.amount <= 0 || !remaining.has(item.month) || remaining.get(item.month) < item.amount) {
        throw allocationError('Saqlangan oy taqsimoti yangi shartlarga sig‘maydi. Avval taqsimotni tuzating.');
      }
      remaining.set(item.month, remaining.get(item.month) - item.amount);
    }
    allocations.set(payment._id.toString(), applied.map((item) => ({ ...item })));
  }
  for (const payment of active) {
    if (payment.allocationVersion === 2) continue;
    let left = payment.amount;
    const applied = [];
    for (const month of months) {
      const used = Math.min(remaining.get(month), left);
      if (used > 0) {
        remaining.set(month, remaining.get(month) - used);
        applied.push({ month, amount: used });
        left -= used;
      }
      if (!left) break;
    }
    allocations.set(payment._id.toString(), applied);
  }
  return { remaining, allocations };
}

async function syncPaymentAllocations(customer, payments, step) {
  const rows = await payments.find({ customerId: customer._id, status: { $ne: 'voided' } }).toArray();
  const result = allocatePayments(customer, rows);
  for (const row of rows) {
    if (row.type !== 'installment') continue;
    const next = result.allocations.get(row._id.toString());
    if (!next) continue;
    if (row.allocationVersion === 2) continue;
    if (next.reduce((sum, item) => sum + item.amount, 0) !== row.amount) throw allocationError('Eski to‘lov jadvalga sig‘maydi.');
    const old = row.allocations;
    const updated = await step(() => payments.updateOne({ _id: row._id, status: { $ne: 'voided' },
      amount: row.amount, allocationVersion: row.allocationVersion ?? { $exists: false }, forMonth: row.forMonth ?? null }, { $set: { allocations: next, allocationVersion: 2 } }),
    () => payments.updateOne({ _id: row._id }, {
      $set: { ...(old !== undefined && { allocations: old }), ...(row.allocationVersion !== undefined && { allocationVersion: row.allocationVersion }) },
      $unset: { ...(row.allocationVersion === undefined && { allocationVersion: '' }), ...(old === undefined && { allocations: '' }) },
    }));
    if (updated.matchedCount !== 1) {
      const error = new Error('To‘lov taqsimoti bir vaqtda o‘zgartirilgan.');
      error.status = 409;
      throw error;
    }
  }
  return result;
}

function parseAllocationRequest(body) {
  if (body?.allocationMode === 'manual') {
    if (body.forMonth !== undefined || body.overflowDirection !== undefined || !Array.isArray(body.allocations) ||
        !body.allocations.length || body.allocations.length > 120 || body.allocations.some((item) =>
          !item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some((key) => !['month', 'amount'].includes(key)) ||
          typeof item.month !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(item.month) ||
          !Number.isSafeInteger(item.amount) || item.amount <= 0) ||
        new Set(body.allocations.map((item) => item.month)).size !== body.allocations.length) {
      throw allocationError('Har bir oy va uning musbat summasini bir martadan kiriting.', 'INVALID_ALLOCATION', 400);
    }
    return { allocationMode: 'manual', forMonth: null, overflowDirection: null,
      allocations: body.allocations.map(({ month, amount }) => ({ month, amount })).sort((a, b) => a.month.localeCompare(b.month)) };
  }
  if (!body || body.allocationMode !== undefined && body.allocationMode !== 'selected_month' || typeof body.forMonth !== 'string' ||
      !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(body.forMonth) ||
      body.overflowDirection != null && !['forward', 'backward'].includes(body.overflowDirection) || body.allocations !== undefined) {
    throw allocationError('Oylar taqsimotini yoki oy va yo‘nalishni tanlang.', 'ALLOCATION_REQUIRED', 400);
  }
  return { allocationMode: 'selected_month', forMonth: body.forMonth, overflowDirection: body.overflowDirection ?? null };
}

function planPaymentAllocation(customer, rows, payment, request) {
  const remaining = allocatePayments(customer, rows.filter((row) => String(row._id) !== String(payment._id))).remaining;
  let allocations;
  if (request.allocationMode === 'manual') {
    allocations = request.allocations;
    if (allocations.reduce((sum, item) => sum + BigInt(item.amount), 0n) !== BigInt(payment.amount)) {
      throw allocationError('Oylar summasi qabul qilinayotgan pulga teng bo‘lishi kerak.', 'ALLOCATION_SUM_MISMATCH', 400);
    }
    for (const item of allocations) {
      if (!remaining.has(item.month) || remaining.get(item.month) < item.amount) {
        throw allocationError('Tanlangan oy shartnomada yo‘q yoki uning qarzidan ortiq summa kiritilgan.', 'MONTH_CAPACITY_EXCEEDED');
      }
    }
  } else {
    if (!remaining.has(request.forMonth)) throw allocationError('Tanlangan oy shartnomada yo‘q.', 'INVALID_PAYMENT_MONTH', 400);
    const totalRemaining = [...remaining.values()].reduce((sum, amount) => sum + amount, 0);
    if (payment.amount > totalRemaining) throw allocationError('To‘lov jami qolgan qarzdan katta.', 'PAYMENT_AMOUNT_EXCEEDED');
    if (!request.overflowDirection) {
      const selectedMonthRemaining = remaining.get(request.forMonth);
      if (payment.amount <= selectedMonthRemaining) return { ...request,
        allocations: [{ month: request.forMonth, amount: payment.amount }], allocationVersion: 2 };
      const error = allocationError('Ortiqcha pulni oldingi yoki keyingi oylarga yozishni tanlang.', 'DIRECTION_REQUIRED');
      error.allocationDetails = { selectedMonthRemaining, excessAmount: payment.amount - selectedMonthRemaining,
        availableDirections: ['forward', 'backward'].map((direction) => {
          const availableAmount = [...remaining.entries()].filter(([month]) => direction === 'forward' ? month >= request.forMonth : month <= request.forMonth)
            .reduce((sum, [, amount]) => sum + amount, 0);
          return { direction, availableAmount, canAllocateWholePayment: availableAmount >= payment.amount };
        }) };
      throw error;
    }
    const months = [...remaining.keys()].filter((month) => request.overflowDirection === 'forward' ? month >= request.forMonth : month <= request.forMonth);
    if (request.overflowDirection === 'backward') months.reverse();
    let left = payment.amount;
    allocations = [];
    for (const month of months) {
      const amount = Math.min(left, remaining.get(month));
      if (amount) allocations.push({ month, amount });
      left -= amount;
      if (!left) break;
    }
    if (left) throw allocationError('Tanlangan yo‘nalishda qarz yetarli emas. Yo‘nalish yoki taqsimotni o‘zgartiring.', 'DIRECTION_CAPACITY_EXCEEDED');
  }
  return { ...request, allocations, allocationVersion: 2 };
}

async function withCustomerPaymentLock(customers, query, work, now) {
  const { ObjectId } = require('mongodb');
  const token = new ObjectId(), time = new Date(now());
  const locked = await customers.findOneAndUpdate({ ...query, $or: [
    { paymentAllocationLock: { $exists: false } }, { 'paymentAllocationLock.expiresAt': { $lte: time } },
  ] }, { $set: { paymentAllocationLock: { token, expiresAt: new Date(time.getTime() + 300000) } } }, { returnDocument: 'after' });
  if (!locked) {
    const exists = await customers.findOne(query);
    throw allocationError(exists ? 'Mijoz to‘lovi ustida boshqa amal bajarilmoqda. Qayta urinib ko‘ring.' : 'Mijoz topilmadi.',
      exists ? 'PAYMENT_BUSY' : 'CUSTOMER_NOT_FOUND', exists ? 409 : 404);
  }
  try { return await work(); }
  finally { await customers.updateOne({ _id: locked._id, 'paymentAllocationLock.token': token }, { $unset: { paymentAllocationLock: '' } }); }
}

async function backfillPaymentAllocations(customers, payments) {
  const seen = new Set();
  const cursor = payments.find({ type: 'installment', status: { $ne: 'voided' } },
    { projection: { customerId: 1 } });
  for await (const payment of cursor) {
    if (!payment.customerId) continue;
    const id = payment.customerId.toString();
    if (seen.has(id)) continue;
    seen.add(id);
    const customer = await customers.findOne({ _id: payment.customerId });
    if (customer) await syncPaymentAllocations(customer, payments, async (write) => write());
  }
  return seen.size;
}

module.exports = { allocatePayments, installmentSchedule, syncPaymentAllocations, backfillPaymentAllocations,
  parseAllocationRequest, planPaymentAllocation, withCustomerPaymentLock };
