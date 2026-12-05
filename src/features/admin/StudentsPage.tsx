import { useCallback, useRef, useState, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getCirculationPolicy } from '../circulation/data';
import { getStudent, listStaffLoans, listStudentReading, listStudents, notifyStaffDataChanged, setBorrowerEligibility, updateLibraryStudent, type Page, type StaffLoan, type StudentSummary } from './staffData';
import { registerStudent, resetStudentPin } from '../auth/libraryAccess';
import { staffDate, staffOversightCopy } from './staffOversightCopy';
import { useStaffResource } from './useStaffResource';
import { recordedReadingDays, teachingCopy } from './teachingCopy';
import { useAccount } from '../auth/context';
import './staff-oversight.css';

type Copy = (typeof staffOversightCopy)[keyof typeof staffOversightCopy];
const STUDENT_FILTERS = ['all', 'eligible', 'removed', 'reading', 'finished', 'borrowers', 'overdue'];
const READING_FILTERS = ['all', 'currently_reading', 'finished'];
function pageNumber(value: string | null) { return value && /^\d+$/.test(value) ? Math.max(1, Math.min(1000000, Number(value))) : 1; }
function generatedPin() { const value = new Uint32Array(1); crypto.getRandomValues(value); return String(value[0] % 10000).padStart(4, '0'); }
function eligibility(student: StudentSummary, copy: Copy) { return student.registered ? (student.eligible ? copy.eligible : copy.ineligible) : copy.notRegistered; }

function LoadingState({ error, retry, copy }: { error: boolean; retry: () => void; copy: Copy }) {
  return <section className="staff-oversight__panel">{error ? <><p role="alert">{copy.failed}</p><button className="secondary" type="button" onClick={retry}>{copy.retry}</button></> : <p role="status">{copy.loading}</p>}</section>;
}

function Pagination({ data, disabled, onPage, copy, label }: { data: Page<unknown>; disabled: boolean; onPage: (page: number) => void; copy: Copy; label: string }) {
  const pages = Math.max(1, Math.ceil(data.total / data.page_size));
  return <nav className="staff-oversight__pagination" aria-label={`${label}: ${copy.page} ${data.page} ${copy.of} ${pages}`}>
    <p aria-live="polite">{data.total.toLocaleString()} {copy.records} · {copy.page} {data.page} {copy.of} {pages}</p>
    <div className="staff-oversight__pagination-actions">
      {data.page > pages && <button className="secondary" type="button" disabled={disabled} onClick={() => onPage(1)}>{copy.firstPage}</button>}
      <button className="secondary" type="button" disabled={disabled || data.page <= 1} onClick={() => onPage(data.page - 1)}>{copy.previous}</button>
      <button className="secondary" type="button" disabled={disabled || data.page >= pages} onClick={() => onPage(data.page + 1)}>{copy.next}</button>
    </div>
  </nav>;
}

export function StudentsPage() {
  const { i18n } = useTranslation();
  const copy = staffOversightCopy[i18n.language === 'vi' ? 'vi' : 'en'];
  const [params, setParams] = useSearchParams();
  const search = params.get('search') ?? '';
  const requestedFilter = params.get('filter') ?? 'eligible';
  const filter = STUDENT_FILTERS.includes(requestedFilter) ? requestedFilter : 'eligible';
  const page = pageNumber(params.get('page'));
  const load = useCallback((signal: AbortSignal) => listStudents({ search, filter, page, signal }), [search, filter, page]);
  const students = useStaffResource(`students:${search}:${filter}:${page}`, load);
  const [registering, setRegistering] = useState(false);
  const [registrationBusy, setRegistrationBusy] = useState(false);
  const [registration, setRegistration] = useState({ name: '', school: '', className: '', pin: '' });
  const [registrationResult, setRegistrationResult] = useState<{ code: string; pin: string } | null>(null);
  const [registrationError, setRegistrationError] = useState(false);
  const registrationRequest = useRef(crypto.randomUUID());
  const vi = i18n.language === 'vi';

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    const query = String(values.get('search') ?? '').trim();
    if (query) next.set('search', query);
    const nextFilter = String(values.get('filter') ?? 'eligible');
    if (nextFilter !== 'eligible') next.set('filter', nextFilter);
    setParams(next);
  }

  async function submitRegistration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (registrationBusy) return;
    setRegistrationBusy(true);
    try {
      const result = await registerStudent({ name: registration.name.trim(), school: registration.school.trim(), class_name: registration.className.trim(), pin: registration.pin, request_id: registrationRequest.current });
      setRegistrationResult({ code: result.student.student_code, pin: registration.pin });
      setRegistration({ name: '', school: '', className: '', pin: '' }); setRegistering(false); registrationRequest.current = crypto.randomUUID(); setRegistrationError(false); notifyStaffDataChanged();
    } catch { setRegistrationError(true); }
    finally { setRegistrationBusy(false); }
  }

  return <div className="staff-oversight">
    <header className="staff-oversight__heading workspace-heading-surface"><div><h1>{copy.students}</h1><p>{copy.studentBody}</p></div><button className="primary" type="button" disabled={registrationBusy} onClick={() => { setRegistrationResult(null); setRegistrationError(false); registrationRequest.current = crypto.randomUUID(); setRegistration({ name: '', school: '', className: '', pin: generatedPin() }); setRegistering(true); }}>{vi ? 'Đăng ký học sinh' : 'Register student'}</button></header>
    {registrationResult && <section className="staff-oversight__panel" role="status"><h2>{vi ? 'Đã đăng ký học sinh' : 'Student registered'}</h2><p>{vi ? 'Chỉ hiển thị một lần: hãy trao mã và PIN này cho học sinh.' : 'Show these credentials once, then give them to the student.'}</p><p><strong>{vi ? 'Mã thư viện' : 'Library ID'}: {registrationResult.code}</strong><br /><strong>{vi ? 'PIN' : 'PIN'}: {registrationResult.pin}</strong></p></section>}
    {registrationError && <p role="alert" className="form-error">{vi ? 'Chưa thể đăng ký. Kiểm tra dữ liệu hoặc thử lại.' : 'Registration failed. Check the details or try again.'}</p>}
    {registering && <section className="staff-oversight__panel"><h2>{vi ? 'Đăng ký học sinh' : 'Register student'}</h2><form className="data-form" onSubmit={event => void submitRegistration(event)}><label>{vi ? 'Họ tên' : 'Name'}<input value={registration.name} maxLength={120} required onChange={event => setRegistration(value => ({ ...value, name: event.target.value }))} /></label><label>{vi ? 'Trường' : 'School'}<input value={registration.school} maxLength={120} required onChange={event => setRegistration(value => ({ ...value, school: event.target.value }))} /></label><label>{vi ? 'Lớp' : 'Class'}<input value={registration.className} maxLength={80} required onChange={event => setRegistration(value => ({ ...value, className: event.target.value }))} /></label><label>{vi ? 'PIN 4 chữ số' : '4-digit PIN'}<input inputMode="numeric" maxLength={4} pattern="[0-9]{4}" value={registration.pin} required onChange={event => setRegistration(value => ({ ...value, pin: event.target.value.replace(/\D/g, '').slice(0, 4) }))} /></label><div className="form-actions"><button className="primary" type="submit" disabled={registrationBusy}>{registrationBusy ? copy.saving : (vi ? 'Tạo tài khoản học sinh' : 'Create student account')}</button><button className="secondary" type="button" onClick={() => setRegistering(false)}>{copy.back}</button></div></form></section>}
    <section className="staff-oversight__panel">
      <form key={`${search}:${filter}`} className="staff-oversight__filters" onSubmit={applyFilters}>
        <label>{copy.search}<input type="search" name="search" defaultValue={search} maxLength={160} /></label>
        <label>{copy.status}<select name="filter" defaultValue={filter}><option value="eligible">{copy.eligibleStudents}</option><option value="all">{copy.allAccounts}</option><option value="removed">{copy.removedAccounts}</option><option value="reading">{copy.readingStudents}</option><option value="finished">{copy.finishedStudents}</option><option value="borrowers">{copy.borrowers}</option><option value="overdue">{copy.overdueStudents}</option></select></label>
        <button className="primary" type="submit">{copy.apply}</button>
      </form>
    </section>
    {!students.data ? <LoadingState error={students.error} retry={students.reload} copy={copy} /> : <section className="staff-oversight__panel" aria-busy={students.loading}>
      {students.data.items.length === 0 ? <p className="staff-oversight__empty">{copy.noStudents}</p> : <div className="staff-oversight__table-wrap" tabIndex={0} role="region" aria-label={copy.students}><table className="staff-oversight__table">
        <thead><tr><th scope="col">{copy.name}</th><th scope="col">{vi ? 'Mã / trường / lớp' : 'ID / school / class'}</th><th scope="col">{copy.eligibility}</th><th scope="col">{copy.reading}</th><th scope="col">{copy.finished}</th><th scope="col">{copy.activeLoans}</th><th scope="col">{copy.overdueLoans}</th></tr></thead>
        <tbody>{students.data.items.map(student => <tr key={student.user_id}>
          <td><Link to={`/staff/students/${student.user_id}`}>{student.display_name}</Link></td>
          <td>{student.student_code ?? '—'}<small>{student.school ?? '—'} · {student.class_name ?? '—'}</small></td>
          <td>{eligibility(student, copy)}</td><td>{student.currently_reading_count}</td><td>{student.finished_count}</td>
          <td><Link to={`/staff/circulation?student=${student.user_id}&status=active`}>{student.active_loan_count}</Link></td>
          <td><Link to={`/staff/circulation?student=${student.user_id}&status=overdue`}>{student.overdue_loan_count}</Link></td>
        </tr>)}</tbody>
      </table></div>}
      <Pagination label={copy.students} data={students.data} disabled={students.loading} onPage={next => { const values = new URLSearchParams(params); values.set('page', String(next)); setParams(values); }} copy={copy} />
    </section>}
  </div>;
}

function loanStatus(loan: StaffLoan, copy: Copy) {
  if (!loan.resolved_at) return loan.days_overdue > 0 ? copy.overdue : copy.active;
  return loan.resolution === 'lost' ? copy.lost : loan.return_condition === 'damaged' ? copy.damagedReturn : copy.returned;
}

export function StudentDetailPage() {
  const { studentId = '' } = useParams();
  const { i18n } = useTranslation();
  const { staffRole } = useAccount();
  const language = i18n.language === 'vi' ? 'vi' : 'en';
  const copy = staffOversightCopy[language];
  const teaching = teachingCopy[language];
  const [eligibilityBusy, setEligibilityBusy] = useState(false);
  const [eligibilityError, setEligibilityError] = useState(false);
  const [eligibilitySaved, setEligibilitySaved] = useState(false);
  const [pin, setPin] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinNotice, setPinNotice] = useState('');
  const [params, setParams] = useSearchParams();
  const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(studentId);
  const readingPage = pageNumber(params.get('readingPage'));
  const loanPage = pageNumber(params.get('loanPage'));
  const requestedStatus = params.get('reading') ?? 'all';
  const readingStatus = READING_FILTERS.includes(requestedStatus) ? requestedStatus : 'all';
  const loadStudent = useCallback((signal: AbortSignal) => validId ? getStudent(studentId, signal) : Promise.resolve(null), [validId, studentId]);
  const student = useStaffResource(`student:${studentId}`, loadStudent);
  const loadPolicy = useCallback((signal: AbortSignal) => getCirculationPolicy(signal), []);
  const policy = useStaffResource('student-centre-policy', loadPolicy);
  const loadReading = useCallback((signal: AbortSignal) => validId ? listStudentReading(studentId, { page: readingPage, status: readingStatus, signal }) : Promise.resolve({ items: [], total: 0, page: 1, page_size: 25 }), [validId, studentId, readingPage, readingStatus]);
  const reading = useStaffResource(`student-reading:${studentId}:${readingPage}:${readingStatus}`, loadReading);
  const loadLoans = useCallback((signal: AbortSignal) => validId ? listStaffLoans({ studentId, page: loanPage, signal }) : Promise.resolve({ items: [], total: 0, page: 1, page_size: 25 }), [validId, studentId, loanPage]);
  const loans = useStaffResource(`student-loans:${studentId}:${loanPage}`, loadLoans);

  function updatePage(key: string, value: number) {
    const next = new URLSearchParams(params); next.set(key, String(value)); setParams(next);
  }
  const reloadProfile = () => { student.reload(); policy.reload(); };
  if ((student.loading && !student.data) || (policy.loading && !policy.data)) return <div className="staff-oversight"><LoadingState error={false} retry={reloadProfile} copy={copy} /></div>;
  if (student.error || policy.error) return <div className="staff-oversight"><LoadingState error retry={reloadProfile} copy={copy} /></div>;
  if (!student.data) return <section className="staff-oversight staff-oversight__panel"><h1>{copy.notFound}</h1><p>{copy.notFoundBody}</p><Link className="secondary" to="/staff/students">{copy.back}</Link></section>;
  const profile = student.data;
  const timeZone = policy.data?.timezone ?? 'Asia/Ho_Chi_Minh';

  async function changeEligibility() {
    if (staffRole !== 'administrator' || eligibilityBusy || !profile.registered) return;
    setEligibilityBusy(true);
    setEligibilityError(false);
    setEligibilitySaved(false);
    try {
      await setBorrowerEligibility(profile.user_id, !profile.eligible);
      setEligibilitySaved(true);
      notifyStaffDataChanged();
    } catch {
      setEligibilityError(true);
    } finally {
      setEligibilityBusy(false);
    }
  }

  async function changePin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!staffRole || pinBusy || !/^\d{4}$/.test(pin)) return;
    if (!window.confirm(language === 'vi' ? 'Đặt lại PIN cho học sinh này?' : 'Reset this student PIN?')) return;
    setPinBusy(true); setPinNotice('');
    try { await resetStudentPin(profile.user_id, pin); setPinNotice(language === 'vi' ? `PIN mới (chỉ hiện một lần): ${pin}` : `New PIN (shown once): ${pin}`); setPin(''); }
    catch { setPinNotice(language === 'vi' ? 'Chưa thể đặt lại PIN.' : 'The PIN could not be reset.'); }
    finally { setPinBusy(false); }
  }

  async function saveStudentDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!staffRole || editBusy) return;
    setEditBusy(true); setEditError(false);
    try { const fields = new FormData(event.currentTarget); await updateLibraryStudent(profile.user_id, String(fields.get('name') ?? '').trim(), String(fields.get('school') ?? '').trim(), String(fields.get('class') ?? '').trim()); notifyStaffDataChanged(); student.reload(); }
    catch { setEditError(true); }
    finally { setEditBusy(false); }
  }

  return <div className="staff-oversight">
    <Link className="staff-oversight__text-link" to="/staff/students">← {copy.back}</Link>
    <header className="staff-oversight__heading workspace-heading-surface"><div><span className="eyebrow">{copy.students}</span><h1>{profile.display_name}</h1><p>{language === 'vi' ? 'Mã thư viện' : 'Library ID'}: {profile.student_code ?? '—'}</p></div><div className="staff-profile-actions">{staffRole === 'administrator' && profile.registered && <button type="button" className="secondary" disabled={eligibilityBusy} onClick={() => void changeEligibility()}>{eligibilityBusy ? copy.saving : profile.eligible ? copy.removeAccount : copy.restoreAccount}</button>}<Link className="secondary" to={`/staff/circulation?student=${studentId}`}>{copy.viewCirculation}</Link></div></header>
    {eligibilityError && <p role="alert" className="form-error">{copy.eligibilityFailed}</p>}
    {eligibilitySaved && <p role="status" className="circulation-notice">{copy.eligibilityUpdated}</p>}
    <section className="staff-oversight__panel"><dl className="staff-oversight__identity">
      <div><dt>{language === 'vi' ? 'Mã thư viện' : 'Library ID'}</dt><dd>{profile.student_code ?? '—'}</dd></div><div><dt>{language === 'vi' ? 'Trường' : 'School'}</dt><dd>{profile.school ?? '—'}</dd></div><div><dt>{language === 'vi' ? 'Lớp' : 'Class'}</dt><dd>{profile.class_name ?? '—'}</dd></div><div><dt>{copy.language}</dt><dd>{profile.preferred_language === 'vi' ? copy.vietnamese : copy.english}</dd></div>
      <div><dt>{copy.joined}</dt><dd>{staffDate(profile.created_at, language, false, timeZone)}</dd></div><div><dt>{copy.eligibility}</dt><dd>{eligibility(profile, copy)}</dd></div>
    </dl>{staffRole && <><form key={`${profile.user_id}:${profile.display_name}:${profile.school}:${profile.class_name}`} className="data-form" onSubmit={event => void saveStudentDetails(event)}><label>{language === 'vi' ? 'Họ tên' : 'Name'}<input name="name" defaultValue={profile.display_name} maxLength={120} disabled={editBusy} required /></label><label>{language === 'vi' ? 'Trường' : 'School'}<input name="school" defaultValue={profile.school ?? ''} maxLength={120} disabled={editBusy} required /></label><label>{language === 'vi' ? 'Lớp' : 'Class'}<input name="class" defaultValue={profile.class_name ?? ''} maxLength={80} disabled={editBusy} required /></label><button className="secondary" type="submit" disabled={editBusy}>{editBusy ? copy.saving : (language === 'vi' ? 'Lưu thông tin' : 'Save student details')}</button>{editError && <p role="alert" className="form-error">{language === 'vi' ? 'Chưa thể lưu. Hãy thử lại.' : 'Could not save these details. Try again.'}</p>}</form><form className="data-form" onSubmit={event => void changePin(event)}><label>{language === 'vi' ? 'PIN mới 4 chữ số' : 'New 4-digit PIN'}<input inputMode="numeric" maxLength={4} pattern="[0-9]{4}" value={pin} onChange={event => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))} required /></label><button className="secondary" type="submit" disabled={pinBusy || !/^\d{4}$/.test(pin)}>{pinBusy ? copy.saving : (language === 'vi' ? 'Đặt lại PIN' : 'Reset PIN')}</button>{pinNotice && <p role="status">{pinNotice}</p>}</form></>}</section>
    <section className="staff-metrics" aria-label={copy.currentSnapshot}>
      <div className="staff-metric"><strong>{profile.currently_reading_count}</strong><span>{copy.reading}</span></div>
      <div className="staff-metric"><strong>{profile.finished_count}</strong><span>{copy.finished}</span></div>
      <Link className="staff-metric" to={`/staff/circulation?student=${studentId}&status=active`}><strong>{profile.active_loan_count}</strong><span>{copy.activeLoans}</span></Link>
      <Link className={profile.overdue_loan_count > 0 ? 'staff-metric staff-metric--alert' : 'staff-metric'} to={`/staff/circulation?student=${studentId}&status=overdue`}><strong>{profile.overdue_loan_count}</strong><span>{copy.overdueLoans}</span></Link>
    </section>
    <section className="staff-oversight__panel staff-teaching" aria-labelledby="teaching-title">
      <div><span className="eyebrow">{teaching.topics}</span><h2 id="teaching-title">{teaching.title}</h2><p>{teaching.discussion}</p></div>
      {profile.reading_topics ? <ul className="staff-topic-summary">{profile.reading_topics.map(topic => <li key={topic.topic}><strong>{({ en: { nature: 'Nature', stories: 'Stories', science: 'Science' }, vi: { nature: 'Thiên nhiên', stories: 'Câu chuyện', science: 'Khoa học' } })[language][topic.topic]}</strong><span>{topic.reading} {copy.reading.toLowerCase()} · {topic.finished} {copy.finished.toLowerCase()}</span></li>)}</ul> : <p className="muted">{teaching.noTopics}</p>}
      <div className="staff-teaching__actions"><Link className="secondary" to="/explore">{teaching.resources}</Link></div>
    </section>
    <section className="staff-oversight__panel" id="reading-record" aria-busy={reading.loading}>
      <div className="staff-oversight__panel-heading"><div><h2>{copy.readingRecord}</h2><p>{copy.selfReported}</p></div></div>
      <p className="staff-oversight__note">{teaching.timing}</p>
      <div className="staff-oversight__filters"><label>{copy.status}<select value={readingStatus} onChange={event => { const next = new URLSearchParams(params); next.set('reading', event.target.value); next.delete('readingPage'); setParams(next); }}><option value="all">{copy.allReading}</option><option value="currently_reading">{copy.reading}</option><option value="finished">{copy.finished}</option></select></label></div>
      {!reading.data ? <LoadingState error={reading.error} retry={reading.reload} copy={copy} /> : <>
        {reading.data.items.length === 0 ? <p className="staff-oversight__empty">{copy.noReading}</p> : <div className="staff-oversight__table-wrap" style={{ marginTop: 18 }} tabIndex={0} role="region" aria-label={copy.readingRecord}><table className="staff-oversight__table"><thead><tr><th scope="col">{copy.book}</th><th scope="col">{teaching.topic}</th><th scope="col">{copy.status}</th><th scope="col">{teaching.started}</th><th scope="col">{teaching.finished}</th><th scope="col">{teaching.elapsed}</th></tr></thead><tbody>{reading.data.items.map(book => <tr key={book.book_id}><td><Link to={`/library/${book.book_id}`}>{language === 'vi' ? book.title_vi || book.title_en : book.title_en || book.title_vi}</Link></td><td>{book.topic ? ({ en: { nature: 'Nature', stories: 'Stories', science: 'Science' }, vi: { nature: 'Thiên nhiên', stories: 'Câu chuyện', science: 'Khoa học' } })[language][book.topic] : teaching.unknown}</td><td>{book.status === 'finished' ? copy.finished : copy.reading}</td><td>{book.reading_started_at ? staffDate(book.reading_started_at, language, false, timeZone) : teaching.unknown}</td><td>{book.reading_finished_at ? staffDate(book.reading_finished_at, language, false, timeZone) : teaching.unknown}</td><td>{recordedReadingDays(book.reading_started_at, book.reading_finished_at) ?? teaching.unknown}</td></tr>)}</tbody></table></div>}
        <Pagination label={copy.readingRecord} data={reading.data} disabled={reading.loading} onPage={page => updatePage('readingPage', page)} copy={copy} />
      </>}
    </section>
    <section className="staff-oversight__panel" aria-busy={loans.loading}>
      <div className="staff-oversight__panel-heading"><h2>{copy.borrowingHistory}</h2></div>
      {!loans.data ? <LoadingState error={loans.error} retry={loans.reload} copy={copy} /> : <>
        {loans.data.items.length === 0 ? <p className="staff-oversight__empty">{copy.noLoans}</p> : <div className="staff-oversight__table-wrap" tabIndex={0} role="region" aria-label={copy.borrowingHistory}><table className="staff-oversight__table"><thead><tr><th scope="col">{copy.book}</th><th scope="col">{copy.checkedOut}</th><th scope="col">{copy.due}</th><th scope="col">{copy.status}</th><th scope="col">{copy.lastContact}</th></tr></thead><tbody>{loans.data.items.map(loan => <tr key={loan.id}>
          <td><Link to={`/staff/circulation?student=${studentId}&search=${encodeURIComponent(loan.inventory_code)}`}>{language === 'vi' ? loan.title_vi || loan.title_en : loan.title_en || loan.title_vi}</Link><small>{loan.inventory_code}</small></td>
          <td>{staffDate(loan.checked_out_at, language, false, timeZone)}</td><td>{staffDate(loan.due_date, language, false, timeZone)}</td><td><span className={`staff-oversight__status${!loan.resolved_at && loan.days_overdue > 0 ? ' staff-oversight__status--overdue' : ''}`}>{loanStatus(loan, copy)}</span></td>
          <td>{loan.latest_contact_at ? <>{staffDate(loan.latest_contact_at, language, true, timeZone)}<small>{loan.latest_contact_by}</small></> : copy.noContact}</td>
        </tr>)}</tbody></table></div>}
        <Pagination label={copy.borrowingHistory} data={loans.data} disabled={loans.loading} onPage={page => updatePage('loanPage', page)} copy={copy} />
      </>}
    </section>
  </div>;
}
