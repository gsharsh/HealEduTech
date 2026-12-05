import { supabase } from '../../lib/supabase';

export type StudentAccessRecord = { user_id: string; student_code: string; display_name: string; school: string; class_name: string; eligible: boolean; pin_enabled: boolean };
export class LibraryAccessError extends Error { constructor(message: string, public readonly status?: number) { super(message); this.name = 'LibraryAccessError'; } }

async function access<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Database is not configured');
  const { data, error } = await supabase.functions.invoke('library-access', { body });
  if (error) {
    const context = 'context' in error ? error.context as { status?: unknown } | undefined : undefined;
    const status = typeof context?.status === 'number' ? context.status : ('status' in error && typeof error.status === 'number' ? error.status : undefined);
    throw new LibraryAccessError('Library access request failed.', status);
  }
  if (!data || typeof data !== 'object') throw new Error('Library access returned no data.');
  if ('error' in data && typeof data.error === 'string') throw new Error(data.error);
  return data as T;
}

export function studentLogin(studentCode: string, pin: string) { return access<{ session: { access_token: string; refresh_token: string } }>({ action: 'student_login', student_code: studentCode, pin }); }
export function registerStudent(input: { name: string; school: string; class_name: string; pin: string; request_id: string }) { return access<{ student: StudentAccessRecord }>({ action: 'register_student', ...input }); }
export function resetStudentPin(userId: string, pin: string) { return access<{ ok: true }>({ action: 'reset_student_pin', user_id: userId, pin }); }
export function inviteStaff(email: string, role: 'librarian' | 'administrator') { return access<{ activation_link: string }>({ action: 'invite_staff', email, role }); }
