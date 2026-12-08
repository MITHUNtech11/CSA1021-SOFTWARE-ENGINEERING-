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

export function detectCusumChangePoints(values, { allowanceK = 0.5, thresholdH = 2.5 } = {}) {
  if (!values.length) return [];
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  const std = Math.max(Math.sqrt(variance), 1e-4);

  let sPlus = 0;
  let sMinus = 0;
  const records = [];

  for (let seq = 0; seq < values.length; seq += 1) {
    const z = (values[seq] - mean) / std;
    sPlus = Math.max(0, sPlus + z - allowanceK);
    sMinus = Math.max(0, sMinus - z - allowanceK);

    if (sPlus > thresholdH) {
      const confidence = Math.min(0.99, 1 - Math.exp(-sPlus / thresholdH));
      records.push({
        tick_sequence: seq,
        algorithm: 'CUSUM',
        change_type: 'CUSUM_MOMENTUM_SURGE',
        score: round3(sPlus),
        confidence: round3(confidence),
      });
      sPlus = 0;
    } else if (sMinus > thresholdH) {
      const confidence = Math.min(0.99, 1 - Math.exp(-sMinus / thresholdH));
      records.push({
        tick_sequence: seq,
        algorithm: 'CUSUM',
        change_type: 'CUSUM_MOMENTUM_COLLAPSE',
        score: round3(sMinus),
        confidence: round3(confidence),
      });
      sMinus = 0;
    }
  }
  return records;
}

export function detectPeltSegments(values, { penalty = 0.08, minSize = 3 } = {}) {
  const n = values.length;
  if (n < 2 * minSize) return [];

  const mean = values.reduce((acc, v) => acc + v, 0) / n;
  const sums = new Float64Array(n + 1);
  const squares = new Float64Array(n + 1);
  for (let i = 0; i < n; i += 1) {
    const c = values[i] - mean;
    sums[i + 1] = sums[i] + c;
    squares[i + 1] = squares[i] + c * c;
  }

  const costs = new Float64Array(n + 1).fill(Infinity);
  costs[0] = -penalty;
  const previous = new Int32Array(n + 1);
  const candidates = new Map();

  for (let end = minSize; end <= n; end += 1) {
    const start = end - minSize;
    if (Number.isFinite(costs[start])) candidates.set(start, n + 1);
    for (const [key, expires] of candidates.entries()) {
      if (expires <= end) candidates.delete(key);
    }

    let bestStart = 0;
    let bestCost = Infinity;
    const unpenalizedByStart = [];
    for (const s of candidates.keys()) {
      const len = end - s;
      const segCost = squares[end] - squares[s] - ((sums[end] - sums[s]) ** 2) / len;
      const unpenalized = costs[s] + Math.max(0, segCost);
      unpenalizedByStart.push([s, unpenalized]);
      if (unpenalized < bestCost) {
        bestCost = unpenalized;
        bestStart = s;
      }
    }

    costs[end] = bestCost + penalty;
    previous[end] = bestStart;

    for (const [s, unpenalized] of unpenalizedByStart) {
      if (unpenalized > costs[end] + 1e-9) {
        candidates.set(s, Math.min(candidates.get(s), end + minSize));
      }
    }
  }

  const boundaries = [];
  let cursor = previous[n];
  while (cursor > 0) {
    boundaries.push(cursor);
    cursor = previous[cursor];
  }
  return boundaries.reverse();
}

export function buildVideoAnalyticsReport(samples, videoName = 'Local video') {
  if (!samples || !samples.length) return null;

  const targetBuckets = 32;
  const bucketSize = Math.max(1, Math.ceil(samples.length / targetBuckets));
  const windows = [];

  let blueElims = 0;
  let redElims = 0;
  let blueOpenings = 0;
  let redOpenings = 0;
  let blueClutches = 0;
  let redClutches = 0;
  let spikePlants = 0;
  let blueAdvFrames = 0;
  let redAdvFrames = 0;
  let blueAliveSum = 0;
  let redAliveSum = 0;
  let prevSampleHud = null;

  for (let start = 0; start < samples.length; start += bucketSize) {
    const slice = samples.slice(start, start + bucketSize);
    let probBlueSum = 0;
    let aliveDiffSum = 0;
    const windowEvents = [];

    for (const sample of slice) {
      const { hudState, winProbability, events } = sample;
      probBlueSum += winProbability.round_blue;
      aliveDiffSum += hudState.alive_diff;
      blueAliveSum += hudState.alive_blue;
      redAliveSum += hudState.alive_red;
      if (hudState.alive_diff > 0) blueAdvFrames += 1;
      else if (hudState.alive_diff < 0) redAdvFrames += 1;

      if (prevSampleHud) {
        const isFullReset = hudState.alive_blue === 5 && hudState.alive_red === 5;
        if (!isFullReset) {
          if (hudState.alive_red < prevSampleHud.alive_red) {
            blueElims += prevSampleHud.alive_red - hudState.alive_red;
          }
          if (hudState.alive_blue < prevSampleHud.alive_blue) {
            redElims += prevSampleHud.alive_blue - hudState.alive_blue;
          }
        }
        if (!prevSampleHud.spike_planted && hudState.spike_planted) {
          spikePlants += 1;
        }
        if (!prevSampleHud.is_clutch_scenario && hudState.is_clutch_scenario) {
          if (hudState.clutch_player_side === 'BLUE') blueClutches += 1;
          else if (hudState.clutch_player_side === 'RED') redClutches += 1;
        }
      }
      prevSampleHud = hudState;

      for (const ev of events || []) {
        windowEvents.push(ev);
        if (ev.inflection_type === 'OPENING_PICK') {
          if (ev.favored_team === 'BLUE') blueOpenings += 1;
          else redOpenings += 1;
        }
      }
    }

    const totalSamplesSoFar = Math.min(samples.length, start + slice.length);
    const avgProbBlue = round3(probBlueSum / slice.length);
    const avgProbRed = round3(1 - avgProbBlue);
    const avgAliveDiff = Number((aliveDiffSum / slice.length).toFixed(2));
    const momentum = Number(clamp((avgProbBlue - 0.5) * 2, -1, 1).toFixed(2));
    const startSec = slice[0].analysisSeconds;
    const endSec = slice[slice.length - 1].analysisSeconds;
    const topEvent = windowEvents.reduce(
      (best, ev) => (!best || ev.impact_score > best.impact_score ? ev : best),
      null,
    );

    const maxElims = Math.max(1, blueElims, redElims);
    const maxObjectives = Math.max(1, blueOpenings + blueClutches, redOpenings + redClutches + spikePlants);
    const maxClutches = Math.max(1, blueClutches, redClutches);

    windows.push({
      seq: windows.length,
      startSec,
      endSec,
      avgProbBlue,
      avgProbRed,
      avgAliveDiff,
      momentum,
      topEvent,
      windowEvents,
      blueTeam: {
        team_name: 'Blue side',
        total_gold: blueAdvFrames,
        total_kills: blueElims,
        turrets_destroyed: totalSamplesSoFar ? Math.round((blueAdvFrames / totalSamplesSoFar) * 100) : 0,
        dragons: blueOpenings,
        barons: blueClutches,
        vision_score: totalSamplesSoFar ? Math.round((blueAliveSum / (totalSamplesSoFar * 5)) * 100) : 0,
        eliminations: blueElims,
        maxEliminations: maxElims,
        advantageRate: totalSamplesSoFar ? blueAdvFrames / totalSamplesSoFar : 0,
        objectiveEvents: blueOpenings + blueClutches,
        maxObjectives,
        survivalRate: totalSamplesSoFar ? blueAliveSum / (totalSamplesSoFar * 5) : 0,
        clutches: blueClutches,
        maxClutches,
      },
      redTeam: {
        team_name: 'Red side',
        total_gold: redAdvFrames,
        total_kills: redElims,
        turrets_destroyed: totalSamplesSoFar ? Math.round((redAdvFrames / totalSamplesSoFar) * 100) : 0,
        dragons: redOpenings,
        barons: redClutches,
        vision_score: totalSamplesSoFar ? Math.round((redAliveSum / (totalSamplesSoFar * 5)) * 100) : 0,
        eliminations: redElims,
        maxEliminations: maxElims,
        advantageRate: totalSamplesSoFar ? redAdvFrames / totalSamplesSoFar : 0,
        objectiveEvents: redOpenings + redClutches + spikePlants,
        maxObjectives,
        survivalRate: totalSamplesSoFar ? redAliveSum / (totalSamplesSoFar * 5) : 0,
        clutches: redClutches,
        maxClutches,
      },
    });
  }

  const ticks = windows.map((w) => ({
    match_id: videoName,
    sequence_id: w.seq,
    start_time_seconds: w.startSec,
    game_time_seconds: w.endSec,
    gold_diff: Math.round(w.avgAliveDiff * 1000),
    alive_diff: w.avgAliveDiff,
    blue_team: w.blueTeam,
    red_team: w.redTeam,
  }));

  const predictions = windows.map((w) => ({
    tick_sequence: w.seq,
    game_time_seconds: w.endSec,
    win_probability_blue: w.avgProbBlue,
    win_probability_red: w.avgProbRed,
    momentum_score: w.momentum,
    is_inflection_point: Boolean(w.topEvent),
    inflection_category: w.topEvent?.inflection_type || null,
    turning_point_impact_score: w.topEvent?.impact_score ?? 0,
    explanation: w.topEvent?.description || '',
  }));

  const probSeries = windows.map((w) => w.avgProbBlue);
  const changePoints = detectCusumChangePoints(probSeries);
  const peltSegments = detectPeltSegments(probSeries);

  return {
    videoName,
    samplesCount: samples.length,
    spikePlants,
    ticks,
    predictions,
    changePoints,
    peltSegments,
    totalRounds: windows.length,
    processedRounds: windows.length,
    blueName: 'Blue side',
    redName: 'Red side',
  };
}

export async function scanVideoFile({ src, fileName = 'Local video', stepSeconds = 3, onProgress, signal }) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = src;

  const sampler = createVideoHudSampler();
  let prevHud = null;
  let prevProb = 0.5;
  let events = [];
  const samples = [];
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
      samples.push({
        analysisSeconds: timestamp,
        hudState,
        winProbability: probability,
        events: newEvents,
      });
      if (newEvents.length) {
        events = [...newEvents.slice().reverse(), ...events].slice(0, 500);
      }

      const now = performance.now();
      const isLast = i === timestamps.length - 1;
      if (isLast || newEvents.length > 0 || now - lastEmit >= 150) {
        lastEmit = now;
        onProgress?.({
          analysisSeconds: timestamp,
          duration,
          scannedFrames: i + 1,
          totalFrames: timestamps.length,
          hudState,
          winProbability: probability,
          inflectionEvents: events,
          report: buildVideoAnalyticsReport(samples, fileName),
        });
      }
    }
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
}
