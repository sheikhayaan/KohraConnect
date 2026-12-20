import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AlertStatePanel } from '../components/alerts/AlertStatePanel';
import { EvidenceList } from '../components/dashboard/EvidenceList';
import { FreshnessChips } from '../components/dashboard/FreshnessChips';
import { LiveStationBoard } from '../components/dashboard/LiveStationBoard';
import { SurvivalRiskCard } from '../components/dashboard/SurvivalRiskCard';
import { BackupRoutesPanel } from '../components/recovery/BackupRoutesPanel';
import { MOCK_AMBER_STALE, MOCK_GREEN, MOCK_RED_ALERT } from '../mocks/mockResponses';
import { resetMockStore } from '../mocks/mockService';
import { tripService } from '../services/tripService';
import { formatPercent } from '../utils/formatters';

describe('KohraConnect Single-Screen Dashboard Flow', () => {
  beforeEach(() => {
    resetMockStore();
    window.history.replaceState({}, '', '/?app=1');
  });

  it('shows FogFlythroughHero at root, opens monitor on CTA click, and allows returning via 3D Intro', async () => {
    const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const user = userEvent.setup();
    window.history.replaceState({}, '', '/');
    render(<App />);

    expect(screen.getByTestId('fog-flythrough-hero')).toBeInTheDocument();
    const ctaButtons = screen.getAllByRole('button', { name: /Open Live Monitor/i });
    const firstCta = ctaButtons[0];
    expect(firstCta).toBeDefined();
    if (!firstCta) throw new Error('Open Live Monitor button missing');
    await user.click(firstCta);

    expect(screen.getByRole('button', { name: /1-Click Demo: NDLS → CNB → BSB/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /3D Intro/i }));
    expect(screen.getByTestId('fog-flythrough-hero')).toBeInTheDocument();
    scrollSpy.mockRestore();
  });

  it('runs the 1-click NDLS -> CNB -> BSB demo and transitions across all 4 scenarios', async () => {
    const user = userEvent.setup();
    render(<App />);

    // 1. Click 1-Click Demo button
    const demoBtn = screen.getByRole('button', { name: /1-Click Demo: NDLS → CNB → BSB/i });
    await user.click(demoBtn);

    // 2. Verify initial GREEN baseline + clear fog + ambient aura + corridor line
    await waitFor(() => {
      expect(screen.getAllByText('91%').length).toBeGreaterThan(0);
    });
    expect(screen.getByText(/12302 \(NDLS → CNB\)/)).toBeInTheDocument();
    expect(screen.getByText(/No backup diversion required/i)).toBeInTheDocument();
    expect(screen.getByTestId('dynamic-fog-overlay')).toHaveAttribute('data-fog-density', '0.00');
    expect(screen.getByTestId('ambient-band-backdrop')).toHaveAttribute('data-band', 'GREEN');
    expect(screen.getByTestId('corridor-transit-line')).toHaveAttribute('data-glide-duration', '4.2');

    // 3. Trigger Patchy Telemetry -> Degraded Banner, STALE chip, widened halo, AMBER aura
    await user.click(screen.getByRole('button', { name: /Patchy Telemetry/i }));
    await waitFor(() => {
      expect(screen.getAllByText('64%').length).toBeGreaterThan(0);
    });
    expect(screen.getByText(/Degraded \/ stale telemetry/i)).toBeInTheDocument();
    expect(screen.getByText('STALE')).toBeInTheDocument();
    expect(screen.getByText(/±12% halo/i)).toBeInTheDocument();
    expect(screen.getByTestId('ambient-band-backdrop')).toHaveAttribute('data-band', 'AMBER');

    // 4. Trigger Dense Fog Crisis -> RED + dense fog (1.00) + crawl (18s) + toast + backup cards
    await user.click(screen.getByRole('button', { name: /Dense Fog Crisis/i }));
    await waitFor(() => {
      expect(screen.getAllByText('31%').length).toBeGreaterThan(0);
    });
    expect(screen.getByTestId('dynamic-fog-overlay')).toHaveAttribute('data-fog-density', '1.00');
    expect(screen.getByTestId('ambient-band-backdrop')).toHaveAttribute('data-band', 'RED');
    expect(screen.getByTestId('corridor-transit-line')).toHaveAttribute('data-glide-duration', '18');
    expect(screen.getByText(/Crossed 0m \(-25 min deficit\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Alert dispatched/i)).toBeInTheDocument();
    expect(screen.getByText(/TRAIN 14116/i)).toBeInTheDocument();
    expect(screen.getByText(/TRAIN 12582/i)).toBeInTheDocument();
    expect(screen.getByText(/\+60 min safe/i)).toBeInTheDocument();

    // 5. Trigger Replay Duplicate Event -> Duplicates Suppressed increments to 1, toast + shield blocked + trace_id toggle
    await user.click(screen.getByRole('button', { name: /Replay Duplicate Event/i }));
    await waitFor(() => {
      expect(screen.getByTestId('suppressed-counter-value')).toHaveTextContent('1');
    });
    expect(screen.getByLabelText(/Duplicates Suppressed: 1/i)).toBeInTheDocument();
    expect(screen.getByText(/SNS lock blocked duplicate alert/i)).toBeInTheDocument();

    // Expand trace_id badge in Audit Timeline
    const traceBtn = screen.getByRole('button', { name: /trace_id: req_1004dp/i });
    await user.click(traceBtn);
    expect(traceBtn).toHaveAttribute('aria-expanded', 'true');

    // 6. Hit Clear Morning -> fog clears back to 0.00
    await user.click(screen.getByRole('button', { name: /Clear Morning/i }));
    await waitFor(() => {
      expect(screen.getByTestId('dynamic-fog-overlay')).toHaveAttribute('data-fog-density', '0.00');
    });
  });

  it('shows accessible validation errors when form inputs are invalid', async () => {
    const user = userEvent.setup();
    render(<App />);

    const trainInput = screen.getByLabelText(/Train No\. \(5 digits\)/i, {
      selector: '#leg1_train_no',
    });
    await user.clear(trainInput);
    await user.type(trainInput, '123');
    await user.click(screen.getByRole('button', { name: /Monitor Connection Risk/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Enter a 5-digit Indian Railways train number/i),
      ).toBeInTheDocument();
    });

    expect(
      screen.getByText(/one-time AWS SNS confirmation link automatically on creation/i),
    ).toBeInTheDocument();
  });

  it('updates both legs cleanly when clicking the 4 transfer hub shortcuts (CNB, BSB, LKO, PRYJ)', async () => {
    const user = userEvent.setup();
    render(<App />);

    const leg1Orig = screen.getByLabelText(/^Origin$/i, {
      selector: '#leg1_origin',
    }) as HTMLInputElement;
    const leg1Dest = screen.getByLabelText(/Transfer station$/i, {
      selector: '#leg1_destination',
    }) as HTMLInputElement;
    const leg2Orig = screen.getByLabelText(/Synced from Leg 1/i, {
      selector: '#leg2_origin',
    }) as HTMLInputElement;
    const leg2Dest = screen.getByLabelText(/^Destination$/i, {
      selector: '#leg2_destination',
    }) as HTMLInputElement;

    await user.click(screen.getByRole('button', { name: 'BSB' }));
    expect(leg1Orig.value).toBe('PRYJ');
    expect(leg1Dest.value).toBe('BSB');
    expect(leg2Orig.value).toBe('BSB');
    expect(leg2Dest.value).toBe('PNBE');

    await user.click(screen.getByRole('button', { name: 'LKO' }));
    expect(leg1Orig.value).toBe('CNB');
    expect(leg1Dest.value).toBe('LKO');
    expect(leg2Orig.value).toBe('LKO');
    expect(leg2Dest.value).toBe('BSB');

    await user.click(screen.getByRole('button', { name: 'PRYJ' }));
    expect(leg1Orig.value).toBe('NDLS');
    expect(leg1Dest.value).toBe('PRYJ');
    expect(leg2Orig.value).toBe('PRYJ');
    expect(leg2Dest.value).toBe('BSB');

    await user.click(screen.getByRole('button', { name: 'CNB' }));
    expect(leg1Orig.value).toBe('NDLS');
    expect(leg1Dest.value).toBe('CNB');
    expect(leg2Orig.value).toBe('CNB');
    expect(leg2Dest.value).toBe('BSB');
  });

  it('allows changing Origin away from NDLS and picking trains via Find trains on BOTH Leg 1 and Leg 2', async () => {
    const searchSpy = vi.spyOn(tripService, 'searchTrains').mockImplementation(async (from, to) => {
      if (from === 'HWH' && to === 'LKO') {
        return {
          status: 'ok',
          trains: [
            {
              train_no: '12369',
              train_name: 'Kumbha Express',
              departure_time: '13:00',
              arrival_time: '04:10',
              duration_min: 910,
            },
          ],
        };
      }
      if (from === 'LKO' && to === 'PNBE') {
        return {
          status: 'ok',
          trains: [
            {
              train_no: '12356',
              train_name: 'Archana Express',
              departure_time: '05:25',
              arrival_time: '14:15',
              duration_min: 530,
            },
          ],
        };
      }
      return { status: 'disabled', trains: [] };
    });

    const user = userEvent.setup();
    render(<App />);

    const leg1Orig = screen.getByLabelText(/^Origin$/i, { selector: '#leg1_origin' }) as HTMLInputElement;
    const leg1Dest = screen.getByLabelText(/Transfer station$/i, {
      selector: '#leg1_destination',
    }) as HTMLInputElement;
    const leg2Dest = screen.getByLabelText(/^Destination$/i, {
      selector: '#leg2_destination',
    }) as HTMLInputElement;
    const leg1Train = screen.getByLabelText(/Train No\./i, { selector: '#leg1_train_no' }) as HTMLInputElement;
    const leg2Train = screen.getByLabelText(/Train No\./i, { selector: '#leg2_train_no' }) as HTMLInputElement;
    const leg1Arr = screen.getByLabelText(/Scheduled arrival/i, {
      selector: '#leg1_arrival_local',
    }) as HTMLInputElement;
    const leg2Dep = screen.getByLabelText(/Scheduled departure/i, {
      selector: '#leg2_departure_local',
    }) as HTMLInputElement;

    await user.clear(leg1Orig);
    await user.type(leg1Orig, 'HWH');
    await user.clear(leg1Dest);
    await user.type(leg1Dest, 'LKO');
    await user.clear(leg2Dest);
    await user.type(leg2Dest, 'PNBE');

    expect(leg1Orig.value).toBe('HWH');
    expect(leg1Dest.value).toBe('LKO');
    expect(leg2Dest.value).toBe('PNBE');

    // Leg 1 Find trains -> select 12369
    await user.click(screen.getByTestId('leg1-find-trains-btn'));
    const kumbhaBtn = await screen.findByRole('button', { name: /12369/i });
    await user.click(kumbhaBtn);
    expect(leg1Train.value).toBe('12369');
    expect(leg1Arr.value).toMatch(/T04:10$/);

    // Leg 2 Find trains -> select 12356
    await user.click(screen.getByTestId('leg2-find-trains-btn'));
    const archanaBtn = await screen.findByRole('button', { name: /12356/i });
    await user.click(archanaBtn);
    expect(leg2Train.value).toBe('12356');
    expect(leg2Dep.value).toMatch(/T05:25$/);

    searchSpy.mockRestore();
  });

  it('shows AlertStatePanel subscription status hint derived from audit_timeline', () => {
    const tripWithSnsHint = {
      ...MOCK_GREEN,
      audit_timeline: [
        {
          ...MOCK_GREEN.audit_timeline[0]!,
          detail:
            'Trip registered; initial baseline evaluation completed. SNS confirmation email sent — click the link from AWS Notifications to activate alerts.',
        },
      ],
    };
    render(<AlertStatePanel trip={tripWithSnsHint} tripContext={null} />);
    expect(screen.getByTestId('sns-subscription-hint')).toHaveTextContent(
      /SNS confirmation email sent/i,
    );
  });

  it('shows honest empty-corridor message and signed negative margin on non-GREEN trips without backups', () => {
    render(<BackupRoutesPanel trip={{ ...MOCK_RED_ALERT, backup_routes: [] }} />);
    expect(screen.getByText(/No verified onward backup found for this corridor/i)).toBeInTheDocument();
    expect(screen.getByText('-25 min')).toBeInTheDocument();
    expect(screen.queryByText('+-25 min')).not.toBeInTheDocument();
  });

  it('never formats literal 100% or 0%, formats baseline vs stale freshness cleanly, and humanizes profile labels', () => {
    expect(formatPercent(1.0)).toBe('99%');
    expect(formatPercent(0.0)).toBe('1%');
    expect(formatPercent(0.62)).toBe('62%');

    const { rerender } = render(
      <FreshnessChips
        telemetryHealth={{
          status: 'HEALTHY',
          fog_visibility_m: 900,
          fog_reading_age_sec: null,
          train_ping_age_sec: 30,
          warnings: [],
        }}
      />,
    );
    expect(screen.getByText(/Simulated baseline/i)).toBeInTheDocument();
    expect(screen.getByText('BASELINE')).toBeInTheDocument();
    expect(screen.getByText('30s ago')).toBeInTheDocument();
    expect(screen.queryByText('30s ago (30s)')).not.toBeInTheDocument();
    expect(screen.queryByText('STALE')).not.toBeInTheDocument();

    rerender(<FreshnessChips telemetryHealth={MOCK_AMBER_STALE.telemetry_health} />);
    expect(screen.getByText('STALE')).toBeInTheDocument();

    // When visibility reading is present (250m) but age is null under DEGRADED_STALE, show "Age unknown" (never "Unavailable")
    rerender(
      <FreshnessChips
        telemetryHealth={{
          status: 'DEGRADED_STALE',
          fog_visibility_m: 250,
          fog_reading_age_sec: null,
          train_ping_age_sec: 2280,
          warnings: ['Train ping stale'],
        }}
      />,
    );
    expect(screen.getByText(/Age unknown/i)).toBeInTheDocument();
    expect(screen.queryByText(/250 m · Unavailable/i)).not.toBeInTheDocument();

    render(<EvidenceList evidence={['luggage_elderly profile requires 18 min buffer.']} />);
    expect(screen.getByText(/Luggage \/ Elderly profile requires 18 min buffer/i)).toBeInTheDocument();
  });

  it('shows Locked (suppressed) on DUPLICATE_SUPPRESSED even when alert_sent is true, labels Last message ID with epoch, and marks tail-bounded halo', () => {
    const dupTrip = {
      ...MOCK_RED_ALERT,
      alert_state: {
        alert_sent: true,
        last_alerted_band: 'RED' as const,
        alert_epoch: 1,
        sns_message_id: 'local-sns-0047',
        duplicate_suppressed_count: 1,
      },
      audit_timeline: [
        ...MOCK_RED_ALERT.audit_timeline,
        {
          timestamp_ist: '2026-12-20T00:18:19+05:30',
          event: 'DUPLICATE_SUPPRESSED' as const,
          band: 'RED' as const,
          prob: 0.03,
          detail: 'ConditionalCheckFailedException caught; duplicate SNS alert suppressed.',
        },
      ],
    };
    const { rerender } = render(<AlertStatePanel trip={dupTrip} tripContext={null} />);
    expect(screen.getByText('Locked (suppressed)')).toBeInTheDocument();
    expect(screen.getByText('Last message ID (epoch #1)')).toBeInTheDocument();
    expect(screen.getByText('local-sns-0047')).toBeInTheDocument();

    // After hysteresis reset to NONE, Last message ID still clearly references epoch #1
    rerender(
      <AlertStatePanel
        trip={{
          ...MOCK_GREEN,
          alert_state: {
            alert_sent: false,
            last_alerted_band: 'NONE',
            alert_epoch: 1,
            sns_message_id: 'local-sns-0047',
            duplicate_suppressed_count: 1,
          },
        }}
        tripContext={null}
      />,
    );
    expect(screen.getByText('Armed (standby)')).toBeInTheDocument();
    expect(screen.getByText('Last message ID (epoch #1)')).toBeInTheDocument();

    // SurvivalRiskCard shows (tail-bounded) only when <= 0.10 or >= 0.90
    const { rerender: rerenderCard } = render(
      <SurvivalRiskCard
        trip={{
          ...MOCK_RED_ALERT,
          risk: { ...MOCK_RED_ALERT.risk, survival_probability: 0.03, confidence_margin: 0.13 },
        }}
      />,
    );
    expect(screen.getByText(/\(tail-bounded\)/i)).toBeInTheDocument();

    rerenderCard(
      <SurvivalRiskCard
        trip={{
          ...MOCK_AMBER_STALE,
          risk: { ...MOCK_AMBER_STALE.risk, survival_probability: 0.62, confidence_margin: 0.16 },
        }}
      />,
    );
    expect(screen.queryByText(/\(tail-bounded\)/i)).not.toBeInTheDocument();
  });

  it('renders LiveStationBoard live trains on ok and honest disabled state with zero fake trains', () => {
    const { rerender } = render(
      <LiveStationBoard
        stationCode="CNB"
        initialData={{
          status: 'ok',
          station_code: 'CNB',
          source: 'irctc.dev',
          trains: [
            {
              train_no: '22433',
              train_name: 'GCT ANVT SF EXP',
              scheduled_time: '22:55',
              expected_time: '23:44*',
              delay_min: 49,
              platform: 'PF 2 (prov.)',
              status_text: 'DELAYED',
            },
            {
              train_no: '12302',
              train_name: 'Howrah Rajdhani',
              scheduled_time: '21:30',
              expected_time: '21:30',
              delay_min: 0,
              platform: 'PF 5',
              status_text: 'ON_TIME',
            },
          ],
        }}
      />,
    );
    expect(screen.getByText('Live irctc.dev')).toBeInTheDocument();
    expect(screen.getByText('22433')).toBeInTheDocument();
    expect(screen.getByText('+49m')).toBeInTheDocument();
    expect(screen.getByText('22:55 → 23:44*')).toBeInTheDocument();
    expect(screen.getByText('· PF 2 (prov.)')).toBeInTheDocument();
    expect(screen.queryByText(/PF PF/i)).not.toBeInTheDocument();
    expect(screen.getByText('DELAYED')).toBeInTheDocument();
    expect(screen.getByText('ON_TIME')).toBeInTheDocument();

    rerender(
      <LiveStationBoard
        stationCode="CNB"
        initialData={{ status: 'disabled', station_code: 'CNB', trains: [] }}
      />,
    );
    expect(screen.getByText('Key not set / Unavailable')).toBeInTheDocument();
    expect(screen.queryByText('12302')).not.toBeInTheDocument();
    expect(
      screen.getByText(/no API key configured on backend/i),
    ).toBeInTheDocument();

    render(
      <FreshnessChips
        hasLiveIrctc
        telemetryHealth={{
          status: 'HEALTHY',
          fog_visibility_m: 900,
          fog_reading_age_sec: null,
          train_ping_age_sec: 30,
          warnings: [],
        }}
      />,
    );
    expect(screen.getByText('Live irctc.dev')).toBeInTheDocument();
  });

  it('rolls overnight Leg 2 trains to next day, sorts shortest realistic layovers first, auto-bumps on late Leg 1 arrival, and submits cleanly', async () => {
    const searchSpy = vi.spyOn(tripService, 'searchTrains').mockResolvedValue({
      status: 'ok',
      trains: [
        {
          train_no: '20402',
          train_name: 'Afternoon Express',
          departure_time: '14:00',
          arrival_time: '19:30',
          duration_min: 330,
        },
        {
          train_no: '14006',
          train_name: 'Overnight Express',
          departure_time: '03:20',
          arrival_time: '06:00',
          duration_min: 160,
        },
        {
          train_no: '12560',
          train_name: 'Shiv Ganga Exp',
          departure_time: '22:15',
          arrival_time: '04:00',
          duration_min: 345,
        },
      ],
    });

    const user = userEvent.setup();
    render(<App />);

    // Default Leg 1 arrival is 2026-12-18T21:30
    const leg1Arr = screen.getByLabelText(/Scheduled arrival/i, {
      selector: '#leg1_arrival_local',
    }) as HTMLInputElement;
    const leg2Dep = screen.getByLabelText(/Scheduled departure/i, {
      selector: '#leg2_departure_local',
    }) as HTMLInputElement;
    const leg2Train = screen.getByLabelText(/Train No\./i, {
      selector: '#leg2_train_no',
    }) as HTMLInputElement;

    await user.click(screen.getByTestId('leg2-find-trains-btn'));
    const picker = await screen.findByTestId('leg2-train-picker');
    const items = Array.from(picker.querySelectorAll('li button'));
    // Realistic 15m-12h sorted first: 12560 (+45m), 14006 (+5h 50m next day), then >12h 20402 (+16h 30m next day)
    expect(items[0]?.textContent).toContain('12560');
    expect(items[1]?.textContent).toContain('14006');
    expect(items[2]?.textContent).toContain('20402');

    expect(screen.getByTestId('leg2-layover-badge-12560')).toHaveTextContent('+45m layover');
    expect(screen.getByTestId('leg2-layover-badge-14006')).toHaveTextContent(
      '+5h 50m layover (next day)',
    );

    // Clicking earlier-clock overnight train 14006 (03:20) rolls date to 2026-12-19T03:20
    await user.click(items[1]!);
    expect(leg2Train.value).toBe('14006');
    expect(leg2Dep.value).toBe('2026-12-19T03:20');
    expect(screen.queryByText(/strictly after Leg 1 arrival/i)).not.toBeInTheDocument();

    // Moving Leg 1 arrival past Leg 2 departure auto-bumps Leg 2 departure +45m cleanly
    fireEvent.change(leg1Arr, { target: { value: '2026-12-19T04:00' } });
    await waitFor(() => {
      expect(leg2Dep.value).toBe('2026-12-19T04:45');
    });
    expect(screen.getByTestId('leg2-auto-adjusted-hint')).toBeInTheDocument();

    // Submitting succeeds with zero departure-after-arrival validation errors
    await user.click(screen.getByRole('button', { name: /Monitor Connection Risk/i }));
    await waitFor(() => {
      expect(screen.queryByText(/strictly after Leg 1 arrival/i)).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText(/12302 \(NDLS → CNB\)/)).toBeInTheDocument();
    });

    searchSpy.mockRestore();
  });
});
