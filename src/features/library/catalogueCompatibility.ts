type Failure = { code?: string; message?: string; details?: string } | null;
let locationSupported: boolean | null = null;
let lifecycleSupported: boolean | null = null;

export function catalogueLocationSupport() { return locationSupported; }
export function catalogueLifecycleSupport() { return lifecycleSupported; }
export function missingLocationColumn(error: Failure) {
  return !!error && ['42703', 'PGRST204'].includes(error.code ?? '') && /\blocation\b/i.test(`${error.message} ${error.details}`);
}
export function missingLocationRpc(error: Failure) {
  return !!error && error.code === 'PGRST202' && /p_location/i.test(`${error.message} ${error.details}`);
}
export function missingLifecycleColumn(error: Failure) {
  return !!error && ['42703', 'PGRST204'].includes(error.code ?? '') && /\b(archived_at|content_warning_(en|vi))\b/i.test(`${error.message} ${error.details}`);
}
export function missingLifecycleRpc(error: Failure) {
  return !!error && error.code === 'PGRST202' && /(add_catalogue_book|update_catalogue_book|set_catalogue_book_archived|p_content_warning|p_archived)/i.test(`${error.message} ${error.details}`);
}

/** The merged location UI must not break older databases awaiting migration. */
export async function readCatalogueMetadata<T extends { error: Failure }>(read: (includeLocation: boolean) => PromiseLike<T>): Promise<T> {
  const include = locationSupported !== false;
  let response = await read(include);
  if (include && missingLocationColumn(response.error)) {
    locationSupported = false;
    response = await read(false);
  } else if (include && !response.error) locationSupported = true;
  return response;
}

/** Read the new lifecycle fields while retaining a visible compatibility path for pre-PR14 databases. */
export async function readCatalogueLifecycleMetadata<T extends { error: Failure }>(read: (includeLocation: boolean, includeLifecycle: boolean) => PromiseLike<T>): Promise<T> {
  let includeLocation = locationSupported !== false;
  let includeLifecycle = lifecycleSupported !== false;
  let response = await read(includeLocation, includeLifecycle);
  if (includeLocation && missingLocationColumn(response.error)) {
    locationSupported = false; includeLocation = false;
    response = await read(includeLocation, includeLifecycle);
  }
  if (includeLifecycle && missingLifecycleColumn(response.error)) {
    lifecycleSupported = false; includeLifecycle = false;
    response = await read(includeLocation, includeLifecycle);
  } else if (includeLifecycle && !response.error) lifecycleSupported = true;
  if (includeLocation && missingLocationColumn(response.error)) {
    locationSupported = false;
    response = await read(false, includeLifecycle);
  } else if (includeLocation && !response.error) locationSupported = true;
  return response;
}

export class CatalogueLocationUnavailableError extends Error {
  constructor() { super('Location database update is pending.'); this.name = 'CatalogueLocationUnavailableError'; }
}

export async function saveCatalogueMetadata<T extends { error: Failure }>(location: string, save: (includeLocation: boolean) => PromiseLike<T>): Promise<T> {
  if (locationSupported === false && location.trim()) throw new CatalogueLocationUnavailableError();
  const include = locationSupported !== false;
  let response = await save(include);
  if (include && missingLocationRpc(response.error)) {
    if (location.trim()) throw new CatalogueLocationUnavailableError();
    // An unavailable RPC has not committed anything. Preserve the request ID
    // and use the original signature only when no location would be discarded.
    response = await save(false);
  }
  return response;
}

export class CatalogueLifecycleUnavailableError extends Error {
  constructor() { super('Catalogue lifecycle database update is pending.'); this.name = 'CatalogueLifecycleUnavailableError'; }
}

export async function saveCatalogueLifecycleMetadata<T extends { error: Failure }>(location: string, warnings: { en: string; vi: string }, save: (includeLocation: boolean, includeLifecycle: boolean) => PromiseLike<T>): Promise<T> {
  if (locationSupported === false && location.trim()) throw new CatalogueLocationUnavailableError();
  if (lifecycleSupported === false && (warnings.en.trim() || warnings.vi.trim())) throw new CatalogueLifecycleUnavailableError();
  const includeLocation = locationSupported !== false;
  const includeLifecycle = lifecycleSupported !== false;
  let response = await save(includeLocation, includeLifecycle);
  if (!response.error) { if (includeLifecycle) lifecycleSupported = true; return response; }
  if (includeLifecycle && missingLifecycleRpc(response.error)) {
    lifecycleSupported = false;
    if (warnings.en.trim() || warnings.vi.trim()) throw new CatalogueLifecycleUnavailableError();
    response = await save(includeLocation, false);
  }
  if (includeLocation && missingLocationRpc(response.error)) {
    locationSupported = false;
    if (location.trim()) throw new CatalogueLocationUnavailableError();
    response = await save(false, false);
  }
  return response;
}
