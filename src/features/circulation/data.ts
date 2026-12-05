import { supabase } from '../../lib/supabase';
import { missingLifecycleColumn } from '../library/catalogueCompatibility';

export type CopyCondition = 'usable' | 'damaged' | 'lost' | 'withdrawn';
export type LoanResolution = 'returned' | 'lost';

export interface Borrower {
  user_id: string;
  display_name: string;
  eligible: boolean;
  student_code: string;
  school: string;
  class_name: string;
}

export interface CirculationCopy {
  id: string;
  book_id: string;
  inventory_code: string;
  condition: CopyCondition;
  shelf_location: string;
  books?: { title_en: string; title_vi: string; archived_at?: string | null } | null;
}

export interface Loan {
  id: string;
  borrower_user_id: string;
  copy_id: string;
  checked_out_at: string;
  due_date: string;
  resolved_at: string | null;
  resolution: LoanResolution | null;
  return_condition: 'usable' | 'damaged' | null;
  book_copies?: { inventory_code: string; books?: { title_en: string; title_vi: string } | null } | null;
}

export interface CirculationPolicy {
  enabled: boolean;
  max_active_loans: number;
  timezone: string;
}

function requireClient() {
  if (!supabase) throw new Error('Database is not configured');
  return supabase;
}

export async function getCirculationPolicy(signal?: AbortSignal) {
  let request = requireClient().from('circulation_policy')
    .select('enabled,max_active_loans,timezone').eq('id', 1);
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request.single();
  if (error) throw error;
  return data as CirculationPolicy;
}

export async function listBorrowers(signal?: AbortSignal) {
  const borrowers: Borrower[] = [];
  let cursor = '';
  for (;;) {
    let request = requireClient().from('circulation_borrowers').select('user_id,display_name,eligible,student_code,school,class_name').not('student_code', 'is', null).order('user_id').limit(500);
    if (cursor) request = request.gt('user_id', cursor);
    if (signal) request = request.abortSignal(signal);
    const { data, error } = await request;
    if (error) throw error;
    const page = data as Borrower[];
    borrowers.push(...page);
    if (page.length < 500) return borrowers.sort((a, b) => a.display_name.localeCompare(b.display_name));
    cursor = page[page.length - 1].user_id;
  }
}

export async function listCopies(signal?: AbortSignal) {
  const copies: CirculationCopy[] = [];
  let cursor = '';
  let includeArchive = true;
  for (;;) {
    const read = (withArchive: boolean) => {
      let request = requireClient().from('book_copies').select(`id,book_id,inventory_code,condition,shelf_location,books(title_en,title_vi${withArchive ? ',archived_at' : ''})`).order('id').limit(500);
      if (cursor) request = request.gt('id', cursor);
      return signal ? request.abortSignal(signal) : request;
    };
    let response = await read(includeArchive);
    if (includeArchive && missingLifecycleColumn(response.error)) {
      includeArchive = false;
      response = await read(false);
    }
    const { data, error } = response;
    if (error) throw error;
    const page = data as unknown as CirculationCopy[];
    copies.push(...page);
    if (page.length < 500) return copies.sort((a, b) => a.inventory_code.localeCompare(b.inventory_code));
    cursor = page[page.length - 1].id;
  }
}

/** Availability cannot be derived from the current page of the staff loan table. */
export async function listActiveLoanCopyIds(signal?: AbortSignal) {
  const ids = new Set<string>();
  let cursor = '';
  for (;;) {
    let request = requireClient().from('loans').select('copy_id').is('resolved_at', null).order('copy_id').limit(500);
    if (cursor) request = request.gt('copy_id', cursor);
    if (signal) request = request.abortSignal(signal);
    const { data, error } = await request;
    if (error) throw error;
    const page = data as { copy_id: string }[];
    page.forEach(item => ids.add(item.copy_id));
    if (page.length < 500) return ids;
    cursor = page[page.length - 1].copy_id;
  }
}

export async function listLoans(scope: 'own' | 'staff' = 'own', options: { userId?: string; signal?: AbortSignal } = {}) {
  if (scope === 'own') {
    if (!options.userId) throw new Error('User id is required for own loans');
    let request = requireClient().rpc('list_my_loans');
    if (options.signal) request = request.abortSignal(options.signal);
    const { data, error } = await request;
    if (error) throw error;
    return (data ?? []) as unknown as Loan[];
  }
  let query = requireClient().from('loans')
    .select('id,borrower_user_id,copy_id,checked_out_at,due_date,resolved_at,resolution,return_condition,book_copies(inventory_code,books(title_en,title_vi))')
    .order('resolved_at', { ascending: true, nullsFirst: true }).order('due_date');
  if (options.signal) query = query.abortSignal(options.signal);
  const { data, error } = await query;
  if (error) throw error;
  return data as unknown as Loan[];
}

export async function configureCirculation(enabled: boolean, maxActiveLoans: number, timezone: string) {
  const { data, error } = await requireClient().rpc('configure_circulation', {
    p_enabled: enabled, p_max_active_loans: maxActiveLoans, p_timezone: timezone,
  });
  if (error) throw error;
  return data;
}

export async function registerBorrower(userId: string, displayName: string) {
  const { data, error } = await requireClient().rpc('register_circulation_borrower', {
    p_user_id: userId, p_display_name: displayName,
  });
  if (error) throw error;
  return data as Borrower;
}

export async function checkoutCopy(requestId: string, borrowerUserId: string, copyId: string, dueDate: string) {
  const { data, error } = await requireClient().rpc('checkout_circulation_copy', {
    p_request_id: requestId, p_borrower_user_id: borrowerUserId, p_copy_id: copyId, p_due_date: dueDate,
  });
  if (error) throw error;
  return data as Loan;
}

export async function resolveLoan(requestId: string, loanId: string, resolution: LoanResolution, returnCondition?: 'usable' | 'damaged') {
  const { data, error } = await requireClient().rpc('resolve_circulation_loan', {
    p_request_id: requestId, p_loan_id: loanId, p_resolution: resolution, p_return_condition: returnCondition ?? null,
  });
  if (error) throw error;
  return data as Loan;
}
