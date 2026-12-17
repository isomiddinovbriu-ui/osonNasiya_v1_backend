const { AsyncLocalStorage } = require('node:async_hooks');

const organizationContext = new AsyncLocalStorage();

// Business repositories fail closed outside an authenticated organization request.
function scopedCollection(collection) {
  if (!collection) return collection;
  const organizationId = () => {
    const id = organizationContext.getStore()?.organizationId;
    if (!id) throw Object.assign(new Error('Tashkilot konteksti talab qilinadi.'), { status: 403 });
    return id;
  };
  const filter = (query = {}) => ({ $and: [query, { organizationId: organizationId() }] });
  const document = (value) => ({ ...value, organizationId: organizationId() });
  function pipeline(stages) {
    return [{ $match: { organizationId: organizationId() } }, ...stages.map((stage) => {
      if (stage.$lookup) return { $lookup: { ...stage.$lookup, pipeline: pipeline(stage.$lookup.pipeline || []) } };
      if (stage.$facet) return { $facet: Object.fromEntries(Object.entries(stage.$facet).map(([key, value]) =>
        [key, value.map((entry) => entry.$lookup ? { $lookup: { ...entry.$lookup, pipeline: pipeline(entry.$lookup.pipeline || []) } } : entry)])) };
      if (stage.$unionWith || stage.$graphLookup || stage.$out || stage.$merge) throw new Error('Bu agregatsiya amali ruxsat etilmagan.');
      return stage;
    })];
  }
  const reads = new Set(['find', 'findOne', 'countDocuments', 'deleteOne', 'deleteMany', 'findOneAndDelete']);
  const updates = new Set(['updateOne', 'updateMany', 'findOneAndUpdate']);
  return new Proxy(collection, {
    get(target, key) {
      if (reads.has(key)) return (query, ...args) => target[key](filter(query), ...args);
      if (updates.has(key)) return (query, update, ...args) => {
        if (Array.isArray(update)) throw new Error('Update pipeline ruxsat etilmagan.');
        for (const [operator, fields] of Object.entries(update)) {
          if (!operator.startsWith('$') || Object.entries(fields).some(([field, value]) =>
            field === 'organizationId' || field.startsWith('organizationId.') ||
            operator === '$rename' && (value === 'organizationId' || value.startsWith('organizationId.')))) {
            throw new Error('organizationId ni o‘zgartirib bo‘lmaydi.');
          }
        }
        return target[key](filter(query), { ...update,
          $setOnInsert: { ...update.$setOnInsert, organizationId: organizationId() } }, ...args);
      };
      if (key === 'insertOne') return (value, ...args) => target.insertOne(document(value), ...args);
      if (key === 'insertMany') return (values, ...args) => target.insertMany(values.map(document), ...args);
      if (key === 'distinct') return (field, query, ...args) => target.distinct(field, filter(query), ...args);
      if (key === 'aggregate') return (stages, ...args) => target.aggregate(pipeline(stages), ...args);
      if (['bulkWrite', 'replaceOne', 'findOneAndReplace', 'estimatedDocumentCount', 'watch', 'drop', 'rename'].includes(key)) {
        return () => { throw new Error('Tashkilot doirasida bu amal ruxsat etilmagan.'); };
      }
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

module.exports = { scopedCollection, organizationContext };
