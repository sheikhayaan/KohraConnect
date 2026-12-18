import { useCallback, useState } from 'react';
import type { AlertChannelType, TransferProfile, TripRequest } from '../types/contracts';
import { maskDestination } from '../utils/formatters';

export interface StoredTripContext {
  tripId: string;
  travelerName: string;
  transferProfile: TransferProfile;
  alertChannelType: AlertChannelType;
  maskedDestination: string;
  leg1: TripRequest['leg1'];
  leg2: TripRequest['leg2'];
}

const STORAGE_PREFIX = 'kohraconnect:trip_ctx:';

export function toStoredTripContext(tripId: string, req: TripRequest): StoredTripContext {
  return {
    tripId,
    travelerName: req.traveler_name,
    transferProfile: req.transfer_profile,
    alertChannelType: req.alert_channel.type,
    maskedDestination: maskDestination(req.alert_channel.type, req.alert_channel.destination),
    leg1: req.leg1,
    leg2: req.leg2,
  };
}

function readFromSessionStorage(tripId: string | null): StoredTripContext | null {
  if (!tripId) return null;
  try {
    const raw = window.sessionStorage.getItem(`${STORAGE_PREFIX}${tripId}`);
    if (!raw) return null;
    return JSON.parse(raw) as StoredTripContext;
  } catch {
    return null;
  }
}

export function useStoredTripContext(initialTripId: string | null) {
  const [context, setContext] = useState<StoredTripContext | null>(() =>
    readFromSessionStorage(initialTripId),
  );

  const saveContext = useCallback((tripId: string, req: TripRequest) => {
    const stored = toStoredTripContext(tripId, req);
    setContext(stored);
    try {
      window.sessionStorage.setItem(`${STORAGE_PREFIX}${tripId}`, JSON.stringify(stored));
    } catch {
      // Ignore storage quota errors in private browsing
    }
  }, []);

  const loadContextForTrip = useCallback((tripId: string | null) => {
    setContext(readFromSessionStorage(tripId));
  }, []);

  const clearContext = useCallback(() => {
    setContext(null);
  }, []);

  return {
    tripContext: context,
    saveTripContext: saveContext,
    loadTripContextForTrip: loadContextForTrip,
    clearTripContext: clearContext,
  };
}
