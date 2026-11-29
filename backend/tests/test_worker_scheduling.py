"""test_mock: SQL-lane fairness and worker shutdown; no external execution."""

import logging
import signal
from threading import Event
from types import SimpleNamespace

from app import worker


class StopAfterWait:
    def __init__(self):
        self.stopped = False
        self.waits = []

    def is_set(self):
        return self.stopped

    def set(self):
        self.stopped = True

    def wait(self, seconds):
        self.waits.append(seconds)
        self.set()


def lanes(monkeypatch, make_process):
    for name in ("body", "plan", "book", "graph"):
        monkeypatch.setattr(worker, f"process_{name}", make_process(name))


def test_test_mock_busy_model_lanes_rotate_without_starvation(monkeypatch):
    stop, calls = StopAfterWait(), []
    factory = object()

    def process(name):
        def tick(received_factory):
            assert received_factory is factory
            calls.append(name)
            if len(calls) == 8:
                stop.set()
            return True

        return tick

    lanes(monkeypatch, process)
    worker.book_loop(factory, stop)
    assert calls == ["body", "plan", "book", "graph"] * 2
    assert stop.waits == []


def test_test_mock_failed_lane_does_not_skip_other_queues_or_log_payload(monkeypatch, caplog):
    stop, calls = StopAfterWait(), []

    def process(name):
        def tick(factory):
            calls.append(name)
            if len(calls) == 8:
                stop.set()
            if name == "body":
                raise RuntimeError("test_mock private provider payload")
            return True

        return tick

    lanes(monkeypatch, process)
    with caplog.at_level(logging.ERROR):
        worker.book_loop(object(), stop)
    assert calls == ["body", "plan", "book", "graph"] * 2
    assert "RuntimeError" in caplog.text
    assert "private provider payload" not in caplog.text
    assert stop.waits == []


def test_test_mock_empty_queues_wait_instead_of_spinning(monkeypatch):
    stop, calls = StopAfterWait(), []

    def process(name):
        def tick(factory):
            calls.append(name)
            return False

        return tick

    lanes(monkeypatch, process)
    worker.book_loop(object(), stop)
    assert calls == ["body", "plan", "book", "graph"]
    assert stop.waits == [1]


def test_test_mock_queue_errors_back_off_after_all_lanes_are_tried(monkeypatch):
    stop, calls = StopAfterWait(), []

    def process(name):
        def tick(factory):
            calls.append(name)
            raise RuntimeError("test_mock")

        return tick

    lanes(monkeypatch, process)
    worker.book_loop(object(), stop)
    assert calls == ["body", "plan", "book", "graph"]
    assert stop.waits == [3]


def test_test_mock_stop_during_tick_does_not_claim_another_lane(monkeypatch):
    stop, calls = StopAfterWait(), []

    def process(name):
        def tick(factory):
            calls.append(name)
            stop.set()
            return False

        return tick

    lanes(monkeypatch, process)
    worker.book_loop(object(), stop)
    assert calls == ["body"]


def test_test_mock_signals_request_stop_without_raising_or_changing_handlers_early(monkeypatch):
    installed = {}
    previous = object()

    def install(signum, handler):
        installed[signum] = handler
        return previous

    monkeypatch.setattr(worker.signal, "signal", install)
    stop = Event()
    assert worker.install_stop_handlers(stop) == {signal.SIGINT: previous, signal.SIGTERM: previous}
    for signum in (signal.SIGINT, signal.SIGTERM):
        stop.clear()
        installed[signum](signum, None)
        assert stop.is_set()


def test_test_mock_judge_lane_is_independent_and_shutdown_drains_active_model_tick(monkeypatch):
    stop, model_started, release_model, model_finished = Event(), Event(), Event(), Event()
    calls, closed = [], []

    def model_tick(factory):
        calls.append("model")
        model_started.set()
        assert release_model.wait(2), "test_mock model release missing"
        model_finished.set()
        return True

    def judge_tick(factory, judge):
        assert model_started.wait(2), "test_mock model lane did not start independently"
        calls.append("judge")
        stop.set()
        release_model.set()
        return True

    monkeypatch.setattr(worker, "process_body", model_tick)
    monkeypatch.setattr(worker, "process_one", judge_tick)
    judge = SimpleNamespace(close=lambda: closed.append(model_finished.is_set()))
    worker.run_worker(object(), judge, stop, drain_timeout=2)
    assert calls == ["model", "judge"]
    assert closed == [True]


def test_test_mock_shutdown_timeout_keeps_recovery_state_and_closes_judge(monkeypatch, caplog):
    joins, closed = [], []

    class StuckThread:
        def __init__(self, **kwargs):
            pass

        def start(self):
            pass

        def join(self, timeout):
            joins.append(timeout)

        def is_alive(self):
            return True

    monkeypatch.setattr(worker, "Thread", StuckThread)
    monkeypatch.setattr(worker, "process_one", lambda *args: (_ for _ in ()).throw(AssertionError("must not claim")))
    stop = Event()
    stop.set()
    with caplog.at_level(logging.WARNING):
        worker.run_worker(object(), SimpleNamespace(close=lambda: closed.append(True)), stop, drain_timeout=7)
    assert joins == [7]
    assert closed == [True]
    assert "leases and cost reservations remain for recovery" in caplog.text


def test_test_mock_main_restores_signal_handlers_on_startup_failure(monkeypatch):
    previous, restored = object(), []
    monkeypatch.setattr(worker, "install_stop_handlers", lambda stop: {signal.SIGTERM: previous})
    monkeypatch.setattr(worker.signal, "signal", lambda signum, handler: restored.append((signum, handler)))

    def unavailable_factory():
        raise RuntimeError("test_mock database unavailable")

    monkeypatch.setattr(worker, "SessionLocal", unavailable_factory)
    import pytest

    with pytest.raises(RuntimeError, match="test_mock database unavailable"):
        worker.main()
    assert restored == [(signal.SIGTERM, previous)]
