import {
  TripResponseSchema,
  type SimulateResponse,
  type SimulatorScenario,
  type TripRequest,
  type TripResponse,
} from '../types/contracts';
import { validateTripRequestStrict } from '../utils/validation';
import { SCENARIO_MOCK_MAP } from './mockResponses';

interface MockTripStoreEntry {
  request: TripRequest;
  latestResponse: TripResponse;
  duplicateCount: number;
  alertEpoch: number;
  lastAlertedBand: 'NONE' | 'AMBER' | 'RED';
  snsMessageId: string | null;
}

const mockStore = new Map<string, MockTripStoreEntry>();

function cloneResponse(resp: TripResponse): TripResponse {
  return JSON.parse(JSON.stringify(resp)) as TripResponse;
}

export function resetMockStore(): void {
  mockStore.clear();
}

/**
 * Offline Contract Mock Service used strictly when VITE_API_BASE_URL is unset.
 * Never duplicates Python Bayesian math or invents train schedules; serves
 * schema-validated payloads from contracts/mocks/.
 */
export const mockTripService = {
  async createTrip(rawRequest: TripRequest): Promise<TripResponse> {
    const validReq = validateTripRequestStrict(rawRequest);
    const base = cloneResponse(SCENARIO_MOCK_MAP.clear_morning);

    // Preserve canonical mock trip_id for seamless demo replay while reflecting user's alert_threshold
    const tripId = base.trip_id;
    const initial: TripResponse = TripResponseSchema.parse({
      ...base,
      trip_id: tripId,
      risk: {
        ...base.risk,
        alert_threshold: validReq.alert_threshold,
        hysteresis_reset_threshold: Number(
          Math.min(1.0, validReq.alert_threshold + 0.1).toFixed(4),
        ),
      },
    });

    mockStore.set(tripId, {
      request: validReq,
      latestResponse: initial,
      duplicateCount: 0,
      alertEpoch: 0,
      lastAlertedBand: 'NONE',
      snsMessageId: null,
    });
    return initial;
  },

  async getTrip(tripId: string): Promise<TripResponse> {
    const entry = mockStore.get(tripId);
    if (!entry) {
      return cloneResponse(SCENARIO_MOCK_MAP.clear_morning);
    }
    return cloneResponse(entry.latestResponse);
  },

  async simulateScenario(
    tripId: string,
    scenario: SimulatorScenario,
  ): Promise<{ accepted: SimulateResponse; nextState: TripResponse }> {
    const entry = mockStore.get(tripId);
    const template = cloneResponse(SCENARIO_MOCK_MAP[scenario]);

    let nextState: TripResponse = template;
    if (entry) {
      let duplicateCount = entry.duplicateCount;
      let alertEpoch = entry.alertEpoch;
      let lastAlertedBand = entry.lastAlertedBand;
      let snsMessageId = entry.snsMessageId;

      if (scenario === 'dense_fog_crisis') {
        if (lastAlertedBand === 'RED') {
          duplicateCount += 1;
        } else {
          lastAlertedBand = 'RED';
          alertEpoch += 1;
          snsMessageId = template.alert_state.sns_message_id ?? '9a7e4f12-8b3c-4d1e-901a-abcdef123456';
        }
      } else if (scenario === 'replay_duplicate') {
        if (lastAlertedBand === 'RED') {
          duplicateCount += 1;
        } else {
          lastAlertedBand = 'RED';
          alertEpoch = Math.max(1, alertEpoch + 1);
          snsMessageId = template.alert_state.sns_message_id ?? '9a7e4f12-8b3c-4d1e-901a-abcdef123456';
          duplicateCount += 1;
        }
      } else if (scenario === 'clear_morning') {
        lastAlertedBand = 'NONE';
      }

      const priorTimeline = entry.latestResponse.audit_timeline;
      const latestEvent = template.audit_timeline[template.audit_timeline.length - 1]!;
      const mergedTimeline =
        scenario === 'clear_morning' && priorTimeline.length === 1
          ? template.audit_timeline
          : [
              ...priorTimeline,
              {
                ...latestEvent,
                event:
                  scenario === 'replay_duplicate' || (scenario === 'dense_fog_crisis' && duplicateCount > entry.duplicateCount)
                    ? ('DUPLICATE_SUPPRESSED' as const)
                    : latestEvent.event,
              },
            ];

      nextState = TripResponseSchema.parse({
        ...template,
        trip_id: tripId,
        risk: {
          ...template.risk,
          alert_threshold: entry.request.alert_threshold,
          hysteresis_reset_threshold: Number(
            Math.min(1.0, entry.request.alert_threshold + 0.1).toFixed(4),
          ),
        },
        alert_state: {
          alert_sent: scenario === 'dense_fog_crisis' && duplicateCount === entry.duplicateCount,
          last_alerted_band: lastAlertedBand,
          alert_epoch: alertEpoch,
          sns_message_id: snsMessageId,
          duplicate_suppressed_count: duplicateCount,
        },
        audit_timeline: mergedTimeline,
      });

      entry.latestResponse = nextState;
      entry.duplicateCount = duplicateCount;
      entry.alertEpoch = alertEpoch;
      entry.lastAlertedBand = lastAlertedBand;
      entry.snsMessageId = snsMessageId;
    }

    const accepted: SimulateResponse = {
      trip_id: tripId,
      trace_id: nextState.trace_id,
      scenario,
      status: 'ACCEPTED',
      event: {
        Source: 'kohraconnect.simulator',
        DetailType: 'TelemetryUpdated',
        Detail: {
          trip_id: tripId,
          trace_id: nextState.trace_id,
          fog_visibility_m: nextState.telemetry_health.fog_visibility_m,
          leg1_delay_min: nextState.risk.predicted_leg1_delay_min,
          train_ping_age_sec: nextState.telemetry_health.train_ping_age_sec,
          upstream_status: nextState.telemetry_health.status,
          replay_duplicate: scenario === 'replay_duplicate',
        },
      },
    };

    return { accepted, nextState };
  },
};
