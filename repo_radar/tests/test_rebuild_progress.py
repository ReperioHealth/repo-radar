import json
import os
import stat

from repo_radar.modes import sync
from repo_radar.rebuild_progress import RebuildProgress
from repo_radar.tests.test_incremental_metadata import (
    FULL, FULL_REPLY, GEMINI, REPO_CONFIG, FileCounts, GeminiFake, _ctx, _sync_args,
    gemini_text, offline, setup_pristine,
)


def _metadata_worker(monkeypatch, tmp_path):
    setup_pristine(monkeypatch, tmp_path)
    monkeypatch.setattr(sync, 'get_ai_model', lambda: GEMINI)
    task = (REPO_CONFIG, 'app-abc1234', None, 'app', 'cyan', 1)
    config = tmp_path / 'config'
    progress = RebuildProgress(config, 'test-attempt', 'dev', 1234.5)

    def run(tokens):
        ctx, _events = _ctx()
        sync.generate_repo_metadata(task, FileCounts(tokens), _sync_args(regenerate_metadata=True), ctx,
                                    rebuild_progress=progress, queued_repos=('o/next',))
        return ctx.stats

    return config / 'rebuild-progress-dev.json', run


def test_rebuild_progress_is_private_exact_and_cleared_on_failure_and_success(monkeypatch, tmp_path):
    path, run = _metadata_worker(monkeypatch, tmp_path)
    snapshots = []
    fail_second = True

    def reply(_stage, prompt):
        snapshots.append(json.loads(path.read_text()))
        snapshots.append(stat.S_IMODE(path.stat().st_mode))
        if fail_second and '(chunk 2/3)' in prompt:
            return gemini_text('partial analysis', finish='MAX_TOKENS')
        return FULL_REPLY if 'Please synthesize' in prompt else 'saved chunk text'

    GeminiFake(monkeypatch, reply)
    assert run(30_000)['errors'] == 1
    assert not path.exists()
    fail_second = False
    assert run(30_000)['metadata_generated'] == 1
    assert not path.exists()

    expected = {
        'attemptId': 'test-attempt', 'channel': 'dev', 'repo': FULL,
        'stage': 'chunks', 'chunk': 1, 'chunkTotal': 3, 'savedChunks': 0,
        'startedAt': 1234.5, 'queuedRepos': ['o/next'],
    }
    assert snapshots[::2] == [
        expected, {**expected, 'chunk': 2},
        {**expected, 'chunk': 2, 'savedChunks': 1},
        {**expected, 'chunk': 3, 'savedChunks': 1},
        {**expected, 'stage': 'combining', 'chunk': 3, 'savedChunks': 1},
    ]
    assert snapshots[1::2] == [0o600] * 5


def test_rebuild_progress_write_error_does_not_fail_metadata(monkeypatch, tmp_path, caplog):
    path, run = _metadata_worker(monkeypatch, tmp_path)
    replace = os.replace

    def unavailable(source, dest):
        if dest == path:
            raise PermissionError('progress write unavailable')
        return replace(source, dest)

    monkeypatch.setattr(os, 'replace', unavailable)
    GeminiFake(monkeypatch, lambda _stage, _prompt: FULL_REPLY)
    stats = run(500)
    assert (stats['metadata_generated'], stats['errors']) == (1, 0)
    assert not path.exists()
    assert list(path.parent.iterdir()) == []
    assert caplog.text.count('Could not write rebuild progress') == 1
