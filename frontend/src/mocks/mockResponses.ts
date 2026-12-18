import greenRaw from '../../../contracts/mocks/green.json';
import amberStaleRaw from '../../../contracts/mocks/amber_stale.json';
import redAlertRaw from '../../../contracts/mocks/red_alert.json';
import redDuplicateSuppressedRaw from '../../../contracts/mocks/red_duplicate_suppressed.json';
import {
  TripResponseSchema,
  type SimulatorScenario,
  type TripRequest,
  type TripResponse,
} from '../types/contracts';

/**
 * Validated contract mock payloads directly sourced from frozen contracts/mocks/*.json.
 */
export const MOCK_GREEN: TripResponse = TripResponseSchema.parse(greenRaw);
export const MOCK_AMBER_STALE: TripResponse = TripResponseSchema.parse(amberStaleRaw);
export const MOCK_RED_ALERT: TripResponse = TripResponseSchema.parse(redAlertRaw);
export const MOCK_RED_DUPLICATE_SUPPRESSED: TripResponse = TripResponseSchema.parse(
  redDuplicateSuppressedRaw,
);

export const SCENARIO_MOCK_MAP: Record<SimulatorScenario, TripResponse> = {
  clear_morning: MOCK_GREEN,
  patchy_telemetry: MOCK_AMBER_STALE,
  dense_fog_crisis: MOCK_RED_ALERT,
  replay_duplicate: MOCK_RED_DUPLICATE_SUPPRESSED,
};

/**
 * Canonical NDLS -> CNB -> BSB winter demo preset matching tests/smoke_test.py & contracts/mocks/.
 */
export const DEMO_TRIP_PRESET: TripRequest = {
  traveler_name: 'Aarav Sharma',
  alert_channel: {
    type: 'email',
    destination: 'aarav.sharma@example.com',
  },
  alert_threshold: 0.6,
  transfer_profile: 'luggage_elderly',
  leg1: {
    train_no: '12302',
    origin: 'NDLS',
    destination: 'CNB',
    scheduled_arrival_ist: '2026-12-18T21:30:00+05:30',
  },
  leg2: {
    train_no: '12560',
    origin: 'CNB',
    destination: 'BSB',
    scheduled_departure_ist: '2026-12-18T22:15:00+05:30',
  },
};
