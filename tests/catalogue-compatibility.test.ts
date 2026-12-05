import test from 'node:test';
import assert from 'node:assert/strict';
const moduleUrl = new URL('../src/features/library/catalogueCompatibility.ts', import.meta.url);
const isolated = (name: string) => import(`${moduleUrl.href}?case=${name}`) as Promise<typeof import('../src/features/library/catalogueCompatibility.ts')>;

test('older catalogue reads retry only a genuinely missing Location column', async () => {
  const api = await isolated('old-read');
  const attempts: boolean[] = [];
  const result = await api.readCatalogueMetadata(async include => {
    attempts.push(include);
    return include ? { data: null, error: { code: '42703', message: 'column books.location does not exist' }, count: null } : { data: [{ title_en: 'Kept title' }], error: null, count: 1 };
  });
  assert.deepEqual(attempts, [true, false]);
  assert.equal(result.count, 1); assert.equal(api.catalogueLocationSupport(), false);
  assert.equal(api.missingLocationColumn({ code: '42703', message: 'column books.other_column does not exist' }), false);
  assert.equal(api.missingLocationColumn({ code: '42501', message: 'location denied' }), false);
});

test('blank Location can use the original save signature without duplicate writes', async () => {
  const api = await isolated('old-save');
  const attempts: boolean[] = [];
  const result = await api.saveCatalogueMetadata('', async include => {
    attempts.push(include);
    return include ? { data: null, error: { code: 'PGRST202', message: 'No function with p_location in schema cache' } } : { data: 'saved-book', error: null };
  });
  assert.deepEqual(attempts, [true, false]); assert.equal(result.data, 'saved-book');
});

test('a nonblank Location draft is never silently discarded on an older database', async () => {
  const api = await isolated('preserve-draft'); let attempts = 0;
  await assert.rejects(api.saveCatalogueMetadata('Shelf A', async () => { attempts++; return { error: { code: 'PGRST202', message: 'Missing p_location' } }; }), api.CatalogueLocationUnavailableError);
  assert.equal(attempts, 1);
});

test('network and permission save failures are returned without replay', async () => {
  const api = await isolated('no-replay'); let attempts = 0;
  const error = { code: '42501', message: 'Staff required' };
  const result = await api.saveCatalogueMetadata('', async () => { attempts++; return { error }; });
  assert.equal(attempts, 1); assert.equal(result.error, error);
});

test('a nonblank warning is never silently discarded on an older database', async () => {
  const api = await isolated('warning-preserve'); let attempts = 0;
  await assert.rejects(api.saveCatalogueLifecycleMetadata('', { en: 'Violence', vi: '' }, async () => {
    attempts++;
    return { error: { code: 'PGRST202', message: 'No function add_catalogue_book in schema cache' } };
  }), api.CatalogueLifecycleUnavailableError);
  assert.equal(attempts, 1);
});

test('a nonblank Location is rejected before a lifecycle save can replay it', async () => {
  const api = await isolated('location-preserve-lifecycle');
  await api.readCatalogueMetadata(async include => include ? { error: { code: '42703', message: 'column books.location does not exist' } } : { error: null });
  let attempts = 0;
  await assert.rejects(api.saveCatalogueLifecycleMetadata('Shelf A', { en: '', vi: '' }, async () => { attempts++; return { error: null }; }), api.CatalogueLocationUnavailableError);
  assert.equal(attempts, 0);
});
