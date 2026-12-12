/**
 * src/affiliate/StihlModelNameResolver.js
 *
 * Wave 8H — resolve a fitment model id to a human model name.
 *
 * `model_part_fitments.canonical_model_id` uses the source id ("ms_201"), while
 * the `models` table stores the variant row ("stihl_ms_201_tcm"). A direct join
 * therefore resolved 0 rows, and 6,455 catalog parts silently lost their model
 * relations — the model-family corroboration could never fire for them.
 *
 * The resolver tries, in order:
 *  1. the exact id in `models`,
 *  2. the id with one variant segment removed ("ms_201_tcm" -> "ms_201"),
 *  3. the base model name recorded in `parts_model_variants`.
 *
 * It only maps ids to names that already exist in the database. It never
 * invents a model.
 */

/**
 * @param {Array<{id: string, model_name: string}>} modelRows
 * @param {Array<{canonical_model_id: string, base_model_name: string}>} variantRows
 * @returns {{ resolve: (id: string) => string|null, stats: {models: number, variants: number, exact: number, base: number, variant: number, unresolved: number} }}
 */
export function buildModelNameResolver(modelRows = [], variantRows = []) {
  const exact = new Map();
  const base = new Map();
  for (const row of modelRows) {
    const id = String(row?.id || '').replace(/^stihl_/i, '');
    if (!id) continue;
    if (row.model_name) exact.set(id, String(row.model_name));
    const segments = id.split('_');
    if (segments.length > 2) {
      const parent = segments.slice(0, -1).join('_');
      if (!base.has(parent) && row.model_name) base.set(parent, String(row.model_name));
    }
  }
  const variant = new Map();
  for (const row of variantRows) {
    const id = String(row?.canonical_model_id || '');
    if (!id || !row.base_model_name) continue;
    if (!variant.has(id)) variant.set(id, String(row.base_model_name));
  }

  const stats = { exact: 0, base: 0, variant: 0, unresolved: 0 };

  function resolve(id) {
    const key = String(id || '').replace(/^stihl_/i, '');
    if (!key) return null;
    if (exact.has(key)) { stats.exact += 1; return exact.get(key); }
    if (base.has(key)) { stats.base += 1; return base.get(key); }
    if (variant.has(key)) { stats.variant += 1; return variant.get(key); }
    stats.unresolved += 1;
    return null;
  }

  return { resolve, stats };
}
