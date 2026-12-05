import React, { useState } from 'react';
import { DEMO_DELAY, DEMO_SCENARIOS, type GuardDemo } from '../guardDemo';
import { AlertIcon, CheckIcon, GuestIcon, SparkIcon } from './Icons';

interface GuardDemoPanelProps {
  demo: GuardDemo;
  delay: number; // current countdown length
}

const SCENARIO_ICON = { home: CheckIcon, guest: GuestIcon, burglary: AlertIcon };

export const GuardDemoPanel: React.FC<GuardDemoPanelProps> = ({ demo, delay }) => {
  const [open, setOpen] = useState(false);
  const { run, active } = demo;
  const shown = open || run !== null;
  const scenario = run ? DEMO_SCENARIOS.find((s) => s.id === run.scenario)! : null;
  const restoreShown = !active && !demo.interrupted && demo.restoreDelay !== null && delay === DEMO_DELAY;

  return (
    <section className="section-block demo-panel">
      <div className="section-row demo-head">
        <h2 className="section-heading">
          <SparkIcon size={17} /> Tryb prezentacji
        </h2>
        {!run && (
          <button type="button" className="btn btn--secondary btn--sm" aria-expanded={shown} onClick={() => setOpen(!open)}>
            {shown ? 'Zwiń' : 'Pokaż'}
          </button>
        )}
      </div>

      {shown && !run && <p className="hint-text">Scenariusz sam wykona kolejne kroki. Alarm i powiadomienia zobaczą wszyscy domownicy.</p>}

      {run && scenario && (
        <div className={`demo-run demo-run--${run.tone}`} aria-live="polite">
          <div className="demo-run-head">
            <strong>{scenario.title}</strong>
            <span className="demo-run-step">
              {run.phase === 'running'
                ? `${scenario.steps[run.step]} · ${run.step + 1}/${scenario.steps.length}`
                : run.phase === 'done'
                  ? 'koniec'
                  : run.phase === 'stopped'
                    ? 'zatrzymany'
                    : 'przerwany'}
            </span>
          </div>
          <ol className="demo-steps" aria-label="Kroki scenariusza">
            {scenario.steps.map((label, i) => (
              <li
                key={label}
                className={`demo-step${i < run.step || (i === run.step && run.phase === 'done') ? ' demo-step--done' : ''}${i === run.step && run.phase === 'running' ? ' demo-step--now' : ''}`}
                aria-current={i === run.step ? 'step' : undefined}
              >
                <span className="sr-only">{label}</span>
              </li>
            ))}
          </ol>
          <p className="demo-run-text">{run.text}</p>
          {active ? (
            <button type="button" className="btn btn--ghost-danger btn--sm" disabled={run.phase === 'stopped'} onClick={demo.stop}>
              Zatrzymaj
            </button>
          ) : (
            <button type="button" className="btn btn--secondary btn--sm" onClick={demo.clear}>
              Wybierz inny scenariusz
            </button>
          )}
        </div>
      )}

      {shown && !run && (
        <>
          <div className="demo-scenarios">
            {DEMO_SCENARIOS.map((s) => {
              const Icon = SCENARIO_ICON[s.id];
              return (
                <button key={s.id} type="button" className={`demo-card demo-card--${s.id}`} disabled={active} onClick={() => demo.start(s.id)}>
                  <span className="demo-card-icon" aria-hidden="true">
                    <Icon size={18} />
                  </span>
                  <span className="demo-card-main">
                    <span className="demo-card-title">{s.title}</span>
                    <span className="demo-card-text">{s.text}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <label className="check-row demo-short">
            <input type="checkbox" checked={demo.shortTime} onChange={(e) => demo.setShortTime(e.target.checked)} />
            <span>
              Skrócony czas: odliczanie {DEMO_DELAY} s na czas pokazu
              {demo.shortTime && delay !== DEMO_DELAY ? `, potem wraca ${delay} s` : ''}
            </span>
          </label>
        </>
      )}

      {demo.interrupted && (
        <p className="demo-restore">
          <span>Trwa odliczanie z przerwanego scenariusza. Jeśli go nie zatrzymasz, skończy się alarmem u wszystkich.</span>
          <button type="button" className="btn btn--ghost-danger btn--sm" onClick={demo.stop}>
            Zatrzymaj i wyzeruj
          </button>
        </p>
      )}

      {restoreShown && (
        <p className="demo-restore">
          <span>Odliczanie wciąż ma skrócone {DEMO_DELAY} s.</span>
          <button type="button" className="btn btn--secondary btn--sm" onClick={demo.restore}>
            Przywróć {demo.restoreDelay} s
          </button>
        </p>
      )}
    </section>
  );
};
