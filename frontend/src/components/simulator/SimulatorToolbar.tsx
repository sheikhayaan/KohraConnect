import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import type { AuditEventType, SimulatorScenario } from '../../types/contracts';
import { isMockMode } from '../../services/tripService';
import { PipelineMicroTracker } from './PipelineMicroTracker';

interface SimulatorToolbarProps {
  onSimulate: (scenario: SimulatorScenario) => void;
  isSimulating: boolean;
  activeScenario: SimulatorScenario | null;
  useLiveWeather: boolean;
  onToggleLiveWeather: (next: boolean) => void;
  pendingTraceId: string | null;
  latestEvent?: AuditEventType | null;
  latestTraceId?: string | null;
}

const SCENARIOS: Array<{
  id: SimulatorScenario;
  label: string;
  subtitle: string;
}> = [
  {
    id: 'clear_morning',
    label: 'Clear Morning',
    subtitle: '900m vis · 5m delay',
  },
  {
    id: 'patchy_telemetry',
    label: 'Patchy Telemetry',
    subtitle: '250m vis · 38m stale GPS',
  },
  {
    id: 'dense_fog_crisis',
    label: 'Dense Fog Crisis',
    subtitle: '80m vis · 52m delay · RED',
  },
  {
    id: 'replay_duplicate',
    label: 'Replay Duplicate Event',
    subtitle: 'Test duplicate alert lock',
  },
];

export function SimulatorToolbar({
  onSimulate,
  isSimulating,
  activeScenario,
  useLiveWeather,
  onToggleLiveWeather,
  pendingTraceId,
  latestEvent = null,
  latestTraceId = null,
}: SimulatorToolbarProps) {
  const mockMode = isMockMode();
  const [collapsed, setCollapsed] = useState(false);
  const [pipelineStep, setPipelineStep] = useState<number>(latestTraceId ? 4 : 0);
  const [pipelineRunning, setPipelineRunning] = useState<boolean>(false);
  const timersRef = useRef<number[]>([]);
  const prevTraceRef = useRef<string | null>(latestTraceId);

  const clearPipelineTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  };

  useEffect(() => {
    return () => clearPipelineTimers();
  }, []);

  useEffect(() => {
    if (latestTraceId && latestTraceId !== prevTraceRef.current) {
      prevTraceRef.current = latestTraceId;
      if (!mockMode && !isSimulating) {
        setPipelineStep(4);
        setPipelineRunning(false);
      }
    }
  }, [latestTraceId, mockMode, isSimulating]);

  const handleTriggerScenario = (scenario: SimulatorScenario) => {
    clearPipelineTimers();
    setPipelineRunning(true);
    setPipelineStep(1);

    timersRef.current.push(
      window.setTimeout(() => setPipelineStep(2), 110),
      window.setTimeout(() => setPipelineStep(3), 230),
    );

    if (mockMode) {
      timersRef.current.push(
        window.setTimeout(() => {
          setPipelineStep(4);
          setPipelineRunning(false);
        }, 360),
      );
    }

    onSimulate(scenario);
  };

  return (
    <section
      aria-label="Demo controls"
      className="surface-panel px-4 py-3.5 sm:px-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h2 className="section-heading">Demo controls</h2>
          <span className="text-xs text-[var(--ink-secondary)]">
            Trigger weather and telemetry conditions for this trip.
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label
            className={`inline-flex items-center gap-2 text-xs ${
              mockMode
                ? 'cursor-not-allowed text-[var(--ink-muted)]'
                : 'cursor-pointer text-[var(--ink-primary)]'
            }`}
            title={
              mockMode
                ? 'Live weather lookup requires connected backend API'
                : 'Fetch live Open-Meteo fog visibility at transfer station'
            }
          >
            <input
              type="checkbox"
              checked={useLiveWeather}
              disabled={mockMode || isSimulating}
              onChange={(e) => onToggleLiveWeather(e.target.checked)}
              className="accent-[var(--ink-primary)]"
            />
            <span>Live Open-Meteo weather</span>
          </label>

          <button
            type="button"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((prev) => !prev)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
          >
            <span>{collapsed ? 'Show controls' : 'Hide'}</span>
            {collapsed ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="mt-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {SCENARIOS.map(({ id, label, subtitle }) => {
              const isRunningThis = isSimulating && activeScenario === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleTriggerScenario(id)}
                  disabled={isSimulating}
                  className="flex items-start justify-between gap-2 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/55 px-3 py-2 text-left transition-colors hover:border-[var(--ink-primary)] hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <div>
                    <span className="block text-xs font-semibold text-[var(--ink-primary)]">
                      {label}
                    </span>
                    <span className="block font-mono text-[11px] text-[var(--ink-secondary)] tabular-nums">
                      {subtitle}
                    </span>
                  </div>
                  {isRunningThis && (
                    <Loader2
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-[var(--ink-primary)]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <PipelineMicroTracker
            activeStep={pipelineStep}
            latestEvent={latestEvent}
            isRunning={pipelineRunning || Boolean(pendingTraceId)}
          />

          {pendingTraceId && (
            <p
              aria-live="polite"
              className="mt-2 flex items-center gap-1.5 font-mono text-xs text-[var(--ink-secondary)] tabular-nums"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Waiting for evaluation trace {pendingTraceId}...
            </p>
          )}
        </div>
      )}
    </section>
  );
}
