import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import App from '../App';
import { BackupRoutesPanel } from '../components/recovery/BackupRoutesPanel';
import { MOCK_RED_ALERT } from '../mocks/mockResponses';
import { resetMockStore } from '../mocks/mockService';

describe('KohraConnect Single-Screen Dashboard Flow', () => {
  beforeEach(() => {
    resetMockStore();
    window.history.replaceState({}, '', '/');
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
      screen.getByText(/AWS SNS confirmation link in their inbox/i),
    ).toBeInTheDocument();
  });

  it('shows honest empty-corridor message and signed negative margin on non-GREEN trips without backups', () => {
    render(<BackupRoutesPanel trip={{ ...MOCK_RED_ALERT, backup_routes: [] }} />);
    expect(screen.getByText(/No verified onward backup found for this corridor/i)).toBeInTheDocument();
    expect(screen.getByText('-25 min')).toBeInTheDocument();
    expect(screen.queryByText('+-25 min')).not.toBeInTheDocument();
  });
});
