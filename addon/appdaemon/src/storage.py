"""Non-authoritative AppDaemon persistence for local preferences and diagnostics."""

from __future__ import annotations

import json

import appdaemon.adapi as adapi

from state_agent import FeederTruth

class Storage:
    # Longer than the controller's full acceptance window, including clock lead.
    MOTION_ID_TTL_MS = 60_000
    MOTION_ID_LIMIT = 256

    def __init__(self, ad: adapi.ADAPI, namespace: str, serial_number: str):
        self.ad: adapi.ADAPI = ad
        self.namespace: str = namespace
        self.food_manual_feed_grain_num_entity_id: str = 'sensor.plaf203_{}_food_manual_feed_grain_num'.format(serial_number)
        self.verified_truth_entity_id: str = 'sensor.plaf203_{}_verified_feeder_truth'.format(serial_number)
        self.motion_ids_entity_id = f"sensor.plaf203_{serial_number}_recent_motion_ids"
        self.compatibility_reboot_entity_id = (
            'sensor.plaf203_{}_compatibility_reboot_attempt'.format(serial_number)
        )

    def initialize(self):
        self.ad.set_namespace(self.namespace)

        if not self._entity_state_exists(self.food_manual_feed_grain_num_entity_id):
            self._entity_state_int_set(
                self.food_manual_feed_grain_num_entity_id,
                1,
                check_existence = False,
            )

    def terminate(self):
        self.ad.save_namespace()

    def food_manual_feed_grain_num_get(self) -> int:
        return self._entity_state_int_get(self.food_manual_feed_grain_num_entity_id)

    def food_manual_feed_grain_num_set(self, grain_num: int):
        self._entity_state_int_set(self.food_manual_feed_grain_num_entity_id, grain_num)

    def verified_truth_set(self, truth: FeederTruth):
        self._entity_state_dict_set(
            self.verified_truth_entity_id,
            truth.to_dict(),
            check_existence=self._entity_state_exists(self.verified_truth_entity_id),
        )

    def compatibility_reboot_version_get(self) -> str | None:
        if not self._entity_state_exists(self.compatibility_reboot_entity_id):
            return None
        return self.ad.get_state(
            self.compatibility_reboot_entity_id, namespace=self.namespace
        )

    def compatibility_reboot_version_set(self, version: str) -> None:
        # Save before publishing a reboot, so a controller restart does not
        # repeatedly reboot a feeder whose activation never became healthy.
        previous = self.compatibility_reboot_version_get()
        try:
            self.ad.set_state(
                self.compatibility_reboot_entity_id, state=version,
                namespace=self.namespace, check_existence=False,
            )
            if self.ad.save_namespace(namespace=self.namespace) is not True:
                raise RuntimeError("compatibility reboot guard could not be saved")
        except Exception:
            self.ad.set_state(
                self.compatibility_reboot_entity_id, state=previous or "",
                namespace=self.namespace, check_existence=False,
            )
            raise

    def claim_motion_id(self, message_id: str, now_ms: int) -> bool:
        """Persist a recent ID once, including across AppDaemon reloads."""
        entity_id = self.motion_ids_entity_id
        exists = self._entity_state_exists(entity_id)
        previous = self.ad.get_state(entity_id, namespace=self.namespace) if exists else "{}"
        cutoff = now_ms - self.MOTION_ID_TTL_MS
        recent_ids = {
            key: seen_ms for key, seen_ms in json.loads(previous).items()
            if seen_ms > cutoff
        }
        if message_id in recent_ids or len(recent_ids) >= self.MOTION_ID_LIMIT:
            return False
        recent_ids[message_id] = now_ms
        try:
            self._entity_state_dict_set(entity_id, recent_ids, check_existence=False)
            if self.ad.save_namespace(namespace=self.namespace) is not True:
                raise RuntimeError("motion event ID could not be saved")
        except Exception:
            self.ad.set_state(
                entity_id, state=previous, namespace=self.namespace, check_existence=False,
            )
            raise
        return True

    def _entity_state_exists(self, name: str) -> bool:
        return self.ad.entity_exists(name, namespace=self.namespace)

    def _entity_state_int_get(self, name: str) -> int:
        return int(self.ad.get_state(name, namespace=self.namespace))

    def _entity_state_dict_set(
        self,
        name: str,
        state: dict,
        check_existence: bool = True,
    ):
        self.ad.set_state(
            name,
            state=json.dumps(state),
            namespace=self.namespace,
            check_existence=check_existence,
        )

    def _entity_state_int_set(
        self,
        name: str,
        state: int,
        check_existence: bool = True,
    ):
        self.ad.set_state(
            name,
            state=state,
            namespace=self.namespace,
            check_existence=check_existence,
        )
