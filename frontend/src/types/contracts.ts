import { z } from 'zod';

/**
 * Exact Zod schemas & TypeScript types mirroring frozen contracts:
 * - contracts/schemas/trip_request.schema.json
 * - contracts/schemas/trip_response.schema.json
 * - integration/telemetry.py (VALID_SCENARIOS, STATION_COORDS)
 */

export const TransferProfileSchema = z.enum([
  'solo_light',
  'luggage_elderly',
  'terminal_change',
]);
export type TransferProfile = z.infer<typeof TransferProfileSchema>;

export const AlertChannelTypeSchema = z.enum(['email', 'webhook']);
export type AlertChannelType = z.infer<typeof AlertChannelTypeSchema>;

export const RiskBandSchema = z.enum(['GREEN', 'AMBER', 'RED']);
export type RiskBand = z.infer<typeof RiskBandSchema>;

export const TelemetryStatusSchema = z.enum([
  'HEALTHY',
  'DEGRADED_STALE',
  'UPSTREAM_UNAVAILABLE',
]);
export type TelemetryStatus = z.infer<typeof TelemetryStatusSchema>;

export const AlertedBandSchema = z.enum(['NONE', 'AMBER', 'RED']);
export type AlertedBand = z.infer<typeof AlertedBandSchema>;

export const BackupModeSchema = z.enum(['TRAIN', 'BUS', 'CAB']);
export type BackupMode = z.infer<typeof BackupModeSchema>;

export const AuditEventTypeSchema = z.enum([
  'EVALUATED',
  'ALERT_DISPATCHED',
  'DUPLICATE_SUPPRESSED',
  'DEGRADED_DETECTED',
]);
export type AuditEventType = z.infer<typeof AuditEventTypeSchema>;

export const SimulatorScenarioSchema = z.enum([
  'clear_morning',
  'patchy_telemetry',
  'dense_fog_crisis',
  'replay_duplicate',
]);
export type SimulatorScenario = z.infer<typeof SimulatorScenarioSchema>;

export const ISO_IST_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?\+05:30$/;
export const TRAIN_NO_REGEX = /^[0-9]{5}$/;
export const STATION_CODE_REGEX = /^[A-Z]{2,5}$/;
export const TRIP_ID_REGEX = /^trip_[A-Za-z0-9_-]{3,40}$/;

export const LegArrivalSchema = z
  .object({
    train_no: z.string().regex(TRAIN_NO_REGEX, 'Train number must be exactly 5 digits.'),
    origin: z
      .string()
      .regex(STATION_CODE_REGEX, 'Station code must be 2-5 uppercase letters.'),
    destination: z
      .string()
      .regex(STATION_CODE_REGEX, 'Station code must be 2-5 uppercase letters.'),
    scheduled_arrival_ist: z
      .string()
      .min(20)
      .regex(ISO_IST_REGEX, 'Timestamp must be valid ISO-8601 IST (+05:30).'),
  })
  .strict();

export const LegDepartureSchema = z
  .object({
    train_no: z.string().regex(TRAIN_NO_REGEX, 'Train number must be exactly 5 digits.'),
    origin: z
      .string()
      .regex(STATION_CODE_REGEX, 'Station code must be 2-5 uppercase letters.'),
    destination: z
      .string()
      .regex(STATION_CODE_REGEX, 'Station code must be 2-5 uppercase letters.'),
    scheduled_departure_ist: z
      .string()
      .min(20)
      .regex(ISO_IST_REGEX, 'Timestamp must be valid ISO-8601 IST (+05:30).'),
  })
  .strict();

export const TripRequestSchema = z
  .object({
    traveler_name: z
      .string()
      .trim()
      .min(1, 'Traveler name is required.')
      .max(80, 'Traveler name must be at most 80 characters.'),
    alert_channel: z
      .object({
        type: AlertChannelTypeSchema,
        destination: z
          .string()
          .trim()
          .min(5, 'Destination must be at least 5 characters.')
          .max(200, 'Destination must be at most 200 characters.'),
      })
      .strict(),
    alert_threshold: z.number().min(0.3).max(0.9),
    transfer_profile: TransferProfileSchema,
    leg1: LegArrivalSchema,
    leg2: LegDepartureSchema,
  })
  .strict();

export type TripRequest = z.infer<typeof TripRequestSchema>;

export const TripResponseSchema = z
  .object({
    trip_id: z.string().min(3),
    trace_id: z.string().min(3),
    mode: z.enum(['LIVE', 'SIMULATION']),
    evaluated_at_ist: z.string().min(20),
    risk: z
      .object({
        survival_probability: z.number().min(0).max(1),
        confidence_margin: z.number().min(0).max(0.5),
        band: RiskBandSchema,
        alert_threshold: z.number().min(0.3).max(0.9),
        hysteresis_reset_threshold: z.number().min(0.4).max(1.0),
        estimated_transfer_buffer_min: z.number().int().min(0),
        predicted_leg1_delay_min: z.number().int().min(0),
        net_margin_min: z.number().int(),
      })
      .strict(),
    telemetry_health: z
      .object({
        status: TelemetryStatusSchema,
        fog_visibility_m: z.number().int().min(0).nullable(),
        fog_reading_age_sec: z.number().int().min(0).nullable(),
        train_ping_age_sec: z.number().int().min(0).nullable(),
        warnings: z.array(z.string()),
      })
      .strict(),
    evidence: z.array(z.string()).min(1),
    alert_state: z
      .object({
        alert_sent: z.boolean(),
        last_alerted_band: AlertedBandSchema,
        alert_epoch: z.number().int().min(0),
        sns_message_id: z.string().nullable(),
        duplicate_suppressed_count: z.number().int().min(0),
      })
      .strict(),
    backup_routes: z.array(
      z
        .object({
          rank: z.number().int().min(1),
          mode: BackupModeSchema,
          service_id: z.string().min(1),
          departure_ist: z.string().min(20),
          arrival_ist: z.string().min(20),
          verified_margin_min: z.number().int(),
          recovery_note: z.string().min(1),
        })
        .strict(),
    ),
    audit_timeline: z
      .array(
        z
          .object({
            timestamp_ist: z.string().min(20),
            event: AuditEventTypeSchema,
            band: RiskBandSchema,
            prob: z.number().min(0).max(1),
            detail: z.string().min(1),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export type TripResponse = z.infer<typeof TripResponseSchema>;
export type TelemetryHealth = TripResponse['telemetry_health'];

export interface SimulateResponse {
  trip_id: string;
  trace_id: string;
  scenario: SimulatorScenario;
  status: 'ACCEPTED';
  event: {
    Source: 'kohraconnect.simulator';
    DetailType: 'TelemetryUpdated';
    Detail: {
      trip_id: string;
      trace_id: string;
      fog_visibility_m: number | null;
      leg1_delay_min: number;
      train_ping_age_sec: number | null;
      upstream_status: TelemetryStatus;
      replay_duplicate: boolean;
    };
  };
}

export interface ApiErrorBody {
  error: string;
  details?: string[];
  trace_id?: string;
  trip_id?: string;
}

export interface LiveStationTrain {
  train_no: string;
  train_name: string;
  scheduled_time: string | null;
  expected_time: string | null;
  delay_min: number | null;
  platform: string | null;
  status_text: string | null;
}

export interface LiveStationBoardResponse {
  status: 'ok' | 'disabled' | 'unavailable';
  station_code: string;
  trains: LiveStationTrain[];
  source?: string;
  reason?: string;
}

export interface StationSuggestion {
  code: string;
  name: string;
}

export interface StationSearchResponse {
  status: 'ok' | 'disabled' | 'unavailable';
  stations: StationSuggestion[];
  source?: string;
  reason?: string;
}

export interface LiveTrainSearchItem {
  train_no: string;
  train_name: string;
  departure_time: string;
  arrival_time: string;
  duration_min: number | null;
  running_days?: string | string[] | null;
  source?: string;
}

export interface LiveTrainSearchResponse {
  status: 'ok' | 'disabled' | 'unavailable';
  trains: LiveTrainSearchItem[];
  source?: string;
  reason?: string;
}

export interface StationMeta {
  code: string;
  name: string;
  corridorNote: string;
}

/** Matches backend STATION_COORDS in integration/telemetry.py */
export const CORRIDOR_STATIONS: readonly StationMeta[] = [
  { code: 'NDLS', name: 'New Delhi', corridorNote: 'Origin / Fog-prone corridor hub' },
  { code: 'CNB', name: 'Kanpur Central', corridorNote: 'Primary interchange junction' },
  { code: 'BSB', name: 'Varanasi Jn', corridorNote: 'Eastern UP terminus' },
  { code: 'LKO', name: 'Lucknow NR', corridorNote: 'Awadh fog belt' },
  { code: 'PRYJ', name: 'Prayagraj Jn', corridorNote: 'Yamuna-Ganga confluence hub' },
  { code: 'AGC', name: 'Agra Cantt', corridorNote: 'NCR fog corridor' },
  { code: 'DDU', name: 'Pt. DD Upadhyaya Jn', corridorNote: 'Eastern trunk interchange' },
  { code: 'PNBE', name: 'Patna Jn', corridorNote: 'Bihar winter corridor' },
] as const;

export const TRANSFER_PROFILE_META: Record<
  TransferProfile,
  { label: string; bufferMin: number; description: string }
> = {
  solo_light: {
    label: 'Solo / Light Bag',
    bufferMin: 10,
    description: '10 min platform transfer buffer',
  },
  luggage_elderly: {
    label: 'Luggage / Elderly',
    bufferMin: 18,
    description: '18 min assisted footbridge buffer',
  },
  terminal_change: {
    label: 'Terminal Change',
    bufferMin: 32,
    description: '32 min cross-terminal transfer buffer',
  },
};
