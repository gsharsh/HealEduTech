import { createClient } from 'npm:@supabase/supabase-js@2.115.0';
import { createAccessHandler } from './handler.ts';
import { createLibraryBackend } from './backend.ts';

declare const Deno: { env: { get(name: string): string | undefined }; serve(handler: (request: Request) => Promise<Response>): void };

const url = Deno.env.get('SUPABASE_URL')!;
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const publicKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const appOrigin = new URL(Deno.env.get('HEAL_APP_ORIGIN') ?? 'https://heal-edu-tech.vercel.app').origin;
const clientOptions = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, signal: AbortSignal.timeout(15_000) }) },
};
const admin = createClient(url, key, clientOptions);
const caller = (token: string) => createClient(url, publicKey, { ...clientOptions, global: { ...clientOptions.global, headers: { Authorization: `Bearer ${token}` } } });

const backend = createLibraryBackend(admin, caller, () => createClient(url, publicKey, clientOptions), appOrigin);
Deno.serve(createAccessHandler(backend, appOrigin));
