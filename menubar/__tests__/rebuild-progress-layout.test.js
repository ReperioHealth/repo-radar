'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

const activeRepo = 'ReperioHealth-Clinical-Platform-Engineering/reperio-telehealth-monorepo';
const queuedRepo = 'ReperioHealth/another-repo';

if (process.versions.electron) {
  const { app, BrowserWindow } = require('electron');
  app.setPath('userData', process.argv[2]);
  app.whenReady().then(async () => {
    app.dock?.hide();
    const window = new BrowserWindow({
      width: 900, height: 600, show: false,
      webPreferences: { nodeIntegration: true, contextIsolation: false },
    });
    try {
      await window.loadFile(path.join(__dirname, '../renderer/index.html'));
      const layout = await window.webContents.executeJavaScript(`(${measureLayout})(${JSON.stringify(activeRepo)}, ${JSON.stringify(queuedRepo)})`);
      assert.equal(window.getBounds().width, 900);
      assert.equal(layout.gridOverflow, 0, 'the grid has no horizontal overflow');
      assert.equal(layout.waiting.text, `Waiting for ${activeRepo} full rebuild`);
      assert.equal(layout.resumed.text, 'Chunk 888888 of 999999 · 0 min elapsed · Resumed · 888888 saved chunks');
      for (const status of [layout.waiting, layout.resumed]) {
        assert.ok(status.lines > 1, `expected wrapped lines for "${status.text}"`);
        assert.equal(status.belowTitle, true);
        assert.equal(status.fullWidth, true);
        assert.equal(status.contained, true, 'every rendered line fits in the status and card');
        assert.equal(status.overflow, 0, 'the status has no horizontal overflow');
      }
    } finally {
      window.destroy();
    }
    app.exit(0);
  }).catch((err) => {
    console.error(err);
    app.exit(1);
  });
} else {
  const fs = require('node:fs');
  const os = require('node:os');
  const { execFileSync } = require('node:child_process');
  const test = require('node:test');

  test('full rebuild status wraps inside all three grid tracks at 900 px in hidden Electron', (t) => {
    let electron = process.env.REPO_RADAR_TEST_ELECTRON;
    if (!electron) {
      try {
        electron = require('electron');
      } catch (err) {
        if (err.code !== 'MODULE_NOT_FOUND') throw err;
        return t.skip('bundled Electron is unavailable');
      }
    }
    if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
      return t.skip('hidden Electron requires a display server such as Xvfb on Linux');
    }
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-progress-layout-'));
    t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
    execFileSync(electron, [__filename, profile], { timeout: 20_000 });
  });
}

function measureLayout(activeRepo, queuedRepo) {
  const { ipcRenderer } = require('electron');
  const repos = [activeRepo, queuedRepo, 'ReperioHealth/third-repo'].map((name) => ({ name, color: 'cyan' }));
  ipcRenderer.emit('sync-started', {}, { total: repos.length, repos });
  ipcRenderer.emit('rebuild-progress', {}, {
    attemptId: 'layout', channel: 'dev', repo: activeRepo, stage: 'chunks', chunk: 888888,
    chunkTotal: 999999, savedChunks: 888888, startedAt: Date.now() / 1000, queuedRepos: [queuedRepo],
  });
  const grid = document.getElementById('repos-list');

  function measure(repo) {
    const card = document.getElementById(`repo-${repo}`);
    const title = card.querySelector('.repo-progress-name').getBoundingClientRect();
    const status = card.querySelector('.repo-progress-status');
    const bounds = status.getBoundingClientRect();
    const cardBounds = card.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(status);
    const rects = Array.from(range.getClientRects());
    return {
      text: status.innerText,
      lines: new Set(rects.map((rect) => rect.top)).size,
      belowTitle: bounds.top >= title.bottom,
      fullWidth: bounds.left === title.left && bounds.right === title.right,
      overflow: status.scrollWidth - status.clientWidth,
      contained: rects.every((rect) => [bounds, cardBounds].every((outer) =>
        rect.left >= outer.left && rect.right <= outer.right
        && rect.top >= outer.top && rect.bottom <= outer.bottom)),
    };
  }

  return {
    gridOverflow: grid.scrollWidth - grid.clientWidth,
    waiting: measure(queuedRepo),
    resumed: measure(activeRepo),
  };
}
