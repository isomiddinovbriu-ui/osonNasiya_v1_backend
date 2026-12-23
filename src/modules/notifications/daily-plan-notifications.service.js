const { ObjectId } = require('mongodb');

async function notifyDailyPlanOpened({ dailyPlanNotifications, users }, step, plan, region, actor, reopened) {
  if (!dailyPlanNotifications) return;
  const eventId = new ObjectId();
  for await (const owner of users.find({ role: 'org_admin', deletedAt: { $exists: false } }).project({ _id: 1 })) {
    const row = { _id: new ObjectId(), eventId, recipientId: owner._id,
      type: reopened ? 'daily_plan.reopened' : 'daily_plan.opened',
      planId: plan._id, ownerId: plan.ownerId, regionId: plan.regionId, regionName: region.name, date: plan.date,
      actorId: actor._id, actorName: actor.name ?? null, actorRole: actor.activeMode ?? actor.role,
      openedAt: plan.openedAt, createdAt: plan.openedAt,
      message: `${actor.name ?? 'Xodim'} ${region.name} hududiga ${plan.date} sana uchun rejani ${reopened ? 'qayta ochdi' : 'ochdi'}.`,
      is_read: false, readAt: null, readByRole: {},
    };
    await step(() => dailyPlanNotifications.insertOne(row), () => dailyPlanNotifications.deleteOne({ _id: row._id }));
  }
}

module.exports = { notifyDailyPlanOpened };
