import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

async function loadModule(path, dependencies = {}) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const code = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 });
  const exports = {};
  new Function('require', 'exports', code)((name) => {
    if (!(name in dependencies)) throw new Error(`Unexpected module: ${name}`);
    return dependencies[name];
  }, exports);
  return exports;
}

const audio = await loadModule('../src/utils/audio.ts');

test('audio keys encode the recorded container and validate strictly', () => {
  const webm = audio.audioKeyFor('audio/webm;codecs=opus', 'abc-123');
  const m4a = audio.audioKeyFor('audio/mp4', 'abc-123');
  assert.equal(webm, 'audio:webm:abc-123');
  assert.equal(m4a, 'audio:m4a:abc-123');
  assert.equal(audio.isAudioKey(webm), true);
  assert.equal(audio.isAudioKey(m4a), true);
  assert.equal(audio.isAudioKey('img:abc-123'), false);
  assert.equal(audio.isAudioKey('audio:mp3:abc-123'), false);
  assert.equal(audio.audioFormatFromKey(m4a), 'm4a');
  assert.equal(audio.audioMimeTypeForKey(webm), 'audio/webm');
  assert.equal(audio.audioMimeTypeForKey(m4a), 'audio/mp4');
});

test('time formatting keeps the familiar recorder shape', () => {
  assert.equal(audio.formatAudioTime(0), '0:00');
  assert.equal(audio.formatAudioTime(7.8), '0:07');
  assert.equal(audio.formatAudioTime(83), '1:23');
  assert.equal(audio.formatAudioTime(3723), '1:02:03');
  assert.equal(audio.formatAudioTime(Number.NaN), '0:00');
});

test('peak downsampling keeps the loudest sample per bucket and normalises', () => {
  const samples = new Float32Array(480);
  samples[10] = 0.5;
  samples[100] = -1;
  samples[250] = 0.25;
  const peaks = audio.downsampleAudioPeaks(samples, 96);
  assert.equal(peaks.length, 96);
  assert.ok(peaks.every((value) => value > 0 && value <= 1));
  const max = Math.max(...peaks);
  assert.ok(Math.abs(max - 1) < 1e-6);
});

test('empty audio falls back safely and peak imports are clamped', () => {
  assert.deepEqual(audio.downsampleAudioPeaks(new Float32Array(0)), []);
  const clamped = audio.clampAudioPeaks([2, -1, 0.4, Number.NaN, 'x'], 32);
  assert.deepEqual(clamped, [1, 0, 0.4]);
  const fallback = audio.clampAudioPeaks(null);
  assert.ok(fallback.length > 8);
  assert.ok(fallback.every((value) => value >= 0 && value <= 1));
});

test('synthetic fallback waveforms are deterministic and distinguishable', () => {
  assert.deepEqual(audio.syntheticAudioPeaks(4), audio.syntheticAudioPeaks(4));
  assert.notDeepEqual(audio.syntheticAudioPeaks(4), audio.syntheticAudioPeaks(9));
});

test('default names include a readable recording time', () => {
  const name = audio.defaultAudioNoteName(new Date('2026-12-12T14:07:00'));
  assert.ok(name.startsWith('Audio note · '));
  assert.ok(name.length > 'Audio note · '.length);
});
