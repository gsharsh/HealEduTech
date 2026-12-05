import { supabase } from '../../lib/supabase';
import { isValidBookId } from './libraryState';
import { CatalogueCoverSaveError } from './catalogueErrors';
import { createReadCache } from '../../lib/readCache';
import { catalogueLifecycleSupport, catalogueLocationSupport, missingLifecycleRpc, readCatalogueLifecycleMetadata, saveCatalogueLifecycleMetadata, CatalogueLifecycleUnavailableError } from './catalogueCompatibility';
export { CatalogueLifecycleUnavailableError } from './catalogueCompatibility';
export { CatalogueCoverSaveError } from './catalogueErrors';
export interface CatalogueBook {
  id: string; title_en: string; title_vi: string; author: string;
  language: 'en' | 'vi' | 'bilingual'; topic: 'nature' | 'stories' | 'science';
  location: string; description_en: string; description_vi: string;
  cover_url: string;
  content_warning_en: string; content_warning_vi: string; archived_at: string | null;
  book_copies: { count?: number }[];
  available_copies?: number;
}
export interface NewBook {
  title_en: string; title_vi: string; author: string;
  language: CatalogueBook['language']; topic: CatalogueBook['topic'];
  location: string; description_en: string; description_vi: string; cover_url: string; copies: number;
  content_warning_en: string; content_warning_vi: string;
}
export interface BookUpdate extends Omit<NewBook, 'copies'> {
  totalCopies: number;
}
type CataloguePage = { books: CatalogueBook[]; total: number };
let featureProbe: Promise<Record<string, unknown> | null> | null = null;
export async function getCatalogueFeatures(): Promise<Record<string, unknown> | null> {
  if (!supabase) return null;
  if (!featureProbe) featureProbe = (async () => { const { data, error } = await supabase.rpc('catalogue_features');
    if (error) { if (error.code === 'PGRST202') return null; throw error; }
    return data && typeof data === 'object' ? data as Record<string, unknown> : null;
  })().catch((error: unknown) => { featureProbe = null; throw error; });
  return featureProbe;
}
const hasAvailability = (book: CatalogueBook) => typeof book.available_copies === 'number' && typeof book.book_copies[0]?.count === 'number';
const cacheOptions = { ttlMs: 15_000, clone: <T,>(value: T): T => structuredClone(value) };
const pageCache = createReadCache<CataloguePage>({ ...cacheOptions, maxEntries: 24, cacheable: value => value.books.every(hasAvailability) });
const bookCache = createReadCache<CatalogueBook | null>({ ...cacheOptions, maxEntries: 48, cacheable: value => value !== null && hasAvailability(value) });
const relatedCache = createReadCache<CatalogueBook[]>({ ...cacheOptions, maxEntries: 24, cacheable: value => value.every(hasAvailability) });

/** Public snapshots only; mutations invalidate even when a later cover step fails. */
export function invalidateCatalogue() {
  pageCache.clear();
  bookCache.clear();
  relatedCache.clear();
}
if (typeof window !== 'undefined') {
  window.addEventListener('staff-data-changed', invalidateCatalogue);
  let initialSessionHandled = false;
  let knownUserId: string | undefined;
  const authSubscription = supabase?.auth.onAuthStateChange((_event, session) => {
    const nextUserId = session?.user?.id;
    if (!initialSessionHandled) {
      initialSessionHandled = true;
      knownUserId = nextUserId;
      return;
    }
    if (knownUserId !== nextUserId) {
      knownUserId = nextUserId;
      invalidateCatalogue();
    }
  });
  import.meta.hot?.dispose(() => {
    window.removeEventListener('staff-data-changed', invalidateCatalogue);
    authSubscription?.data.subscription.unsubscribe();
  });
}

export function listBooks(page: number, signal: AbortSignal, query = '', topic: CatalogueBook['topic'] | 'all' = 'all', options: { fresh?: boolean; view?: 'active' | 'archived' } = {}) {
  const requestedPage = Number.isInteger(page) && page >= 0 ? Math.min(page, 10_000) : 0;
  const trimmedQuery = query.trim().slice(0, 100);
  const view = options.view === 'archived' ? 'archived' : 'active';
  return pageCache.read(JSON.stringify([requestedPage, trimmedQuery, topic, view]), async sharedSignal => {
    if (!supabase) throw new Error('Database is not configured');
    const client = supabase;
    async function fetchPage(index: number) {
      return readCatalogueLifecycleMetadata((includeLocation, includeLifecycle) => {
      const columns = `id,title_en,title_vi,author,language,topic,${includeLocation ? 'location,' : ''}${includeLifecycle ? 'content_warning_en,content_warning_vi,archived_at,' : ''}description_en,description_vi,cover_url,created_at`;
      let request = trimmedQuery
        ? client.rpc(view === 'archived' ? 'staff_search_archived_books' : 'search_books', { p_query: trimmedQuery }, { count: 'exact' }).select(columns)
        : client.from('books').select(columns, { count: 'exact' });
      if (topic !== 'all') request = request.eq('topic', topic);
      if (includeLifecycle) request = view === 'archived' ? request.not('archived_at', 'is', null) : request.is('archived_at', null);
      return request.order('created_at', { ascending: false }).order('id')
        .range(index * 24, index * 24 + 23).abortSignal(sharedSignal);
      });
    }
    let response = await fetchPage(requestedPage);
    if (requestedPage > 0 && response.error?.code === 'PGRST103' && !sharedSignal.aborted) response = await fetchPage(0);
    const { data, error, count } = response;
    if (error) throw error;
    const books = ((data ?? []) as unknown as Omit<CatalogueBook, 'book_copies' | 'available_copies'>[])
      .map(book => ({ ...book, location: book.location ?? '', content_warning_en: book.content_warning_en ?? '', content_warning_vi: book.content_warning_vi ?? '', archived_at: book.archived_at ?? null, book_copies: [] })) as CatalogueBook[];
    await addAvailability(books, sharedSignal);
    return { books, total: count ?? 0 };
  }, signal, options);
}

async function addAvailability(books: CatalogueBook[], signal?: AbortSignal) {
  if (!supabase || books.length === 0) return books;
  const request = supabase.from('book_availability')
    .select('book_id,total_copies,available_copies').in('book_id', books.map(book => book.id));
  const availability = signal ? await request.abortSignal(signal) : await request;
  // Older deployments can still show catalogue details while circulation awaits release.
  if (!availability.error) {
    const counts = new Map(availability.data.map(row => [row.book_id, { total: row.total_copies as number, available: row.available_copies as number }]));
    books.forEach(book => {
      const count = counts.get(book.id);
      if (typeof count?.available === 'number') book.available_copies = count.available;
      if (typeof count?.total === 'number') book.book_copies = [{ count: count.total }];
    });
  }
  return books;
}

export async function getBook(bookId: string, signal?: AbortSignal): Promise<CatalogueBook | null> {
  if (!isValidBookId(bookId)) return null;
  return bookCache.read(bookId, async sharedSignal => {
    if (!supabase) throw new Error('Database is not configured');
    const client = supabase;
    const { data, error } = await readCatalogueLifecycleMetadata((includeLocation, includeLifecycle) => client.from('books')
      .select(`id,title_en,title_vi,author,language,topic,${includeLocation ? 'location,' : ''}${includeLifecycle ? 'content_warning_en,content_warning_vi,archived_at,' : ''}description_en,description_vi,cover_url`)
      .eq('id', bookId).abortSignal(sharedSignal).maybeSingle());
    if (error) throw error;
    if (!data) return null;
    const details = data as unknown as Omit<CatalogueBook, 'book_copies' | 'available_copies'>;
    return (await addAvailability([{ ...details, location: details.location ?? '', content_warning_en: details.content_warning_en ?? '', content_warning_vi: details.content_warning_vi ?? '', archived_at: details.archived_at ?? null, book_copies: [] }], sharedSignal))[0];
  }, signal);
}

export function listRelatedBooks(book: CatalogueBook, signal?: AbortSignal): Promise<CatalogueBook[]> {
  return relatedCache.read(JSON.stringify([book.id, book.topic]), async sharedSignal => {
    if (!supabase) throw new Error('Database is not configured');
    const client = supabase;
    const { data, error } = await readCatalogueLifecycleMetadata((includeLocation, includeLifecycle) => {
      let request = client.from('books').select(`id,title_en,title_vi,author,language,topic,${includeLocation ? 'location,' : ''}${includeLifecycle ? 'content_warning_en,content_warning_vi,archived_at,' : ''}description_en,description_vi,cover_url`).eq('topic', book.topic).neq('id', book.id);
      if (includeLifecycle) request = request.is('archived_at', null);
      return request.order('title_en').limit(3).abortSignal(sharedSignal);
    });
    if (error) throw error;
    const details = (data ?? []) as unknown as Omit<CatalogueBook, 'book_copies' | 'available_copies'>[];
    return addAvailability(details.map(item => ({ ...item, location: item.location ?? '', content_warning_en: item.content_warning_en ?? '', content_warning_vi: item.content_warning_vi ?? '', archived_at: item.archived_at ?? null, book_copies: [] })), sharedSignal);
  }, signal);
}
export async function addBook(id: string, book: NewBook) {
  if (!supabase) throw new Error('Database is not configured');
  const client = supabase;
  const { data, error } = await saveCatalogueLifecycleMetadata(book.location ?? '', { en: book.content_warning_en ?? '', vi: book.content_warning_vi ?? '' }, (includeLocation, includeLifecycle) => client.rpc(includeLifecycle ? 'add_catalogue_book' : 'add_book_with_copies', {
    p_id: id, p_title_en: book.title_en.trim(), p_title_vi: book.title_vi.trim(),
    p_author: book.author.trim(), p_language: book.language, p_topic: book.topic,
    p_description_en: book.description_en.trim(), p_description_vi: book.description_vi.trim(),
    p_copy_count: book.copies, ...(includeLocation ? { p_location: book.location?.trim() ?? '' } : {}), ...(includeLifecycle ? { p_content_warning_en: book.content_warning_en.trim(), p_content_warning_vi: book.content_warning_vi.trim() } : {}),
  }));
  if (error) throw error;
  invalidateCatalogue();
  if (book.cover_url.trim()) {
    try { await updateBookCover(id, book.cover_url); }
    catch (error) { throw new CatalogueCoverSaveError(id, error); }
  }
  return data as string;
}

export async function updateBook(id: string, book: BookUpdate) {
  if (!supabase) throw new Error('Database is not configured');
  const client = supabase;
  const { data, error } = await saveCatalogueLifecycleMetadata(book.location ?? '', { en: book.content_warning_en ?? '', vi: book.content_warning_vi ?? '' }, (includeLocation, includeLifecycle) => client.rpc(includeLifecycle ? 'update_catalogue_book' : 'set_book_copy_count', {
    p_id: id,
    p_title_en: book.title_en.trim(),
    p_title_vi: book.title_vi.trim(),
    p_author: book.author.trim(),
    p_language: book.language,
    p_topic: book.topic,
    p_description_en: book.description_en.trim(),
    p_description_vi: book.description_vi.trim(),
    p_total_copies: book.totalCopies, ...(includeLifecycle ? { p_content_warning_en: book.content_warning_en.trim(), p_content_warning_vi: book.content_warning_vi.trim() } : {}),
    ...(includeLocation ? { p_location: book.location?.trim() ?? '' } : {}),
  }));
  if (error) throw error;
  invalidateCatalogue();
  try { await updateBookCover(id, book.cover_url); }
  catch (error) { throw new CatalogueCoverSaveError(id, error); }
  return data as string;
}

export async function removeUnusedBook(book: CatalogueBook): Promise<boolean> {
  if (!supabase) throw new Error('Database is not configured');
  const { data, error } = await supabase.rpc('remove_unused_catalogue_book', { p_book_id: book.id, p_expected: {
    title_en: book.title_en, title_vi: book.title_vi, author: book.author, language: book.language, topic: book.topic,
    ...(catalogueLocationSupport() !== false ? { location: book.location ?? '' } : {}), description_en: book.description_en, description_vi: book.description_vi, cover_url: book.cover_url || '', total_copies: book.book_copies[0]?.count,
  } });
  if (error) throw error;
  invalidateCatalogue();
  return data === true;
}

export async function setBookArchived(book: CatalogueBook, archived: boolean): Promise<boolean> {
  if (!supabase) throw new Error('Database is not configured');
  if (catalogueLifecycleSupport() === false) throw new CatalogueLifecycleUnavailableError();
  const { data, error } = await supabase.rpc('set_catalogue_book_archived', { p_book_id: book.id, p_archived: archived, p_expected: {
    title_en: book.title_en, title_vi: book.title_vi, author: book.author, language: book.language, topic: book.topic,
    location: book.location ?? '', content_warning_en: book.content_warning_en ?? '', content_warning_vi: book.content_warning_vi ?? '', archived_at: book.archived_at,
    description_en: book.description_en, description_vi: book.description_vi, cover_url: book.cover_url || '', total_copies: book.book_copies[0]?.count,
  } });
  if (error) {
    if (missingLifecycleRpc(error)) throw new CatalogueLifecycleUnavailableError();
    throw error;
  }
  invalidateCatalogue();
  return data === true;
}

async function updateBookCover(id: string, coverUrl: string) {
  if (!supabase) throw new Error('Database is not configured');
  const { error } = await supabase.rpc('update_book_cover', { p_id: id, p_cover_url: coverUrl.trim() });
  if (error) throw error;
  invalidateCatalogue();
}
