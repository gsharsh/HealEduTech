export const teachingCopy = {
  en: {
    title: 'Support their next discovery', topic: 'Topic', topics: 'Reading across topics', started: 'Started · recorded', finished: 'Finished · recorded', elapsed: 'Days between records', unknown: 'Not recorded',
    timing: 'Dates show when a reading status was recorded, not time spent reading. Earlier records may have no dates. Reopening a finished book starts a new recorded cycle.',
    discussion: 'Ask what surprised them, what they would like to explore next, and whether they would like to share a book talk.',
    projects: 'Review submitted work', resources: 'Explore teaching resources', noTopics: 'Topic summaries appear after the teaching update is enabled.',
    remove: 'Remove title', archive: 'Archive title', restore: 'Restore title', confirm: 'Archive this title?', restoreConfirm: 'Restore this title?', removed: 'The title archive status was updated.',
    changed: 'Someone changed this title or its archive state. Refresh the catalogue and review the new details before confirming.', refresh: 'Refresh catalogue',
    removeBody: 'Archiving hides this title from public catalogue lists while preserving reading and loan history.',
    restoreBody: 'Restoring makes this title visible in the public catalogue again. Existing reading and loan history is preserved.',
    history: 'This title has reading or loan history. Archive or restore it without losing those records.',
    unavailable: 'Archive controls are not enabled on this backend yet. The title has not changed.',
    failed: 'We could not update this title’s archive state. Refresh the catalogue and try again.',
  },
  vi: {
    title: 'Hỗ trợ khám phá tiếp theo', topic: 'Chủ đề', topics: 'Việc đọc theo chủ đề', started: 'Bắt đầu · đã ghi nhận', finished: 'Hoàn thành · đã ghi nhận', elapsed: 'Số ngày giữa hai lần ghi nhận', unknown: 'Chưa ghi nhận',
    timing: 'Ngày thể hiện lúc trạng thái đọc được ghi nhận, không phải thời gian thực sự đọc. Hồ sơ cũ có thể chưa có ngày. Mở lại sách đã hoàn thành bắt đầu một lượt ghi nhận mới.',
    discussion: 'Hỏi điều gì khiến em ngạc nhiên, em muốn khám phá gì tiếp theo và em có muốn chia sẻ một bài nói về sách không.',
    projects: 'Xem bài đã gửi', resources: 'Khám phá tài nguyên giảng dạy', noTopics: 'Tổng hợp chủ đề sẽ có khi bản cập nhật hỗ trợ giảng dạy được bật.',
    remove: 'Xóa tựa sách', archive: 'Lưu trữ tựa sách', restore: 'Khôi phục tựa sách', confirm: 'Lưu trữ tựa sách này?', restoreConfirm: 'Khôi phục tựa sách này?', removed: 'Đã cập nhật trạng thái lưu trữ của tựa sách.',
    changed: 'Có người đã thay đổi tựa sách hoặc trạng thái lưu trữ. Hãy tải lại danh mục và kiểm tra lại trước khi xác nhận.', refresh: 'Tải lại danh mục',
    removeBody: 'Lưu trữ sẽ ẩn tựa sách khỏi danh mục công khai nhưng vẫn giữ lịch sử đọc và mượn trả.',
    restoreBody: 'Khôi phục sẽ hiển thị lại tựa sách trong danh mục công khai và giữ nguyên lịch sử đọc, mượn trả.',
    history: 'Tựa sách này có lịch sử đọc hoặc mượn. Có thể lưu trữ hoặc khôi phục mà không mất các hồ sơ đó.',
    unavailable: 'Chức năng lưu trữ chưa được bật trên hệ thống này. Tựa sách chưa thay đổi.',
    failed: 'Không thể cập nhật trạng thái lưu trữ. Hãy tải lại danh mục và thử lại.',
  },
} as const;

export function recordedReadingDays(start: string | null | undefined, end: string | null | undefined): number | null {
  if (!start || !end) return null;
  const difference = Date.parse(end) - Date.parse(start);
  return Number.isFinite(difference) && difference >= 0 ? Math.floor(difference / 86_400_000) : null;
}
