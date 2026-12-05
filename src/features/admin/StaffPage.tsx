import { CirculationPage } from '../circulation/CirculationPage';
import { StaffDashboard } from './StaffDashboard';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

export function StaffPage() {
  const [params] = useSearchParams();
  const { i18n } = useTranslation();
  if (params.get('view') === 'reports') {
    const vi = i18n.language === 'vi';
    return <div className="desk-home">
      <header className="desk-home__heading workspace-heading-surface"><div><h1>{vi ? 'Bàn thư viện' : 'Library desk'}</h1><p>{vi ? 'Báo cáo và tổng quan hoạt động thư viện.' : 'Reports and an overview of library activity.'}</p></div><Link className="secondary" to="/staff">{vi ? 'Quay lại bàn thư viện' : 'Back to Library desk'}</Link></header>
      <StaffDashboard />
    </div>;
  }
  return <CirculationPage deskHome />;
}
