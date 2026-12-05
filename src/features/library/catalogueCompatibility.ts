type Failure = { code?: string; message?: string; details?: string } | null;
let locationSupported: boolean | null = null;

export function catalogueLocationSupport() { return locationSupported; }
export function missingLocationColumn(error: Failure) {
  return !!error && ['42703', 'PGRST204'].includes(error.code ?? '') && /\blocation\b/i.test(`${error.message} ${error.details}`);
}
export function missingLocationRpc(error: Failure) {
  return !!error && error.code === 'PGRST202' && /p_location/i.test(`${error.message} ${error.details}`);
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
