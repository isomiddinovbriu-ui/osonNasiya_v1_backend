// Run before accepting requests. Keep legacy sections and customer history intact.
async function migrateCatalogGroups(categories, products) {
  const byId = new Map((await categories.find({}).toArray()).map((item) => [String(item._id), item]));
  const plan = [];
  for await (const product of products.find({})) {
    const category = byId.get(String(product.categoryId));
    const group = category?.parentId ? byId.get(String(category.parentId)) : category;
    if (!category || !group || group.parentId || !product.organizationId ||
        String(category.organizationId) !== String(product.organizationId) ||
        String(group.organizationId) !== String(product.organizationId)) {
      throw new Error(`Mahsulot guruhi yoki tashkiloti mos emas: ${product._id}. Katalog migratsiyasi to‘xtatildi.`);
    }
    if (category.parentId) plan.push({ product, group });
  }
  let updated = 0;
  for (const { product, group } of plan) {
    const result = await products.updateOne({ _id: product._id, organizationId: product.organizationId,
      categoryId: product.categoryId }, { $set: { categoryId: group._id, legacyCategoryId: product.categoryId } });
    updated += result.modifiedCount;
  }
  return updated;
}

module.exports = { migrateCatalogGroups };
