import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import type { Topic } from '../../demo/catalogue';
import { ActivityCard } from './ActivityCard';
import { exploreTopics } from './exploration';
import { exploreCopy } from './exploreCopy';
import { learningResources, type LearningResource } from './learningResources';
import './explore.css';

const views = ['resources', 'activity'] as const;
type ExploreView = typeof views[number];

export function LearningJourney({ topic, onTopic }: { topic: Topic; onTopic: (topic: Topic) => void }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === 'vi' ? 'vi' : 'en';
  const copy = exploreCopy[locale];
  const [params, setParams] = useSearchParams();
  const requestedView = params.get('view');
  const view: ExploreView = requestedView === 'activity' ? 'activity' : 'resources';
  const tabs = useRef<Partial<Record<ExploreView, HTMLButtonElement | null>>>({});
  const resourceButtons = useRef<Partial<Record<string, HTMLButtonElement | null>>>({});
  const detailRef = useRef<HTMLElement>(null);
  const [selectedResource, setSelectedResource] = useState<{ topic: Topic; id: string } | null>(null);
  const [activityStates, setActivityStates] = useState<Partial<Record<Topic, { started: boolean; completed: boolean }>>>({});
  const resources = learningResources.filter(resource => resource.topic === topic);
  const selected = selectedResource?.topic === topic ? resources.find(resource => resource.id === selectedResource.id) ?? null : null;
  const started = activityStates[topic]?.started ?? false;
  const completed = activityStates[topic]?.completed ?? false;

  useEffect(() => {
    if (selected) {
      detailRef.current?.focus({ preventScroll: true });
      detailRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
  }, [selected]);

  useEffect(() => {
    if (view !== 'activity') return;
    const target = completed ? document.querySelector<HTMLElement>('.explore-activity-completion')
      : started ? document.querySelector<HTMLElement>('.explore-activity-steps') : null;
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [started, completed, view]);

  function selectView(next: ExploreView) {
    setParams(current => {
      const nextParams = new URLSearchParams(current);
      if (next === 'resources') nextParams.delete('view');
      else nextParams.set('view', next);
      return nextParams;
    }, { preventScrollReset: true });
  }

  function navigateTabs(event: KeyboardEvent<HTMLButtonElement>, current: ExploreView) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = views.indexOf(current);
    const next = event.key === 'ArrowRight' ? views[(index + 1) % views.length]
      : event.key === 'ArrowLeft' ? views[(index + views.length - 1) % views.length]
      : event.key === 'Home' ? views[0] : event.key === 'End' ? views[views.length - 1] : null;
    if (!next) return;
    event.preventDefault();
    selectView(next);
    tabs.current[next]?.focus();
  }

  function openResource(resource: LearningResource) {
    setSelectedResource({ topic, id: resource.id });
  }

  function closeResource() {
    const id = selectedResource?.id;
    setSelectedResource(null);
    if (id) window.requestAnimationFrame(() => resourceButtons.current[id]?.focus());
  }

  function updateActivity(next: { started: boolean; completed: boolean }) {
    setActivityStates(current => ({ ...current, [topic]: next }));
  }

  return <div className="explore-page">
    <header className="explore-intro"><h1>{copy.title}</h1><p>{copy.intro}</p></header>
    <div className="explore-toolbar">
      <label className="explore-topic-field" htmlFor="explore-topic"><span>{copy.topicLabel}</span><select id="explore-topic" value={topic} onChange={event => onTopic(event.target.value as Topic)}>{exploreTopics.map(item => <option key={item} value={item}>{t(`topics.${item}`)}</option>)}</select></label>
      <div className="explore-tabs" role="tablist" aria-label={copy.viewLabel}>
        {views.map(item => <button type="button" role="tab" key={item} id={`explore-tab-${item}`} aria-controls={`explore-panel-${item}`} aria-selected={view === item} tabIndex={view === item ? 0 : -1} ref={node => { tabs.current[item] = node; }} onClick={() => selectView(item)} onKeyDown={event => navigateTabs(event, item)}>{copy.views[item]}</button>)}
      </div>
    </div>
    <section className="explore-content-view" role="tabpanel" id="explore-panel-resources" aria-labelledby="explore-tab-resources" tabIndex={-1} hidden={view !== 'resources'}>
      <div className="explore-section-heading"><div><h2>{copy.resourceTitle}</h2><p>{copy.resourceIntro}</p></div><p className="explore-resource-note">{copy.external}</p></div>
      <div className="explore-resources">{resources.map(resource => <article className="explore-resource" key={resource.id}>
        <button className="explore-resource-choice" type="button" onClick={() => openResource(resource)} ref={node => { resourceButtons.current[resource.id] = node; }} aria-expanded={selected?.id === resource.id} aria-controls={selected?.id === resource.id ? 'explore-resource-detail' : undefined}>
          <img src={`/images/explore/resources/${resource.image}`} alt="" width="800" height="450" loading="lazy" decoding="async" />
          <span className="explore-resource-body"><span className="explore-resource-kind" id={`resource-meta-${resource.id}`}>{copy.resourceKinds[resource.kind]} · {resource.language === 'en' ? copy.english : copy.bilingual}</span><span className="explore-resource-title">{resource.title[locale]}</span><span className="explore-resource-provider">{resource.publisher}</span><span className="explore-resource-open">{copy.resourcePreview}</span></span>
        </button>
      </article>)}</div>
      {selected && <section className="explore-resource-detail" id="explore-resource-detail" ref={detailRef} tabIndex={-1} aria-labelledby="explore-resource-detail-title">
        <div className="explore-resource-kind">{copy.short}</div><h3 id="explore-resource-detail-title">{selected.title[locale]}</h3><p>{selected.description[locale]}</p><div className="explore-resource-question"><strong>{copy.question}</strong><p>{selected.prompt[locale]}</p></div>
        <a className="primary" href={locale === 'vi' && selected.vietnameseUrl ? selected.vietnameseUrl : selected.url} target="_blank" rel="noopener noreferrer">{copy.openResource} <span aria-hidden="true">↗</span></a><p className="explore-link-note">{copy.external} {selected.language === 'en' ? copy.english : copy.bilingual}.</p><button className="text-button" type="button" onClick={closeResource}>{copy.closeResource}</button>
      </section>}
    </section>
    <section className="explore-content-view" role="tabpanel" id="explore-panel-activity" aria-labelledby="explore-tab-activity" tabIndex={-1} hidden={view !== 'activity'}>
      <ActivityCard topic={topic} started={started} completed={completed} onStart={() => updateActivity({ started: true, completed: false })} onFinish={() => updateActivity({ started: true, completed: true })} onReturn={() => { updateActivity({ started: false, completed: false }); selectView('resources'); window.requestAnimationFrame(() => tabs.current.resources?.focus()); }} onRepeat={() => updateActivity({ started: true, completed: false })} />
    </section>
  </div>;
}
