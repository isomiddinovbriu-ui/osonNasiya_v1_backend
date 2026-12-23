const { ObjectId } = require('mongodb');
const { hasRole } = require('../../constants/roles');
const { localDate, validDate } = require('./reports.service');

function registerSellerSalesRoutes(app, { authenticate, customers, logger, now }) {
  app.get('/reports/my-sales/list', authenticate, async (req, res) => {
    const actor = res.locals.currentUser;
    if (!hasRole(actor, 'sotuvchi')) return res.status(403).json({ message: 'Bu ro‘yxat sotuvchi uchun.' });
    const { search, name, productId, date, from, to, page = '1', limit = '20' } = req.query;
    if (Object.keys(req.query).some((field) => !['search', 'name', 'productId', 'date', 'from', 'to', 'page', 'limit'].includes(field)) ||
        Object.values(req.query).some((value) => typeof value !== 'string') ||
        [date, from, to].some((value) => value !== undefined && !validDate(value)) ||
        date !== undefined && (from !== undefined || to !== undefined) || from && to && from > to ||
        productId !== undefined && !/^[a-f\d]{24}$/i.test(productId) ||
        [search, name].some((value) => value !== undefined && (!value.trim() || value.trim().length > 100)) ||
        !/^[1-9]\d*$/.test(page) || !/^[1-9]\d*$/.test(limit) ||
        !Number.isSafeInteger(Number(page)) || !Number.isSafeInteger(Number(limit)) || Number(limit) > 100 ||
        !Number.isSafeInteger((Number(page) - 1) * Number(limit))) {
      return res.status(400).json({ message: 'Savdolar ro‘yxati filtrlari noto‘g‘ri.' });
    }
    const filter = { createdBy: actor._id, ...(productId && { productId: new ObjectId(productId) }) };
    const start = date ?? from, end = date ?? to;
    if (start || end) filter.createdAt = {
      ...(start && { $gte: new Date(`${start}T00:00:00+05:00`) }),
      ...(end && { $lt: new Date(new Date(`${end}T00:00:00+05:00`).getTime() + 86400000) }),
    };
    const pattern = (value) => new RegExp(value.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    if (name) filter.name = pattern(name);
    if (search) filter.$or = [{ name: pattern(search) }, { productName: pattern(search) }];
    try {
      const [data] = await customers.aggregate([
        { $match: filter },
        { $facet: {
          count: [{ $count: 'total' }],
          sales: [{ $sort: { createdAt: -1, _id: -1 } }, { $skip: (Number(page) - 1) * Number(limit) },
            { $limit: Number(limit) }, { $project: { _id: 1, mijoz_id: 1, name: 1, productName: 1, groupId: 1,
              totalPrice: 1, downPayment: 1, saleDownPayment: 1, createdAt: 1 } }],
        } },
      ]).toArray();
      res.set('Cache-Control', 'no-store');
      return res.json({ sales: (data?.sales ?? []).map((row) => ({
        customerId: String(row._id), mijoz_id: row.mijoz_id ?? null,
        customerName: row.name, productName: row.productName ?? null,
        groupId: row.groupId?.toString() ?? null, totalPrice: row.totalPrice,
        downPayment: row.saleDownPayment ?? row.downPayment ?? 0, saleDate: localDate(row.createdAt),
      })), meta: { total: data?.count[0]?.total ?? 0, page: Number(page), limit: Number(limit) } });
    } catch (error) {
      logger.error('Sotuvchi savdolar ro‘yxatida xatolik:', error);
      return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  });

  app.get('/reports/my-sales', authenticate, async (req, res) => {
    const actor = res.locals.currentUser;
    if (!hasRole(actor, 'sotuvchi')) return res.status(403).json({ message: 'Bu hisobot sotuvchi uchun.' });
    const { date, from, to, regionId, groupId, productId, search, page = '1', limit = '20' } = req.query;
    if (Object.keys(req.query).some((key) => !['date', 'from', 'to', 'regionId', 'groupId', 'productId', 'search', 'page', 'limit'].includes(key)) ||
        Object.values(req.query).some((value) => typeof value !== 'string') ||
        [date, from, to].some((value) => value !== undefined && !validDate(value)) || date !== undefined && (from !== undefined || to !== undefined) ||
        from && to && from > to || [regionId, groupId, productId].some((value) => value !== undefined && !/^[a-f\d]{24}$/i.test(value)) ||
        search !== undefined && (!search.trim() || search.trim().length > 100) ||
        !/^[1-9]\d*$/.test(page) || !/^[1-9]\d*$/.test(limit) || !Number.isSafeInteger(Number(page)) ||
        !Number.isSafeInteger(Number(limit)) || Number(limit) > 100 || !Number.isSafeInteger((Number(page) - 1) * Number(limit))) {
      return res.status(400).json({ message: 'Hisobot filtrlari noto‘g‘ri.' });
    }
    try {
      // The authenticated creator is mandatory; neither collectors nor assignees
      // become the seller when they receive money or manage this customer.
      const filter = { createdBy: actor._id, ...(regionId && { regionId: new ObjectId(regionId) }),
        ...(groupId && { groupId: new ObjectId(groupId) }),
        ...(productId && { productId: new ObjectId(productId) }) };
      const start = date ?? from, end = date ?? to;
      if (start || end) filter.createdAt = {
        ...(start && { $gte: new Date(`${start}T00:00:00+05:00`) }),
        ...(end && { $lt: new Date(Date.parse(`${end}T00:00:00+05:00`) + 86400000) }),
      };
      if (search) {
        const value = search.trim(), pattern = new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        filter.$or = ['name', 'phoneNumber', 'addPhoneNumber', 'productName'].map((key) => ({ [key]: pattern }));
        if (/^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))) filter.$or.push({ mijoz_id: Number(value) });
      }
      const today = localDate(new Date(now()));
      const todayStart = new Date(`${today}T00:00:00+05:00`);
      const todayEnd = new Date(todayStart.getTime() + 86400000);
      const [result, todayData] = await Promise.all([customers.aggregate([
        { $match: filter },
        { $facet: {
          summary: [{ $group: { _id: null, salesCount: { $sum: 1 }, soldAmount: { $sum: '$totalPrice' },
            downPaymentAmount: { $sum: { $ifNull: ['$saleDownPayment', '$downPayment'] } } } }],
          sales: [{ $sort: { createdAt: -1, _id: -1 } }, { $skip: (Number(page) - 1) * Number(limit) }, { $limit: Number(limit) },
            { $lookup: { from: 'regions', localField: 'regionId', foreignField: '_id', as: 'region' } },
            { $lookup: { from: 'products', localField: 'productId', foreignField: '_id', as: 'product' } },
            { $project: { _id: 1, mijoz_id: 1, name: 1, phoneNumber: 1, addPhoneNumber: 1, address: 1,
              regionId: 1, 'region.name': 1, productId: 1, productName: 1, 'product.universalId': 1,
              groupId: 1, totalPrice: 1, downPayment: 1, saleDownPayment: 1,
              description: 1, createdAt: 1, createdBy: 1 } }],
        } },
      ]).toArray(), customers.aggregate([
        { $match: { createdBy: actor._id, createdAt: { $gte: todayStart, $lt: todayEnd } } },
        { $group: { _id: null, count: { $sum: 1 }, soldAmount: { $sum: '$totalPrice' },
          downPaymentAmount: { $sum: { $ifNull: ['$saleDownPayment', '$downPayment'] } } } },
      ]).toArray()]);
      const data = result[0];
      const { _id, ...summary } = data?.summary[0] ?? { salesCount: 0, soldAmount: 0, downPaymentAmount: 0 };
      res.set('Cache-Control', 'no-store');
      return res.json({ scope: 'me', sellerId: String(actor._id), timezone: 'Asia/Tashkent', asOf: new Date(now()),
        date: date ?? null, from: from ?? null, to: to ?? null, regionId: regionId?.toLowerCase() ?? null,
        groupId: groupId?.toLowerCase() ?? null,
        productId: productId?.toLowerCase() ?? null, search: search?.trim() ?? null,
        total: summary.salesCount, page: Number(page), limit: Number(limit), summary,
        meta: { total: summary.salesCount, soldAmount: summary.soldAmount,
          downPaymentAmount: summary.downPaymentAmount,
          todayTotal: todayData[0]?.count ?? 0, todaySoldAmount: todayData[0]?.soldAmount ?? 0,
          todayDownPaymentAmount: todayData[0]?.downPaymentAmount ?? 0,
          page: Number(page), limit: Number(limit) },
        sales: (data?.sales ?? []).map((row) => {
          const saleDate = localDate(row.createdAt);
          return { customerId: String(row._id), mijoz_id: row.mijoz_id, customerName: row.name,
            phoneNumber: row.phoneNumber ?? null, addPhoneNumber: row.addPhoneNumber ?? null, address: row.address ?? null,
            regionId: row.regionId?.toString() ?? null, regionName: row.region[0]?.name ?? null,
            productId: row.productId?.toString() ?? null, productName: row.productName ?? null,
            productUniversalId: row.product[0]?.universalId ?? null, groupId: row.groupId?.toString() ?? null,
            totalPrice: row.totalPrice, downPayment: row.saleDownPayment ?? row.downPayment ?? 0,
            description: row.description ?? '',
            createdBy: String(row.createdBy), createdAt: row.createdAt, saleDate };
        }) });
    } catch (error) {
      logger.error('Sotuvchi savdo hisobotida xatolik:', error);
      return res.status(500).json({ message: 'Serverda xatolik yuz berdi.' });
    }
  });
}

module.exports = { registerSellerSalesRoutes };
