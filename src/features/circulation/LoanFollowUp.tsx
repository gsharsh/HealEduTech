import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { listLoanContacts, notifyStaffDataChanged, recordLoanContact, type ContactMethod, type LoanContact, type StaffLoan } from '../admin/staffData';
import { useAccount } from '../auth/context';
import { makeEmailReminder } from './followUpLogic';

// Preserve retry IDs across a table refresh, including an uncertain network result.
// Scope by actor so account switching never reuses another staff member's request.
const pendingContactRequests = new Map<string, string>();

const copy = {
  en: {
    method: 'Contact method', methods: { in_person: 'In person', school: 'School', other: 'Other', email: 'Email' },
    open: 'Contact and follow-up history', email: 'Email student', recipient: 'Recipient', message: 'Reminder message',
    explanation: 'This prepares a draft in your email app. Review and send it there. The website cannot confirm that an email was sent.',
    fallback: 'If your email app does not open, copy the recipient and message into your email service.',
    missing: 'Students do not need an email address. Follow up in person or through their school, then record the contact here.', copy: 'Copy email and message', copied: 'Copied.', copyFailed: 'Select and copy the text below.',
    record: 'Record contact', recording: 'Recording…', recorded: 'Contact recorded.', recordHelp: 'After contacting the student, record it here so other staff can see your follow-up.',
    history: 'Recorded contacts', empty: 'No contact recorded yet.', loading: 'Loading contact history…', error: 'Could not load or record contact. Refresh and try again.', retry: 'Refresh history',
  },
  vi: {
    method: 'Cách liên hệ', methods: { in_person: 'Trực tiếp', school: 'Qua trường', other: 'Khác', email: 'Email' },
    open: 'Lịch sử liên hệ và nhắc trả sách', email: 'Gửi email cho học sinh', recipient: 'Người nhận', message: 'Nội dung nhắc trả sách',
    explanation: 'Mở bản nháp trong ứng dụng email. Hãy kiểm tra và gửi từ đó. Trang web không thể xác nhận email đã được gửi.',
    fallback: 'Nếu ứng dụng email không mở, hãy sao chép địa chỉ và nội dung vào dịch vụ email của bạn.',
    missing: 'Học sinh không cần email. Hãy liên hệ trực tiếp hoặc qua trường, rồi ghi nhận tại đây.', copy: 'Sao chép email và nội dung', copied: 'Đã sao chép.', copyFailed: 'Hãy chọn và sao chép nội dung bên dưới.',
    record: 'Ghi nhận liên hệ', recording: 'Đang ghi nhận…', recorded: 'Đã ghi nhận liên hệ.', recordHelp: 'Sau khi liên hệ học sinh, hãy ghi nhận để nhân viên khác biết.',
    history: 'Các lần liên hệ đã ghi nhận', empty: 'Chưa ghi nhận liên hệ.', loading: 'Đang tải lịch sử liên hệ…', error: 'Chưa thể tải hoặc ghi nhận liên hệ. Hãy tải lại và thử lại.', retry: 'Tải lại lịch sử',
  },
};

export function LoanFollowUp({ loan, timezone }: { loan: StaffLoan; timezone: string }) {
  const { i18n } = useTranslation();
  const { user } = useAccount();
  const text = copy[i18n.language === 'vi' ? 'vi' : 'en'];
  const [open, setOpen] = useState(false);
  const [contacts, setContacts] = useState<LoanContact[] | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<'copied' | 'copyFailed' | 'recorded' | null>(null);
  const [revision, setRevision] = useState(0);
  const [method, setMethod] = useState<ContactMethod>('in_person');
  const mounted = useRef(true);
  const draft = makeEmailReminder(loan);
  const canContact = !loan.resolved_at && loan.days_overdue > 0;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void listLoanContacts(loan.id, controller.signal).then(value => {
      if (!controller.signal.aborted) { setContacts(value); setError(false); }
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [open, loan.id, loan.latest_contact_at, revision]);

  async function record() {
    if (busy || !canContact || !user) return;
    setBusy(true); setError(false); setNotice(null);
    const requestKey = `${user.id}:${loan.id}:${method}`;
    const requestId = pendingContactRequests.get(requestKey) ?? crypto.randomUUID();
    pendingContactRequests.set(requestKey, requestId);
    try {
      await recordLoanContact(requestId, loan.id, method);
      pendingContactRequests.delete(requestKey);
      if (!mounted.current) return;
      setRevision(value => value + 1); setNotice('recorded');
    } catch {
      if (mounted.current) { setError(true); notifyStaffDataChanged(); }
    } finally { if (mounted.current) setBusy(false); }
  }

  async function copyMessage() {
    try {
      await navigator.clipboard.writeText(`${draft.recipient}\n${draft.subject}\n\n${draft.body}`);
      if (mounted.current) setNotice('copied');
    } catch { if (mounted.current) setNotice('copyFailed'); }
  }

  return <details className="loan-followup" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{text.open}</summary>
    {open && <div className="loan-followup__content">
      {canContact && <>
        <label htmlFor={`contact-method-${loan.id}`}>{text.method}</label>
        <select id={`contact-method-${loan.id}`} value={method} disabled={busy} onChange={event => { setMethod(event.target.value as ContactMethod); setNotice(null); }}>{(['in_person', 'school', 'other', ...(draft.href ? ['email'] : [])] as ContactMethod[]).map(value => <option key={value} value={value}>{text.methods[value]}</option>)}</select>
        {method === 'email' && draft.href ? <><p>{text.explanation}</p><a className="secondary" href={draft.href}>{text.email}</a>
        <p className="circulation-muted">{text.fallback}</p>
        <label htmlFor={`recipient-${loan.id}`}>{text.recipient}</label>
        <input id={`recipient-${loan.id}`} readOnly value={draft.recipient} onFocus={event => event.currentTarget.select()} />
        <label htmlFor={`message-${loan.id}`}>{text.message}</label>
        <textarea id={`message-${loan.id}`} rows={9} readOnly value={`${draft.subject}\n\n${draft.body}`} onFocus={event => event.currentTarget.select()} />
        <button type="button" className="secondary" onClick={() => void copyMessage()}>{text.copy}</button></> : !draft.href && <p>{text.missing}</p>}
        <p>{text.recordHelp}</p>
        <button type="button" className="secondary" disabled={busy} onClick={() => void record()}>{busy ? text.recording : text.record}</button>
      </>}
      {notice && <p role="status">{text[notice]}</p>}
      <h3>{text.history}</h3>
      {contacts === null && !error ? <p role="status">{text.loading}</p> : contacts?.length ? <ul>{contacts.map(contact => <li key={contact.id}>{new Intl.DateTimeFormat(i18n.language === 'vi' ? 'vi-VN' : 'en-SG', { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(new Date(contact.contacted_at))} · {contact.actor_name} · {text.methods[contact.channel] ?? text.methods.other}</li>)}</ul> : !error && <p>{text.empty}</p>}
      {error && <div><p className="form-error" role="alert">{text.error}</p><button className="secondary" type="button" onClick={() => setRevision(value => value + 1)}>{text.retry}</button></div>}
    </div>}
  </details>;
}
