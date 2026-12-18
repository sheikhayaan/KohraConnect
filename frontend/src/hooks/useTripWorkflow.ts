import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SimulatorScenario, TripRequest, TripResponse } from '../types/contracts';
import { ApiClientError } from '../services/apiClient';
import { isMockMode, tripService } from '../services/tripService';

const POLL_INTERVAL_MS = 1500;
const MAX_POLL_WAIT_MS = 24000;

export function useTripWorkflow(initialTripId: string | null) {
  const queryClient = useQueryClient();
  const [tripId, setTripId] = useState<string | null>(initialTripId);
  const [pendingTraceId, setPendingTraceId] = useState<string | null>(null);
  const [activeScenario, setActiveScenario] = useState<SimulatorScenario | null>(null);
  const [pollTimedOut, setPollTimedOut] = useState(false);
  const pollTimerRef = useRef<number | null>(null);

  const clearPollTimeout = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const tripQuery = useQuery<TripResponse, ApiClientError>({
    queryKey: ['trip', tripId],
    queryFn: () => {
      if (!tripId) {
        throw new ApiClientError('No active trip selected.', { status: 400 });
      }
      return tripService.getTrip(tripId);
    },
    enabled: Boolean(tripId),
    refetchInterval: pendingTraceId ? POLL_INTERVAL_MS : false,
    retry: (failureCount, error) => {
      if (error.status === 400 || error.status === 404) return false;
      return failureCount < 2;
    },
  });

  // Stop fast polling once evaluator_handler writes the matching trace_id to DynamoDB
  useEffect(() => {
    if (pendingTraceId && tripQuery.data?.trace_id === pendingTraceId) {
      setPendingTraceId(null);
      setActiveScenario(null);
      setPollTimedOut(false);
      clearPollTimeout();
    }
  }, [pendingTraceId, tripQuery.data?.trace_id, clearPollTimeout]);

  useEffect(() => {
    return () => clearPollTimeout();
  }, [clearPollTimeout]);

  const createTripMutation = useMutation<TripResponse, ApiClientError, TripRequest>({
    mutationFn: (payload) => tripService.createTrip(payload),
    onSuccess: (created) => {
      clearPollTimeout();
      setPendingTraceId(null);
      setActiveScenario(null);
      setPollTimedOut(false);
      void queryClient.cancelQueries({ queryKey: ['trip'] });
      setTripId(created.trip_id);
      queryClient.setQueryData(['trip', created.trip_id], created);

      const url = new URL(window.location.href);
      url.searchParams.set('trip_id', created.trip_id);
      window.history.replaceState({}, '', url.toString());
    },
  });

  const simulateMutation = useMutation<
    { traceId: string; immediateState?: TripResponse },
    ApiClientError,
    { scenario: SimulatorScenario; useLiveWeather: boolean }
  >({
    mutationFn: async ({ scenario, useLiveWeather }) => {
      if (!tripId) {
        throw new ApiClientError('Create or load a journey before running simulations.', {
          status: 400,
        });
      }
      const { accepted, immediateMockState } = await tripService.simulateScenario(
        tripId,
        scenario,
        useLiveWeather,
      );
      return { traceId: accepted.trace_id, immediateState: immediateMockState };
    },
    onMutate: ({ scenario }) => {
      clearPollTimeout();
      setPollTimedOut(false);
      setActiveScenario(scenario);
      if (tripId) {
        void queryClient.cancelQueries({ queryKey: ['trip', tripId] });
      }
    },
    onSuccess: ({ traceId, immediateState }) => {
      if (immediateState && tripId && isMockMode()) {
        queryClient.setQueryData(['trip', tripId], immediateState);
        setPendingTraceId(null);
        setActiveScenario(null);
        return;
      }

      setPendingTraceId(traceId);
      if (tripId) {
        void queryClient.invalidateQueries({ queryKey: ['trip', tripId] });
      }
      pollTimerRef.current = window.setTimeout(() => {
        setPendingTraceId(null);
        setActiveScenario(null);
        setPollTimedOut(true);
      }, MAX_POLL_WAIT_MS);
    },
    onError: () => {
      setPendingTraceId(null);
      setActiveScenario(null);
    },
  });

  const resetTrip = useCallback(() => {
    clearPollTimeout();
    setPendingTraceId(null);
    setActiveScenario(null);
    setPollTimedOut(false);
    setTripId(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('trip_id');
    window.history.replaceState({}, '', url.toString());
  }, [clearPollTimeout]);

  return {
    tripId,
    trip: tripQuery.data ?? null,
    isLoadingTrip: tripQuery.isLoading,
    isFetchingTrip: tripQuery.isFetching,
    tripError: tripQuery.error,
    refetchTrip: tripQuery.refetch,
    createTrip: createTripMutation.mutateAsync,
    isCreatingTrip: createTripMutation.isPending,
    createError: createTripMutation.error,
    resetCreateError: createTripMutation.reset,
    simulateScenario: simulateMutation.mutateAsync,
    isSimulating: simulateMutation.isPending || Boolean(pendingTraceId),
    simulateError: simulateMutation.error,
    activeScenario,
    pendingTraceId,
    pollTimedOut,
    resetTrip,
  };
}
