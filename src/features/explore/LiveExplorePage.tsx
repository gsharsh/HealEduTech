import { useSearchParams } from 'react-router-dom';
import { LearningJourney } from './LearningJourney';
import { exploreTopics, readExploreTopic } from './exploration';

/** Explore is intentionally public and self-contained: it makes no private
 * account, reading-history, catalogue, or analytics requests. */
export function LiveExplorePage() {
  const [params, setParams] = useSearchParams();
  const topic = readExploreTopic(params.get('topic')) ?? exploreTopics[0];
  return <LearningJourney topic={topic} onTopic={value => setParams(current => {
    const next = new URLSearchParams(current);
    next.set('topic', value);
    return next;
  }, { preventScrollReset: true })} />;
}
