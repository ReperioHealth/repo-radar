"""Best-effort progress for the active full rebuild in a sync."""

import json
import logging
import threading
import time
from contextlib import contextmanager
from pathlib import Path

from repo_radar.metadata import write_text_atomic


class RebuildProgress:
    def __init__(self, config_dir, attempt_id, channel, clock=time.time):
        self.path = Path(config_dir) / f'rebuild-progress-{channel}.json'
        self.attempt_id = attempt_id
        self.channel = channel
        self._clock = clock
        # SIGTERM can interrupt the main thread during its normal stop().
        self._lock = threading.RLock()
        self._stopped = False
        self._write_warned = False

    @contextmanager
    def track(self, repo, queued_repos):
        # One clock read per repository. A later repository in the same sync
        # must not inherit the sync's start, or the previous rebuild's start.
        started_at = self._clock()

        def report(stage, chunk, total, saved):
            with self._lock:
                if self._stopped:
                    return
                payload = {
                    'attemptId': self.attempt_id, 'channel': self.channel,
                    'repo': repo, 'stage': stage,
                    'chunk': chunk, 'chunkTotal': total, 'savedChunks': saved,
                    'startedAt': started_at, 'queuedRepos': queued_repos,
                }
                try:
                    self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                    write_text_atomic(self.path, json.dumps(payload), mode=0o600)
                except Exception as exc:
                    if not self._write_warned:
                        self._write_warned = True
                        logging.getLogger(__name__).warning('Could not write rebuild progress (%s)', type(exc).__name__)

        try:
            yield report
        finally:
            with self._lock:
                self._clear()

    def _clear(self):
        try:
            self.path.unlink(missing_ok=True)
        except OSError as exc:
            logging.getLogger(__name__).warning('Could not clear rebuild progress (%s)', type(exc).__name__)

    def stop(self):
        # The SIGTERM handler can race a worker about to publish. Clear under the
        # same lock and keep subsequent worker callbacks from recreating the file.
        with self._lock:
            self._stopped = True
            self._clear()
