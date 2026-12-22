const { ObjectId } = require('mongodb');
const { localDate, validDate } = require('../reports/reports.service');
const { withRollback } = require('../customers/rollback');
const { registerNotificationRoutes } = require('../notifications/notification-routes');
const { failure, effectiveStatus, recordAssignmentEvent, changeAssignment, closeExpiredAssignments, assignmentView } = require('./assignments.service');

function registerAssignmentRoutes(app, deps) {
  const { assignments, assignmentEvents, assignmentNotifications, users, regions, authenticate, requireOrgAdmin, now, logger } = deps;
  const id = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
  const body = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every((key) => keys.includes(key));
  const run = (handler) => async (req, res) => {
    try { return await handler(req, res); } catch (error) {
      if (error.status) return res.status(error.status).json({ message: error.message, ...(error.code && { code: error.code }), ...(error.assignments && { assignments: error.assignments }) });
      logger.error('Topshiriq xatosi:', error); return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  };
  async function employees(values) {
    if (!Array.isArray(values) || !values.length || values.length > 100 || values.some((value) => !id(value))) throw failure(400, 'employeeIds noto‘g‘ri.');
    const ids = [...new Set(values.map((value) => value.toLowerCase()))].map((value) => new ObjectId(value));
    if (await users.countDocuments({ _id: { $in: ids }, role: 'employee', deletedAt: { $exists: false } }) !== ids.length) throw failure(404, 'Tashkilot xodimi topilmadi.');
    return ids;
  }
  async function load(req, res) {
    if (!id(req.params.id)) throw failure(400, 'Topshiriq ID noto‘g‘ri.');
    if (res.locals.currentUser.role !== 'super_admin') await closeExpiredAssignments(deps);
    const row = await assignments.findOne({ _id: new ObjectId(req.params.id) });
    if (!row || res.locals.currentUser.role === 'employee' && !row.participants.some((p) => p.employeeId.equals(res.locals.currentUser._id))) throw failure(404, 'Topshiriq topilmadi.');
    return row;
  }

  app.post('/assignments', authenticate, requireOrgAdmin, run(async (req, res) => {
    const b = req.body;
    if (!body(b, ['regionId', 'employeeIds', 'dates', 'startDate', 'endDate', 'weekdays', 'title', 'note']) || !id(b.regionId) ||
        b.title !== undefined && (typeof b.title !== 'string' || !b.title.trim() || b.title.length > 150) ||
        b.note !== undefined && (typeof b.note !== 'string' || b.note.length > 1000)) throw failure(400, 'Jadval maydonlari noto‘g‘ri.');
    const members = await employees(b.employeeIds);
    const region = await regions.findOne({ _id: new ObjectId(b.regionId) });
    if (!region) throw failure(404, 'Hudud topilmadi.');
    let dates;
    if (b.dates !== undefined) {
      if (!Array.isArray(b.dates) || !b.dates.length || b.dates.length > 366 || b.dates.some((d) => !validDate(d)) ||
          b.startDate !== undefined || b.endDate !== undefined || b.weekdays !== undefined) throw failure(400, 'dates noto‘g‘ri.');
      dates = [...new Set(b.dates)].sort();
    } else {
      if (!validDate(b.startDate) || !validDate(b.endDate) || b.startDate > b.endDate ||
          b.weekdays !== undefined && (!Array.isArray(b.weekdays) || !b.weekdays.length || b.weekdays.some((n) => !Number.isInteger(n) || n < 1 || n > 7))) throw failure(400, 'Sana oralig‘i yoki weekdays noto‘g‘ri.');
      const first = Date.parse(b.startDate + 'T00:00:00Z'), last = Date.parse(b.endDate + 'T00:00:00Z');
      if ((last - first) / 86400000 >= 366) throw failure(400, 'Bir so‘rovda 366 kungacha tanlang.');
      dates = [];
      for (let time = first; time <= last; time += 86400000) {
        const day = new Date(time);
        if (!b.weekdays || b.weekdays.includes(day.getUTCDay() || 7)) dates.push(day.toISOString().slice(0, 10));
      }
    }
    if (!dates.length || dates[0] < localDate(new Date(now()))) throw failure(400, 'Bugun yoki kelajak sanalarini tanlang.');
    const actor = res.locals.currentUser, batchId = new ObjectId(), createdAt = new Date(now());
    const rows = dates.map((date) => ({ _id: new ObjectId(), organizationId: actor.organizationId, batchId,
      title: b.title?.trim() ?? region.name, note: b.note?.trim() ?? '', regionId: region._id, date,
      status: 'scheduled', revision: 0, paymentGate: 0, createdAt, createdBy: actor._id,
      participants: members.map((employeeId) => ({ employeeId, assignedAt: createdAt, startedAt: null, finishedAt: null })) }));
    await withRollback(async (step) => {
      for (const row of rows) {
        await step(() => assignments.insertOne(row), () => assignments.deleteOne({ _id: row._id }));
        await recordAssignmentEvent(deps, step, row, 'assignment.assigned', actor, {});
      }
    }, logger);
    return res.status(201).json({ batchId: String(batchId), count: rows.length, assignments: await Promise.all(rows.map((row) => assignmentView(deps, row, actor))) });
  }));

  app.get('/assignments', authenticate, run(async (req, res) => {
    const { from, to, regionId, employeeId, page = '1', limit = '20' } = req.query;
    if (Object.keys(req.query).some((k) => !['from', 'to', 'regionId', 'employeeId', 'page', 'limit'].includes(k)) ||
        from !== undefined && !validDate(from) || to !== undefined && !validDate(to) || from && to && from > to ||
        [regionId, employeeId].some((v) => v !== undefined && !id(v)) || typeof page !== 'string' || typeof limit !== 'string' ||
        !/^[1-9]\d*$/.test(page) || !/^[1-9]\d*$/.test(limit) || !Number.isSafeInteger(Number(page)) ||
        !Number.isSafeInteger(Number(limit)) || Number(limit) > 100 || !Number.isSafeInteger((Number(page) - 1) * Number(limit))) throw failure(400, 'Filtrlar noto‘g‘ri.');
    const actor = res.locals.currentUser;
    if (actor.role !== 'super_admin') await closeExpiredAssignments(deps);
    if (actor.role === 'employee' && employeeId && employeeId.toLowerCase() !== String(actor._id)) throw failure(403, 'Faqat o‘z topshiriqlaringiz.');
    const filter = { ...(regionId && { regionId: new ObjectId(regionId) }),
      ...((from || to) && { date: { ...(from && { $gte: from }), ...(to && { $lte: to }) } }),
      ...(actor.role === 'employee' ? { 'participants.employeeId': actor._id } : employeeId && { 'participants.employeeId': new ObjectId(employeeId) }) };
    const [total, rows] = await Promise.all([assignments.countDocuments(filter), assignments.find(filter).sort({ date: 1, _id: 1 }).skip((Number(page) - 1) * Number(limit)).limit(Number(limit)).toArray()]);
    res.set('Cache-Control', 'no-store');
    return res.json({ assignments: await Promise.all(rows.map((row) => assignmentView(deps, row, actor))), total, page: Number(page), limit: Number(limit) });
  }));
  app.get('/assignments/:id', authenticate, run(async (req, res) => res.json({ assignment: await assignmentView(deps, await load(req, res), res.locals.currentUser) })));
  app.get('/assignments/:id/events', authenticate, run(async (req, res) => {
    const row = await load(req, res);
    const { page = '1', limit = '20' } = req.query;
    if (Object.keys(req.query).some((key) => !['page', 'limit'].includes(key)) ||
        typeof page !== 'string' || typeof limit !== 'string' || !/^[1-9]\d*$/.test(page) || !/^[1-9]\d*$/.test(limit) ||
        !Number.isSafeInteger(Number(page)) || !Number.isSafeInteger(Number(limit)) || Number(limit) > 100 ||
        !Number.isSafeInteger((Number(page) - 1) * Number(limit))) throw failure(400, 'page yoki limit noto‘g‘ri.');
    const filter = { assignmentId: row._id };
    // Employees see their own actions and task-wide lifecycle events, without
    // receiving another participant's payment/customer details.
    if (res.locals.currentUser.role === 'employee') filter.$or = [
      { actorId: res.locals.currentUser._id }, { type: { $in: ['assignment.assigned', 'assignment.updated', 'assignment.closed_by_admin', 'assignment.day_ended'] } },
    ];
    const [total, events] = await Promise.all([assignmentEvents.countDocuments(filter),
      assignmentEvents.find(filter).sort({ createdAt: -1, _id: -1 }).skip((Number(page) - 1) * Number(limit)).limit(Number(limit)).toArray()]);
    res.set('Cache-Control', 'no-store');
    return res.json({ events: events.map((e) => ({ id: String(e._id), assignmentId: String(e.assignmentId), type: e.type,
      actorId: e.actorId?.toString() ?? null, actorRole: e.actorRole, actorName: e.actorName, createdAt: e.createdAt, data: e.data })), total, page: Number(page), limit: Number(limit) });
  }));

  app.patch('/assignments/:id', authenticate, requireOrgAdmin, run(async (req, res) => {
    const row = await load(req, res), b = req.body;
    if (!body(b, ['date', 'regionId', 'addEmployeeIds', 'title', 'note']) || !Object.keys(b).length ||
        b.date !== undefined && (!validDate(b.date) || b.date < localDate(new Date(now()))) || b.regionId !== undefined && !id(b.regionId) ||
        b.title !== undefined && (typeof b.title !== 'string' || !b.title.trim() || b.title.length > 150) ||
        b.note !== undefined && (typeof b.note !== 'string' || b.note.length > 1000)) throw failure(400, 'Tahrir maydonlari noto‘g‘ri.');
    if (effectiveStatus(row, now) !== 'scheduled') throw failure(409, 'Yopilgan topshiriq o‘zgartirilmaydi.');
    const changes = {};
    if (b.date && b.date !== row.date) changes.date = b.date;
    if (b.regionId && !row.regionId.equals(new ObjectId(b.regionId))) {
      if (!await regions.findOne({ _id: new ObjectId(b.regionId) })) throw failure(404, 'Hudud topilmadi.');
      changes.regionId = new ObjectId(b.regionId);
    }
    if ((changes.date || changes.regionId) && row.participants.some((p) => p.startedAt)) throw failure(409, 'Boshlangan topshiriq sanasi/hududi ko‘chirilmaydi; tarix saqlanadi.');
    if (b.title !== undefined) changes.title = b.title.trim();
    if (b.note !== undefined) changes.note = b.note.trim();
    if (b.addEmployeeIds) {
      const additions = (await employees(b.addEmployeeIds)).filter((id) => !row.participants.some((p) => p.employeeId.equals(id)));
      if (additions.length) changes.participants = [...row.participants, ...additions.map((employeeId) => ({ employeeId, assignedAt: new Date(now()), startedAt: null, finishedAt: null }))];
    }
    if (!Object.keys(changes).length) return res.json({ assignment: await assignmentView(deps, row, res.locals.currentUser) });
    const updated = await changeAssignment(deps, row, changes, 'assignment.updated', res.locals.currentUser,
      { previousDate: row.date, previousRegionId: String(row.regionId), date: changes.date ?? row.date, regionId: String(changes.regionId ?? row.regionId),
        addedEmployeeIds: (changes.participants ?? []).filter((p) => !row.participants.some((old) => old.employeeId.equals(p.employeeId))).map((p) => String(p.employeeId)) });
    return res.json({ assignment: await assignmentView(deps, updated, res.locals.currentUser) });
  }));
  for (const action of ['start', 'finish']) app.post(`/assignments/:id/${action}`, authenticate, run(async (req, res) => {
    const row = await load(req, res), actor = res.locals.currentUser;
    const index = row.participants.findIndex((p) => p.employeeId.equals(actor._id));
    if (actor.role !== 'employee' || index < 0) throw failure(403, 'Faqat biriktirilgan xodim bajaradi.');
    if (!body(req.body ?? {}, []) || row.date !== localDate(new Date(now())) || row.status !== 'scheduled') throw failure(409, 'Topshiriq bugun va ochiq bo‘lishi kerak.');
    const member = row.participants[index];
    if (action === 'finish' && !member.startedAt) throw failure(409, 'Avval boshlang.');
    if (action === 'start' && member.startedAt || action === 'finish' && member.finishedAt) return res.json({ assignment: await assignmentView(deps, row, actor) });
    const participants = row.participants.map((p, i) => i !== index ? p : { ...p, [action === 'start' ? 'startedAt' : 'finishedAt']: new Date(now()) });
    const updated = await changeAssignment(deps, row, { participants }, `assignment.${action === 'start' ? 'started' : 'finished'}`, actor, { employeeId: String(actor._id) }, [actor._id]);
    return res.json({ assignment: await assignmentView(deps, updated, actor) });
  }));
  app.post('/assignments/:id/close', authenticate, requireOrgAdmin, run(async (req, res) => {
    const row = await load(req, res);
    if (!body(req.body ?? {}, [])) throw failure(400, 'Body bo‘sh bo‘lishi kerak.');
    const updated = row.status !== 'scheduled' ? row : await changeAssignment(deps, row,
      { status: 'closed_by_admin', closedAt: new Date(now()), closedBy: res.locals.currentUser._id }, 'assignment.closed_by_admin', res.locals.currentUser);
    return res.json({ assignment: await assignmentView(deps, updated, res.locals.currentUser) });
  }));
  registerNotificationRoutes(app, { authenticate, notifications: assignmentNotifications, now, path: '/notifications/assignments',
    present: (row) => ({ id: String(row._id), type: row.type, assignmentId: String(row.assignmentId), eventId: String(row.eventId),
      date: row.date, regionId: String(row.regionId), actorId: row.actorId?.toString() ?? null,
      actorName: row.actorName, actorRole: row.actorRole, createdAt: row.createdAt, data: row.data }) });
}

module.exports = { registerAssignmentRoutes };
