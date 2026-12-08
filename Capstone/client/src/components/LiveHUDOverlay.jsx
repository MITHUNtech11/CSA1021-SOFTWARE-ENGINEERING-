import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Play, Radio, Square, Upload, Video } from 'lucide-react';
import YouTubePlayer, { getYouTubeVideoId } from './YouTubePlayer';
import DownloadAnalytics from './DownloadAnalytics';
import { formatElapsed } from '../analytics';
import {
  buildVideoAnalyticsReport,
  createVideoHudSampler,
  evaluateHudTransition,
  predictWinProbability,
  scanVideoFile,
} from '../browserHudAnalyzer';

const SOURCES = {
  LOCAL_FILE: 'Local video file',
  SYNTHETIC: 'Synthetic demo',
  YOUTUBE_LIVE: 'YouTube stream',
  LOCAL_VIDEO: 'Server recording',
};

const SCAN_MODES = {
  FAST: { label: 'Fast scan (every 3s)', stepSeconds: 3 },
  DETAILED: { label: 'Detailed scan (every 1s)', stepSeconds: 1 },
  REALTIME: { label: 'Play live (1x)', stepSeconds: null },
};

const INITIAL_BROWSER_SESSION = {
  isRunning: false,
  analysisSeconds: undefined,
  scanProgress: null,
  hudState: null,
  winProbability: null,
  inflectionEvents: [],
  error: null,
};

export default function LiveHUDOverlay({
  active, isConnected, isLiveBroadcasting, sourceType, videoId, analysisSeconds,
  liveHudState, liveWinProbability, liveInflectionEvents, onStartLive, onStopLive,
  onBrowserBroadcastingChange, onVideoAnalysisChange,
}) {
  const [source, setSource] = useState('LOCAL_FILE');
  const [scanMode, setScanMode] = useState('FAST');
  const [input, setInput] = useState('');
  const [previewId, setPreviewId] = useState(null);
  const [inputError, setInputError] = useState(null);
  const [pending, setPending] = useState(false);
  const [localFile, setLocalFile] = useState(null);
  const [activeMode, setActiveMode] = useState('server');
  const [browserSession, setBrowserSession] = useState(INITIAL_BROWSER_SESSION);

  const fileInputRef = useRef(null);
  const videoRef = useRef(null);
  const samplerRef = useRef(null);
  const intervalRef = useRef(null);
  const scanAbortRef = useRef(null);
  const isBrowserRunningRef = useRef(false);
  const prevHudRef = useRef(null);
  const prevProbRef = useRef(0.5);
  const realtimeSamplesRef = useRef([]);

  const isLocalFile = source === 'LOCAL_FILE';
  const isDemo = source === 'SYNTHETIC';
  const youtube = source === 'YOUTUBE_LIVE';

  const clearTimer = useCallback(() => {
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  const stopBrowserAnalysis = useCallback(() => {
    clearTimer();
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    isBrowserRunningRef.current = false;
    videoRef.current?.pause();
    setBrowserSession((prev) => (prev.isRunning ? { ...prev, isRunning: false } : prev));
  }, [clearTimer]);

  useEffect(() => {
    onBrowserBroadcastingChange?.(browserSession.isRunning);
  }, [browserSession.isRunning, onBrowserBroadcastingChange]);

  useEffect(() => {
    if (isLiveBroadcasting && !isBrowserRunningRef.current) setActiveMode('server');
  }, [isLiveBroadcasting]);

  useEffect(() => () => {
    clearTimer();
    scanAbortRef.current?.abort();
    isBrowserRunningRef.current = false;
  }, [clearTimer]);

  useEffect(() => () => {
    if (localFile?.url) URL.revokeObjectURL(localFile.url);
  }, [localFile]);

  const sampleCurrentFrame = useCallback(() => {
    const video = videoRef.current;
    if (!video || !isBrowserRunningRef.current || video.readyState < 2) return;
    samplerRef.current ||= createVideoHudSampler();
    let hudState;
    try {
      hudState = samplerRef.current(video);
    } catch {
      stopBrowserAnalysis();
      setBrowserSession((prev) => ({
        ...prev,
        isRunning: false,
        error: 'Could not read frames from this video in the browser.',
      }));
      return;
    }
    if (!hudState) return;

    const seconds = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const probability = predictWinProbability(hudState);
    const events = evaluateHudTransition(
      prevHudRef.current,
      hudState,
      prevProbRef.current,
      probability.round_blue,
      seconds,
    );
    prevHudRef.current = hudState;
    prevProbRef.current = probability.round_blue;
    realtimeSamplesRef.current.push({
      analysisSeconds: seconds,
      hudState,
      winProbability: probability,
      events,
    });
    const report = buildVideoAnalyticsReport(realtimeSamplesRef.current, localFile?.name || 'Local video');
    onVideoAnalysisChange?.(report);

    setBrowserSession((prev) => ({
      ...prev,
      isRunning: true,
      analysisSeconds: seconds,
      hudState,
      winProbability: probability,
      inflectionEvents: events.length
        ? [...events.slice().reverse(), ...prev.inflectionEvents].slice(0, 500)
        : prev.inflectionEvents,
      error: null,
    }));
  }, [localFile?.name, onVideoAnalysisChange, stopBrowserAnalysis]);

  function previewYouTube() {
    const id = getYouTubeVideoId(input);
    setInputError(id ? null : 'Enter a valid YouTube video URL or ID.');
    if (id) setPreviewId(id);
    return id;
  }

  function handleFileChange(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    stopBrowserAnalysis();
    setInputError(null);
    setActiveMode('browser');
    setBrowserSession(INITIAL_BROWSER_SESSION);
    realtimeSamplesRef.current = [];
    onVideoAnalysisChange?.(null);
    setLocalFile({ name: file.name, url: URL.createObjectURL(file) });
    event.target.value = '';
  }

  function jumpToTimestamp(seconds) {
    const video = videoRef.current;
    if (!video || !Number.isFinite(seconds)) return;
    video.currentTime = seconds;
    video.play().catch(() => {});
  }

  async function submit(event) {
    event.preventDefault();
    if (pending) return;

    if (browserSession.isRunning) {
      stopBrowserAnalysis();
      return;
    }

    if (isLiveBroadcasting) {
      if (!isConnected) return;
      setPending(true);
      try {
        await onStopLive();
      } finally {
        setPending(false);
      }
      return;
    }

    if (isLocalFile) {
      if (!localFile) return;
      setInputError(null);
      setActiveMode('browser');
      clearTimer();
      scanAbortRef.current?.abort();
      prevHudRef.current = null;
      prevProbRef.current = 0.5;
      realtimeSamplesRef.current = [];
      onVideoAnalysisChange?.(null);
      isBrowserRunningRef.current = true;
      setBrowserSession({ ...INITIAL_BROWSER_SESSION, isRunning: true });

      const modeConfig = SCAN_MODES[scanMode];
      if (modeConfig.stepSeconds !== null) {
        const controller = new AbortController();
        scanAbortRef.current = controller;
        try {
          await scanVideoFile({
            src: localFile.url,
            fileName: localFile.name,
            stepSeconds: modeConfig.stepSeconds,
            signal: controller.signal,
            onProgress: (progress) => {
              onVideoAnalysisChange?.(progress.report);
              setBrowserSession((prev) => ({
                ...prev,
                isRunning: true,
                analysisSeconds: progress.analysisSeconds,
                scanProgress: {
                  scannedFrames: progress.scannedFrames,
                  totalFrames: progress.totalFrames,
                  duration: progress.duration,
                },
                hudState: progress.hudState,
                winProbability: progress.winProbability,
                inflectionEvents: progress.inflectionEvents,
                error: null,
              }));
            },
          });
          isBrowserRunningRef.current = false;
          scanAbortRef.current = null;
          setBrowserSession((prev) => ({ ...prev, isRunning: false }));
        } catch (error) {
          isBrowserRunningRef.current = false;
          scanAbortRef.current = null;
          if (error?.name === 'AbortError') return;
          setBrowserSession((prev) => ({
            ...prev,
            isRunning: false,
            error: error?.message || 'Could not scan this video in your browser.',
          }));
        }
        return;
      }

      const video = videoRef.current;
      if (!video) return;
      try {
        if (video.ended) video.currentTime = 0;
        await video.play();
      } catch {
        isBrowserRunningRef.current = false;
        setBrowserSession((prev) => ({
          ...prev,
          isRunning: false,
          error: 'This video could not be played. Try an MP4 or WebM recording.',
        }));
        return;
      }

      sampleCurrentFrame();
      intervalRef.current = setInterval(() => {
        const current = videoRef.current;
        if (!current || current.paused || current.ended) return;
        sampleCurrentFrame();
      }, 1000);
      return;
    }

    if (!isConnected) return;
    const id = youtube ? previewYouTube() : null;
    if (youtube && !id) return;
    setActiveMode('server');
    setPending(true);
    try {
      await onStartLive({ source: isDemo ? 'SYNTHETIC' : id || input.trim(), source_type: source, fps: 1 });
    } finally {
      setPending(false);
    }
  }

  const running = isLiveBroadcasting || browserSession.isRunning;
  const showingBrowser = browserSession.isRunning || (!isLiveBroadcasting && activeMode === 'browser');
  const activeSourceType = isLiveBroadcasting ? sourceType : (showingBrowser ? 'LOCAL_FILE' : sourceType);
  const activeVideoId = isLiveBroadcasting ? videoId : null;
  const displayedVideoId = activeVideoId || (!running && youtube ? previewId : null);
  const showLocalPlayer = Boolean(localFile && (showingBrowser || (isLocalFile && !isLiveBroadcasting)));
  const hasVideoPanel = Boolean((active && displayedVideoId) || showLocalPlayer);

  const shownHudState = showingBrowser ? browserSession.hudState : liveHudState;
  const shownWinProb = showingBrowser ? browserSession.winProbability : liveWinProbability;
  const shownSeconds = showingBrowser ? browserSession.analysisSeconds : analysisSeconds;
  const shownEvents = showingBrowser ? browserSession.inflectionEvents : liveInflectionEvents;
  const shownScanProgress = showingBrowser ? browserSession.scanProgress : null;
  const shownError = showingBrowser ? browserSession.error : null;

  const scanPct = shownScanProgress?.totalFrames
    ? Math.round((shownScanProgress.scannedFrames / shownScanProgress.totalFrames) * 100)
    : null;

  const blueSide = activeSourceType === 'SYNTHETIC' ? 'Sentinels' : 'Blue side';
  const redSide = activeSourceType === 'SYNTHETIC' ? 'Fnatic' : 'Red side';
  const canStart = running
    ? (browserSession.isRunning || isConnected)
    : isLocalFile
      ? Boolean(localFile)
      : (isConnected && (isDemo || Boolean(input.trim())));

  return (
    <section className="panel" aria-label="HUD analysis" aria-busy={pending}>
      <header className="panel-heading">
        <div><h2><Radio size={17} aria-hidden="true" /> HUD analysis</h2><p>Read player counts and spike state from compatible broadcasts.</p></div>
        <span className={`source-status ${running ? 'source-running' : ''}`}>
          {running ? SOURCES[activeSourceType] : 'Standby'}
        </span>
      </header>

      <form className="source-form" onSubmit={submit}>
        {!running && (
          <>
            <label className="field">
              <span>Source</span>
              <select value={source} disabled={pending} onChange={(event) => {
                const next = event.target.value;
                setSource(next);
                setInput('');
                setInputError(null);
                setPreviewId(null);
                if (next !== 'LOCAL_FILE') setActiveMode('server');
                else if (localFile) setActiveMode('browser');
              }}>
                {Object.entries(SOURCES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            {isLocalFile ? (
              <>
                <label className="field">
                  <span>Mode</span>
                  <select value={scanMode} onChange={(event) => setScanMode(event.target.value)}>
                    {Object.entries(SCAN_MODES).map(([value, cfg]) => (
                      <option key={value} value={value}>{cfg.label}</option>
                    ))}
                  </select>
                </label>
                <div className="field field-grow">
                  <span>16:9 VCT-style recording (runs in your browser)</span>
                  <div className="local-file-picker">
                    <input ref={fileInputRef} type="file" accept="video/*" hidden onChange={handleFileChange} aria-label="Choose local match video" />
                    <button type="button" className="ui-button" onClick={() => fileInputRef.current?.click()}>
                      <Upload size={16} aria-hidden="true" /> {localFile ? 'Change video' : 'Choose video'}
                    </button>
                    <span className="subtle">{localFile ? localFile.name : 'No file selected'}</span>
                  </div>
                </div>
              </>
            ) : !isDemo && (
              <label className="field field-grow">
                <span>{youtube ? 'YouTube URL or video ID' : 'Recording filename'}</span>
                <input value={input} onChange={(event) => {
                  setInput(event.target.value);
                  setInputError(null);
                }} disabled={pending} required maxLength={2048}
                  aria-invalid={inputError ? true : undefined} aria-describedby={inputError ? 'broadcast-source-error' : undefined}
                  placeholder={youtube ? 'https://www.youtube.com/watch?v=…' : 'match.mp4'} />
              </label>
            )}
          </>
        )}
        <button type="submit" className="ui-button ui-primary" disabled={pending || !canStart}>
          {running ? <Square size={15} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
          {running
            ? (pending ? 'Stopping…' : (browserSession.isRunning ? 'Stop scan' : 'Stop analysis'))
            : (pending ? 'Starting…' : (isLocalFile && scanMode !== 'REALTIME' ? 'Scan video' : 'Start analysis'))}
        </button>
        {!running && youtube && (
          <button type="button" className="ui-button" onClick={previewYouTube} disabled={pending || !input.trim()}>
            <Video size={16} aria-hidden="true" /> Watch only
          </button>
        )}
        {(inputError || shownError) && (
          <p id="broadcast-source-error" role="alert" className="form-help inline-error">{inputError || shownError}</p>
        )}
      </form>

      {shownScanProgress && (
        <div className="scan-progress" role="status">
          <div className="scan-progress-head">
            <span>
              {browserSession.isRunning ? `Scanning video (${scanPct}%)` : `Scan complete (${shownScanProgress.scannedFrames} frames)`}
            </span>
            <span>
              {formatElapsed(shownSeconds)} / {formatElapsed(shownScanProgress.duration)}
            </span>
          </div>
          <div className="scan-progress-track" aria-hidden="true">
            <div className="scan-progress-fill" style={{ width: `${scanPct ?? 0}%` }} />
          </div>
        </div>
      )}

      <div className={`broadcast-results ${hasVideoPanel ? 'with-video' : ''}`}>
        {active && displayedVideoId && (
          <div className="broadcast-player">
            <div className="broadcast-player-heading">
              <h3>Broadcast video</h3>
              {!activeVideoId && <button type="button" className="ui-button" onClick={() => setPreviewId(null)}>Close video</button>}
            </div>
            <YouTubePlayer videoId={displayedVideoId} title="YouTube broadcast video" autoplay={previewId === displayedVideoId} />
            {activeVideoId && <p className="subtle">YouTube playback and HUD analysis can run at different delays.</p>}
          </div>
        )}
        {showLocalPlayer && (
          <div className="broadcast-player">
            <div className="broadcast-player-heading">
              <h3>Local match video</h3>
              {!browserSession.isRunning && (
                <button type="button" className="ui-button" onClick={() => {
                  setLocalFile(null);
                  realtimeSamplesRef.current = [];
                  setBrowserSession(INITIAL_BROWSER_SESSION);
                  onVideoAnalysisChange?.(null);
                }}>Clear video</button>
              )}
            </div>
            <video
              ref={videoRef}
              src={localFile.url}
              controls
              playsInline
              preload="metadata"
              onSeeked={() => {
                if (isBrowserRunningRef.current && scanMode === 'REALTIME') sampleCurrentFrame();
              }}
              onEnded={() => {
                if (scanMode === 'REALTIME') stopBrowserAnalysis();
              }}
              onError={() => {
                stopBrowserAnalysis();
                setBrowserSession((prev) => ({
                  ...prev,
                  isRunning: false,
                  error: 'This video could not be played. Try an MP4 or WebM file.',
                }));
              }}
            />
            <p className="reference-caption">
              {localFile.name} · Click any event timestamp to jump to that moment
            </p>
          </div>
        )}
        {shownHudState ? (
          <div className="hud-results">
            <div className="panel-heading">
              <h3>{running ? 'Latest HUD reading' : 'Last session reading'}</h3>
              <DownloadAnalytics kind="hud" data={{
                source: SOURCES[activeSourceType],
                videoId: showingBrowser ? localFile?.name : videoId,
                blueName: blueSide,
                redName: redSide,
                seconds: shownSeconds,
                hud: shownHudState,
                probability: shownWinProb,
                events: shownEvents,
              }} />
            </div>
            {Number.isFinite(shownSeconds) && <p className="analysis-clock">Analysis time <strong>{formatElapsed(shownSeconds)}</strong></p>}
            <div className="hud-metrics">
              <div><span className="side-blue">{blueSide} alive</span><strong>{shownHudState.alive_blue}<small>/5</small></strong></div>
              <div><span className="side-red">{redSide} alive</span><strong>{shownHudState.alive_red}<small>/5</small></strong></div>
              <div><span>Spike</span><strong>{shownHudState.spike_planted ? 'Planted' : 'Clear'}</strong></div>
              <div><span>Clutch</span><strong>{shownHudState.is_clutch_scenario ? (shownHudState.clutch_player_side === 'BLUE' ? blueSide : redSide) : 'None'}</strong></div>
            </div>
            {shownWinProb && (
              <div className="hud-estimates">
                <span>Round estimate</span><strong className="side-blue">{blueSide} {Math.round(shownWinProb.round_blue * 100)}%</strong>
                <strong className="side-red">{redSide} {Math.round(shownWinProb.round_red * 100)}%</strong>
              </div>
            )}
            <h3>Broadcast events {shownEvents.length ? `(${shownEvents.length})` : ''}</h3>
            {shownEvents.length ? (
              <ul className="event-list">
                {shownEvents.map((event, index) => (
                  <li key={`${event.timestamp}-${event.event_type || event.inflection_type}-${index}`}>
                    {Number.isFinite(event.analysis_seconds) && (
                      showLocalPlayer ? (
                        <button
                          type="button"
                          className="event-time event-time-button"
                          title="Jump video to this moment"
                          onClick={() => jumpToTimestamp(event.analysis_seconds)}
                        >
                          {formatElapsed(event.analysis_seconds)}
                        </button>
                      ) : (
                        <span className="event-time">{formatElapsed(event.analysis_seconds)}</span>
                      )
                    )}
                    {event.description}
                  </li>
                ))}
              </ul>
            ) : <p className="subtle">No tactical events detected yet.</p>}
          </div>
        ) : (
          <div className="panel-empty">
            <Activity size={22} aria-hidden="true" />
            <p>{running ? 'Scanning frames for HUD readings…' : 'HUD readings will appear here when analysis starts.'}</p>
          </div>
        )}
      </div>
    </section>
  );
}
