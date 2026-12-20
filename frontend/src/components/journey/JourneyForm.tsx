import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, Play, Search, TrainFront } from 'lucide-react';
import { DEMO_TRIP_PRESET } from '../../mocks/mockResponses';
import { tripService } from '../../services/tripService';
import {
  CORRIDOR_STATIONS,
  TRANSFER_PROFILE_META,
  type LiveTrainSearchItem,
  type StationSuggestion,
  type TransferProfile,
  type TripRequest,
} from '../../types/contracts';
import {
  JourneyFormSchema,
  addMinutesToLocalDateTime,
  computeLeg2CandidateSchedule,
  formValuesToTripRequest,
  isLocalDateTimeAfter,
  normalizeClockHHMM,
  toLocalDateTimeInput,
  type JourneyFormValues,
  type Leg2CandidateSchedule,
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

/** Instant offline station directory merged with live irctc.dev /live/stations suggestions. */
const QUICK_STATIONS: ReadonlyArray<StationSuggestion> = [
  { code: 'NDLS', name: 'New Delhi' },
  { code: 'CNB', name: 'Kanpur Central' },
  { code: 'BSB', name: 'Varanasi Jn' },
  { code: 'LKO', name: 'Lucknow NR' },
  { code: 'PRYJ', name: 'Prayagraj Jn' },
  { code: 'PNBE', name: 'Patna Jn' },
  { code: 'GZB', name: 'Ghaziabad' },
  { code: 'ALD', name: 'Prayagraj (ALD)' },
  { code: 'DDU', name: 'Pt. DD Upadhyaya Jn' },
  { code: 'MFP', name: 'Muzaffarpur Jn' },
  { code: 'HWH', name: 'Howrah Jn' },
  { code: 'BPL', name: 'Bhopal Jn' },
  { code: 'AGC', name: 'Agra Cantt' },
  { code: 'JP', name: 'Jaipur' },
  { code: 'ADI', name: 'Ahmedabad Jn' },
  { code: 'MMCT', name: 'Mumbai Central' },
  { code: 'SBC', name: 'KSR Bengaluru' },
  { code: 'MAS', name: 'MGR Chennai Central' },
];

/** Varied realistic origins across the 4 transfer hubs (not all NDLS). */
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
    leg1_train_no: '12382',
    leg1_origin: 'PRYJ',
    leg1_destination: 'BSB',
    leg1_arrival_local: '2026-12-18T21:30',
    leg2_train_no: '15125',
    leg2_origin: 'BSB',
    leg2_destination: 'PNBE',
    leg2_departure_local: '2026-12-18T22:15',
  },
  LKO: {
    leg1_train_no: '12180',
    leg1_origin: 'CNB',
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
    leg2_train_no: '12382',
    leg2_origin: 'PRYJ',
    leg2_destination: 'BSB',
    leg2_departure_local: '2026-12-18T22:15',
  },
};

function mergeStationSuggestions(
  query: string,
  liveStations: StationSuggestion[],
): StationSuggestion[] {
  const needle = query.trim().toLowerCase();
  const seen = new Set<string>();
  const out: StationSuggestion[] = [];

  const pushUnique = (s: StationSuggestion) => {
    const code = s.code.trim().toUpperCase();
    if (!code || seen.has(code)) return;
    seen.add(code);
    out.push({ code, name: s.name || code });
  };

  for (const s of liveStations) pushUnique(s);
  for (const s of QUICK_STATIONS) {
    if (!needle || s.code.toLowerCase().includes(needle) || s.name.toLowerCase().includes(needle)) {
      pushUnique(s);
    }
  }
  return out.slice(0, 12);
}

function buildLocalDateTime(baseLocal: string, hhmm: string): string {
  const datePart = /^\d{4}-\d{2}-\d{2}/.test(baseLocal) ? baseLocal.slice(0, 10) : '2026-12-18';
  return `${datePart}T${hhmm}`;
}

interface StationAutocompleteInputProps {
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  error?: string;
  inputRefCallback?: (el: HTMLInputElement | null) => void;
  onChangeCode: (nextCode: string) => void;
  onBlur?: () => void;
}

function StationAutocompleteInput({
  id,
  label,
  value,
  placeholder,
  error,
  inputRefCallback,
  onChangeCode,
  onBlur,
}: StationAutocompleteInputProps) {
  const [open, setOpen] = useState(false);
  const [liveItems, setLiveItems] = useState<StationSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const trimmed = value.trim();
    if (!open || trimmed.length < 2) {
      setLiveItems([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      tripService
        .searchStations(trimmed)
        .then((res) => {
          if (!cancelled) {
            setLiveItems(res.status === 'ok' ? res.stations : []);
            setSearching(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setLiveItems([]);
            setSearching(false);
          }
        });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [value, open]);

  useEffect(() => {
    const handleOutside = (ev: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const suggestions = mergeStationSuggestions(value, liveItems);

  return (
    <div ref={containerRef} className="relative">
      <label htmlFor={id} className="block text-xs font-medium text-[var(--ink-secondary)]">
        {label}
      </label>
      <input
        ref={inputRefCallback}
        id={id}
        type="text"
        value={value}
        placeholder={placeholder}
        maxLength={5}
        autoComplete="off"
        role="combobox"
        aria-expanded={open && suggestions.length > 0}
        aria-controls={`${id}-listbox`}
        aria-autocomplete="list"
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          onChangeCode(e.target.value.toUpperCase());
          setOpen(true);
        }}
        onBlur={() => {
          onBlur?.();
        }}
        className={`${INPUT_CLASS} font-mono uppercase tabular-nums`}
      />
      {open && suggestions.length > 0 && (
        <ul
          id={`${id}-listbox`}
          role="listbox"
          aria-label={`${label} suggestions`}
          className="absolute left-0 right-0 z-30 mt-1 max-h-52 overflow-y-auto rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[#0c1522]/98 py-1 shadow-xl backdrop-blur-md"
        >
          {searching && (
            <li className="flex items-center gap-1.5 px-2.5 py-1 text-[10px] text-[var(--ink-muted)]">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              Searching stations...
            </li>
          )}
          {suggestions.map((st) => (
            <li key={st.code} role="option" aria-selected={value.toUpperCase() === st.code}>
              <button
                type="button"
                onMouseDown={(e) => {
                  // Prevent input blur before click registers
                  e.preventDefault();
                }}
                onClick={() => {
                  onChangeCode(st.code);
                  setOpen(false);
                }}
                className="flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-sky-500/20"
              >
                <span className="font-mono font-semibold text-sky-200">{st.code}</span>
                <span className="truncate text-[11px] text-[var(--ink-secondary)]">{st.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="mt-1 text-xs text-[var(--risk-red-ink)]">{error}</p>}
    </div>
  );
}

interface TrainPickerState {
  open: boolean;
  loading: boolean;
  status: 'idle' | 'ok' | 'disabled' | 'unavailable';
  trains: LiveTrainSearchItem[];
  note: string | null;
}

const INITIAL_PICKER_STATE: TrainPickerState = {
  open: false,
  loading: false,
  status: 'idle',
  trains: [],
  note: null,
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

  const transferInputRef = useRef<HTMLInputElement | null>(null);
  const [leg1Picker, setLeg1Picker] = useState<TrainPickerState>(INITIAL_PICKER_STATE);
  const [leg2Picker, setLeg2Picker] = useState<TrainPickerState>(INITIAL_PICKER_STATE);
  const [leg2AutoAdjustedHint, setLeg2AutoAdjustedHint] = useState<string | null>(null);

  const leg1Origin = watch('leg1_origin');
  const transferStation = watch('leg1_destination');
  const leg1Arrival = watch('leg1_arrival_local');
  const leg2Destination = watch('leg2_destination');
  const leg2Departure = watch('leg2_departure_local');
  const channelType = watch('alert_channel_type');
  const threshold = watch('alert_threshold');
  const selectedProfile = watch('transfer_profile');
  const prevLeg1ArrivalRef = useRef(leg1Arrival);

  // Keep leg2.origin synchronized with leg1.destination per transfer invariant
  useEffect(() => {
    const normalized = (transferStation || '').trim().toUpperCase();
    setValue('leg2_origin', normalized, { shouldValidate: true });
  }, [transferStation, setValue]);

  // If Leg 1 arrival moves at/past Leg 2 departure, auto-bump Leg 2 to +45m so validation stays valid
  useEffect(() => {
    if (prevLeg1ArrivalRef.current === leg1Arrival) return;
    prevLeg1ArrivalRef.current = leg1Arrival;
    if (!isLocalDateTimeAfter(leg2Departure, leg1Arrival)) {
      const bumped = addMinutesToLocalDateTime(leg1Arrival, 45);
      if (bumped) {
        setValue('leg2_departure_local', bumped, { shouldValidate: true, shouldDirty: true });
        setLeg2AutoAdjustedHint(
          'Auto-shifted +45m after updated Leg 1 arrival — verify or pick a Leg 2 train.',
        );
      }
    }
  }, [leg1Arrival, leg2Departure, setValue]);

  const leg2Rows = useMemo(() => {
    const getTier = (layoverMin: number | null): number => {
      if (layoverMin === null) return 2;
      if (layoverMin >= 15 && layoverMin <= 720) return 0; // Realistic 15m-12h transfers first
      return 1;
    };
    return leg2Picker.trains
      .map((train) => ({
        train,
        schedule: computeLeg2CandidateSchedule(leg1Arrival, train.departure_time),
      }))
      .sort((a, b) => {
        const layA = a.schedule?.layoverMin ?? null;
        const layB = b.schedule?.layoverMin ?? null;
        const tierDiff = getTier(layA) - getTier(layB);
        if (tierDiff !== 0) return tierDiff;
        return (layA ?? Number.MAX_SAFE_INTEGER) - (layB ?? Number.MAX_SAFE_INTEGER);
      });
  }, [leg2Picker.trains, leg1Arrival]);

  const handleFindTrains = async (leg: 1 | 2) => {
    const fromCode = (leg === 1 ? leg1Origin : transferStation).trim().toUpperCase();
    const toCode = (leg === 1 ? transferStation : leg2Destination).trim().toUpperCase();
    const rawLocal =
      leg === 1
        ? leg1Arrival
        : /^\d{4}-\d{2}-\d{2}/.test(leg1Arrival)
          ? leg1Arrival
          : leg2Departure;
    const dateIso = /^\d{4}-\d{2}-\d{2}/.test(rawLocal) ? rawLocal.slice(0, 10) : '2026-12-18';
    const setPicker = leg === 1 ? setLeg1Picker : setLeg2Picker;

    if (!/^[A-Z]{2,5}$/.test(fromCode) || !/^[A-Z]{2,5}$/.test(toCode)) {
      setPicker({
        open: true,
        loading: false,
        status: 'unavailable',
        trains: [],
        note: 'Enter valid 2–5 letter station codes before searching.',
      });
      return;
    }

    setPicker({ open: true, loading: true, status: 'idle', trains: [], note: null });
    try {
      const res = await tripService.searchTrains(fromCode, toCode, dateIso);
      if (res.status === 'ok') {
        setPicker({
          open: true,
          loading: false,
          status: 'ok',
          trains: res.trains,
          note:
            res.trains.length === 0
              ? `No trains returned for ${fromCode} → ${toCode} on ${dateIso}. Enter a 5-digit train number manually.`
              : null,
        });
      } else {
        setPicker({
          open: true,
          loading: false,
          status: res.status,
          trains: [],
          note: 'Live search unavailable — enter any 5-digit train number manually.',
        });
      }
    } catch {
      setPicker({
        open: true,
        loading: false,
        status: 'unavailable',
        trains: [],
        note: 'Live search unavailable — enter any 5-digit train number manually.',
      });
    }
  };

  const handleSelectTrain = (
    leg: 1 | 2,
    tr: LiveTrainSearchItem,
    leg2Schedule: Leg2CandidateSchedule | null = null,
  ) => {
    const cleanNo = tr.train_no.replace(/\D/g, '').slice(0, 5);
    if (leg === 1) {
      if (cleanNo.length === 5) {
        setValue('leg1_train_no', cleanNo, { shouldValidate: true, shouldDirty: true });
      }
      const arrHHMM = normalizeClockHHMM(tr.arrival_time || '');
      if (arrHHMM) {
        setValue('leg1_arrival_local', buildLocalDateTime(leg1Arrival, arrHHMM), {
          shouldValidate: true,
          shouldDirty: true,
        });
      }
      setLeg1Picker((prev) => ({ ...prev, open: false }));
    } else {
      if (cleanNo.length === 5) {
        setValue('leg2_train_no', cleanNo, { shouldValidate: true, shouldDirty: true });
      }
      const computedSchedule =
        leg2Schedule ?? computeLeg2CandidateSchedule(leg1Arrival, tr.departure_time);
      if (computedSchedule) {
        setValue('leg2_departure_local', computedSchedule.departureLocal, {
          shouldValidate: true,
          shouldDirty: true,
        });
      } else if (!isLocalDateTimeAfter(leg2Departure, leg1Arrival)) {
        const bumped = addMinutesToLocalDateTime(leg1Arrival, 45);
        if (bumped) {
          setValue('leg2_departure_local', bumped, { shouldValidate: true, shouldDirty: true });
        }
      }
      setLeg2AutoAdjustedHint(null);
      setLeg2Picker((prev) => ({ ...prev, open: false }));
    }
  };

  const submitHandler = handleSubmit(async (values) => {
    const payload = formValuesToTripRequest(values);
    await onSubmitTrip(payload);
  });

  const hysteresisReset = Math.min(100, Math.round((threshold + 0.1) * 100));

  const renderPickerPanel = (
    leg: 1 | 2,
    state: TrainPickerState,
    rows: Array<{ train: LiveTrainSearchItem; schedule: Leg2CandidateSchedule | null }>,
  ) => {
    if (!state.open) return null;
    const setPicker = leg === 1 ? setLeg1Picker : setLeg2Picker;
    return (
      <div
        data-testid={`leg${leg}-train-picker`}
        className="rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-slate-950/70 p-2.5 text-xs"
      >
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
            {state.loading
              ? 'Searching live trains...'
              : state.status === 'ok'
                ? `${rows.length} trains via irctc.dev`
                : 'Manual entry ready'}
          </span>
          <button
            type="button"
            onClick={() => setPicker((p) => ({ ...p, open: false }))}
            className="cursor-pointer font-mono text-[10px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
          >
            Close
          </button>
        </div>

        {state.loading ? (
          <div className="flex items-center gap-2 py-2 text-[var(--ink-secondary)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-300" aria-hidden="true" />
            <span>Querying live timetable...</span>
          </div>
        ) : state.note ? (
          <p className="py-1 text-[11px] text-[var(--ink-secondary)]">{state.note}</p>
        ) : (
          <ul className="max-h-48 space-y-1 overflow-y-auto pr-1">
            {rows.map(({ train: tr, schedule }, idx) => (
              <li key={`${tr.train_no}-${idx}`}>
                <button
                  type="button"
                  onClick={() => handleSelectTrain(leg, tr, schedule)}
                  className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-transparent bg-white/[0.03] px-2.5 py-1.5 text-left transition-colors hover:border-sky-400/45 hover:bg-sky-500/15"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <TrainFront className="h-3 w-3 shrink-0 text-sky-300" aria-hidden="true" />
                    <span className="font-mono font-semibold text-white tabular-nums">
                      {tr.train_no}
                    </span>
                    {tr.train_name && (
                      <span className="truncate text-[var(--ink-secondary)]">{tr.train_name}</span>
                    )}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {leg === 2 && schedule && (
                      <span
                        data-testid={`leg2-layover-badge-${tr.train_no}`}
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums ${
                          schedule.nextDay
                            ? 'border border-amber-400/35 bg-amber-500/15 text-amber-200'
                            : 'border border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                        }`}
                      >
                        {schedule.badge}
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-sky-200 tabular-nums">
                      {tr.departure_time || '—'} → {tr.arrival_time || '—'}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };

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
            Pick any Indian Railways station and train pair, or jump straight into the NDLS → CNB → BSB demo.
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
        {/* Section 1: Journey */}
        <div className="space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="section-heading">1. Journey</h2>
              <p className="text-xs text-[var(--ink-secondary)]">
                Type any station code/name or search live trains for both legs in IST (+05:30).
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
                        setLeg1Picker(INITIAL_PICKER_STATE);
                        setLeg2Picker(INITIAL_PICKER_STATE);
                        setLeg2AutoAdjustedHint(null);
                      }}
                      className={`cursor-pointer rounded-[var(--radius-control)] border px-2 py-0.5 font-mono text-xs transition-colors tabular-nums ${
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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[var(--ink-primary)]">
                Leg 1 · Inbound train
              </h3>
              <button
                type="button"
                data-testid="leg1-find-trains-btn"
                onClick={() => void handleFindTrains(1)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-control)] border border-sky-400/35 bg-sky-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-sky-200 transition-colors hover:bg-sky-500/20"
              >
                <Search className="h-3 w-3" aria-hidden="true" />
                <span>Find trains</span>
              </button>
            </div>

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
                <StationAutocompleteInput
                  id="leg1_origin"
                  label="Origin"
                  value={leg1Origin || ''}
                  placeholder="NDLS"
                  error={errors.leg1_origin?.message}
                  onChangeCode={(next) =>
                    setValue('leg1_origin', next, { shouldValidate: true, shouldDirty: true })
                  }
                />
              </div>

              <div className="sm:col-span-3">
                <StationAutocompleteInput
                  id="leg1_destination"
                  label="Transfer station"
                  value={transferStation || ''}
                  placeholder="CNB"
                  error={errors.leg1_destination?.message}
                  inputRefCallback={(el) => {
                    transferInputRef.current = el;
                  }}
                  onChangeCode={(next) =>
                    setValue('leg1_destination', next, { shouldValidate: true, shouldDirty: true })
                  }
                />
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

            {renderPickerPanel(
              1,
              leg1Picker,
              leg1Picker.trains.map((train) => ({ train, schedule: null })),
            )}
          </div>

          {/* Leg 2 */}
          <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[var(--ink-primary)]">
                Leg 2 · Connecting train
              </h3>
              <button
                type="button"
                data-testid="leg2-find-trains-btn"
                onClick={() => void handleFindTrains(2)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-control)] border border-sky-400/35 bg-sky-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-sky-200 transition-colors hover:bg-sky-500/20"
              >
                <Search className="h-3 w-3" aria-hidden="true" />
                <span>Find trains</span>
              </button>
            </div>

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
                  Synced from Leg 1
                </label>
                <input
                  id="leg2_origin"
                  type="text"
                  readOnly
                  title="Click to edit Transfer station in Leg 1"
                  onClick={() => transferInputRef.current?.focus()}
                  onFocus={() => transferInputRef.current?.focus()}
                  {...register('leg2_origin')}
                  className="mt-1 w-full cursor-pointer rounded-[var(--radius-control)] border border-dashed border-[var(--border-strong)] bg-slate-900/60 px-2.5 py-2 font-mono text-sm uppercase text-[var(--ink-secondary)] transition-colors hover:border-sky-400/50 hover:text-sky-200 tabular-nums"
                />
                {errors.leg2_origin && (
                  <p className="mt-1 text-xs text-[var(--risk-red-ink)]">
                    {errors.leg2_origin.message}
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <StationAutocompleteInput
                  id="leg2_destination"
                  label="Destination"
                  value={leg2Destination || ''}
                  placeholder="BSB"
                  error={errors.leg2_destination?.message}
                  onChangeCode={(next) =>
                    setValue('leg2_destination', next, { shouldValidate: true, shouldDirty: true })
                  }
                />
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
                  {...register('leg2_departure_local', {
                    onChange: () => setLeg2AutoAdjustedHint(null),
                  })}
                  className={`${INPUT_CLASS} font-mono tabular-nums`}
                />
                {errors.leg2_departure_local ? (
                  <p className="mt-1 text-xs text-[var(--risk-red-ink)]">
                    {errors.leg2_departure_local.message}
                  </p>
                ) : (
                  leg2AutoAdjustedHint && (
                    <p
                      data-testid="leg2-auto-adjusted-hint"
                      className="mt-1 text-[11px] text-amber-300"
                    >
                      {leg2AutoAdjustedHint}
                    </p>
                  )
                )}
              </div>
            </div>

            {renderPickerPanel(2, leg2Picker, leg2Rows)}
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
