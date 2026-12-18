import { beforeEach, describe, expect, it } from 'vitest';
import { DEMO_TRIP_PRESET } from '../mocks/mockResponses';
import { mockTripService, resetMockStore } from '../mocks/mockService';

describe('Offline Contract Mock Service', () => {
  beforeEach(() => {
    resetMockStore();
  });

  it('simulates all 4 scenarios and increments duplicate_suppressed_count on replay', async () => {
    const created = await mockTripService.createTrip(DEMO_TRIP_PRESET);
    expect(created.risk.band).toBe('GREEN');
    expect(created.alert_state.duplicate_suppressed_count).toBe(0);

    const patchy = await mockTripService.simulateScenario(created.trip_id, 'patchy_telemetry');
    expect(patchy.nextState.risk.band).toBe('AMBER');
    expect(patchy.nextState.telemetry_health.status).toBe('DEGRADED_STALE');

    const red = await mockTripService.simulateScenario(created.trip_id, 'dense_fog_crisis');
    expect(red.nextState.risk.band).toBe('RED');
    expect(red.nextState.alert_state.alert_sent).toBe(true);
    expect(red.nextState.backup_routes.length).toBeGreaterThanOrEqual(2);

    const dup = await mockTripService.simulateScenario(created.trip_id, 'replay_duplicate');
    expect(dup.nextState.alert_state.duplicate_suppressed_count).toBe(1);
    expect(dup.nextState.alert_state.alert_sent).toBe(false);
    expect(dup.nextState.audit_timeline.at(-1)?.event).toBe('DUPLICATE_SUPPRESSED');
  });
});
