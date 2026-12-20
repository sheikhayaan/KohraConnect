import { describe, expect, it } from 'vitest';
import {
  DEMO_TRIP_PRESET,
  MOCK_AMBER_STALE,
  MOCK_GREEN,
  MOCK_RED_ALERT,
  MOCK_RED_DUPLICATE_SUPPRESSED,
} from '../mocks/mockResponses';
import { TripResponseSchema } from '../types/contracts';
import {
  computeLeg2CandidateSchedule,
  validateTripRequestStrict,
} from '../utils/validation';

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

  it('computes same-day and overnight next-day Leg 2 candidate schedules cleanly', () => {
    const sameDay = computeLeg2CandidateSchedule('2026-12-18T21:30', '22:15');
    expect(sameDay).toEqual({
      departureLocal: '2026-12-18T22:15',
      layoverMin: 45,
      nextDay: false,
      badge: '+45m layover',
    });

    const overnight = computeLeg2CandidateSchedule('2026-12-18T21:30', '03:20');
    expect(overnight).toEqual({
      departureLocal: '2026-12-19T03:20',
      layoverMin: 350,
      nextDay: true,
      badge: '+5h 50m layover (next day)',
    });

    // Tight < 10m layover or exact tie rolls to next day so Leg 2 > Leg 1 strictly holds
    const tightTie = computeLeg2CandidateSchedule('2026-12-18T21:30', '21:30');
    expect(tightTie?.nextDay).toBe(true);
    expect(tightTie?.departureLocal).toBe('2026-12-19T21:30');

    // Year boundary rollover
    const newYearRoll = computeLeg2CandidateSchedule('2026-12-31T23:15', '01:00');
    expect(newYearRoll?.departureLocal).toBe('2027-01-01T01:00');
    expect(newYearRoll?.nextDay).toBe(true);
  });
});
