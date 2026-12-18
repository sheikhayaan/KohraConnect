import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Play } from 'lucide-react';
import { DEMO_TRIP_PRESET } from '../../mocks/mockResponses';
import {
  CORRIDOR_STATIONS,
  TRANSFER_PROFILE_META,
  type TransferProfile,
  type TripRequest,
} from '../../types/contracts';
import {
  JourneyFormSchema,
  formValuesToTripRequest,
  toLocalDateTimeInput,
  type JourneyFormValues,
} from '../../utils/validation';
import { ErrorBanner } from '../ui/ErrorBanner';

interface JourneyFormProps {
  onSubmitTrip: (req: TripRequest) => Promise<void>;
  onLoadDemo: () => void;
  isSubmitting: boolean;
  serverError: { message: string; details?: string[]; traceId?: string } | null;
  onDismissError?: () => void;
}

const DEFAULT_VALUES: JourneyFormValues = {
  traveler_name: DEMO_TRIP_PRESET.traveler_name,
  alert_channel_type: DEMO_TRIP_PRESET.alert_channel.type,
  alert_destination: DEMO_TRIP_PRESET.alert_channel.destination,
  alert_threshold: DEMO_TRIP_PRESET.alert_threshold,
  transfer_profile: DEMO_TRIP_PRESET.transfer_profile,
  leg1_train_no: DEMO_TRIP_PRESET.leg1.train_no,
  leg1_origin: DEMO_TRIP_PRESET.leg1.origin,
  leg1_destination: DEMO_TRIP_PRESET.leg1.destination,
  leg1_arrival_local: toLocalDateTimeInput(DEMO_TRIP_PRESET.leg1.scheduled_arrival_ist),
  leg2_train_no: DEMO_TRIP_PRESET.leg2.train_no,
  leg2_origin: DEMO_TRIP_PRESET.leg2.origin,
  leg2_destination: DEMO_TRIP_PRESET.leg2.destination,
  leg2_departure_local: toLocalDateTimeInput(DEMO_TRIP_PRESET.leg2.scheduled_departure_ist),
};

const INPUT_CLASS =
  'mt-1 w-full rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] transition-colors focus:border-[var(--accent-primary)] focus:outline-none';

const HUB_PRESETS: Record<
  string,
  {
    leg1_train_no: string;
    leg1_origin: string;
    leg1_destination: string;
    leg1_arrival_local: string;
    leg2_train_no: string;
    leg2_origin: string;
    leg2_destination: string;
    leg2_departure_local: string;
  }
> = {
  CNB: {
    leg1_train_no: '12302',
    leg1_origin: 'NDLS',
    leg1_destination: 'CNB',
    leg1_arrival_local: '2026-12-18T21:30',
    leg2_train_no: '12560',
    leg2_origin: 'CNB',
    leg2_destination: 'BSB',
    leg2_departure_local: '2026-12-18T22:15',
  },
  BSB: {
    leg1_train_no: '12560',
    leg1_origin: 'NDLS',
    leg1_destination: 'BSB',
    leg1_arrival_local: '2026-12-18T21:30',
    leg2_train_no: '13238',
    leg2_origin: 'BSB',
    leg2_destination: 'PNBE',
    leg2_departure_local: '2026-12-18T22:15',
  },
  LKO: {
    leg1_train_no: '12230',
    leg1_origin: 'NDLS',
    leg1_destination: 'LKO',
    leg1_arrival_local: '2026-12-18T17:00',
    leg2_train_no: '14204',
    leg2_origin: 'LKO',
    leg2_destination: 'BSB',
    leg2_departure_local: '2026-12-18T17:45',
  },
  PRYJ: {
    leg1_train_no: '12418',
    leg1_origin: 'NDLS',
    leg1_destination: 'PRYJ',
    leg1_arrival_local: '2026-12-18T21:30',
    leg2_train_no: '15003',
    leg2_origin: 'PRYJ',
    leg2_destination: 'BSB',
    leg2_departure_local: '2026-12-18T22:15',
  },
};

export function JourneyForm({
  onSubmitTrip,
  onLoadDemo,
  isSubmitting,
  serverError,
  onDismissError,
}: JourneyFormProps) {
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<JourneyFormValues>({
    resolver: zodResolver(JourneyFormSchema),
    defaultValues: DEFAULT_VALUES,
    mode: 'onBlur',
  });

  const transferStation = watch('leg1_destination');
  const channelType = watch('alert_channel_type');
  const threshold = watch('alert_threshold');
  const selectedProfile = watch('transfer_profile');

  // Keep leg2.origin synchronized with leg1.destination per transfer invariant
  useEffect(() => {
    const normalized = (transferStation || '').trim().toUpperCase();
    setValue('leg2_origin', normalized, { shouldValidate: true });
  }, [transferStation, setValue]);

  const submitHandler = handleSubmit(async (values) => {
    const payload = formValuesToTripRequest(values);
    await onSubmitTrip(payload);
  });

  const hysteresisReset = Math.min(100, Math.round((threshold + 0.1) * 100));

  return (
    <section aria-labelledby="journey-setup-heading" className="mx-auto max-w-4xl space-y-6">
      {/* Midnight Glass Hero with Instant 3-Second Clarity */}
      <div className="flex flex-col justify-between gap-5 border-b border-[var(--border-hairline)] pb-6 sm:flex-row sm:items-end">
        <div className="space-y-2">
          <p className="eyebrow text-sky-300/90">Bayesian winter transit guardian</p>
          <h1
            id="journey-setup-heading"
            className="text-2xl font-bold tracking-tight text-[var(--ink-primary)] sm:text-[30px] sm:leading-tight"
          >
            Know if winter fog breaks your rail connection.
          </h1>
          <p className="max-w-xl text-sm text-[var(--ink-secondary)]">
            Track fog visibility, inbound delays, transfer buffers, and deterministic backup trains in IST.
          </p>
          <p className="font-mono text-xs text-sky-200/85">
            1. Pick route → 2. Simulate fog → 3. Track risk, backups &amp; duplicate-proof SNS alerts
          </p>
        </div>

        <button
          type="button"
          onClick={onLoadDemo}
          disabled={isSubmitting}
          className="inline-flex shrink-0 cursor-pointer items-center gap-2 self-start rounded-[var(--radius-control)] bg-emerald-400 px-4 py-2.5 text-xs font-bold tracking-wide text-slate-950 shadow-[0_0_24px_rgba(16,185,129,0.35)] transition-all hover:-translate-y-0.5 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-60 sm:self-auto"
        >
          <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          <span>{isSubmitting ? 'Launching Demo...' : '1-Click Demo: NDLS → CNB → BSB'}</span>
        </button>
      </div>

      {serverError && (
        <ErrorBanner
          title="Unable to register journey"
          message={serverError.message}
          details={serverError.details}
          traceId={serverError.traceId}
          onDismiss={onDismissError}
        />
      )}

      {/* Frosted Glassmorphic Journey Form */}
      <form onSubmit={submitHandler} noValidate className="surface-panel p-5 sm:p-7">
        <datalist id="corridor-stations">
          {CORRIDOR_STATIONS.map((s) => (
            <option key={s.code} value={s.code}>
              {s.name}
            </option>
          ))}
        </datalist>

        {/* Section 1: Journey */}
        <div className="space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="section-heading">1. Journey</h2>
              <p className="text-xs text-[var(--ink-secondary)]">
                Enter both connecting trains in Indian Standard Time (+05:30).
              </p>
            </div>

            {/* Quick transfer hub selector */}
            <div className="flex flex-wrap items-baseline gap-2.5 text-xs">
              <span className="text-[var(--ink-secondary)]">Transfer hub:</span>
              <div className="flex items-center gap-2" role="group" aria-label="Quick transfer hubs">
                {CORRIDOR_STATIONS.slice(1, 5).map((st) => {
                  const active = transferStation?.toUpperCase() === st.code;
                  return (
                    <button
                      key={st.code}
                      type="button"
                      onClick={() => {
                        const preset = HUB_PRESETS[st.code];
                        if (!preset) {
                          setValue('leg1_destination', st.code, {
                            shouldValidate: true,
                            shouldDirty: true,
                          });
                          return;
                        }
                        for (const [field, val] of Object.entries(preset) as Array<
                          [keyof typeof preset, string]
                        >) {
                          setValue(field, val, { shouldValidate: true, shouldDirty: true });
                        }
                      }}
                      className={`rounded-[var(--radius-control)] border px-2 py-0.5 font-mono text-xs transition-colors tabular-nums ${
                        active
                          ? 'border-sky-400/60 bg-sky-400/15 font-semibold text-sky-200'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {st.code}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Leg 1 */}
          <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
            <h3 className="text-xs font-semibold text-[var(--ink-primary)]">
              Leg 1 · Inbound train
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-3">
                <label
                  htmlFor="leg1_train_no"
                  className="block text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Train No. (5 digits)
                </label>
                <input
                  id="leg1_train_no"
                  type="text"
                  inputMode="numeric"
                  maxLength={5}
                  {...register('leg1_train_no')}
                  className={`${INPUT_CLASS} font-mono tabular-nums`}
                />
                {errors.leg1_train_no && (
                  <p className="mt-1 text-xs text-[var(--risk-red-ink)]">
                    {errors.leg1_train_no.message}
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="leg1_origin"
                  className="block text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Origin
                </label>
                <input
                  id="leg1_origin"
                  type="text"
                  list="corridor-stations"
                  maxLength={5}
                  {...register('leg1_origin')}
                  onChange={(e) =>
                    setValue('leg1_origin', e.target.value.toUpperCase(), {
                      shouldValidate: true,
                    })
                  }
                  className={`${INPUT_CLASS} font-mono uppercase tabular-nums`}
                />
                {errors.leg1_origin && (
                  <p className="mt-1 text-xs text-[var(--risk-red-ink)]">
                    {errors.leg1_origin.message}
                  </p>
                )}
              </div>

              <div className="sm:col-span-3">
                <label
                  htmlFor="leg1_destination"
                  className="block text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Transfer station
                </label>
                <input
                  id="leg1_destination"
                  type="text"
                  list="corridor-stations"
                  maxLength={5}
                  {...register('leg1_destination')}
                  onChange={(e) =>
                    setValue('leg1_destination', e.target.value.toUpperCase(), {
                      shouldValidate: true,
                    })
                  }
                  className={`${INPUT_CLASS} font-mono uppercase tabular-nums`}
                />
                {errors.leg1_destination && (
                  <p className="mt-1 text-xs text-[var(--risk-red-ink)]">
                    {errors.leg1_destination.message}
                  </p>
                )}
              </div>

              <div className="sm:col-span-4">
                <label
                  htmlFor="leg1_arrival_local"
                  className="block text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Scheduled arrival (IST)
                </label>
                <input
                  id="leg1_arrival_local"
                  type="datetime-local"
                  {...register('leg1_arrival_local')}
                  className={`${INPUT_CLASS} font-mono tabular-nums`}
                />
                {errors.leg1_arrival_local && (
                  <p className="mt-1 text-xs text-[var(--risk-red-ink)]">
                    {errors.leg1_arrival_local.message}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Leg 2 */}
          <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
            <h3 className="text-xs font-semibold text-[var(--ink-primary)]">
              Leg 2 · Connecting train
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-3">
                <label
                  htmlFor="leg2_train_no"
                  className="block text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Train No. (5 digits)
                </label>
                <input
                  id="leg2_train_no"
                  type="text"
                  inputMode="numeric"
                  maxLength={5}
                  {...register('leg2_train_no')}
                  className={`${INPUT_CLASS} font-mono tabular-nums`}
                />
                {errors.leg2_train_no && (
                  <p className="mt-1 text-xs text-[var(--risk-red-ink)]">
                    {errors.leg2_train_no.message}
                  </p>
                )}
              </div>

              <div className="sm:col-span-3">
                <label
                  htmlFor="leg2_origin"
                  className="block text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Transfer station (synced)
                </label>
                <input
                  id="leg2_origin"
                  type="text"
                  readOnly
                  {...register('leg2_origin')}
                  className="mt-1 w-full cursor-not-allowed rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-slate-900/60 px-2.5 py-2 font-mono text-sm uppercase text-[var(--ink-secondary)] tabular-nums"
                />
                {errors.leg2_origin && (
                  <p className="mt-1 text-xs text-[var(--risk-red-ink)]">
                    {errors.leg2_origin.message}
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="leg2_destination"
                  className="block text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Destination
                </label>
                <input
                  id="leg2_destination"
                  type="text"
                  list="corridor-stations"
                  maxLength={5}
                  {...register('leg2_destination')}
                  onChange={(e) =>
                    setValue('leg2_destination', e.target.value.toUpperCase(), {
                      shouldValidate: true,
                    })
                  }
                  className={`${INPUT_CLASS} font-mono uppercase tabular-nums`}
                />
                {errors.leg2_destination && (
                  <p className="mt-1 text-xs text-[var(--risk-red-ink)]">
                    {errors.leg2_destination.message}
                  </p>
                )}
              </div>

              <div className="sm:col-span-4">
                <label
                  htmlFor="leg2_departure_local"
                  className="block text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Scheduled departure (IST)
                </label>
                <input
                  id="leg2_departure_local"
                  type="datetime-local"
                  {...register('leg2_departure_local')}
                  className={`${INPUT_CLASS} font-mono tabular-nums`}
                />
                {errors.leg2_departure_local && (
                  <p className="mt-1 text-xs text-[var(--risk-red-ink)]">
                    {errors.leg2_departure_local.message}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Section 2: Traveler & Alerts */}
        <div className="mt-6 space-y-5 border-t border-[var(--border-hairline)] pt-5">
          <div>
            <h2 className="section-heading">2. Traveler &amp; Alerts</h2>
            <p className="text-xs text-[var(--ink-secondary)]">
              Transfer profile sets the walking/footbridge buffer; alerts fire once per crisis unless survival recovers above reset %.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-4">
              <label
                htmlFor="traveler_name"
                className="block text-xs font-medium text-[var(--ink-secondary)]"
              >
                Passenger name
              </label>
              <input
                id="traveler_name"
                type="text"
                {...register('traveler_name')}
                className={INPUT_CLASS}
              />
              {errors.traveler_name && (
                <p className="mt-1 text-xs text-[var(--risk-red-ink)]">
                  {errors.traveler_name.message}
                </p>
              )}
            </div>

            <div className="sm:col-span-8">
              <span className="block text-xs font-medium text-[var(--ink-secondary)]">
                Transfer profile (station changeover buffer)
              </span>
              <div
                role="radiogroup"
                aria-label="Transfer buffer profile"
                className="mt-1 grid grid-cols-3 divide-x divide-[var(--border-hairline)] overflow-hidden rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-input)]"
              >
                {(Object.keys(TRANSFER_PROFILE_META) as TransferProfile[]).map((profileKey) => {
                  const meta = TRANSFER_PROFILE_META[profileKey];
                  const active = selectedProfile === profileKey;
                  return (
                    <label
                      key={profileKey}
                      className={`cursor-pointer px-3 py-2 text-left transition-colors ${
                        active
                          ? 'bg-sky-500/20 text-sky-100 shadow-[inset_0_0_0_1px_rgba(56,189,248,0.45)]'
                          : 'text-[var(--ink-secondary)] hover:bg-slate-800/70 hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      <input
                        type="radio"
                        value={profileKey}
                        {...register('transfer_profile')}
                        className="sr-only"
                      />
                      <span className="block font-mono text-xs font-bold text-[var(--ink-primary)] tabular-nums">
                        {meta.bufferMin} min
                      </span>
                      <span className="block text-[11px]">{meta.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
            <div className="sm:col-span-3">
              <label
                htmlFor="alert_channel_type"
                className="block text-xs font-medium text-[var(--ink-secondary)]"
              >
                Alert channel
              </label>
              <select
                id="alert_channel_type"
                {...register('alert_channel_type')}
                className={INPUT_CLASS}
              >
                <option value="email">Email (SNS)</option>
                <option value="webhook">HTTPS Webhook</option>
              </select>
            </div>

            <div className="sm:col-span-5">
              <label
                htmlFor="alert_destination"
                className="block text-xs font-medium text-[var(--ink-secondary)]"
              >
                {channelType === 'email' ? 'Passenger email address' : 'Webhook URL'}
              </label>
              <input
                id="alert_destination"
                type={channelType === 'email' ? 'email' : 'url'}
                placeholder={
                  channelType === 'email'
                    ? 'traveler@example.com'
                    : 'https://hooks.example.com/kohraconnect'
                }
                {...register('alert_destination')}
                className={INPUT_CLASS}
              />
              {errors.alert_destination && (
                <p className="mt-1 text-xs text-[var(--risk-red-ink)]">
                  {errors.alert_destination.message}
                </p>
              )}
              <p className="mt-1 text-[11px] text-[var(--ink-secondary)]">
                Real emails receive a one-time AWS SNS confirmation link automatically on creation
                (confirm once to get alerts). Example/test domains are skipped.
              </p>
            </div>

            <div className="sm:col-span-4">
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor="alert_threshold"
                  className="font-medium text-[var(--ink-secondary)]"
                >
                  Alert threshold
                </label>
                <span className="whitespace-nowrap font-mono font-semibold text-[var(--ink-primary)] tabular-nums">
                  &lt; {Math.round(threshold * 100)}% (reset ≥ {hysteresisReset}%)
                </span>
              </div>
              <input
                id="alert_threshold"
                type="range"
                min={0.3}
                max={0.9}
                step={0.05}
                value={threshold}
                onChange={(e) =>
                  setValue('alert_threshold', Number(e.target.value), { shouldValidate: true })
                }
                className="mt-3 w-full accent-sky-400"
              />
              <p className="mt-1 text-[11px] text-[var(--ink-muted)]">
                Hysteresis reset (+10%) prevents duplicate alert spam if risk oscillates near the threshold.
              </p>
            </div>
          </div>
        </div>

        {/* Submit Row */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border-hairline)] pt-4">
          <details className="text-xs text-[var(--ink-secondary)]">
            <summary className="cursor-pointer font-medium hover:text-[var(--ink-primary)]">
              How this works
            </summary>
            <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-[var(--ink-secondary)]">
              Survival probabilities and ±confidence halos are computed server-side from fog
              visibility and train GPS age. DynamoDB conditional locks ensure alerts fire once per
              crisis via SNS email or HTTPS webhook.
            </p>
          </details>

          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex cursor-pointer items-center justify-center rounded-[var(--radius-control)] border border-sky-400/40 bg-sky-500/20 px-5 py-2.5 text-sm font-semibold text-sky-100 transition-colors hover:bg-sky-500/30 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? 'Starting monitor...' : 'Monitor Connection Risk'}
          </button>
        </div>
      </form>
    </section>
  );
}
