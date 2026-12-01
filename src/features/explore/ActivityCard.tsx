import { useTranslation } from 'react-i18next';
import type { Topic } from '../../demo/catalogue';
import { exploreCopy } from './exploreCopy';
import './activity-card.css';

interface ActivityCardProps {
  topic: Topic;
  headingLevel?: 2 | 3;
  started?: boolean;
  completed?: boolean;
  onStart?: () => void;
  onFinish?: () => void;
  onReturn?: () => void;
  onRepeat?: () => void;
}

export function ActivityCard({ topic, headingLevel = 2, started = false, completed = false, onStart, onFinish, onReturn, onRepeat }: ActivityCardProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === 'vi' ? 'vi' : 'en';
  const copy = exploreCopy[locale];
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  const DetailHeading = headingLevel === 3 ? 'h4' : 'h3';
  const steps = t(`activities.${topic}.steps`, { returnObjects: true }) as string[];

  return <article className={`explore-activity explore-activity--${topic}`}>
    <div className="explore-activity-copy">
      <div className="explore-activity-meta"><span>{copy.activityMeta}</span></div>
      <Heading>{t(`activities.${topic}.title`)}</Heading>
      <p className="explore-activity-description">{t(`activities.${topic}.body`)}</p>
      <dl className="explore-activity-materials"><dt>{copy.activityMaterials}</dt><dd>{t(`activities.${topic}.materials`)}</dd></dl>
      {!started && !completed && onStart && <button className="primary" type="button" onClick={onStart}>{copy.startActivity}</button>}
      {(started || !onStart) && !completed && <section className="explore-activity-steps" tabIndex={-1} aria-labelledby={`explore-activity-steps-${topic}`}>
        <DetailHeading id={`explore-activity-steps-${topic}`}>{copy.activitySteps}</DetailHeading>
        <ol>{steps.slice(0, 3).map((step, index) => <li key={index}>{step}</li>)}</ol>
        {topic === 'nature' && <p className="explore-activity-safety">{copy.safetyNature}</p>}
        {topic === 'science' && <p className="explore-activity-safety">{copy.safetyScience}</p>}
        {onFinish && <button className="primary" type="button" onClick={onFinish}>{copy.finishActivity}</button>}
      </section>}
      {completed && <section className="explore-activity-completion" role="status" tabIndex={-1}>
        <Heading>{copy.doneTitle}</Heading><p>{copy.doneBody}</p>
        <div className="explore-activity-actions"><button className="primary" type="button" onClick={onReturn}>{copy.returnResources}</button><button className="text-button" type="button" onClick={onRepeat}>{copy.repeatActivity}</button></div>
      </section>}
    </div>
    <img className="explore-activity-photo" src={topic === 'science' ? '/images/explore/activities/bridge.webp' : `/images/activities/${topic}-800.webp`} alt="" width="800" height="450" loading="lazy" decoding="async" />
  </article>;
}
