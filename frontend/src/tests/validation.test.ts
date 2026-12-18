import { describe, expect, it } from 'vitest';
import {
  DEMO_TRIP_PRESET,
  MOCK_AMBER_STALE,
  MOCK_GREEN,
  MOCK_RED_ALERT,
  MOCK_RED_DUPLICATE_SUPPRESSED,
} from '../mocks/mockResponses';
import { TripResponseSchema } from '../types/contracts';
import { validateTripRequestStrict } from '../utils/validation';

describe('Frozen Contract & Validation Parity', () => {
  it('validates all four frozen contract mock responses against TripResponseSchema', () => {
    for (const mock of [
      MOCK_GREEN,
      MOCK_AMBER_STALE,
      MOCK_RED_ALERT,
      MOCK_RED_DUPLICATE_SUPPRESSED,
    ]) {
      expect(() => TripResponseSchema.parse(mock)).not.toThrow();
    }
  });

  it('accepts canonical NDLS -> CNB -> BSB demo preset', () => {
    expect(() => validateTripRequestStrict(DEMO_TRIP_PRESET)).not.toThrow();
  });

  it('rejects 4-digit train number, mismatched transfer station, and non-IST timestamps', () => {
    expect(() =>
      validateTripRequestStrict({
        ...DEMO_TRIP_PRESET,
        leg1: { ...DEMO_TRIP_PRESET.leg1, train_no: '1234' },
      }),
    ).toThrow();

    expect(() =>
      validateTripRequestStrict({
        ...DEMO_TRIP_PRESET,
        leg2: { ...DEMO_TRIP_PRESET.leg2, origin: 'LKO' },
      }),
    ).toThrow(/Transfer station mismatch/);

    expect(() =>
      validateTripRequestStrict({
        ...DEMO_TRIP_PRESET,
        leg1: {
          ...DEMO_TRIP_PRESET.leg1,
          scheduled_arrival_ist: '2026-12-18T21:30:00Z',
        },
      }),
    ).toThrow();
  });

  it('rejects connecting departure before or equal to Leg 1 arrival', () => {
    expect(() =>
      validateTripRequestStrict({
        ...DEMO_TRIP_PRESET,
        leg2: {
          ...DEMO_TRIP_PRESET.leg2,
          scheduled_departure_ist: '2026-12-18T21:15:00+05:30',
        },
      }),
    ).toThrow(/strictly after/);
  });
});
