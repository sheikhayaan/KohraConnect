import { Component, type ErrorInfo, type ReactNode, useEffect, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DEMO_TRIP_PRESET } from './mocks/mockResponses';
import type { SimulatorScenario, TripRequest } from './types/contracts';
import { useStoredTripContext } from './hooks/useStoredTripContext';
import { useTripWorkflow } from './hooks/useTripWorkflow';
import { TopBar } from './components/layout/TopBar';
import {
  MobileSectionTabs,
  type MobileDashboardTab,
} from './components/layout/MobileSectionTabs';
import { JourneyForm } from './components/journey/JourneyForm';
import { ActiveJourneyBar } from './components/journey/ActiveJourneyBar';
import { SimulatorToolbar } from './components/simulator/SimulatorToolbar';
import { DegradedBanner } from './components/dashboard/DegradedBanner';
import { SurvivalRiskCard } from './components/dashboard/SurvivalRiskCard';
import { ConnectionTimeline } from './components/dashboard/ConnectionTimeline';
import { TelemetryMetrics } from './components/dashboard/TelemetryMetrics';
import { FreshnessChips } from './components/dashboard/FreshnessChips';
import { EvidenceList } from './components/dashboard/EvidenceList';
import { LiveStationBoard } from './components/dashboard/LiveStationBoard';
import { BackupRoutesPanel } from './components/recovery/BackupRoutesPanel';
import { AlertStatePanel } from './components/alerts/AlertStatePanel';
import { AuditTimeline, buildAuditRowKey } from './components/alerts/AuditTimeline';
import { ErrorBanner } from './components/ui/ErrorBanner';
import { LoadingSkeleton } from './components/ui/LoadingSkeleton';
import { RiskBandBadge } from './components/ui/StatusBadge';
import { AmbientBandBackdrop } from './components/ui/AmbientBandBackdrop';
import { FogOverlay } from './components/ui/FogOverlay';
import { FogFlythroughHero } from './components/hero/FogFlythroughHero';
import { AlertToast, type AlertToastPayload } from './components/ui/AlertToast';
import { formatPercent, formatSignedMinutes } from './utils/formatters';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5000,
      refetchOnWindowFocus: false,
    },
  },
});

interface BoundaryState {
  hasError: boolean;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { hasError: false };

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('KohraConnect UI boundary error:', error.message, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto max-w-xl p-6">
          <ErrorBanner
            title="Unexpected display error"
            message="KohraConnect encountered an unexpected error rendering this view."
            onRetry={() => window.location.reload()}
          />
        </div>
      );
    }
    return this.props.children;
  }
}

function getInitialTripIdFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const val = params.get('trip_id');
    return val && /^trip_[A-Za-z0-9_-]{3,40}$/.test(val) ? val : null;
  } catch {
    return null;
  }
}

function shouldShowHeroInitially(initialTripId: string | null): boolean {
  if (initialTripId) return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('app') === '1') return false;
    return true;
  } catch {
    return true;
  }
}

function KohraConnectWorkspace() {
  const initialTripId = getInitialTripIdFromUrl();
  const [showHero, setShowHero] = useState(() => shouldShowHeroInitially(initialTripId));
  const [showSetupForm, setShowSetupForm] = useState(!initialTripId);
  const [mobileTab, setMobileTab] = useState<MobileDashboardTab>('overview');
  const [useLiveWeather, setUseLiveWeather] = useState(false);
  const [traceMap, setTraceMap] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<AlertToastPayload | null>(null);

  const prevTraceRef = useRef<string | null>(null);
  const prevSuppressedRef = useRef<number>(0);
  const prevEpochRef = useRef<number>(0);

  const workflow = useTripWorkflow(initialTripId);
  const { tripContext, saveTripContext, clearTripContext } = useStoredTripContext(initialTripId);

  const { trip } = workflow;
  const isDashboardVisible = Boolean(workflow.tripId) && !showSetupForm;

  // Record audit row -> trace_id correlation & emit alert/suppression toast notifications
  useEffect(() => {
    if (!trip) return;

    const latestRow = trip.audit_timeline[trip.audit_timeline.length - 1];
    if (latestRow) {
      const key = buildAuditRowKey(latestRow);
      setTraceMap((prev) => (prev[key] === trip.trace_id ? prev : { ...prev, [key]: trip.trace_id }));
    }

    const traceChanged = prevTraceRef.current !== null && prevTraceRef.current !== trip.trace_id;
    const suppressedIncreased = trip.alert_state.duplicate_suppressed_count > prevSuppressedRef.current;
    const epochIncreased = trip.alert_state.alert_epoch > prevEpochRef.current;

    if (traceChanged || suppressedIncreased || epochIncreased) {
      if (suppressedIncreased || latestRow?.event === 'DUPLICATE_SUPPRESSED') {
        setToast({
          id: `${trip.trace_id}-suppressed-${trip.alert_state.duplicate_suppressed_count}`,
          kind: 'suppressed',
          title: 'SNS lock blocked duplicate alert',
          detail: `Epoch #${trip.alert_state.alert_epoch} · Total blocked: ${trip.alert_state.duplicate_suppressed_count}`,
        });
      } else if (epochIncreased || latestRow?.event === 'ALERT_DISPATCHED') {
        setToast({
          id: `${trip.trace_id}-dispatched-${trip.alert_state.alert_epoch}`,
          kind: 'dispatched',
          title: 'Alert dispatched',
          detail: trip.alert_state.sns_message_id
            ? `SNS published (${trip.alert_state.sns_message_id.slice(0, 12)}…)`
            : `Alert sent for ${trip.risk.band} band`,
        });
      }
    }

    prevTraceRef.current = trip.trace_id;
    prevSuppressedRef.current = trip.alert_state.duplicate_suppressed_count;
    prevEpochRef.current = trip.alert_state.alert_epoch;
  }, [trip]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const handleRegisterTrip = async (req: TripRequest) => {
    prevTraceRef.current = null;
    prevSuppressedRef.current = 0;
    prevEpochRef.current = 0;
    setTraceMap({});
    setToast(null);
    const created = await workflow.createTrip(req);
    saveTripContext(created.trip_id, req);
    setShowSetupForm(false);
    setMobileTab('overview');
  };

  const handleLoadDemo = async () => {
    await handleRegisterTrip(DEMO_TRIP_PRESET);
  };

  const handleNewJourney = () => {
    prevTraceRef.current = null;
    prevSuppressedRef.current = 0;
    prevEpochRef.current = 0;
    setTraceMap({});
    setToast(null);
    workflow.resetTrip();
    clearTripContext();
    setShowSetupForm(true);
  };

  const handleSimulate = async (scenario: SimulatorScenario) => {
    await workflow.simulateScenario({ scenario, useLiveWeather });
  };

  const latestAuditEvent = trip?.audit_timeline[trip.audit_timeline.length - 1]?.event ?? null;
  const hasLiveIrctc = Boolean(
    trip?.audit_timeline.some((row) => row.detail.includes('Live train delay via irctc.dev')),
  );

  const handleOpenMonitor = () => {
    setShowHero(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleShowIntro = () => {
    setShowHero(true);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  if (showHero) {
    return <FogFlythroughHero onOpenMonitor={handleOpenMonitor} />;
  }

  return (
    <div className="relative min-h-screen overflow-x-clip bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      <AmbientBandBackdrop band={isDashboardVisible && trip ? trip.risk.band : null} />
      <FogOverlay
        active
        visibilityMeters={isDashboardVisible && trip ? trip.telemetry_health.fog_visibility_m : 620}
      />

      <div className="relative z-10">
        <TopBar
          hasActiveTrip={Boolean(workflow.tripId)}
          onNewJourney={handleNewJourney}
          onShowIntro={handleShowIntro}
        />

        <main className="mx-auto max-w-[1240px] space-y-5 px-4 pt-5 pb-28 sm:px-6 sm:pt-6">
          {!isDashboardVisible ? (
            <JourneyForm
              onSubmitTrip={handleRegisterTrip}
              onLoadDemo={handleLoadDemo}
              isSubmitting={workflow.isCreatingTrip}
              serverError={
                workflow.createError
                  ? {
                      message: workflow.createError.message,
                      details: workflow.createError.details,
                      traceId: workflow.createError.traceId,
                    }
                  : null
              }
              onDismissError={workflow.resetCreateError}
            />
          ) : (
            <>
              {workflow.tripError && !trip && (
                <ErrorBanner
                  title={
                    workflow.tripError.status === 404
                      ? 'Monitored trip not found'
                      : 'Unable to fetch trip telemetry'
                  }
                  message={workflow.tripError.message}
                  details={workflow.tripError.details}
                  traceId={workflow.tripError.traceId}
                  onRetry={
                    workflow.tripError.status === 404 ? handleNewJourney : () => workflow.refetchTrip()
                  }
                />
              )}

              {workflow.isLoadingTrip && !trip && <LoadingSkeleton />}

              {trip && (
                <div className="space-y-5">
                  <ActiveJourneyBar
                    trip={trip}
                    tripContext={tripContext}
                    onEditNewTrip={() => setShowSetupForm(true)}
                  />

                  {/* Persistent Mobile Risk Bar */}
                  <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-2.5 md:hidden">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-lg font-bold tabular-nums">
                        {formatPercent(trip.risk.survival_probability)}
                      </span>
                      <RiskBandBadge band={trip.risk.band} />
                    </div>
                    <span className="font-mono text-xs font-semibold text-[var(--ink-secondary)] tabular-nums">
                      Margin {formatSignedMinutes(trip.risk.net_margin_min)}
                    </span>
                  </div>

                  {/* Full-width unboxed degraded ribbon at top of result */}
                  <DegradedBanner telemetryHealth={trip.telemetry_health} />

                  {workflow.simulateError && (
                    <ErrorBanner
                      title="Simulation dispatch failed"
                      message={workflow.simulateError.message}
                      details={workflow.simulateError.details}
                      traceId={workflow.simulateError.traceId}
                    />
                  )}

                  {workflow.pollTimedOut && (
                    <ErrorBanner
                      title="Evaluation update delayed"
                      message="The update was accepted, but the latest trace has not appeared yet."
                      onRetry={() => workflow.refetchTrip()}
                    />
                  )}

                  {workflow.tripError && (
                    <ErrorBanner
                      title="Background refresh failed"
                      message="Showing the last recorded snapshot while retrying."
                      onRetry={() => workflow.refetchTrip()}
                    />
                  )}

                  <MobileSectionTabs
                    activeTab={mobileTab}
                    onSelectTab={setMobileTab}
                    backupCount={trip.backup_routes.length}
                    suppressedCount={trip.alert_state.duplicate_suppressed_count}
                  />

                  {/* Desktop 12-Col Grid: Primary Left (7 cols) + Quiet Secondary Right (5 cols) */}
                  <div className="grid gap-6 md:grid-cols-12">
                    <div className="space-y-5 md:col-span-7">
                      <div className={mobileTab === 'overview' ? 'space-y-5' : 'hidden md:block md:space-y-5'}>
                        <SurvivalRiskCard trip={trip} tripContext={tripContext} />
                        <TelemetryMetrics trip={trip} />
                        <ConnectionTimeline trip={trip} tripContext={tripContext} />
                      </div>

                      <div className={mobileTab === 'backups' ? 'block' : 'hidden md:block'}>
                        <BackupRoutesPanel trip={trip} />
                      </div>
                    </div>

                    <div className="space-y-5 md:col-span-5">
                      <div className={mobileTab === 'intelligence' ? 'space-y-5' : 'hidden md:block md:space-y-5'}>
                        <FreshnessChips
                          telemetryHealth={trip.telemetry_health}
                          hasLiveIrctc={hasLiveIrctc}
                        />
                        <EvidenceList evidence={trip.evidence} />
                        <LiveStationBoard stationCode={tripContext?.leg1.destination ?? 'CNB'} />
                      </div>

                      <div className={mobileTab === 'alerts' ? 'space-y-5' : 'hidden md:block md:space-y-5'}>
                        <AlertStatePanel trip={trip} tripContext={tripContext} />
                        <AuditTimeline
                          timeline={trip.audit_timeline}
                          currentTraceId={trip.trace_id}
                          traceMap={traceMap}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Collapsible Bottom Demo Controls Dock (never pushes primary result below the fold) */}
                  <div className="pt-1">
                    <SimulatorToolbar
                      onSimulate={handleSimulate}
                      isSimulating={workflow.isSimulating}
                      activeScenario={workflow.activeScenario}
                      useLiveWeather={useLiveWeather}
                      onToggleLiveWeather={setUseLiveWeather}
                      pendingTraceId={workflow.pendingTraceId}
                      latestEvent={latestAuditEvent}
                      latestTraceId={trip.trace_id}
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      <AlertToast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

export function App() {
  return (
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <KohraConnectWorkspace />
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}

export default App;
