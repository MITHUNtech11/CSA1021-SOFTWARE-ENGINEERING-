import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Activity, ArrowRight, ChartNoAxesCombined, Radio, X } from 'lucide-react';
import Header from './components/Header';
import DownloadAnalytics from './components/DownloadAnalytics';
import PlaybackControls from './components/PlaybackControls';
import WinProbabilityGauge from './components/WinProbabilityGauge';
import ChangePointTimeline from './components/ChangePointTimeline';
import TeamComparisonCards from './components/TeamComparisonCards';
import InflectionLog from './components/InflectionLog';
import { useEsportWebSocket } from './hooks/useEsportWebSocket';

const LiveHUDOverlay = lazy(() => import('./components/LiveHUDOverlay'));
const MatchVideoPlayer = lazy(() => import('./components/MatchVideoPlayer'));
const BehaviorRadar = lazy(() => import('./components/BehaviorRadar'));
const PELTSegmentsCard = lazy(() => import('./components/PELTSegmentsCard'));
const ReplayTrends = lazy(() => import('./components/ReplayTrends'));

const VIEW_TITLES = {
  overview: 'Match overview',
  broadcast: 'Broadcast',
  analysis: 'Match analysis',
};

function currentView() {
  const hash = window.location.hash.slice(1);
  return Object.hasOwn(VIEW_TITLES, hash) ? hash : 'overview';
}

export default function App() {
  const {
    isConnected, ticks, predictions, changePoints, peltSegments, activeVideo,
    liveSourceType, liveVideoId, liveAnalysisSeconds, error, simulatorStatus, isLiveBroadcasting, liveHudState,
    liveWinProbability, liveInflectionEvents, dismissError, step, play, pause,
    reset, startLiveAnalysis, stopLiveAnalysis, analyzeYouTubeVideo, seekToRound,
  } = useEsportWebSocket();

  const [view, setView] = useState(currentView);
  const [broadcastVisited, setBroadcastVisited] = useState(() => currentView() === 'broadcast');
  const [preferredSpeed, setPreferredSpeed] = useState(null);
  const [isBrowserBroadcasting, setIsBrowserBroadcasting] = useState(false);
  const [videoAnalysis, setVideoAnalysis] = useState(null);
  const [analysisSource, setAnalysisSource] = useState('auto');
  const heading = useRef(null);

  const handleVideoAnalysisChange = useCallback((nextReport) => {
    setVideoAnalysis((prev) => {
      if (nextReport && !prev) setAnalysisSource('auto');
      return nextReport;
    });
  }, []);

  useEffect(() => {
    function navigate() {
      const nextView = currentView();
      setView(nextView);
      if (nextView === 'broadcast') setBroadcastVisited(true);
      window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);

  useEffect(() => {
    document.title = `${VIEW_TITLES[view]} | EsportEcho Predict`;
    if (window.location.hash) heading.current?.focus({ preventScroll: true });
  }, [view]);

  const activeSource = videoAnalysis && analysisSource !== 'replay' ? 'video' : 'replay';
  const activeTicks = activeSource === 'video' ? videoAnalysis.ticks : ticks;
  const activePredictions = activeSource === 'video' ? videoAnalysis.predictions : predictions;
  const activeChangePoints = activeSource === 'video' ? videoAnalysis.changePoints : changePoints;
  const activePeltSegments = activeSource === 'video' ? videoAnalysis.peltSegments : peltSegments;
  const activeTotalRounds = activeSource === 'video' ? videoAnalysis.totalRounds : simulatorStatus.total_ticks;
  const activeProcessedRounds = activeSource === 'video' ? videoAnalysis.processedRounds : simulatorStatus.current_index;
  const currentTick = activeTicks.at(-1);
  const latestPrediction = activePredictions.at(-1);
  const replayBlue = ticks.at(-1)?.blue_team?.team_name || 'Sentinels';
  const replayRed = ticks.at(-1)?.red_team?.team_name || 'Fnatic';
  const fullBlueName = activeSource === 'video' ? videoAnalysis.blueName : (replayBlue === 'SEN' ? 'Sentinels' : replayBlue);
  const fullRedName = activeSource === 'video' ? videoAnalysis.redName : (replayRed === 'FNC' ? 'Fnatic' : replayRed);

  return (
    <div className="workspace">
      <a href="#main-content" className="skip-link" onClick={(event) => {
        event.preventDefault();
        heading.current?.focus();
      }}>Skip to main content</a>
      <Header view={view} isConnected={isConnected} isLiveBroadcasting={isLiveBroadcasting || isBrowserBroadcasting} />
      <main id="main-content" className="workspace-main">
        <div className="workspace-content">
          <div className="page-heading">
            <div>
              <p className="eyebrow"><span /> VALORANT <span className="eyebrow-divider">/</span> {activeSource === 'video' ? 'LOCAL VIDEO HUD' : 'ASCENT'}</p>
              <h1 ref={heading} tabIndex={-1}>{VIEW_TITLES[view]}</h1>
            </div>
            {view === 'overview' && <a className="ui-button page-action broadcast-action" href="#broadcast"><Radio size={16} aria-hidden="true" /> Broadcast <ArrowRight size={15} aria-hidden="true" /></a>}
            {view === 'analysis' && (
              <div className="report-actions">
                <a className="ui-button page-action" href="#overview"><Activity size={16} aria-hidden="true" /> {activeSource === 'video' ? 'Match overview' : 'Replay controls'}</a>
                <DownloadAnalytics kind="replay" disabled={!currentTick} data={{
                  ticks: activeTicks, predictions: activePredictions, changePoints: activeChangePoints,
                  peltSegments: activePeltSegments, totalRounds: activeTotalRounds,
                  blueName: fullBlueName, redName: fullRedName, mode: activeSource,
                }} />
              </div>
            )}
          </div>

          {!isConnected && (
            <p className="connection-notice" role="status">
              Connecting to the gateway. Local video analysis works in your browser; replay controls will unlock once connected.
            </p>
          )}
          {error && (
            <div className="error-banner">
              <p role="alert">{error}</p>
              <button type="button" className="icon-button" aria-label="Dismiss error" onClick={dismissError}><X size={17} aria-hidden="true" /></button>
            </div>
          )}

          {videoAnalysis && (view === 'overview' || view === 'analysis') && (
            <div className="segmented-control" role="group" aria-label="Analytics data source">
              <button type="button" aria-pressed={activeSource === 'video'} onClick={() => setAnalysisSource('video')}>
                Local video ({videoAnalysis.videoName})
              </button>
              <button type="button" aria-pressed={activeSource === 'replay'} onClick={() => setAnalysisSource('replay')}>
                Simulated replay
              </button>
            </div>
          )}

          {view === 'overview' && (
            <div className="view-stack">
              <section className="match-hero" aria-labelledby="match-title">
                <div className="hero-content">
                  <p className="hero-label"><span /> {activeSource === 'video' ? 'LOCAL VIDEO ANALYSIS' : 'SIMULATED MATCH'}</p>
                  <h2 id="match-title">{fullBlueName} <span>vs</span> {fullRedName}</h2>
                  <p className="hero-detail">
                    {activeSource === 'video'
                      ? <>{videoAnalysis.videoName} <span aria-hidden="true">·</span> {videoAnalysis.samplesCount} HUD frames <span aria-hidden="true">·</span> {activeTotalRounds} windows</>
                      : <>VCT-inspired replay <span aria-hidden="true">·</span> Ascent <span aria-hidden="true">·</span> {activeTotalRounds} rounds</>}
                  </p>
                </div>
              </section>

              {activeSource === 'replay' && (
                <PlaybackControls status={simulatorStatus} isConnected={isConnected} preferredSpeed={preferredSpeed} onSpeedChange={setPreferredSpeed} onPlay={play} onPause={pause} onStep={step} onReset={reset} onSeek={seekToRound} />
              )}

              <div className="overview-grid">
                <ChangePointTimeline ticks={activeTicks} changePoints={activeChangePoints} totalRounds={activeTotalRounds} blueName={fullBlueName} redName={fullRedName} mode={activeSource} />
                <WinProbabilityGauge latestPrediction={latestPrediction} blueName={fullBlueName} redName={fullRedName} mode={activeSource} />
              </div>
              <TeamComparisonCards currentTick={currentTick} blueName={fullBlueName} redName={fullRedName} mode={activeSource} />
              <a href="#analysis" className="analysis-link">
                <ChartNoAxesCombined size={20} aria-hidden="true" />
                <span><strong>Explore match analysis</strong><small>Turning points, team behavior and match phases</small></span>
                <ArrowRight size={18} aria-hidden="true" />
              </a>
            </div>
          )}

          {broadcastVisited && (
            <section hidden={view !== 'broadcast'} aria-label="Broadcast workspace">
              <Suspense fallback={<p role="status" className="panel">Loading broadcast tools…</p>}>
                <div className="view-stack">
                  <LiveHUDOverlay active={view === 'broadcast'} isConnected={isConnected} isLiveBroadcasting={isLiveBroadcasting} sourceType={liveSourceType}
                    videoId={liveVideoId} analysisSeconds={liveAnalysisSeconds}
                    liveHudState={liveHudState} liveWinProbability={liveWinProbability} liveInflectionEvents={liveInflectionEvents}
                    onStartLive={startLiveAnalysis} onStopLive={stopLiveAnalysis}
                    onBrowserBroadcastingChange={setIsBrowserBroadcasting}
                    onVideoAnalysisChange={handleVideoAnalysisChange} />
                  <MatchVideoPlayer active={view === 'broadcast'} isConnected={isConnected} activeVideo={activeVideo} onAnalyzeYouTube={analyzeYouTubeVideo} />
                </div>
              </Suspense>
            </section>
          )}

          {view === 'analysis' && (
            <Suspense fallback={<p role="status" className="panel">Loading match analysis…</p>}>
              <div className="view-stack">
                <ChangePointTimeline ticks={activeTicks} changePoints={activeChangePoints} totalRounds={activeTotalRounds} blueName={fullBlueName} redName={fullRedName} mode={activeSource} />
                <ReplayTrends predictions={activePredictions} ticks={activeTicks} totalRounds={activeTotalRounds} blueName={fullBlueName} redName={fullRedName} mode={activeSource} />
                <div className="analysis-grid">
                  <BehaviorRadar currentTick={currentTick} blueName={fullBlueName} redName={fullRedName} mode={activeSource} />
                  <PELTSegmentsCard segments={activePeltSegments} processedRounds={activeProcessedRounds} ticks={activeTicks} mode={activeSource} />
                </div>
                <InflectionLog predictions={activePredictions} rounds={activeProcessedRounds} mode={activeSource} />
              </div>
            </Suspense>
          )}

          <footer className="workspace-footer"><span>EsportEcho Predict</span><span>CSA1021 Software Engineering Capstone</span></footer>
        </div>
      </main>
    </div>
  );
}
