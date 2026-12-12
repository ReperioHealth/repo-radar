'use strict';

const fs = require('node:fs');

function readRebuildProgress(file, channel, view) {
  if (!view?.live || !view.attemptId || !channel) return null;
  try {
    const { attemptId, channel: writtenChannel, repo, stage, chunk, chunkTotal,
      savedChunks, startedAt, queuedRepos } = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (attemptId !== view.attemptId || writtenChannel !== channel
      || !['chunks', 'combining', 'single'].includes(stage)
      || typeof repo !== 'string' || !repo
      || !Number.isSafeInteger(chunk) || chunk < 1
      || !Number.isSafeInteger(chunkTotal) || chunkTotal < chunk
      || !Number.isSafeInteger(savedChunks) || savedChunks < 0 || savedChunks > chunkTotal
      || !Number.isFinite(startedAt) || startedAt <= 0
      || !Array.isArray(queuedRepos) || !queuedRepos.every((name) => typeof name === 'string' && name)) {
      return null;
    }
    return { attemptId, channel, repo, stage, chunk, chunkTotal, savedChunks, startedAt, queuedRepos };
  } catch {
    return null;
  }
}

function sendRebuildProgress(webContents, file, channel, view) {
  // Null clears any previous progress when the file disappears or the attempt ends.
  webContents.send('rebuild-progress', readRebuildProgress(file, channel, view));
}

module.exports = { sendRebuildProgress };
