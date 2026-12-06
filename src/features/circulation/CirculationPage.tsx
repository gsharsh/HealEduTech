import { requestFailureMessage } from '../../lib/requestFeedback';
import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAccount } from '../auth/context';
import { StaffActionDialog } from '../admin/StaffActionDialog';
import { PublicCatalogueLink } from '../admin/WorkspaceNavigation';
import { listStaffLoans, notifyStaffDataChanged, type LoanFilter, type Page, type StaffLoan } from '../admin/staffData';
import { checkoutCopy, getCirculationPolicy, listActiveLoanCopyIds, listBorrowers, listCopies, resolveLoan, type Borrower, type CirculationCopy, type CirculationPolicy } from './data';
import { activeLoanStatus, dateInTimeZone } from './validation';
import { LoanFollowUp } from './LoanFollowUp';
import { staffPageNumber } from './followUpLogic';
import { useStaffAlerts } from '../admin/useStaffAlerts';
import { createRefreshGate } from '../../lib/readCache';
import './translations';
import './circulation.css';

type PendingResolution = { loan: StaffLoan; resolution: 'returned' | 'lost'; condition?: 'usable' | 'damaged' };
type PendingCheckout = { borrowerId: string; copyId: string; dueDate: string };

function borrowerLabel(student: Pick<Borrower, 'display_name' | 'student_code' | 'school' | 'class_name'>) {
  return [student.student_code, student.display_name, student.school, student.class_name].filter(Boolean).join(' · ');
}

const filters: LoanFilter[] = ['all', 'active', 'overdue', 'followup', 'returned', 'lost', 'due_soon', 'age_1_7', 'age_8_14', 'age_15_plus'];
const extraCopy = {
  en: { confirmTitle: 'Review loan resolution', confirm: 'Confirm resolution', cancel: 'Cancel', saving: 'Saving…', resolutionHelp: 'Check the student, copy, and condition. This closes the active loan and updates the copy’s availability.', savedCheckout: 'Checkout recorded.', savedResolution: 'Loan resolved.', stale: 'The desk could not refresh. Refresh before recording another change.', noLoansOnPage: 'There are no loans on this page.', firstPage: 'Go to first page', search: 'Search student ID, name, book title, or copy', searchButton: 'Search', status: 'Loan status', all: 'All loans', active: 'Active loans', overdue: 'All overdue', followup: 'Needs attention', returned: 'Returned', lost: 'Resolved as lost', due_soon: 'Due within seven days', age_1_7: '1–7 days overdue', age_8_14: '8–14 days overdue', age_15_plus: '15+ days overdue', previous: 'Previous', next: 'Next', page: 'Page', of: 'of', records: 'records', clear: 'Clear filters', filtered: 'Filtered by a linked student or book.', book: 'Book and copy', dates: 'Loan dates', checkedOut: 'Borrowed', contact: 'Last contact recorded', noContact: 'No contact recorded', days: 'days overdue', attention: 'Staff alert · seven or more days overdue', failed: 'Could not load circulation. Check your connection and staff access, then try again.', actions: 'Actions', refresh: 'Refresh', noOverdue: 'No overdue books.', deskIntro: 'Lend a book. Welcome it back.', lend: 'Lend a book', lendHint: 'Record a new loan', returnBook: 'Return a book', returnHint: 'Find a loan and check it in', newLoan: 'New loan', allRequired: 'All fields required', loanHelp: 'Choose the student and the copy being handed out.', reviewLoan: 'Review loan', findReturn: 'Which book is coming back?', recordsTitle: 'Loan records', viewHistory: 'View past loans', past: 'Past loans', searchRecords: 'Search loan records', otherTools: 'Other desk tools', adminSettings: 'Staff access', reviewCheckoutTitle: 'Review this loan', reviewCheckoutHelp: 'Check the student, exact copy, and return date before recording.', confirmLoan: 'Confirm loan', reviewReturnTitle: 'Review return', returnResolutionHelp: 'Check the copy code and choose the condition of the book handed back.', confirmReturn: 'Confirm return', usable: 'Usable', damaged: 'Damaged', returnSearchEmpty: 'No outstanding loans match your search.' },
  vi: { confirmTitle: 'Kiểm tra xử lý lượt mượn', confirm: 'Xác nhận xử lý', cancel: 'Hủy', saving: 'Đang lưu…', resolutionHelp: 'Hãy kiểm tra học sinh, mã bản sách và tình trạng. Thao tác này đóng lượt mượn và cập nhật khả năng cho mượn của bản sách.', savedCheckout: 'Đã ghi nhận mượn sách.', savedResolution: 'Đã xử lý lượt mượn.', stale: 'Chưa thể cập nhật bàn mượn trả. Hãy tải lại trước khi ghi nhận thay đổi tiếp theo.', noLoansOnPage: 'Không có lượt mượn trên trang này.', firstPage: 'Về trang đầu', search: 'Tìm mã học sinh, tên, sách hoặc mã bản sách', searchButton: 'Tìm', status: 'Trạng thái mượn', all: 'Tất cả lượt mượn', active: 'Đang mượn', overdue: 'Tất cả sách quá hạn', followup: 'Cần chú ý', returned: 'Đã trả', lost: 'Đã ghi nhận mất', due_soon: 'Đến hạn trong bảy ngày', age_1_7: 'Quá hạn 1–7 ngày', age_8_14: 'Quá hạn 8–14 ngày', age_15_plus: 'Quá hạn từ 15 ngày', previous: 'Trước', next: 'Sau', page: 'Trang', of: '/', records: 'bản ghi', clear: 'Xóa bộ lọc', filtered: 'Đang lọc theo học sinh hoặc sách được liên kết.', book: 'Sách và mã bản sách', dates: 'Ngày mượn trả', checkedOut: 'Ngày mượn', contact: 'Liên hệ gần nhất đã ghi nhận', noContact: 'Chưa ghi nhận liên hệ', days: 'ngày quá hạn', attention: 'Thông báo cho nhân viên · quá hạn từ bảy ngày', failed: 'Chưa thể tải mượn trả. Hãy kiểm tra kết nối và quyền nhân viên rồi thử lại.', actions: 'Thao tác', refresh: 'Tải lại', noOverdue: 'Không có sách quá hạn.', deskIntro: 'Cho mượn sách. Đón sách trở về.', lend: 'Cho mượn sách', lendHint: 'Ghi nhận lượt mượn mới', returnBook: 'Nhận trả sách', returnHint: 'Tìm lượt mượn và ghi nhận trả', newLoan: 'Lượt mượn mới', allRequired: 'Điền tất cả các mục', loanHelp: 'Chọn học sinh và bản sách đang được giao.', reviewLoan: 'Kiểm tra lượt mượn', findReturn: 'Cuốn sách nào được trả lại?', recordsTitle: 'Lịch sử mượn trả', viewHistory: 'Xem lượt đã trả', past: 'Đã trả', searchRecords: 'Tìm lịch sử mượn', otherTools: 'Công cụ bàn thư viện', adminSettings: 'Quản lý nhân viên', reviewCheckoutTitle: 'Kiểm tra lượt mượn', reviewCheckoutHelp: 'Hãy kiểm tra học sinh, đúng bản sách và hạn trả trước khi ghi nhận.', confirmLoan: 'Xác nhận mượn', reviewReturnTitle: 'Kiểm tra trả sách', returnResolutionHelp: 'Hãy kiểm tra mã bản sách và chọn tình trạng sách được trả.', confirmReturn: 'Xác nhận trả', usable: 'Còn dùng được', damaged: 'Bị hỏng', returnSearchEmpty: 'Không có lượt mượn đang hoạt động phù hợp.' },
};

export function CirculationPage({ deskHome = false }: { deskHome?: boolean } = {}) {
  const { t } = useTranslation();
  const { user, loading, accessStatus, canManageBooks } = useAccount();
  if (loading || accessStatus === 'loading') return <p role="status">{t('circulation.loading')}</p>;
  if (!user || !canManageBooks || accessStatus !== 'ready') return <section className="circulation-card"><p>{t('circulation.signIn')}</p><Link className="secondary" to="/sign-in?next=/staff/circulation">{t('auth.account')}</Link></section>;
  return <CirculationDesk key={user.id} deskHome={deskHome} />;
}

function CirculationDesk({ deskHome = false }: { deskHome?: boolean }) {
  const { t, i18n } = useTranslation();
  const { staffRole } = useAccount();
  const alerts = useStaffAlerts('desk-records');
  const text = extraCopy[i18n.language === 'vi' ? 'vi' : 'en'];
  const [params, setParams] = useSearchParams();
  const [deskMode, setDeskMode] = useState<'lend' | 'return'>('lend');
  const [deskRecordFilter, setDeskRecordFilter] = useState<'active' | 'past'>('active');
  const [returnDraft, setReturnDraft] = useState('');
  const [returnSearch, setReturnSearch] = useState('');
  const [recordDraft, setRecordDraft] = useState('');
  const [recordSearch, setRecordSearch] = useState('');
  const recordsOnly = deskHome && params.get('view') === 'records';
  const rawStatus = params.get('status') ?? 'all';
  const status: LoanFilter = filters.includes(rawStatus as LoanFilter) ? rawStatus as LoanFilter : 'all';
  const needsAttention = status === 'followup';
  const search = params.get('search') ?? '';
  const studentId = params.get('student') ?? undefined;
  const bookId = params.get('book') ?? undefined;
  const page = staffPageNumber(params.get('page'));
  const [revision, setRevision] = useState(0);
  const refreshGate = useRef(createRefreshGate(5_000));
  const refreshDesk = useCallback(() => {
    refreshGate.current(true);
    setRevision(value => value + 1);
  }, [setRevision]);
  const [desk, setDesk] = useState<{ borrowers: Borrower[]; copies: CirculationCopy[]; activeCopyIds: Set<string>; policy: CirculationPolicy } | null>(null);
  const [loanState, setLoanState] = useState<{ key: string; revision: number; value: Page<StaffLoan> } | null>(null);
  const [loanError, setLoanError] = useState<{ key: string; revision: number } | null>(null);
  const [error, setError] = useState('');
  const [deskError, setDeskError] = useState(false);
  const [deskRevision, setDeskRevision] = useState(-1);
  const [notice, setNotice] = useState<'savedCheckout' | 'savedResolution' | null>(null);
  const [pendingResolution, setPendingResolution] = useState<PendingResolution | null>(null);
  const [pendingCheckout, setPendingCheckout] = useState<PendingCheckout | null>(null);
  const mutationLock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [borrowerId, setBorrowerId] = useState('');
  const [borrowerSearch, setBorrowerSearch] = useState('');
  const [copyId, setCopyId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const checkoutRequestId = useRef(crypto.randomUUID());
  const resolutionRequestIds = useRef<Record<string, string>>({});
  const deskSearch = deskHome && !recordsOnly ? (deskMode === 'return' ? returnSearch : recordSearch) : search;
  const deskStatus: LoanFilter = deskHome && !recordsOnly ? (deskMode === 'return' ? 'active' : deskRecordFilter === 'past' ? 'returned' : 'active') : status;
  const loanKey = JSON.stringify([deskSearch, deskStatus, studentId, bookId, page]);
  const loans = loanState?.key === loanKey ? loanState.value : null;
  const loanHasError = loanError?.key === loanKey && loanError.revision === revision;
  const loansUpdating = !loanHasError && (!loans || loanState?.revision !== revision);
  const deskStale = deskRevision !== revision;

  useEffect(() => {
    refreshGate.current(true); // The initial desk requests already revalidate this snapshot.
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && refreshGate.current()) setRevision(value => value + 1);
    };
    window.addEventListener('focus', onVisibility);
    window.addEventListener('staff-data-changed', refreshDesk);
    document.addEventListener('visibilitychange', onVisibility);
    return () => { window.removeEventListener('focus', onVisibility); window.removeEventListener('staff-data-changed', refreshDesk); document.removeEventListener('visibilitychange', onVisibility); };
  }, [refreshDesk]);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([listBorrowers(controller.signal), listCopies(controller.signal), listActiveLoanCopyIds(controller.signal), getCirculationPolicy(controller.signal)])
      .then(([borrowers, copies, activeCopyIds, policy]) => {
        if (controller.signal.aborted) return;
        setDesk({ borrowers, copies, activeCopyIds, policy }); setDeskError(false); setDeskRevision(revision);
      }).catch(() => { if (!controller.signal.aborted) setDeskError(true); });
    return () => controller.abort();
  }, [revision]);
  useEffect(() => {
    const controller = new AbortController();
    void listStaffLoans({ search: deskSearch, status: needsAttention && !recordsOnly ? 'overdue' : deskStatus, studentId: needsAttention && !recordsOnly ? undefined : studentId, bookId: needsAttention && !recordsOnly ? undefined : bookId, page, signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) { setLoanState({ key: loanKey, revision, value }); setLoanError(null); } })
      .catch(() => { if (!controller.signal.aborted) setLoanError({ key: loanKey, revision }); });
    return () => controller.abort();
  }, [deskSearch, deskStatus, search, status, studentId, bookId, page, revision, loanKey, needsAttention, recordsOnly]);

  function updateParam(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value); else next.delete(name);
    if (name !== 'page') next.delete('page');
    setParams(next);
  }
  async function recordCheckout() {
    const snapshot = pendingCheckout ?? { borrowerId, copyId, dueDate };
    const snapshotDueDateIsPast = snapshot.dueDate !== '' && snapshot.dueDate < centreToday;
    const snapshotCanRecord = policy.enabled
      && eligibleBorrowers.some(item => item.user_id === snapshot.borrowerId)
      && lendableCopies.some(item => item.id === snapshot.copyId)
      && snapshot.dueDate !== ''
      && !snapshotDueDateIsPast;
    if (mutationLock.current || deskStale || !snapshotCanRecord) return;
    mutationLock.current = true; setBusy(true); setError(''); setNotice(null);
    try { await checkoutCopy(checkoutRequestId.current, snapshot.borrowerId, snapshot.copyId, snapshot.dueDate); setPendingCheckout(null); setDueDate(''); setCopyId(''); checkoutRequestId.current = crypto.randomUUID(); setNotice('savedCheckout'); notifyStaffDataChanged(); }
    catch (failure) { setError(requestFailureMessage(failure, i18n.language, t('circulation.failed'))); } finally { mutationLock.current = false; setBusy(false); }
  }
  function submitCheckout(event: FormEvent) {
    event.preventDefault(); if (mutationLock.current || deskStale || !canRecordCheckout) return;
    if (deskHome) { setPendingCheckout({ borrowerId, copyId, dueDate }); return; }
    void recordCheckout();
  }
  async function finish(loan: StaffLoan, resolution: 'returned' | 'lost', condition?: 'usable' | 'damaged') {
    if (mutationLock.current || loansUpdating || loanHasError) return; mutationLock.current = true; setBusy(true); setError(''); setNotice(null);
    const actionKey = `${loan.id}:${resolution}:${condition ?? ''}`;
    const stableRequestId = resolutionRequestIds.current[actionKey] ?? crypto.randomUUID();
    resolutionRequestIds.current[actionKey] = stableRequestId;
    try { await resolveLoan(stableRequestId, loan.id, resolution, condition); delete resolutionRequestIds.current[actionKey]; setPendingResolution(null); setNotice('savedResolution'); notifyStaffDataChanged(); }
    catch (failure) { setError(requestFailureMessage(failure, i18n.language, t('circulation.failed'))); } finally { mutationLock.current = false; setBusy(false); }
  }

  if (!desk) return deskError ? <section className="circulation-card"><p role="alert">{text.failed}</p><button className="secondary" type="button" onClick={refreshDesk}>{t('circulation.retry')}</button></section> : <p role="status">{t('circulation.loading')}</p>;
  const { policy } = desk;
  const timezone = policy.timezone;
  const centreToday = dateInTimeZone(new Date(), timezone);
  const locale = i18n.language === 'vi' ? 'vi-VN' : 'en-SG';
  const formatDate = (value: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
  const formatTime = (value: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(new Date(value));
  const lendableCopies = desk.copies.filter(item => item.books && !item.books.archived_at && item.condition === 'usable' && !desk.activeCopyIds.has(item.id));
  const eligibleBorrowers = desk.borrowers.filter(item => item.eligible && /^[1-9]\d{3}$/.test(item.student_code));
  const matchingBorrowers = eligibleBorrowers.filter(item => borrowerLabel(item).toLocaleLowerCase().includes(borrowerSearch.trim().toLocaleLowerCase()));
  const borrowerPicker = <>
    <label>{i18n.language === 'vi' ? 'Tìm bằng mã thư viện hoặc tên' : 'Find student by library ID or name'}<input type="search" value={borrowerSearch} maxLength={120} autoComplete="off" onChange={event => {
      const value = event.target.value;
      setBorrowerSearch(value);
      setBorrowerId(eligibleBorrowers.find(item => item.student_code === value.trim())?.user_id ?? '');
      checkoutRequestId.current = crypto.randomUUID();
    }} /></label>
    <label>{t('circulation.borrower')}<select value={borrowerId} onChange={event => { setBorrowerId(event.target.value); checkoutRequestId.current = crypto.randomUUID(); }} required disabled={matchingBorrowers.length === 0}><option value="">{t('circulation.chooseBorrower')}</option>{matchingBorrowers.map(item => <option key={item.user_id} value={item.user_id}>{borrowerLabel(item)}</option>)}</select></label>
    {borrowerSearch && matchingBorrowers.length === 0 && <p role="status">{i18n.language === 'vi' ? 'Không tìm thấy học sinh phù hợp. Kiểm tra mã hoặc đăng ký học sinh trong mục Học sinh.' : 'No eligible student matches. Check the ID or register the student under Students.'}</p>}
  </>;
  const dueDateIsPast = dueDate !== '' && dueDate < centreToday;
  const canRecordCheckout = policy.enabled && eligibleBorrowers.some(item => item.user_id === borrowerId) && lendableCopies.some(item => item.id === copyId) && dueDate !== '' && !dueDateIsPast;
  const checkoutUnavailableKey = !policy.enabled ? 'circulation.checkoutDisabled' : eligibleBorrowers.length === 0 ? 'circulation.noBorrowersAction' : lendableCopies.length === 0 ? 'circulation.noCopiesAction' : null;
  function loanStatusKey(loan: StaffLoan) {
    if (!loan.resolved_at) return `circulation.${activeLoanStatus(loan.due_date, centreToday)}`;
    if (loan.resolution === 'lost') return 'circulation.resolvedLost';
    return loan.return_condition === 'damaged' ? 'circulation.resolvedDamaged' : 'circulation.resolvedUsable';
  }

  function switchDeskMode(next: 'lend' | 'return', focus = false) {
    setDeskMode(next);
    if (page !== 1) updateParam('page', '1');
    if (focus) window.requestAnimationFrame(() => document.getElementById(`desk-${next}-tab`)?.focus());
  }

  function changeRecordFilter(next: 'active' | 'past') {
    setDeskRecordFilter(next);
    if (page !== 1) updateParam('page', '1');
  }

  if (deskHome && !recordsOnly) {
    const reviewBorrowerId = pendingCheckout?.borrowerId ?? borrowerId;
    const reviewCopyId = pendingCheckout?.copyId ?? copyId;
    const reviewDueDate = pendingCheckout?.dueDate ?? dueDate;
    const selectedBorrower = desk.borrowers.find(item => item.user_id === reviewBorrowerId);
    const selectedCopy = desk.copies.find(item => item.id === reviewCopyId);
    const pendingCheckoutCanCommit = !deskStale && policy.enabled && eligibleBorrowers.some(item => item.user_id === reviewBorrowerId) && lendableCopies.some(item => item.id === reviewCopyId) && reviewDueDate !== '' && reviewDueDate >= centreToday;
    const pendingReturnCanCommit = !loansUpdating && !loanHasError && !!loans?.items.some(loan => loan.id === pendingResolution?.loan.id && !loan.resolved_at);
    const records = loans?.items ?? [];
    const returnAction = i18n.language === 'vi' ? 'Nhận trả' : 'Return book';
    const refreshLoans = loanHasError ? <div className="circulation-notice circulation-notice--error"><p role="alert">{text.failed}</p><button type="button" className="secondary" onClick={refreshDesk}>{text.refresh}</button></div> : null;
    const pagination = loans && <nav className="circulation-pagination" aria-label={text.recordsTitle}>
      <button className="secondary" type="button" disabled={page <= 1 || loansUpdating} onClick={() => updateParam('page', String(page - 1))}>{text.previous}</button>
      <span>{text.page} {page} {text.of} {Math.max(1, Math.ceil(loans.total / loans.page_size))}</span>
      <button className="secondary" type="button" disabled={page * loans.page_size >= loans.total || loansUpdating} onClick={() => updateParam('page', String(page + 1))}>{text.next}</button>
    </nav>;
    return <>
      {pendingCheckout && <StaffActionDialog title={text.reviewCheckoutTitle} confirmLabel={busy ? text.saving : text.confirmLoan} cancelLabel={text.cancel} busy={busy} confirmDisabled={!pendingCheckoutCanCommit} onConfirm={() => void recordCheckout()} onCancel={() => setPendingCheckout(null)}>
        <p>{text.reviewCheckoutHelp}</p>
        <dl className="desk-review-summary"><div><dt>{t('circulation.borrower')}</dt><dd>{selectedBorrower ? borrowerLabel(selectedBorrower) : ''}</dd></div><div><dt>{text.book}</dt><dd>{selectedCopy?.inventory_code} · {(i18n.language === 'vi' ? selectedCopy?.books?.title_vi : selectedCopy?.books?.title_en) || selectedCopy?.books?.title_en || selectedCopy?.book_id}</dd></div><div><dt>{t('circulation.dueDate')}</dt><dd>{formatDate(reviewDueDate)}</dd></div></dl>
        {!pendingCheckoutCanCommit && <p role="status">{i18n.language === 'vi' ? 'Thông tin chưa sẵn sàng hoặc đã thay đổi. Hãy hủy và kiểm tra lại học sinh, bản sách và hạn trả.' : 'Details are refreshing or have changed. Cancel and check the student, copy and due date again.'}</p>}
        {error && <p role="alert" className="form-error">{error}</p>}
      </StaffActionDialog>}
      {pendingResolution && <StaffActionDialog title={text.reviewReturnTitle} confirmLabel={busy ? text.saving : text.confirmReturn} cancelLabel={text.cancel} busy={busy} confirmDisabled={!pendingReturnCanCommit} onConfirm={() => { if (pendingReturnCanCommit) void finish(pendingResolution.loan, pendingResolution.resolution, pendingResolution.condition); }} onCancel={() => { setPendingResolution(null); setError(''); }}>
        <p>{text.returnResolutionHelp}</p>
        <p><strong>{[pendingResolution.loan.student_code, pendingResolution.loan.borrower_name, pendingResolution.loan.school, pendingResolution.loan.class_name].filter(Boolean).join(' · ')}</strong><br />{pendingResolution.loan.inventory_code} · {(i18n.language === 'vi' ? pendingResolution.loan.title_vi : pendingResolution.loan.title_en) || pendingResolution.loan.title_en}</p>
        <fieldset className="desk-condition" disabled={busy}><legend>{t('circulation.condition')}</legend><label><input type="radio" name="desk-return-condition" checked={pendingResolution.condition === 'usable'} onChange={() => setPendingResolution(value => value ? { ...value, condition: 'usable' } : value)} />{text.usable}</label><label><input type="radio" name="desk-return-condition" checked={pendingResolution.condition === 'damaged'} onChange={() => setPendingResolution(value => value ? { ...value, condition: 'damaged' } : value)} />{text.damaged}</label></fieldset>
        {!pendingReturnCanCommit && <p role="status">{i18n.language === 'vi' ? 'Lượt mượn đang được tải lại hoặc đã thay đổi. Hãy hủy và tìm lại lượt mượn.' : 'The loan is refreshing or has changed. Cancel and find the loan again.'}</p>}
        {error && <p role="alert" className="form-error">{error}</p>}
      </StaffActionDialog>}
      <div className="desk-home">
        <header className="desk-home__heading workspace-heading-surface"><div><h1>{t('access.openDesk')}</h1><p>{text.deskIntro}</p></div>{staffRole && <span className="desk-home__role">{t(`staffAccess.roles.${staffRole}`)}</span>}</header>
        {error && !pendingCheckout && !pendingResolution && <p role="alert" className="form-error">{error}</p>}
        {notice && <p className="circulation-notice" role="status">{text[notice]}</p>}
        {deskError && <div className="circulation-notice circulation-notice--error"><p role="alert">{text.stale}</p><button className="secondary" type="button" onClick={refreshDesk}>{text.refresh}</button></div>}
        <div className="desk-task-switch" role="tablist" aria-label={t('access.openDesk')}>
          <button id="desk-lend-tab" type="button" role="tab" aria-controls="desk-lend-panel" aria-selected={deskMode === 'lend'} tabIndex={deskMode === 'lend' ? 0 : -1} onClick={() => switchDeskMode('lend')} onKeyDown={event => { if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) { event.preventDefault(); switchDeskMode(event.key === 'Home' ? 'lend' : event.key === 'End' ? 'return' : deskMode === 'lend' ? 'return' : 'lend', true); } }}><strong>{text.lend}</strong><small>{text.lendHint}</small></button>
          <button id="desk-return-tab" type="button" role="tab" aria-controls="desk-return-panel" aria-selected={deskMode === 'return'} tabIndex={deskMode === 'return' ? 0 : -1} onClick={() => switchDeskMode('return')} onKeyDown={event => { if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) { event.preventDefault(); switchDeskMode(event.key === 'Home' ? 'lend' : event.key === 'End' ? 'return' : deskMode === 'lend' ? 'return' : 'lend', true); } }}><strong>{text.returnBook}</strong><small>{text.returnHint}</small></button>
        </div>
        {deskMode === 'lend' ? <section id="desk-lend-panel" className="circulation-card circulation-checkout desk-task-panel" role="tabpanel" aria-labelledby="desk-lend-tab">
          <div className="desk-panel-heading"><h2>{text.newLoan}</h2><span>{text.allRequired}</span></div>
          <form className="circulation-form" onSubmit={event => submitCheckout(event)}><fieldset disabled={busy || deskStale}>
            {checkoutUnavailableKey && <p className="circulation-muted">{t(checkoutUnavailableKey)}</p>}
            {borrowerPicker}
            <label>{t('circulation.copy')}<select value={copyId} onChange={event => { setCopyId(event.target.value); checkoutRequestId.current = crypto.randomUUID(); }} required disabled={lendableCopies.length === 0}><option value="">{t('circulation.chooseCopy')}</option>{lendableCopies.map(item => <option key={item.id} value={item.id}>{item.inventory_code} · {(i18n.language === 'vi' ? item.books?.title_vi : item.books?.title_en) || item.books?.title_en || item.book_id}</option>)}</select></label>
            <label>{t('circulation.dueDate')}<input type="date" min={centreToday} value={dueDate} onChange={event => { setDueDate(event.target.value); checkoutRequestId.current = crypto.randomUUID(); }} required aria-invalid={dueDateIsPast} aria-describedby={dueDateIsPast ? 'desk-due-error' : undefined} /></label>
            {dueDateIsPast && <p className="form-error" id="desk-due-error" role="alert">{t('circulation.pastDueDate', { date: formatDate(centreToday) })}</p>}
            <div className="desk-form-bottom"><p>{text.loanHelp}</p><button className="primary" disabled={busy || !canRecordCheckout}>{text.reviewLoan}</button></div>
          </fieldset></form>
        </section> : <section id="desk-return-panel" className="circulation-card desk-task-panel" role="tabpanel" aria-labelledby="desk-return-tab">
          <div className="desk-panel-heading"><h2>{text.findReturn}</h2><span>{loans ? `${loans.total} ${text.active}` : ''}</span></div>
          <form className="desk-return-search" onSubmit={event => { event.preventDefault(); setReturnSearch(returnDraft.trim()); if (page !== 1) updateParam('page', '1'); }}><label htmlFor="desk-return-search">{text.search}</label><div className="circulation-search"><input id="desk-return-search" type="search" value={returnDraft} onChange={event => setReturnDraft(event.target.value)} maxLength={200} /><button className="primary circulation-search__button" type="submit">{text.searchButton}</button></div></form>
          {refreshLoans}
          {!loans ? !loanHasError && <p role="status">{t('circulation.loading')}</p> : loans.items.length === 0 ? <p className="circulation-empty">{text.returnSearchEmpty}</p> : <div className="desk-return-results">{loans.items.map(loan => <article className="desk-return-row" key={loan.id}><div><strong>{[loan.student_code, loan.borrower_name].filter(Boolean).join(' · ')}</strong><h3>{(i18n.language === 'vi' ? loan.title_vi : loan.title_en) || loan.title_en}</h3><p>{loan.inventory_code} · {t('circulation.dueOn', { date: formatDate(loan.due_date) })}</p></div><button type="button" className="primary" disabled={busy || loansUpdating || !!loanHasError} onClick={() => { setError(''); setPendingResolution({ loan, resolution: 'returned', condition: 'usable' }); }}>{returnAction}</button></article>)}</div>}
          {pagination}
        </section>}
        {deskMode === 'lend' && <section className="desk-records" aria-labelledby="desk-records-title">
          <div className="desk-records__heading"><h2 id="desk-records-title">{text.recordsTitle}</h2><Link to="/staff?view=records">{i18n.language === 'vi' ? 'Tất cả lịch sử mượn trả' : 'All loan records'}</Link></div>
          <div className="desk-record-controls">
            <div className="desk-record-tabs" role="group" aria-label={text.recordsTitle}>
              <button type="button" aria-pressed={deskRecordFilter === 'active'} onClick={() => changeRecordFilter('active')}>{text.active}</button>
              <button type="button" aria-pressed={deskRecordFilter === 'past'} onClick={() => changeRecordFilter('past')}>{i18n.language === 'vi' ? 'Sách đã trả' : 'Returned loans'}</button>
            </div>
            <form className="desk-record-search" onSubmit={event => { event.preventDefault(); setRecordSearch(recordDraft.trim()); if (page !== 1) updateParam('page', '1'); }}>
              <label className="evg-sr-only" htmlFor="desk-record-search">{text.searchRecords}</label>
              <input id="desk-record-search" type="search" value={recordDraft} onChange={event => setRecordDraft(event.target.value)} placeholder={text.searchRecords} maxLength={200} />
              <button className="secondary" type="submit">{text.searchButton}</button>
            </form>
          </div>
          {refreshLoans}
          {!loans ? !loanHasError && <p role="status">{t('circulation.loading')}</p> : records.length > 0 ? <div className="desk-record-list">{records.map(loan => <article className="desk-record-row" key={loan.id}>
            <div><strong>{[loan.student_code, loan.borrower_name].filter(Boolean).join(' · ')}</strong><span>{(i18n.language === 'vi' ? loan.title_vi : loan.title_en) || loan.title_en}</span><small>{loan.inventory_code}</small></div>
            <div><span className={loan.resolved_at ? 'loan-status' : loan.days_overdue > 0 ? 'loan-status loan-status--overdue' : 'loan-status'}>{t(loanStatusKey(loan))}</span><small>{t('circulation.dueOn', { date: formatDate(loan.due_date) })}</small></div>
            {!loan.resolved_at && <button type="button" className="secondary" disabled={busy || loansUpdating || !!loanHasError} onClick={() => { setError(''); setPendingResolution({ loan, resolution: 'returned', condition: 'usable' }); }}>{returnAction}</button>}
            {((!loan.resolved_at && loan.days_overdue > 0) || loan.latest_contact_at) && <div className="desk-record-followup"><LoanFollowUp loan={loan} timezone={timezone} /></div>}
          </article>)}</div> : <p className="circulation-empty">{page > 1 ? text.noLoansOnPage : t('circulation.noLoans')}</p>}
          {pagination}
        </section>}
        <section className="desk-records" aria-labelledby="desk-tools-title"><div className="desk-records__heading"><h2 id="desk-tools-title">{text.otherTools}</h2></div><div className="desk-record-controls"><Link className="secondary" to="/staff?view=reports">{i18n.language === 'vi' ? 'Báo cáo' : 'Reports'}</Link></div></section>
      </div>
    </>;
  }

  if (needsAttention) return <section className="staff-oversight">
    <header className="staff-oversight__heading workspace-heading-surface"><div><h1>{text.followup}</h1></div></header>
    {loanHasError && <p role="alert" className="form-error">{text.failed}</p>}
    {!loans ? !loanHasError && <p role="status">{t('circulation.loading')}</p> : loans.items.length === 0 ? <p className="staff-oversight__empty">{text.noOverdue}</p> : <>
      <div className="staff-oversight__table-wrap" tabIndex={0} role="region" aria-label={text.followup}><table className="staff-oversight__table"><thead><tr><th scope="col">{t('circulation.borrower')}</th><th scope="col">{text.book}</th></tr></thead><tbody>{loans.items.map(loan => <tr key={loan.id}><td><Link to={`/staff/students/${loan.borrower_user_id}`}>{[loan.student_code, loan.borrower_name].filter(Boolean).join(' · ')}</Link></td><td><Link to={`/library/${loan.book_id}`}>{(i18n.language === 'vi' ? loan.title_vi : loan.title_en) || loan.title_en}</Link></td></tr>)}</tbody></table></div>
      <nav className="circulation-pagination" aria-label={text.followup}><button type="button" className="secondary" disabled={page <= 1} onClick={() => updateParam('page', String(page - 1))}>{text.previous}</button><span>{text.page} {page} {text.of} {Math.max(1, Math.ceil(loans.total / loans.page_size))}</span><button type="button" className="secondary" disabled={page * loans.page_size >= loans.total} onClick={() => updateParam('page', String(page + 1))}>{text.next}</button></nav>
    </>}
  </section>;

  return <>
    {pendingResolution && <StaffActionDialog title={text.confirmTitle} confirmLabel={busy ? text.saving : text.confirm} cancelLabel={text.cancel} busy={busy} onConfirm={() => void finish(pendingResolution.loan, pendingResolution.resolution, pendingResolution.condition)} onCancel={() => { setPendingResolution(null); setError(''); }}>
      <p>{text.resolutionHelp}</p>
      <p><strong>{[pendingResolution.loan.student_code, pendingResolution.loan.borrower_name, pendingResolution.loan.school, pendingResolution.loan.class_name].filter(Boolean).join(' · ')}</strong><br />{pendingResolution.loan.inventory_code} · {(i18n.language === 'vi' ? pendingResolution.loan.title_vi : pendingResolution.loan.title_en) || pendingResolution.loan.title_en}</p>
      <p><strong>{t(pendingResolution.resolution === 'lost' ? 'circulation.resolvedLost' : pendingResolution.condition === 'damaged' ? 'circulation.resolvedDamaged' : 'circulation.resolvedUsable')}</strong></p>
      {error && <p role="alert" className="form-error">{error}</p>}
    </StaffActionDialog>}
    {!deskHome && <PublicCatalogueLink />}
    <div className="page-heading workspace-heading-surface"><div><h1>{deskHome ? t('access.openDesk') : t('circulation.title')}</h1><p>{deskHome ? text.deskIntro : t('circulation.body')}</p></div></div>
    {error && !pendingResolution && <p role="alert" className="form-error">{error}</p>}
    {notice && <p className="circulation-notice" role="status">{text[notice]}</p>}
    {deskError && <div className="circulation-notice circulation-notice--error"><p role="alert">{text.stale}</p><button className="secondary" type="button" onClick={refreshDesk}>{text.refresh}</button></div>}
    <div className="circulation-grid">
      {!needsAttention && !recordsOnly && <section className="circulation-card circulation-checkout"><h2>{t('circulation.checkout')}</h2><form className="circulation-form" onSubmit={event => void submitCheckout(event)}><fieldset disabled={busy || deskStale}>
        {checkoutUnavailableKey && <p className="circulation-muted">{t(checkoutUnavailableKey)}</p>}
        {borrowerPicker}
        <label>{t('circulation.copy')}<select value={copyId} onChange={event => { setCopyId(event.target.value); checkoutRequestId.current = crypto.randomUUID(); }} required disabled={lendableCopies.length === 0}><option value="">{t('circulation.chooseCopy')}</option>{lendableCopies.map(item => <option key={item.id} value={item.id}>{item.inventory_code} · {(i18n.language === 'vi' ? item.books?.title_vi : item.books?.title_en) || item.books?.title_en || item.book_id}</option>)}</select></label>
        <label>{t('circulation.dueDate')}<input type="date" min={centreToday} value={dueDate} onChange={event => { setDueDate(event.target.value); checkoutRequestId.current = crypto.randomUUID(); }} required aria-invalid={dueDateIsPast} aria-describedby={dueDateIsPast ? 'circulation-due-error' : undefined} /></label>
        {dueDateIsPast && <p className="form-error" id="circulation-due-error" role="alert">{t('circulation.pastDueDate', { date: formatDate(centreToday) })}</p>}
        <button className="primary" disabled={busy || !canRecordCheckout}>{t('circulation.checkout')}</button>
      </fieldset></form></section>}
      <section className="circulation-card circulation-wide" aria-busy={loansUpdating}><div className="circulation-section-heading"><h2>{needsAttention ? text.followup : t('circulation.loans')}</h2><div>{deskHome && <Link className="secondary" to={`/staff?${(() => { const next = new URLSearchParams(params); next.set('view', 'records'); next.set('status', 'followup'); return next.toString(); })()}`}>{text.followup}{alerts.count !== null && alerts.count > 0 && <span className="staff-alert-badge" aria-label={`${alerts.count} ${i18n.language === 'vi' ? 'lượt cần chú ý' : 'loans needing attention'}`}>{alerts.count}</span>}</Link>}{!needsAttention && <button className="secondary" type="button" onClick={refreshDesk}>{text.refresh}</button>}</div></div>
        {(!needsAttention || recordsOnly) && <div className="circulation-filters"><form onSubmit={event => { event.preventDefault(); updateParam('search', String(new FormData(event.currentTarget).get('search') ?? '').trim()); }}><label htmlFor="loan-search">{text.search}</label><div className="circulation-search"><input key={search} id="loan-search" name="search" type="search" defaultValue={search} maxLength={200} /><button className="primary circulation-search__button" type="submit">{text.searchButton}</button></div></form><label htmlFor="loan-status">{text.status}<select id="loan-status" value={status} onChange={event => updateParam('status', event.target.value)}>{filters.filter(value => recordsOnly || value !== 'followup').map(value => <option key={value} value={value}>{text[value]}</option>)}</select></label></div>}
        {(studentId || bookId || search || status !== 'all') && <p className="circulation-filter-note">{(studentId || bookId) && text.filtered} <button type="button" className="secondary" onClick={() => setParams({})}>{text.clear}</button></p>}
        {loanHasError && <p role="alert" className="form-error">{text.failed}</p>}
        {!loans ? !loanHasError && <p role="status">{t('circulation.loading')}</p> : loans.items.length === 0 ? <div className="circulation-empty"><p className="circulation-muted">{page > 1 ? text.noLoansOnPage : t('circulation.noLoans')}</p>{page > 1 && <button className="secondary" type="button" onClick={() => updateParam('page', '1')}>{text.firstPage}</button>}</div> : <>
          <p className="circulation-muted">{loans.total} {text.records}</p>
          <div className="table-wrap" tabIndex={0} role="region" aria-label={t('circulation.loans')}><table className="circulation-table"><thead><tr><th scope="col">{t('circulation.borrower')}</th><th scope="col">{text.book}</th><th scope="col">{text.dates}</th><th scope="col">{t('status')}</th><th scope="col">{text.contact}</th><th scope="col">{text.actions}</th></tr></thead><tbody>{loans.items.map(loan => {
            const statusKey = loanStatusKey(loan);
            return <Fragment key={loan.id}><tr><td><Link to={`/staff/students/${loan.borrower_user_id}`}>{[loan.student_code, loan.borrower_name].filter(Boolean).join(' · ')}</Link><small className="circulation-meta">{loan.borrower_email}</small></td><td><Link to={`/library/${loan.book_id}`}>{(i18n.language === 'vi' ? loan.title_vi : loan.title_en) || loan.title_en}</Link><small className="circulation-meta">{loan.inventory_code}</small></td><td><span className="circulation-meta">{text.checkedOut}: {formatTime(loan.checked_out_at)}</span><span className="circulation-meta">{t('circulation.dueOn', { date: formatDate(loan.due_date) })}</span></td><td><span className={statusKey === 'circulation.overdue' ? 'loan-status loan-status--overdue' : 'loan-status'}>{t(statusKey)}</span>{!loan.resolved_at && loan.days_overdue > 0 && <small className="circulation-meta">{loan.days_overdue} {text.days}</small>}{!loan.resolved_at && loan.days_overdue >= 7 && <small className="circulation-meta circulation-attention">{text.attention}</small>}</td><td>{loan.latest_contact_at ? <><span>{formatTime(loan.latest_contact_at)}</span><small className="circulation-meta">{loan.latest_contact_by}</small></> : text.noContact}</td><td>{!loan.resolved_at && <div className="circulation-actions"><button type="button" className="secondary" disabled={busy || loansUpdating || !!loanHasError} onClick={() => { setError(''); setPendingResolution({ loan, resolution: 'returned', condition: 'usable' }); }}>{t('circulation.return')}</button><button type="button" className="secondary" disabled={busy || loansUpdating || !!loanHasError} onClick={() => { setError(''); setPendingResolution({ loan, resolution: 'returned', condition: 'damaged' }); }}>{t('circulation.damaged')}</button><button type="button" className="secondary" disabled={busy || loansUpdating || !!loanHasError} onClick={() => { setError(''); setPendingResolution({ loan, resolution: 'lost' }); }}>{t('circulation.lost')}</button></div>}</td></tr>{((!loan.resolved_at && loan.days_overdue > 0) || loan.latest_contact_at) && <tr className="circulation-followup-row"><td colSpan={6}><LoanFollowUp loan={loan} timezone={timezone} /></td></tr>}</Fragment>;
          })}</tbody></table></div>
          <nav className="circulation-pagination" aria-label={t('circulation.loans')}><button type="button" className="secondary" disabled={page <= 1} onClick={() => updateParam('page', String(page - 1))}>{text.previous}</button><span>{text.page} {page} {text.of} {Math.max(1, Math.ceil(loans.total / loans.page_size))}</span><button type="button" className="secondary" disabled={page * loans.page_size >= loans.total} onClick={() => updateParam('page', String(page + 1))}>{text.next}</button></nav>
        </>}
      </section>
    </div>
  </>;
}
