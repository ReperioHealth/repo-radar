'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const syncState = require('../sync-state');
const { sendRebuildProgress } = require('../rebuild-progress');

test('only a progress file for the current live attempt and channel is forwarded', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-rebuild-progress-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'rebuild-progress-dev.json');
  const status = {};
  const ctx = { channel: 'dev', ownerState: () => 'busy' };
  syncState.begin(status, 'dev', 'current');
  const view = () => syncState.resolve(status, ctx).view;
  const messages = [];
  const webContents = { send: (...message) => messages.push(message) };
  const valid = {
    attemptId: 'current', channel: 'dev', repo: 'o/app', stage: 'chunks',
    chunk: 2, chunkTotal: 3, savedChunks: 1, startedAt: 1234.5, queuedRepos: ['o/next'],
  };

  function forward(progress) {
    fs.writeFileSync(file, JSON.stringify(progress));
    sendRebuildProgress(webContents, file, ctx.channel, view());
  }

  forward({ ...valid, attemptId: 'previous' });
  forward({ ...valid, channel: 'stable' });
  forward({ ...valid, checkpointText: 'private' });
  fs.unlinkSync(file);
  sendRebuildProgress(webContents, file, ctx.channel, view());
  ctx.ownerState = () => 'free';
  forward(valid);
  assert.deepEqual(messages, [
    ['rebuild-progress', null], ['rebuild-progress', null],
    ['rebuild-progress', valid], ['rebuild-progress', null], ['rebuild-progress', null],
  ]);
});
