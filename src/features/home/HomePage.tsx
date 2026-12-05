import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { homeCopy, type HomeLanguage } from './homeCopy';
import './home.css';
import { publicPath } from '../../content/publicPages';

const topics = ['nature', 'stories', 'science'] as const;

export function HomePage() {
  const { i18n } = useTranslation();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const language: HomeLanguage = i18n.language === 'vi' ? 'vi' : 'en';
  const copy = homeCopy[language];

  return (
    <div className="home-page">
      <section className="home-hero">
        <div className="home-hero__copy">
          <span className="home-eyebrow">{copy.kicker}</span>
          <h1>{copy.heroTitle}</h1>
          <p>{copy.heroBody}</p>
          <form className="home-search" role="search" onSubmit={event => {
            event.preventDefault();
            const query = search.trim();
            navigate(query ? `/library?${new URLSearchParams({ q: query })}` : '/library');
          }}>
            <label className="evg-sr-only" htmlFor="home-book-search">{copy.searchLabel}</label>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
            <input id="home-book-search" type="search" value={search} onChange={event => setSearch(event.target.value)} maxLength={100} placeholder={copy.searchPlaceholder} />
            <button type="submit" className="home-button home-button--primary">{copy.searchAction}</button>
          </form>
          <div className="home-actions">
            <Link to="/library">{copy.browse} <span aria-hidden="true">→</span></Link>
            <Link to="/explore?view=activity">{copy.tryActivity} <span aria-hidden="true">→</span></Link>
            <Link to={publicPath('/start', language)}>{copy.guide}</Link>
          </div>
        </div>
        <div className="home-hero__art">
          <img src="/images/home/library-bro-storyset.svg" width="750" height="500" alt="" fetchPriority="high" decoding="async" />
          <a className="home-art-credit" href="https://storyset.com/people" lang="en">People illustrations by Storyset</a>
        </div>
      </section>

    </div>
  );
}

export function QuickGuidePage() {
  const { i18n } = useTranslation();
  const language: HomeLanguage = i18n.language === 'vi' ? 'vi' : 'en';
  const copy = homeCopy[language];
  return <section className="home-guide">
    <span className="home-eyebrow">{language === 'vi' ? 'Hướng dẫn nhanh' : 'Quick guide'}</span>
    <h1>{language === 'vi' ? 'Bắt đầu bằng một câu hỏi nhỏ' : 'Start with a small question'}</h1>
    <p>{language === 'vi' ? 'Chọn một chủ đề rồi xem sách theo cách của em. Không cần tài khoản để xem sách.' : 'Pick a topic, then browse at your own pace. You do not need an account to browse.'}</p>
    <div className="home-guide-topics">{topics.map(topic => <Link key={topic} to={`/library?topic=${topic}`}><span className={`home-topic-dot home-topic-dot--${topic}`} aria-hidden="true" />{copy.topics[topic]}</Link>)}</div>
    <Link className="home-guide-skip" to="/library">{language === 'vi' ? 'Bỏ qua hướng dẫn' : 'Skip guide'} →</Link>
    <p className="home-guide-note">{language === 'vi' ? 'Muốn lưu sách và ghi chú riêng? ' : 'Want to save books and private notes? '}<Link to="/sign-in?mode=student&next=/learning">{language === 'vi' ? 'Mở việc đọc của em' : 'Open My reading'}</Link>{language === 'vi' ? ' bằng mã thư viện và PIN do nhân viên cấp. Đăng xuất khi dùng xong thiết bị chung.' : ' with the library ID and PIN provided by staff. Sign out when you finish on a shared device.'}</p>
  </section>;
}

export default HomePage;
