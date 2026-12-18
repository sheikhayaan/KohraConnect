import { z } from 'zod';
import {
  ISO_IST_REGEX,
  STATION_CODE_REGEX,
  TRAIN_NO_REGEX,
  TripRequestSchema,
  type AlertChannelType,
  type TripRequest,
} from '../types/contracts';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function isValidIstTimestamp(value: string): boolean {
  if (!ISO_IST_REGEX.test(value)) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime());
}

/**
 * Form input schema using HTML datetime-local strings (YYYY-MM-DDTHH:MM)
 * so travelers can pick dates naturally without typing '+05:30' manually.
 */
export const JourneyFormSchema = z
  .object({
    traveler_name: z
      .string()
      .trim()
      .min(1, 'Enter traveler name.')
      .max(80, 'Traveler name cannot exceed 80 characters.'),
    alert_channel_type: z.enum(['email', 'webhook']),
    alert_destination: z
      .string()
      .trim()
      .min(5, 'Destination must be at least 5 characters.')
      .max(200, 'Destination cannot exceed 200 characters.'),
    alert_threshold: z.number().min(0.3).max(0.9),
    transfer_profile: z.enum(['solo_light', 'luggage_elderly', 'terminal_change']),
    leg1_train_no: z
      .string()
      .trim()
      .regex(TRAIN_NO_REGEX, 'Enter a 5-digit Indian Railways train number (e.g., 12302).'),
    leg1_origin: z
      .string()
      .trim()
      .toUpperCase()
      .regex(STATION_CODE_REGEX, 'Enter 2-5 uppercase letters (e.g., NDLS).'),
    leg1_destination: z
      .string()
      .trim()
      .toUpperCase()
      .regex(STATION_CODE_REGEX, 'Enter 2-5 uppercase letters (e.g., CNB).'),
    leg1_arrival_local: z.string().min(16, 'Select scheduled arrival date and time (IST).'),
    leg2_train_no: z
      .string()
      .trim()
      .regex(TRAIN_NO_REGEX, 'Enter a 5-digit Indian Railways train number (e.g., 12560).'),
    leg2_origin: z
      .string()
      .trim()
      .toUpperCase()
      .regex(STATION_CODE_REGEX, 'Enter 2-5 uppercase letters (e.g., CNB).'),
    leg2_destination: z
      .string()
      .trim()
      .toUpperCase()
      .regex(STATION_CODE_REGEX, 'Enter 2-5 uppercase letters (e.g., BSB).'),
    leg2_departure_local: z.string().min(16, 'Select scheduled departure date and time (IST).'),
  })
  .superRefine((val, ctx) => {
    if (val.alert_channel_type === 'email' && !EMAIL_RE.test(val.alert_destination)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['alert_destination'],
        message: 'Enter a valid email address for Amazon SNS alerts.',
      });
    }
    if (val.alert_channel_type === 'webhook' && !isValidHttpUrl(val.alert_destination)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['alert_destination'],
        message: 'Enter a valid http(s):// webhook URL.',
      });
    }
    if (val.leg1_destination !== val.leg2_origin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['leg2_origin'],
        message: `Transfer station mismatch: Leg 2 origin must match Leg 1 destination (${val.leg1_destination}).`,
      });
    }

    const leg1Iso = toIstIsoString(val.leg1_arrival_local);
    const leg2Iso = toIstIsoString(val.leg2_departure_local);
    if (!isValidIstTimestamp(leg1Iso)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['leg1_arrival_local'],
        message: 'Invalid arrival timestamp.',
      });
    }
    if (!isValidIstTimestamp(leg2Iso)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['leg2_departure_local'],
        message: 'Invalid departure timestamp.',
      });
    }
    if (isValidIstTimestamp(leg1Iso) && isValidIstTimestamp(leg2Iso)) {
      if (new Date(leg2Iso).getTime() <= new Date(leg1Iso).getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['leg2_departure_local'],
          message: 'Connecting train departure must be strictly after Leg 1 arrival.',
        });
      }
    }
  });

export type JourneyFormValues = z.infer<typeof JourneyFormSchema>;

export function toIstIsoString(localDateTime: string): string {
  const trimmed = localDateTime.trim();
  if (ISO_IST_REGEX.test(trimmed)) return trimmed;
  // datetime-local gives YYYY-MM-DDTHH:MM or YYYY-MM-DDTHH:MM:SS
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed}:00+05:30`;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed}+05:30`;
  }
  return trimmed;
}

export function toLocalDateTimeInput(istIso: string): string {
  return istIso.slice(0, 16);
}

export function formValuesToTripRequest(values: JourneyFormValues): TripRequest {
  const payload: TripRequest = {
    traveler_name: values.traveler_name.trim(),
    alert_channel: {
      type: values.alert_channel_type as AlertChannelType,
      destination: values.alert_destination.trim(),
    },
    alert_threshold: Number(values.alert_threshold.toFixed(2)),
    transfer_profile: values.transfer_profile,
    leg1: {
      train_no: values.leg1_train_no.trim(),
      origin: values.leg1_origin.trim().toUpperCase(),
      destination: values.leg1_destination.trim().toUpperCase(),
      scheduled_arrival_ist: toIstIsoString(values.leg1_arrival_local),
    },
    leg2: {
      train_no: values.leg2_train_no.trim(),
      origin: values.leg2_origin.trim().toUpperCase(),
      destination: values.leg2_destination.trim().toUpperCase(),
      scheduled_departure_ist: toIstIsoString(values.leg2_departure_local),
    },
  };

  return validateTripRequestStrict(payload);
}

/**
 * Mirrors integration/validation.py: schema + domain invariants.
 */
export function validateTripRequestStrict(payload: unknown): TripRequest {
  const parsed = TripRequestSchema.parse(payload);
  const errors: string[] = [];

  if (!parsed.traveler_name.trim()) {
    errors.push('traveler_name must not be blank.');
  }

  if (parsed.alert_channel.type === 'email' && !EMAIL_RE.test(parsed.alert_channel.destination)) {
    errors.push('alert_channel.destination must be a valid email address.');
  } else if (
    parsed.alert_channel.type === 'webhook' &&
    !isValidHttpUrl(parsed.alert_channel.destination)
  ) {
    errors.push('alert_channel.destination must be a valid http(s) webhook URL.');
  }

  if (parsed.leg1.destination !== parsed.leg2.origin) {
    errors.push(
      `Transfer station mismatch: leg1.destination (${parsed.leg1.destination}) must equal leg2.origin (${parsed.leg2.origin}).`,
    );
  }

  if (!isValidIstTimestamp(parsed.leg1.scheduled_arrival_ist)) {
    errors.push('leg1.scheduled_arrival_ist must use +05:30 IST offset.');
  }
  if (!isValidIstTimestamp(parsed.leg2.scheduled_departure_ist)) {
    errors.push('leg2.scheduled_departure_ist must use +05:30 IST offset.');
  }

  if (
    new Date(parsed.leg2.scheduled_departure_ist).getTime() <=
    new Date(parsed.leg1.scheduled_arrival_ist).getTime()
  ) {
    errors.push('leg2.scheduled_departure_ist must be strictly after leg1.scheduled_arrival_ist.');
  }

  if (errors.length > 0) {
    throw new Error(errors.join(' '));
  }
  return parsed;
}
