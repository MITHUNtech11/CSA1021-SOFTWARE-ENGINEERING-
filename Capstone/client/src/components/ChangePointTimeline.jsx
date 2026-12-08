import { useId, useState } from 'react';
import { Activity } from 'lucide-react';
import { formatElapsed } from '../analytics';

const number = new Intl.NumberFormat();

export default function ChangePointTimeline({ ticks, changePoints, totalRounds, blueName, redName, mode = 'replay' }) {
  const gradientId = useId();
  const [inspectedRound, setInspectedRound] = useState(null);
  const isVideo = mode === 'video';
  const latest = ticks.at(-1);
  const selected = ticks.find((tick) => tick.sequence_id === inspectedRound);
  const inspected = selected ?? latest;
  const roundSpan = Math.max(totalRounds - 1, 1);
  const limit = isVideo
    ? 5000
    : Math.ceil(Math.max(4000, ...ticks.map((tick) => Math.abs(tick.gold_diff))) / 2000) * 2000;
  const x = (sequence) => 4 + Math.min(sequence / roundSpan, 1) * 92;
  const y = (credits) => 50 - credits / limit * 46;
  const line = ticks.map((tick, index) => `${index ? 'L' : 'M'}${x(tick.sequence_id)} ${y(tick.gold_diff)}`).join(' ');
  const area = latest && `${line} L${x(latest.sequence_id)} 50 L${x(ticks[0].sequence_id)} 50 Z`;
  const changeByRound = new Map(changePoints.map((point) => [point.tick_sequence, point]));
  const inspectedChange = inspected && changeByRound.get(inspected.sequence_id);
  const axisRounds = [...new Set([1, Math.ceil(totalRounds * 0.25), Math.ceil(totalRounds * 0.5), Math.ceil(totalRounds * 0.75), totalRounds])].filter(Boolean);

  const labelFor = (tick) => (
    isVideo
      ? `Window ${tick.sequence_id + 1} (${formatElapsed(tick.game_time_seconds)})`
      : `Round ${tick.sequence_id + 1}`
  );

  const readingText = (tick) => {
    if (!isVideo) {
      return tick.gold_diff === 0
        ? 'Even economy'
        : `${number.format(Math.abs(tick.gold_diff))} credits to ${tick.gold_diff > 0 ? blueName : redName}`;
    }
    const diff = tick.alive_diff ?? tick.gold_diff / 1000;
    if (Math.abs(diff) < 0.05) return 'Even alive count';
    return `+${Math.abs(diff).toFixed(2)} avg alive lead to ${diff > 0 ? blueName : redName}`;
  };

  return (
    <section className="panel timeline-panel" aria-label={isVideo ? 'HUD advantage timeline' : 'Economy timeline'}>
      <header className="panel-heading">
        <div>
          <h2><Activity size={17} aria-hidden="true" /> {isVideo ? 'HUD advantage timeline' : 'Economy timeline'}</h2>
          <p>{isVideo ? 'Average alive-player lead across video windows' : 'Credit difference by round'}</p>
        </div>
        <span className="chart-legend"><i /> Turning point</span>
      </header>

      <div className="timeline-grid">
        <div className="timeline-axis" aria-hidden="true">
          <span>{isVideo ? '+5' : `+${limit / 1000}k`}</span><span>0</span><span>{isVideo ? '−5' : `−${limit / 1000}k`}</span>
        </div>
        <div className="timeline-plot">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#a78bfa" stopOpacity=".42" />
                <stop offset="100%" stopColor="#a78bfa" stopOpacity=".04" />
              </linearGradient>
            </defs>
            {area && <path d={area} fill={`url(#${gradientId})`} />}
            {line && <path d={line} fill="none" stroke="#b6a0ff" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
          </svg>

          {changePoints.map((point) => {
            const tick = ticks.find((item) => item.sequence_id === point.tick_sequence);
            return tick && (
              <button key={point.tick_sequence} type="button" className="chart-marker"
                style={{ left: `${x(tick.sequence_id)}%`, top: `${y(tick.gold_diff)}%` }}
                aria-label={`Inspect ${labelFor(tick)}, ${point.algorithm} turning point`}
                aria-pressed={inspected?.sequence_id === point.tick_sequence}
                onClick={() => setInspectedRound(point.tick_sequence)} />
            );
          })}
          {inspected && !inspectedChange && (
            <span className="chart-dot" aria-hidden="true" style={{ left: `${x(inspected.sequence_id)}%`, top: `${y(inspected.gold_diff)}%` }} />
          )}
          {!latest && <p className="chart-empty">{isVideo ? 'Scan or play a local video to see HUD shifts.' : 'Start or step through the replay to see the lead change.'}</p>}
        </div>
        <div className="timeline-rounds" aria-hidden="true">
          {axisRounds.map((round) => {
            const tick = ticks[round - 1];
            return <span key={round}>{isVideo && tick ? formatElapsed(tick.game_time_seconds) : `R${round}`}</span>;
          })}
        </div>
      </div>

      {inspected && (
        <div className="chart-reading">
          <label className="compact-field">
            <span>Inspect</span>
            <select value={selected?.sequence_id ?? ''} onChange={(event) => {
              setInspectedRound(event.target.value === '' ? null : Number(event.target.value));
            }}>
              <option value="">{isVideo ? 'Latest window' : 'Latest round'}</option>
              {ticks.map((tick) => <option value={tick.sequence_id} key={tick.sequence_id}>{labelFor(tick)}</option>)}
            </select>
          </label>
          <p>
            <strong>{labelFor(inspected)}</strong>
            {' · '}{readingText(inspected)}
            {inspectedChange && ` · ${inspectedChange.algorithm} turning point`}
          </p>
        </div>
      )}
    </section>
  );
}
