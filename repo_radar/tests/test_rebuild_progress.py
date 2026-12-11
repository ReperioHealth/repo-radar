import json
import os
import stat
from types import SimpleNamespace

import pytest

from repo_radar import summary_pipeline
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
    progress = RebuildProgress(config, 'test-attempt', 'dev', clock=lambda: 1234.5)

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


@pytest.mark.parametrize('error_type', [PermissionError, RuntimeError])
def test_rebuild_progress_write_error_does_not_fail_metadata(monkeypatch, tmp_path, caplog, error_type):
    path, run = _metadata_worker(monkeypatch, tmp_path)
    replace = os.replace

    def unavailable(source, dest):
        if dest == path:
            raise error_type('progress write unavailable')
        return replace(source, dest)

    monkeypatch.setattr(os, 'replace', unavailable)
    GeminiFake(monkeypatch, lambda _stage, _prompt: FULL_REPLY)
    stats = run(500)
    assert (stats['metadata_generated'], stats['errors']) == (1, 0)
    assert not path.exists()
    assert list(path.parent.iterdir()) == []
    assert caplog.text.count('Could not write rebuild progress') == 1


def test_started_at_is_captured_when_each_rebuild_starts(tmp_path):
    stamps = [1_700_000_000.0, 1_700_000_900.0]
    calls = []

    def clock():
        calls.append('tick')
        return stamps[len(calls) - 1]

    progress = RebuildProgress(str(tmp_path), 'test-attempt', 'dev', clock=clock)
    assert calls == []
    path = tmp_path / 'rebuild-progress-dev.json'
    stages = (
        ('chunks', 1, 3, 0),
        ('chunks', 2, 3, 1),
        ('chunks', 3, 3, 1),
        ('combining', 3, 3, 1),
    )

    def run_rebuild(repo):
        seen = []
        with progress.track(repo, ('o/next',)) as report:
            for stage, chunk, total, saved in stages:
                report(stage, chunk, total, saved)
                payload = json.loads(path.read_text())
                assert (payload['repo'], payload['stage'], payload['chunk'], payload['savedChunks']) == (
                    repo, stage, chunk, saved)
                seen.append(payload['startedAt'])
        assert not path.exists()
        return seen

    assert run_rebuild('o/first') == [stamps[0]] * len(stages)
    assert run_rebuild('o/second') == [stamps[1]] * len(stages)
    assert calls == ['tick', 'tick']


def test_chunk_progress_uses_the_request_being_sent():
    build = summary_pipeline.FullBuild(FULL, [], GEMINI, None, SimpleNamespace(extra={}))
    reported = []
    build.report_progress = lambda *details: reported.append(details)
    requests = [
        build.map_item(summary_pipeline.Chunk(
            i, 2, [], summary_pipeline.Prepared('chunk', f'c{i}', None, 100, 1000, 10, 60, 100)))
        for i in (1, 2)
    ]
    for request in requests:
        build.executor.before_send(request)
    assert reported == [('chunks', 1, 2, 0), ('chunks', 2, 2, 0)]
