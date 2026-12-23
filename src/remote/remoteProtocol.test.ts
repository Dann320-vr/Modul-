import assert from 'node:assert/strict';
import test from 'node:test';
import { parseRemoteCommand } from './remoteProtocol';

test('parseRemoteCommand validates and clamps numeric Android control commands', () => {
  assert.deepEqual(parseRemoteCommand({ action: 'play' }), { action: 'play' });
  assert.deepEqual(parseRemoteCommand({ action: 'setBpm', bpm: 999 }), {
    action: 'setBpm',
    bpm: 400,
  });
  assert.deepEqual(parseRemoteCommand({ action: 'setVolume', volume: -0.4 }), {
    action: 'setVolume',
    volume: 0,
  });
  assert.deepEqual(parseRemoteCommand({ action: 'noteOn', note: 48, velocity: 2 }), {
    action: 'noteOn',
    note: 48,
    velocity: 1,
  });
  assert.deepEqual(parseRemoteCommand({ action: 'triggerKey', note: 60 }), {
    action: 'triggerKey',
    note: 60,
    durationMs: 320,
  });
});

test('parseRemoteCommand rejects unknown or malformed payloads cleanly', () => {
  assert.equal(parseRemoteCommand(null), null);
  assert.equal(parseRemoteCommand({ action: 'rm_rf' }), null);
  assert.equal(parseRemoteCommand({ action: 'selectSong', songId: '' }), null);
  assert.equal(parseRemoteCommand({ action: 'setVoiceMode', voiceMode: 'invalid' }), null);
  assert.equal(parseRemoteCommand({ action: 'setBpm', bpm: 'fast' }), null);
});
