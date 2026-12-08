const BLUE_AGENT_ROIS = Array.from({ length: 5 }, (_, i) => [
  (80 + i * 65) / 1920,
  18 / 1080,
  (130 + i * 65) / 1920,
  65 / 1080,
]);

const RED_AGENT_ROIS = Array.from({ length: 5 }, (_, i) => [
  (1520 + i * 65) / 1920,
  18 / 1080,
  (1570 + i * 65) / 1920,
  65 / 1080,
]);

const SPIKE_CENTER_ROI = [935 / 1920, 20 / 1080, 985 / 1920, 64 / 1080];

const HUD_STRIP_WIDTH = 1920;
const HUD_STRIP_HEIGHT = 80;
const FULL_FRAME_HEIGHT = 1080;

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function computeRoiStats(data) {
  const pixelCount = Math.floor(data.length / 4);
  if (pixelCount === 0) return null;

  let lumSum = 0;
  let satSum = 0;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    lumSum += 0.299 * r + 0.587 * g + 0.114 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    satSum += maxC === 0 ? 0 : (maxC - minC) / maxC;
    rSum += r;
    gSum += g;
    bSum += b;
  }

  const meanLum = lumSum / pixelCount;
  const saturation = satSum / pixelCount;
  const meanR = rSum / pixelCount;
  const meanG = gSum / pixelCount;
  const meanB = bSum / pixelCount;
  const rgbAvg = (meanR + meanG + meanB) / 3;
  const channelStd = Math.sqrt(
    ((meanR - rgbAvg) ** 2 + (meanG - rgbAvg) ** 2 + (meanB - rgbAvg) ** 2) / 3,
  );

  return { meanLum, saturation, meanR, meanG, meanB, channelStd };
}

export function isAgentCropAlive(data) {
  const stats = computeRoiStats(data);
  if (!stats || stats.meanLum < 58.0) return false;
  return stats.saturation > 0.20 || stats.channelStd > 22.0;
}

export function isSpikePlantedCrop(data) {
  const stats = computeRoiStats(data);
  if (!stats) return false;
  const otherChannels = Math.max(1.0, (stats.meanG + stats.meanB) / 2.0);
  return stats.meanR > 130.0 && stats.meanR / otherChannels > 1.45;
}

export function analyzeHudFrameData(readRoiData) {
  let aliveBlue = 0;
  for (const roi of BLUE_AGENT_ROIS) {
    if (isAgentCropAlive(readRoiData(roi))) aliveBlue += 1;
  }

  let aliveRed = 0;
  for (const roi of RED_AGENT_ROIS) {
    if (isAgentCropAlive(readRoiData(roi))) aliveRed += 1;
  }

  const spikePlanted = isSpikePlantedCrop(readRoiData(SPIKE_CENTER_ROI));

  let isClutch = false;
  let clutchSide = null;
  if (aliveBlue === 1 && aliveRed >= 2) {
    isClutch = true;
    clutchSide = 'BLUE';
  } else if (aliveRed === 1 && aliveBlue >= 2) {
    isClutch = true;
    clutchSide = 'RED';
  }

  return {
    alive_blue: aliveBlue,
    alive_red: aliveRed,
    alive_diff: aliveBlue - aliveRed,
    spike_planted: spikePlanted,
    is_clutch_scenario: isClutch,
    clutch_player_side: clutchSide,
    blue_score: 0,
    red_score: 0,
    confidence: 0.96,
    timestamp: new Date().toISOString(),
  };
}

function calcMatchProb(blueScore, redScore, roundProbBlue, betaMatchScore = 0.38) {
  const zMatch = betaMatchScore * (blueScore - redScore) + 0.45 * (roundProbBlue - 0.5) * 2.0;
  const zClamped = clamp(zMatch, -6.0, 6.0);
  const p = 1.0 / (1.0 + Math.exp(-zClamped));
  return round3(clamp(p, 0.01, 0.99));
}

export function predictWinProbability(state, momentum = 0.0) {
  const betaDiff = 0.62;
  const betaSpike = -0.95;

  if (state.alive_blue === 0 && state.alive_red > 0) {
    const matchBlue = calcMatchProb(state.blue_score, state.red_score, 0.01);
    return {
      round_blue: 0.01,
      round_red: 0.99,
      match_blue: matchBlue,
      match_red: round3(1.0 - matchBlue),
    };
  }

  if (state.alive_red === 0 && state.alive_blue > 0) {
    const pBlue = state.spike_planted ? 0.88 : 0.99;
    const pRed = round3(1.0 - pBlue);
    const matchBlue = calcMatchProb(state.blue_score, state.red_score, pBlue);
    return {
      round_blue: pBlue,
      round_red: pRed,
      match_blue: matchBlue,
      match_red: round3(1.0 - matchBlue),
    };
  }

  let zRound = betaDiff * (state.alive_blue - state.alive_red);
  if (state.spike_planted) zRound += betaSpike;
  zRound += 0.25 * momentum;

  const probBlueRnd = round3(clamp(1.0 / (1.0 + Math.exp(-clamp(zRound, -6.0, 6.0))), 0.01, 0.99));
  const probRedRnd = round3(1.0 - probBlueRnd);
  const matchBlue = calcMatchProb(state.blue_score, state.red_score, probBlueRnd);
  return {
    round_blue: probBlueRnd,
    round_red: probRedRnd,
    match_blue: matchBlue,
    match_red: round3(1.0 - matchBlue),
  };
}

export function evaluateHudTransition(prevState, currState, pBluePrev, pBlueCurr, analysisSeconds) {
  if (!prevState) return [];

  const events = [];
  const deltaP = Math.abs(pBlueCurr - pBluePrev);
  const now = new Date().toISOString();

  if (prevState.alive_blue === 5 && prevState.alive_red === 5 && currState.alive_blue + currState.alive_red === 9) {
    const favored = currState.alive_blue === 5 ? 'BLUE' : 'RED';
    const victim = favored === 'BLUE' ? 'RED' : 'BLUE';
    events.push({
      inflection_type: 'OPENING_PICK',
      description: `Opening Pick: ${favored} secured First Blood against ${victim}, expanding round win odds to ${Math.trunc(pBlueCurr * 100)}%.`,
      impact_score: round3(deltaP * 1.5),
      favored_team: favored,
      round_win_prob_blue: pBlueCurr,
      timestamp: now,
      analysis_seconds: analysisSeconds,
    });
  }

  if (!prevState.spike_planted && currState.spike_planted) {
    events.push({
      inflection_type: 'SPIKE_PLANTED',
      description: 'Spike Planted: Attackers armed the Spike! Defense on 45s retake timer.',
      impact_score: round3(deltaP * 1.2),
      favored_team: 'RED',
      round_win_prob_blue: pBlueCurr,
      timestamp: now,
      analysis_seconds: analysisSeconds,
    });
  }

  if (!prevState.is_clutch_scenario && currState.is_clutch_scenario) {
    const side = currState.clutch_player_side || 'BLUE';
    const oppCount = side === 'BLUE' ? currState.alive_red : currState.alive_blue;
    events.push({
      inflection_type: 'CLUTCH_IN_PROGRESS',
      description: `Clutch Scenario: 1v${oppCount} situation for ${side}! High pressure tactical engagement.`,
      impact_score: round3(0.25 + deltaP),
      favored_team: side,
      round_win_prob_blue: pBlueCurr,
      timestamp: now,
      analysis_seconds: analysisSeconds,
    });
  }

  if (deltaP >= 0.20 && events.length === 0) {
    const favored = pBlueCurr > pBluePrev ? 'BLUE' : 'RED';
    events.push({
      inflection_type: 'MAN_ADVANTAGE_SWING',
      description: `Man Advantage Surge: ${favored} eliminated multiple opponents (${currState.alive_blue}v${currState.alive_red}).`,
      impact_score: round3(deltaP),
      favored_team: favored,
      round_win_prob_blue: pBlueCurr,
      timestamp: now,
      analysis_seconds: analysisSeconds,
    });
  }

  return events;
}

export function createVideoHudSampler() {
  const canvas = document.createElement('canvas');
  canvas.width = HUD_STRIP_WIDTH;
  canvas.height = HUD_STRIP_HEIGHT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  return function sampleVideoFrame(video) {
    if (!ctx || !video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      return null;
    }

    const sourceStripHeight = Math.min(
      video.videoHeight,
      (video.videoHeight * HUD_STRIP_HEIGHT) / FULL_FRAME_HEIGHT,
    );
    ctx.drawImage(
      video,
      0,
      0,
      video.videoWidth,
      sourceStripHeight,
      0,
      0,
      HUD_STRIP_WIDTH,
      HUD_STRIP_HEIGHT,
    );

    return analyzeHudFrameData(([x1, y1, x2, y2]) => {
      const px1 = Math.trunc(x1 * HUD_STRIP_WIDTH);
      const py1 = Math.trunc(y1 * FULL_FRAME_HEIGHT);
      const width = Math.max(1, Math.trunc(x2 * HUD_STRIP_WIDTH) - px1);
      const height = Math.max(1, Math.trunc(y2 * FULL_FRAME_HEIGHT) - py1);
      return ctx.getImageData(px1, py1, width, height).data;
    });
  };
}

export function buildScanTimestamps(duration, stepSeconds = 3) {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const step = Math.max(0.5, stepSeconds);
  const times = [];
  for (let t = 0; t < duration; t += step) {
    times.push(Number(t.toFixed(2)));
  }
  return times;
}

function waitForVideoReady(video, signal) {
  if (video.readyState >= 2 && Number.isFinite(video.duration) && video.duration > 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const onReady = () => {
      if (video.readyState >= 2 && Number.isFinite(video.duration) && video.duration > 0) {
        cleanup();
        resolve();
      }
    };
    const onError = () => {
      cleanup();
      reject(new Error('This video could not be decoded by your browser. Try an MP4 or WebM file.'));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Scan aborted', 'AbortError'));
    };
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('error', onError);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function seekVideoTo(video, targetTime, signal) {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Scan aborted', 'AbortError'));
  }
  if (Math.abs(video.currentTime - targetTime) < 0.01 && video.readyState >= 2) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Failed while seeking through the video.'));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Scan aborted', 'AbortError'));
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    video.currentTime = targetTime;
  });
}

export async function scanVideoFile({ src, stepSeconds = 3, onProgress, signal }) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = src;

  const sampler = createVideoHudSampler();
  let prevHud = null;
  let prevProb = 0.5;
  let events = [];
  let lastEmit = 0;

  try {
    await waitForVideoReady(video, signal);
    const duration = video.duration;
    const timestamps = buildScanTimestamps(duration, stepSeconds);
    const maxSeek = Math.max(0, duration - 0.05);

    for (let i = 0; i < timestamps.length; i += 1) {
      if (signal?.aborted) throw new DOMException('Scan aborted', 'AbortError');
      const timestamp = timestamps[i];
      await seekVideoTo(video, Math.min(timestamp, maxSeek), signal);
      const hudState = sampler(video);
      if (!hudState) continue;

      const probability = predictWinProbability(hudState);
      const newEvents = evaluateHudTransition(prevHud, hudState, prevProb, probability.round_blue, timestamp);
      prevHud = hudState;
      prevProb = probability.round_blue;
      if (newEvents.length) {
        events = [...newEvents.slice().reverse(), ...events].slice(0, 500);
      }

      const now = performance.now();
      const isLast = i === timestamps.length - 1;
      if (isLast || newEvents.length > 0 || now - lastEmit >= 120) {
        lastEmit = now;
        onProgress?.({
          analysisSeconds: timestamp,
          duration,
          scannedFrames: i + 1,
          totalFrames: timestamps.length,
          hudState,
          winProbability: probability,
          inflectionEvents: events,
        });
      }
    }
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
}
