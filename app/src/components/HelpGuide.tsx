import { useEffect, useMemo, useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { openLibrary, setWorkspace, useStore } from '../state/store';
import { GROUPS, ISSUES, TOPICS, goTo, type Topic } from './helpTopics';
import { Icon } from './Icon';

const LS_KEY = 'kf.help.topic';

/** Opens Help & guide at a topic (by its id), from anywhere. */
export function openHelpTopic(id: string) {
  try {
    localStorage.setItem(LS_KEY, id);
  } catch {
    /* ignore */
  }
  openLibrary('help');
  window.dispatchEvent(new CustomEvent('kf:help-topic', { detail: id }));
}

function stored(): string {
  try {
    const v = localStorage.getItem(LS_KEY);
    if (v && TOPICS.some((t) => t.id === v)) return v;
  } catch {
    /* ignore */
  }
  return TOPICS[0].id;
}

/** Each topic's words, for searching (worked out once). */
function useIndex() {
  return useMemo(
    () =>
      new Map(
        TOPICS.map((t) => {
          let text = '';
          try {
            text = renderToStaticMarkup(<>{t.body}</>)
              .replace(/<[^>]+>/g, ' ')
              .replace(/&amp;/g, '&')
              .replace(/&#x27;|&#39;/g, "'")
              .replace(/&quot;/g, '"')
              .replace(/\s+/g, ' ')
              .trim();
          } catch {
            /* searching the title and summary still works */
          }
          return [t.id, text];
        }),
      ),
    [],
  );
}

/** A bit of text around the first match, the match marked. */
function Snippet({ text, q }: { text: string; q: string }) {
  const i = text.toLowerCase().indexOf(q);
  if (i < 0) return null;
  const from = Math.max(0, i - 60);
  const to = Math.min(text.length, i + q.length + 80);
  return (
    <span className="help-snippet">
      {from > 0 ? '…' : ''}
      {text.slice(from, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length, to)}
      {to < text.length ? '…' : ''}
    </span>
  );
}

/**
 * Settings › Help & guide: the topics by workspace on the left (with search), one topic at a time on the right, with a
 * button to the page it's about and the next / previous topic.
 */
export function HelpGuide() {
  const [cur, setCur] = useState(stored);
  const [query, setQuery] = useState('');
  const [showResults, setShowResults] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const index = useIndex();

  const open = (id: string) => {
    setCur(id);
    setShowResults(false);
    try {
      localStorage.setItem(LS_KEY, id);
    } catch {
      /* ignore */
    }
    body.current?.scrollTo({ top: 0 });
  };

  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (TOPICS.some((t) => t.id === id)) open(id);
    };
    window.addEventListener('kf:help-topic', on);
    return () => window.removeEventListener('kf:help-topic', on);
  }, []);

  const q = query.trim().toLowerCase();
  const matches = (t: Topic) => !q || `${t.title} ${t.summary}`.toLowerCase().includes(q) || (index.get(t.id) ?? '').toLowerCase().includes(q);
  const found = TOPICS.filter(matches);
  const topic = TOPICS.find((t) => t.id === cur) ?? TOPICS[0];
  const at = TOPICS.indexOf(topic);
  const prev = TOPICS[at - 1];
  const next = TOPICS[at + 1];
  const results = q && showResults;

  return (
    <div className="page">
      <div className="help2">
        {/* ---- the topics */}
        <nav className="help2-nav" aria-label="Help topics">
          <div className="help2-search">
            <input
              className="input search"
              placeholder="Search the guide…"
              aria-label="Search the guide"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setShowResults(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setQuery('');
                if (e.key === 'Enter' && found.length) open(found[0].id);
              }}
            />
          </div>
          <div className="help2-list">
            {GROUPS.map((g) => {
              const list = found.filter((t) => t.group === g);
              if (!list.length) return null;
              return (
                <div key={g} className="help2-group">
                  <div className="help2-group-head">{g}</div>
                  {list.map((t) => (
                    <button key={t.id} className={`help2-item ${!results && t.id === topic.id ? 'on' : ''}`} aria-current={!results && t.id === topic.id ? 'page' : undefined} onClick={() => open(t.id)}>
                      {t.title}
                    </button>
                  ))}
                </div>
              );
            })}
            {!found.length && <p className="help2-none">Nothing matches “{query.trim()}”.</p>}
          </div>
          <div className="help2-links">
            <button className="btn small solid" onClick={() => useStore.setState({ helpOpen: true })}>
              <Icon name="keyboard" size={12} /> Shortcuts
            </button>
            <a className="btn small solid" href={ISSUES} target="_blank" rel="noreferrer">
              <Icon name="globe" size={12} /> Report a bug
            </a>
          </div>
        </nav>

        {/* ---- one topic, or what the search found */}
        <div className="help2-body" ref={body}>
          {results ? (
            <div className="help2-results">
              <h2 className="help2-title">
                {found.length === 0 ? 'No topic mentions' : found.length === 1 ? '1 topic mentions' : `${found.length} topics mention`} “{query.trim()}”
              </h2>
              {found.map((t) => (
                <button key={t.id} className="help2-result" onClick={() => open(t.id)}>
                  <span className="help2-result-head">
                    <b>{t.title}</b>
                    <small>{t.group}</small>
                  </span>
                  <Snippet text={`${t.title}. ${t.summary} ${index.get(t.id) ?? ''}`} q={q} />
                </button>
              ))}
            </div>
          ) : (
            <article className="help-section help2-topic" aria-labelledby="help2-h">
              <div className="help2-crumb">{topic.group}</div>
              <h2 id="help2-h" className="help2-title">
                {topic.title}
              </h2>
              <p className="help2-summary">{topic.summary}</p>
              {(topic.where || topic.id === 'start') && (
                <div className="help2-actions">
                  {topic.id === 'start' && (
                    <button className="btn primary" onClick={() => setWorkspace('animate')}>
                      <Icon name="animate" size={13} /> Start animating
                    </button>
                  )}
                  {topic.where && (
                    <button className="btn solid" onClick={() => goTo(topic.where!)}>
                      Open {topic.where.label} <Icon name="chevronRight" size={12} />
                    </button>
                  )}
                </div>
              )}
              <div className="help2-content">{topic.body}</div>
              <div className="help2-pager">
                {prev ? (
                  <button className="help2-page prev" onClick={() => open(prev.id)}>
                    <small>Previous</small>
                    <span>{prev.title}</span>
                  </button>
                ) : (
                  <span />
                )}
                {next && (
                  <button className="help2-page next" onClick={() => open(next.id)}>
                    <small>Next</small>
                    <span>{next.title}</span>
                  </button>
                )}
              </div>
            </article>
          )}
        </div>
      </div>
    </div>
  );
}
