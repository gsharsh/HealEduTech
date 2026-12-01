import { useSearchParams } from 'react-router-dom';
import { LearningJourney } from './LearningJourney';
import { exploreTopics, readExploreTopic } from './exploration';

/** Demo and live Explore share the same public pilot surface. */
export function ExplorePage() {
  const [params, setParams] = useSearchParams();
  const topic = readExploreTopic(params.get('topic')) ?? exploreTopics[0];
  return <LearningJourney topic={topic} onTopic={value => setParams(current => {
    const next = new URLSearchParams(current);
    next.set('topic', value);
    return next;
  }, { preventScrollReset: true })} />;
}
