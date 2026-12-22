const { ObjectId } = require('mongodb');
const { localDate } = require('../reports/reports.service');
const { withRollback } = require('../customers/rollback');

function failure(status, message, code) { return Object.assign(new Error(message), { status, code }); }
function effectiveStatus(row, now) {
  return row.status === 'scheduled' && row.date < localDate(new Date(now())) ? 'closed_by_day_end' : row.status;
}
function memberStatus(member, assignment, now) {
  if (member.finishedAt) return 'finished';
  if (member.startedAt) return effectiveStatus(assignment, now) === 'closed_by_day_end' ? 'started_not_finished' : 'started';
  return effectiveStatus(assignment, now) === 'closed_by_day_end' ? 'not_started' : 'assigned';
}

async function recordAssignmentEvent(deps, step, assignment, type, actor, data = {}, recipientIds) {
  const { assignmentEvents, assignmentNotifications, users, now } = deps;
  const event = { _id: new ObjectId(), organizationId: assignment.organizationId, assignmentId: assignment._id,
    type, actorId: actor?._id ?? null, actorRole: actor?.activeMode ?? actor?.role ?? 'system',
    actorName: actor?.name ?? actor?.login ?? null, createdAt: new Date(now()), data };
  await step(() => assignmentEvents.insertOne(event), async () => {
    await assignmentNotifications.deleteMany({ eventId: event._id });
    return assignmentEvents.deleteOne({ _id: event._id });
  });
  const owners = await users.find({ organizationId: assignment.organizationId, role: 'org_admin', deletedAt: { $exists: false } }).toArray();
  const ids = new Set([...(recipientIds ?? assignment.participants.map((p) => p.employeeId)).map(String), ...owners.map((p) => String(p._id))]);
  for (const id of ids) await assignmentNotifications.insertOne({
    _id: new ObjectId(), organizationId: assignment.organizationId, recipientId: new ObjectId(id), eventId: event._id,
    assignmentId: assignment._id, type, date: assignment.date, regionId: assignment.regionId,
    actorId: event.actorId, actorName: event.actorName, actorRole: event.actorRole,
    createdAt: event.createdAt, data, is_read: false, readAt: null, readByRole: {},
  });
  return event;
}

async function changeAssignment(deps, current, changes, type, actor, data = {}, recipients) {
  let updated;
  await withRollback(async (step) => {
    updated = await step(() => deps.assignments.findOneAndUpdate({ _id: current._id, organizationId: current.organizationId,
      revision: current.revision, status: current.status }, { $set: { ...changes, updatedAt: new Date(deps.now()) }, $inc: { revision: 1 } },
    { returnDocument: 'after' }), async () => {
      const set = {}, unset = {};
      for (const key of [...Object.keys(changes), 'updatedAt']) {
        if (current[key] === undefined) unset[key] = ''; else set[key] = current[key];
      }
      return deps.assignments.updateOne({ _id: current._id, revision: current.revision + 1 },
        { $set: set, ...(Object.keys(unset).length && { $unset: unset }), $inc: { revision: -1 } });
    });
    if (!updated) throw failure(409, 'Topshiriq o‘zgargan. Qayta yuklang.', 'ASSIGNMENT_CONFLICT');
    await recordAssignmentEvent(deps, step, updated, type, actor, data, recipients);
  }, deps.logger);
  return updated;
}

async function closeExpiredAssignments(deps) {
  const rows = deps.assignments.find({ status: 'scheduled', date: { $lt: localDate(new Date(deps.now())) } });
  for await (const row of rows) {
    try {
      const missing = row.participants.filter((p) => !p.startedAt).map((p) => String(p.employeeId));
      await changeAssignment(deps, row, { status: 'closed_by_day_end', closedAt: new Date(new Date(`${row.date}T00:00:00+05:00`).getTime() + 86400000),
        closedBy: null }, 'assignment.day_ended', null, { notStartedEmployeeIds: missing });
      // The day-ended event carries the exact not-started employee list. It is
      // persisted with the transition so a repeated timer cannot notify twice.
    } catch (error) { if (error.code !== 'ASSIGNMENT_CONFLICT') throw error; }
  }
}

async function assignmentView(deps, row, actor) {
  const filter = { assignmentId: row._id, status: { $ne: 'voided' } };
  if (actor.role === 'employee') filter.receivedBy = actor._id;
  const groups = await deps.payments.aggregate([{ $match: filter },
    { $group: { _id: '$receivedBy', amount: { $sum: '$amount' }, paymentCount: { $sum: 1 } } }]).toArray();
  const byId = new Map(groups.map((g) => [String(g._id), g]));
  const members = row.participants.filter((p) => actor.role !== 'employee' || p.employeeId.equals(actor._id));
  return { id: String(row._id), organizationId: String(row.organizationId), batchId: String(row.batchId),
    title: row.title, note: row.note, date: row.date, regionId: String(row.regionId), status: effectiveStatus(row, deps.now),
    revision: row.revision, createdAt: row.createdAt, createdBy: String(row.createdBy),
    closedAt: row.closedAt == null ? null : new Date(row.closedAt), closedBy: row.closedBy?.toString() ?? null,
    participants: members.map((p) => ({ employeeId: String(p.employeeId), assignedAt: p.assignedAt,
      startedAt: p.startedAt, finishedAt: p.finishedAt, status: memberStatus(p, row, deps.now),
      amount: byId.get(String(p.employeeId))?.amount ?? 0, paymentCount: byId.get(String(p.employeeId))?.paymentCount ?? 0 })),
    totalAmount: groups.reduce((sum, g) => sum + g.amount, 0), paymentCount: groups.reduce((sum, g) => sum + g.paymentCount, 0) };
}

async function selectPaymentAssignment(deps, payment, customer, actor, selectedId, step) {
  if (!deps.assignments) {
    if (selectedId) throw failure(503, 'Topshiriqlar mavjud emas.');
    return;
  }
  let row;
  const today = localDate(payment.paidAt);
  if (selectedId) {
    row = await deps.assignments.findOne({ _id: new ObjectId(selectedId) });
    if (!row) throw failure(404, 'Topshiriq topilmadi.');
    if (!row.participants.some((p) => p.employeeId.equals(actor._id))) throw failure(403, 'Siz bu topshiriqqa biriktirilmagansiz.');
    if (!row.regionId.equals(customer.regionId)) throw failure(409, 'Mijoz boshqa hududda.');
  } else {
    const rows = await deps.assignments.find({ date: today, regionId: customer.regionId, status: 'scheduled',
      participants: { $elemMatch: { employeeId: actor._id, startedAt: { $ne: null, $lte: payment.paidAt } } } }).sort({ _id: 1 }).toArray();
    if (rows.length > 1) {
      const error = failure(409, 'Qaysi topshiriqqa tegishli ekanini tanlang.', 'ASSIGNMENT_SELECTION_REQUIRED');
      error.assignments = rows.map((r) => ({ id: String(r._id), title: r.title, date: r.date, regionId: String(r.regionId) }));
      throw error;
    }
    row = rows[0];
    if (!row) return;
  }
  const status = effectiveStatus(row, deps.now);
  const markClosed = (closed) => {
    payment.assignmentContextId = closed._id;
    payment.assignmentWarning = effectiveStatus(closed, deps.now);
    payment.assignmentClosure = { closedAt: closed.closedAt == null ? null : new Date(closed.closedAt), closedBy: closed.closedBy ?? null };
  };
  if (status !== 'scheduled') { markClosed(row); return; }
  if (row.date !== today) throw failure(409, 'Topshiriq sanasi bugun emas.', 'ASSIGNMENT_DATE_MISMATCH');
  const member = row.participants.find((p) => p.employeeId.equals(actor._id));
  if (!member.startedAt || member.startedAt > payment.paidAt) throw failure(409, 'Avval topshiriqni boshlang.', 'ASSIGNMENT_NOT_STARTED');
  const gate = await step(() => deps.assignments.updateOne({ _id: row._id, revision: row.revision, status: 'scheduled', date: today },
    { $inc: { paymentGate: 1 } }), () => deps.assignments.updateOne({ _id: row._id, paymentGate: { $gt: 0 } }, { $inc: { paymentGate: -1 } }));
  if (gate.matchedCount !== 1) {
    const current = await deps.assignments.findOne({ _id: row._id });
    if (current && effectiveStatus(current, deps.now) !== 'scheduled') { markClosed(current); return; }
    throw failure(409, 'Topshiriq o‘zgargan. Qayta yuklang.', 'ASSIGNMENT_CONFLICT');
  }
  payment.assignmentId = row._id;
}

async function recordClosedAssignmentPayment(deps, step, payment, customer, actor) {
  if (!payment.assignmentContextId) return;
  const row = await deps.assignments.findOne({ _id: payment.assignmentContextId });
  await recordAssignmentEvent(deps, step, row, 'assignment.closed_payment_received', actor, {
    paymentId: String(payment._id), customerId: String(customer._id), mijoz_id: customer.mijoz_id,
    amount: payment.amount, closedReason: payment.assignmentWarning, ...payment.assignmentClosure,
    message: payment.assignmentWarning === 'closed_by_admin'
      ? 'Boshliq tomonidan yopilgan reja sahifasidan to‘lov qabul qilindi.' : 'Muddati tugagan topshiriqdan to‘lov qabul qilindi.',
  }, [actor._id]);
}

module.exports = { failure, effectiveStatus, recordAssignmentEvent, changeAssignment, closeExpiredAssignments,
  assignmentView, selectPaymentAssignment, recordClosedAssignmentPayment };
