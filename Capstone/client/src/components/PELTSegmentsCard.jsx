import { Layers3 } from 'lucide-react';

import { formatElapsed, matchPhases } from '../analytics';

export default function PELTSegmentsCard({ segments, processedRounds, ticks = [], mode = 'replay' }) {
  const isVideo = mode === 'video';
  const intervals = matchPhases(segments, processedRounds);

  const rangeLabel = ({ start, end }) => {
    if (!isVideo) return `Rounds ${start}–${end}`;
    const startSec = ticks[start - 1]?.start_time_seconds;
    const endSec = ticks[end - 1]?.game_time_seconds;
    if (Number.isFinite(startSec) && Number.isFinite(endSec)) {
      return `Windows ${start}–${end} (${formatElapsed(startSec)}–${formatElapsed(endSec)})`;
    }
    return `Windows ${start}–${end}`;
  };

  return (
    <section className="panel" aria-label="Match phases">
      <header className="panel-heading">
        <div>
          <h2><Layers3 size={17} aria-hidden="true" /> Match phases</h2>
          <p>{isVideo ? 'HUD momentum segments detected by PELT' : 'Economy-based segments detected by PELT'}</p>
        </div>
      </header>
      {intervals.length ? (
        <ol className="phase-list">
          {intervals.map((interval, index) => <li key={interval.start}><strong>Phase {index + 1}</strong><span>{rangeLabel(interval)}</span></li>)}
        </ol>
      ) : <p className="empty-copy">{isVideo ? 'Scan at least six windows to detect match phases.' : 'Play at least six rounds to see match phases.'}</p>}
    </section>
  );
}
