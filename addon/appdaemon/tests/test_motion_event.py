"""Exercise the captured firmware message through MQTT dispatch and discovery."""

import json
from unittest.mock import Mock

import pytest

from backend import Backend
from ha_entities import HomeAssistantDiscoveryMqtt, HomeAssistantStatePublisher
from plaf203 import Plaf203
from protocol import Timestamp
from storage import Storage
from test_plaf203_state_integration import CapturingMqtt, Logger
from test_protocol_3_1_48 import FakeAd


NOW_MS = 1_800_000_000_000
FEEDER_TOPIC = "dl/PLAF203/SERIAL/device/event/post"
MOTION_TOPIC = "plaf203/SERIAL/motion_detection/event"
DISCOVERY_TOPIC = "homeassistant/event/plaf203_SERIAL/motion_detection/config"


class RoutedMqtt(CapturingMqtt):
    def __init__(self):
        super().__init__()
        self.listeners = {}

    def listen_event(self, callback, _event, *, topic, namespace):
        assert namespace == "mqtt"
        self.listeners[topic] = callback

    def receive(self, payload, *, topic=FEEDER_TOPIC, **metadata):
        self.listeners[topic](
            "MQTT_MESSAGE",
            {"topic": topic, "payload": json.dumps(payload), **metadata},
            {},
        )

    def motion_events(self):
        return [
            (json.loads(payload), kwargs)
            for topic, payload, kwargs in self.published
            if topic == MOTION_TOPIC
        ]


def packet(message_id="visit-one", **fields):
    return {
        "cmd": "DETECTION_EVENT",
        "msgId": message_id,
        "ts": NOW_MS,
        "type": "MOTION",
    } | fields


def make_app(ad, storage_ad):
    app = object.__new__(Plaf203)
    app.logger = Logger()
    app.mqtt = RoutedMqtt()
    app.state = HomeAssistantStatePublisher(app.mqtt, "SERIAL", app.logger)
    app.storage = Storage(storage_ad, "plaf203", "SERIAL")
    app.backend = Backend()
    app.backend.initialize(ad, app.mqtt, "SERIAL")
    app.coordinator = Mock()
    app.coordinator.latest_truth.return_value = None
    app.dispensing_status = Mock()
    app.updater = Mock()
    app.compatibility = Mock()
    app._operational_errors = {}
    app._ntp_sync_failed = False
    app._overall_available = True
    app.backend.request_runtime_snapshot = Mock()
    app._register_backend_listeners()
    app.discovery = HomeAssistantDiscoveryMqtt(app.mqtt, "SERIAL")
    return app


@pytest.fixture
def start_app(monkeypatch):
    monkeypatch.setattr(
        Timestamp, "now", staticmethod(lambda: Timestamp.from_timestamp_epoch_ms(NOW_MS))
    )
    persisted = {}

    def start():
        states = persisted.copy()
        storage_ad = Mock()
        storage_ad.entity_exists.side_effect = lambda key, **kwargs: key in states
        storage_ad.get_state.side_effect = lambda key, **kwargs: states[key]
        storage_ad.set_state.side_effect = (
            lambda key, state, **kwargs: states.update({key: state})
        )

        def save(**kwargs):
            persisted.update(states)
            return True

        storage_ad.save_namespace.side_effect = save
        return make_app(FakeAd(), storage_ad)

    return start


def test_discovery_and_protocol_publish_one_live_event_per_id(start_app):
    app = start_app()
    app.discovery.discovery_issue()
    config = next(
        (json.loads(payload), kwargs)
        for topic, payload, kwargs in app.mqtt.published
        if topic == DISCOVERY_TOPIC
    )
    assert config[0]["device_class"] == "motion"
    assert config[0]["state_topic"] == MOTION_TOPIC
    assert config[0]["event_types"] == ["motion_detected"]
    assert config[0]["device"]["identifiers"] == "plaf203_SERIAL"
    assert config[1]["retain"] is True

    app.mqtt.published.clear()
    app.mqtt.receive(packet())
    app.mqtt.receive(packet())
    app.mqtt.receive(packet(ts=NOW_MS - 1000))
    app.mqtt.receive(packet("visit-two"))

    assert app.mqtt.motion_events() == [
        (
            {"event_type": "motion_detected", "message_id": message_id,
             "device_timestamp_ms": NOW_MS},
            {"namespace": "mqtt", "qos": 0, "retain": False},
        )
        for message_id in ["visit-one", "visit-two"]
    ]
    # Motion is observational and sends no command or reply to the feeder.
    assert [topic for topic, _, _ in app.mqtt.published] == [MOTION_TOPIC, MOTION_TOPIC]


def test_reconnect_restores_discovery_and_rejects_seen_old_or_retained_packets(start_app):
    first_app = start_app()
    first_app.mqtt.receive(packet())
    assert len(first_app.mqtt.motion_events()) == 1

    # A broker reconnect can recreate the app with the durable namespace.
    restarted_app = start_app()
    restarted_app._home_assistant_status_cb("MQTT_MESSAGE", {"payload": "online"}, {})
    assert any(topic == DISCOVERY_TOPIC for topic, _, _ in restarted_app.mqtt.published)
    assert restarted_app.mqtt.motion_events() == []

    restarted_app.mqtt.receive(packet())  # AppDaemon can omit the retain flag.
    restarted_app.mqtt.receive(packet("old-unseen", ts=NOW_MS - 31_000))
    restarted_app.mqtt.receive(packet("retained-unseen"), retain=True)
    restarted_app.mqtt.receive(packet("fresh-after-reconnect"))
    assert [event["message_id"] for event, _ in restarted_app.mqtt.motion_events()] == [
        "fresh-after-reconnect"
    ]


@pytest.mark.parametrize(
    "changes",
    [
        {"type": "SOUND"},
        {"type": None},
        {"msgId": ""},
        {"ts": True},
        {"ts": NOW_MS + 11_000},
    ],
)
def test_non_motion_and_invalid_packets_do_not_claim_id(start_app, changes):
    app = start_app()
    app.mqtt.receive(packet(**changes))
    assert app.mqtt.motion_events() == []
    app.mqtt.receive(packet())
    assert len(app.mqtt.motion_events()) == 1


def test_failed_namespace_save_leaves_id_available_for_the_next_delivery(start_app):
    app = start_app()
    save = app.storage.ad.save_namespace
    save.side_effect = None
    save.return_value = False
    app.mqtt.receive(packet())
    assert app.mqtt.motion_events() == []
    save.return_value = True
    app.mqtt.receive(packet())
    assert len(app.mqtt.motion_events()) == 1
