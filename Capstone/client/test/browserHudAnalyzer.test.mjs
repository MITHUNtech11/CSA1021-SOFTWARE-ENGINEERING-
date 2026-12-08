import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeHudFrameData,
  buildScanTimestamps,
  buildVideoAnalyticsReport,
  detectCusumChangePoints,
  detectPeltSegments,
  evaluateHudTransition,
  isAgentCropAlive,
  isSpikePlantedCrop,
  predictWinProbability,
} from '../src/browserHudAnalyzer.js';

function makeRgbaBlock(r, g, b, pixels = 16) {
  const data = new Uint8ClampedArray(pixels * 4);
  for (let i = 0; i < pixels; i += 1) {
    const offset = i * 4;
    data[offset] = r;
    data[offset + 1] = g;
    data[offset + 2] = b;
    data[offset + 3] = 255;
  }
  return data;
}

test('agent and spike crop classifiers match HUD thresholds', () => {
  assert.equal(isAgentCropAlive(makeRgbaBlock(35, 175, 225)), true);
  assert.equal(isAgentCropAlive(makeRgbaBlock(235, 95, 45)), true);
  assert.equal(isAgentCropAlive(makeRgbaBlock(35, 38, 45)), false);
  assert.equal(isAgentCropAlive(makeRgbaBlock(110, 110, 110)), false);

  assert.equal(isSpikePlantedCrop(makeRgbaBlock(225, 25, 35)), true);
  assert.equal(isSpikePlantedCrop(makeRgbaBlock(20, 25, 35)), false);
});

test('analyzeHudFrameData extracts alive counts, spike, and clutch state', () => {
  const frame = analyzeHudFrameData(([x1]) => {
    const px = Math.round(x1 * 1920);
    // Blue agent 0 alive (x=80), rest dead
    if (px === 80) return makeRgbaBlock(35, 175, 225);
    if (px < 500) return makeRgbaBlock(35, 38, 45);
    // Center spike planted (x=935)
    if (px === 935) return makeRgbaBlock(225, 25, 35);
    // Red agents 0 and 1 alive (x=1520, 1585), rest dead
    if (px === 1520 || px === 1585) return makeRgbaBlock(235, 95, 45);
    return makeRgbaBlock(35, 38, 45);
  });

  assert.equal(frame.alive_blue, 1);
  assert.equal(frame.alive_red, 2);
  assert.equal(frame.alive_diff, -1);
  assert.equal(frame.spike_planted, true);
  assert.equal(frame.is_clutch_scenario, true);
  assert.equal(frame.clutch_player_side, 'BLUE');
});

test('predictWinProbability and evaluateHudTransition match tactical model', () => {
  const opening = { alive_blue: 5, alive_red: 5, spike_planted: false, is_clutch_scenario: false, blue_score: 0, red_score: 0 };
  const firstBlood = { alive_blue: 5, alive_red: 4, spike_planted: false, is_clutch_scenario: false, blue_score: 0, red_score: 0 };
  const plantedClutch = { alive_blue: 1, alive_red: 2, spike_planted: true, is_clutch_scenario: true, clutch_player_side: 'BLUE', blue_score: 0, red_score: 0 };

  const pOpen = predictWinProbability(opening);
  assert.equal(pOpen.round_blue, 0.5);
  assert.equal(pOpen.round_red, 0.5);

  const pFb = predictWinProbability(firstBlood);
  assert.equal(pFb.round_blue, 0.65);
  assert.equal(pFb.round_red, 0.35);

  const fbEvents = evaluateHudTransition(opening, firstBlood, pOpen.round_blue, pFb.round_blue, 3);
  assert.equal(fbEvents.length, 1);
  assert.equal(fbEvents[0].inflection_type, 'OPENING_PICK');
  assert.equal(fbEvents[0].analysis_seconds, 3);

  const pClutch = predictWinProbability(plantedClutch);
  assert.equal(pClutch.round_blue, 0.172);
  const clutchEvents = evaluateHudTransition(firstBlood, plantedClutch, pFb.round_blue, pClutch.round_blue, 10);
  assert.deepEqual(
    clutchEvents.map((e) => e.inflection_type),
    ['SPIKE_PLANTED', 'CLUTCH_IN_PROGRESS'],
  );

  assert.equal(
    predictWinProbability({ alive_blue: 1, alive_red: 0, spike_planted: true, blue_score: 0, red_score: 0 }).round_blue,
    0.88,
  );
  assert.equal(
    predictWinProbability({ alive_blue: 0, alive_red: 2, spike_planted: false, blue_score: 0, red_score: 0 }).round_blue,
    0.01,
  );
});

test('buildScanTimestamps steps cleanly across long durations', () => {
  assert.deepEqual(buildScanTimestamps(0, 3), []);
  assert.deepEqual(buildScanTimestamps(10, 3), [0, 3, 6, 9]);
  assert.equal(buildScanTimestamps(2041.7, 3).length, 681);
});

test('detectCusumChangePoints, detectPeltSegments, and buildVideoAnalyticsReport produce Analysis dashboard data', () => {
  const series = [0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.85, 0.85, 0.85, 0.85, 0.85, 0.85];
  const segments = detectPeltSegments(series, { penalty: 0.08, minSize: 3 });
  assert.deepEqual(segments, [6]);

  const cps = detectCusumChangePoints(series, { allowanceK: 0.3, thresholdH: 1.5 });
  assert.ok(cps.length >= 1);
  assert.equal(cps[0].algorithm, 'CUSUM');

  const samples = series.map((prob, i) => {
    const blueAlive = prob > 0.5 ? 5 : 2;
    const redAlive = prob > 0.5 ? 2 : 5;
    const prev = i > 0 ? (series[i - 1] > 0.5 ? 5 : 2) : blueAlive;
    const events = i === 6 ? [{
      inflection_type: 'MAN_ADVANTAGE_SWING',
      description: 'Man Advantage Surge: BLUE eliminated multiple opponents (5v2).',
      impact_score: 0.65,
      favored_team: 'BLUE',
      round_win_prob_blue: prob,
      timestamp: '2026-12-08T00:00:00Z',
      analysis_seconds: i * 3,
    }] : [];
    return {
      analysisSeconds: i * 3,
      hudState: {
        alive_blue: blueAlive,
        alive_red: redAlive,
        alive_diff: blueAlive - redAlive,
        spike_planted: i >= 6 && i <= 8,
        is_clutch_scenario: false,
        clutch_player_side: null,
      },
      winProbability: { round_blue: prob, round_red: Number((1 - prob).toFixed(3)) },
      events: prev !== blueAlive ? events : events,
    };
  });

  const report = buildVideoAnalyticsReport(samples, 'Sentinals_vs_fnatic.mp4');
  assert.equal(report.videoName, 'Sentinals_vs_fnatic.mp4');
  assert.equal(report.samplesCount, 12);
  assert.equal(report.ticks.length, 12);
  assert.equal(report.predictions.length, 12);
  assert.deepEqual(report.peltSegments, [6]);
  assert.equal(report.predictions[6].is_inflection_point, true);
  assert.equal(report.predictions[6].inflection_category, 'MAN_ADVANTAGE_SWING');
  assert.equal(report.spikePlants, 1);
});
