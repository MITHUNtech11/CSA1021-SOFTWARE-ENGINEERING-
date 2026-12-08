import { Zap } from 'lucide-react';
import { formatElapsed } from '../analytics';

const CATEGORY_LABELS = {
  DECISIVE_COMEBACK: 'Comeback',
  SNOWBALL_ACCELERATION: 'Lead accelerating',
  OBJECTIVE_STEAL_SWING: 'Objective swing',
  STALEMATE_BREAK: 'Stalemate broken',
  OPENING_PICK: 'Opening pick',
  SPIKE_PLANTED: 'Spike planted',
  CLUTCH_IN_PROGRESS: 'Clutch',
  MAN_ADVANTAGE_SWING: 'Man advantage',
};

export default function InflectionLog({ predictions, rounds, mode = 'replay' }) {
  const isVideo = mode === 'video';
  const events = predictions.filter((item) => item.is_inflection_point).reverse();
  return (
    <section className="panel" aria-label="Tactical shifts">
      <header className="panel-heading">
        <div>
          <h2><Zap size={17} aria-hidden="true" /> Tactical shifts</h2>
          <p>{isVideo ? 'Detected HUD turning points across the scanned video' : 'Round-by-round model explanations for major changes'}</p>
        </div>
      </header>
      {events.length ? (
        <ol className="inflection-list">
          {events.map((item) => (
            <li key={item.tick_sequence}>
              <div>
                <strong>
                  {isVideo ? `Window ${item.tick_sequence + 1} · ${formatElapsed(item.game_time_seconds)}` : `Round ${item.tick_sequence + 1}`}
                </strong>
                <span>{CATEGORY_LABELS[item.inflection_category] || 'Turning point'}</span>
              </div>
              <p>{item.explanation}</p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="empty-copy">
          {rounds
            ? `No tactical shifts detected in ${rounds} ${isVideo ? (rounds === 1 ? 'window' : 'windows') : `played ${rounds === 1 ? 'round' : 'rounds'}`}.`
            : (isVideo ? 'Tactical shifts will appear as the video is scanned.' : 'Tactical shifts will appear as you play the replay.')}
        </p>
      )}
    </section>
  );
}
