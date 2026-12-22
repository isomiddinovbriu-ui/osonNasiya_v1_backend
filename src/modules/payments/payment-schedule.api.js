const { ObjectId } = require('mongodb');
const { isAdmin, hasAnyRole } = require('../../constants/roles');
const { allocatePayments, installmentSchedule } = require('./payment-allocations');
const { localDate, installmentDueDate } = require('../reports/reports.service');

function registerPaymentScheduleRoutes(app, { authenticate, customers, payments, logger, now }) {
  app.get('/customers/:mijoz_id/payment-schedule', authenticate, async (req, res) => {
    const { paymentId } = req.query;
    if (!/^[1-9]\d*$/.test(req.params.mijoz_id) || !Number.isSafeInteger(Number(req.params.mijoz_id)) ||
        Object.keys(req.query).some((key) => key !== 'paymentId') || paymentId !== undefined &&
        (typeof paymentId !== 'string' || !/^[a-f\d]{24}$/i.test(paymentId))) return res.status(400).json({ message: 'Mijoz yoki to‘lov ID noto‘g‘ri.' });
    try {
      const actor = res.locals.currentUser, customer = await customers.findOne({ mijoz_id: Number(req.params.mijoz_id) });
      if (!hasAnyRole(actor, ['org_admin', 'sotuvchi', 'yiguvchi']) && !(actor.role === 'employee' && paymentId)) return res.status(403).json({ message: 'Ruxsat yo‘q.' });
      if (!customer) return res.status(404).json({ message: 'Mijoz topilmadi.' });
      const rows = await payments.find({ customerId: customer._id, status: { $ne: 'voided' } }).toArray();
      if (paymentId) {
        const target = rows.find((row) => String(row._id) === paymentId.toLowerCase());
        if (!target || target.type !== 'installment') return res.status(404).json({ message: 'Faol oylik to‘lov topilmadi.' });
        if (!isAdmin(actor) && !target.receivedBy.equals(actor._id)) return res.status(403).json({ message: 'Faqat o‘zingizning to‘lovingiz.' });
      }
      const current = allocatePayments(customer, rows);
      const frozen = rows.map((row) => row.type === 'installment' ? { ...row, allocationVersion: 2,
        allocations: current.allocations.get(String(row._id)) ?? [] } : row);
      const remaining = paymentId ? allocatePayments(customer, frozen.filter((row) => String(row._id) !== paymentId.toLowerCase())).remaining : current.remaining;
      const schedule = installmentSchedule(customer), created = localDate(customer.createdAt), today = localDate(new Date(now()));
      res.set('Cache-Control', 'no-store');
      return res.json({ mijoz_id: customer.mijoz_id, timezone: 'Asia/Tashkent', asOfDate: today,
        excludedPaymentId: paymentId?.toLowerCase() ?? null, remainingBalance: customer.remainingBalance,
        availableAmount: [...remaining.values()].reduce((sum, amount) => sum + amount, 0),
        months: [...schedule.entries()].map(([month, scheduledAmount], index) => {
          const dueDate = installmentDueDate(created, index + 1, customer.paymentDay), remainingAmount = remaining.get(month);
          return { month, dueDate, scheduledAmount, paidAmount: scheduledAmount - remainingAmount, remainingAmount,
            status: remainingAmount === 0 ? 'paid' : remainingAmount === scheduledAmount ? 'unpaid' : 'partial',
            isOverdue: remainingAmount > 0 && dueDate < today };
        }) });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ message: error.message, code: error.code });
      logger.error('To‘lov jadvali xatosi:', error);
      return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  });
}

module.exports = { registerPaymentScheduleRoutes };
