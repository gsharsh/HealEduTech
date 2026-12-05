export type StaffActor = { id: string; role: 'librarian' | 'administrator' };
export type StudentInput = { name: string; school: string; class_name: string; pin: string; request_id: string };
export type StudentRecord = { user_id: string; student_code: string; display_name: string; school: string; class_name: string; eligible: boolean; pin_enabled: boolean };
export type StudentSession = { access_token: string; refresh_token: string; [key: string]: unknown };

export interface AccessBackend {
  staffActor(token: string): Promise<StaffActor | null>;
  registerStudent(token: string, actor: StaffActor, input: StudentInput): Promise<StudentRecord>;
  resetStudentPin(token: string, userId: string, pin: string): Promise<void>;
  studentLogin(code: string, pin: string): Promise<StudentSession | null>;
  inviteStaff(token: string, email: string, role: StaffActor['role'], actor: StaffActor): Promise<string>;
}

export class AccessError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const pinPattern = /^\d{4}$/;
const codePattern = /^[1-9]\d{3}$/;
const trustedOrigins = new Set(['https://heal-edu-tech.vercel.app', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://127.0.0.1:4179']);

function field(body: Record<string, unknown>, name: string, max: number): string {
  const value = body[name];
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new AccessError('Check the required fields and try again.');
  return value.trim();
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (!request.body) throw new AccessError('Request body is required.');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4096) { await reader.cancel(); throw new AccessError('Request is too large.', 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try {
    const body: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch { throw new AccessError('Request body must be a JSON object.'); }
}

/** Authentication is enforced here because student_login is intentionally public. */
export function createAccessHandler(backend: AccessBackend, appOrigin?: string) {
  const origins = new Set(trustedOrigins);
  if (appOrigin) origins.add(new URL(appOrigin).origin);
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('origin');
    const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Vary': 'Origin' });
    if (origin && origins.has(origin)) {
      headers.set('Access-Control-Allow-Origin', origin);
      headers.set('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info');
      headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    }
    const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
    if (origin && !origins.has(origin)) return respond({ error: 'This website is not allowed to use library access.' }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return respond({ error: 'Use POST for library access.' }, 405);
    try {
      const body = await readBody(request);
      if (body.action === 'student_login') {
        const code = field(body, 'student_code', 4);
        const pin = field(body, 'pin', 4);
        if (!codePattern.test(code) || !pinPattern.test(pin)) throw new AccessError('Enter your four-digit library ID and PIN.', 400);
        const session = await backend.studentLogin(code, pin);
        if (!session) throw new AccessError('The library ID or PIN is incorrect, or access is temporarily locked. Ask library staff for help.', 401);
        return respond({ session });
      }
      const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
      if (!token) throw new AccessError('Staff sign-in is required.', 401);
      const actor = await backend.staffActor(token);
      if (!actor) throw new AccessError('Only approved EVG staff can perform this action.', 403);
      if (body.action === 'register_student') {
        const input: StudentInput = {
          name: field(body, 'name', 120), school: field(body, 'school', 120),
          class_name: field(body, 'class_name', 80), pin: field(body, 'pin', 4),
          request_id: field(body, 'request_id', 36),
        };
        if (!uuid.test(input.request_id) || !pinPattern.test(input.pin)) throw new AccessError('Check the registration details and try again.');
        return respond({ student: await backend.registerStudent(token, actor, input) });
      }
      if (body.action === 'reset_student_pin') {
        const userId = field(body, 'user_id', 36);
        const pin = field(body, 'pin', 4);
        if (!uuid.test(userId) || !pinPattern.test(pin)) throw new AccessError('Check the student and PIN, then try again.');
        await backend.resetStudentPin(token, userId, pin);
        return respond({ ok: true });
      }
      if (body.action === 'invite_staff') {
        if (actor.role !== 'administrator') throw new AccessError('Only administrators can invite staff.', 403);
        const email = field(body, 'email', 254).toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.endsWith('@students.heal.invalid')) throw new AccessError('Enter the staff member’s email address.');
        if (body.role !== 'librarian' && body.role !== 'administrator') throw new AccessError('Choose a valid staff role.');
        return respond({ activation_link: await backend.inviteStaff(token, email, body.role, actor) });
      }
      throw new AccessError('Unknown library action.');
    } catch (error) {
      // Never log credentials, PINs, activation links or session tokens.
      return respond({ error: error instanceof AccessError ? error.message : 'Library access is temporarily unavailable. Please try again.' }, error instanceof AccessError ? error.status : 503);
    }
  };
}
