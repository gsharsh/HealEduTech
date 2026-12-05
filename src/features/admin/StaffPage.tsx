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
      <Link className="secondary" to="/staff">{vi ? 'Quay lại bàn thư viện' : 'Back to Library desk'}</Link>
      <StaffDashboard />
    </div>;
  }
  return <CirculationPage deskHome />;
}
