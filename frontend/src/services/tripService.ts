import {
  TripResponseSchema,
  type LiveStationBoardResponse,
  type LiveTrainSearchResponse,
  type SimulateResponse,
  type SimulatorScenario,
  type StationSearchResponse,
  type TripRequest,
  type TripResponse,
} from '../types/contracts';
import { mockTripService } from '../mocks/mockService';
import { ApiClientError, requestJson } from './apiClient';
import { validateTripRequestStrict } from '../utils/validation';

export function getApiBaseUrl(): string {
  return (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
}

export function isMockMode(): boolean {
  return getApiBaseUrl().length === 0;
}

export function isLocalApiMode(): boolean {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) return false;
  try {
    const { hostname } = new URL(baseUrl);
    return hostname === 'localhost' || hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

function parseTripResponseOrThrow(raw: unknown): TripResponse {
  const result = TripResponseSchema.safeParse(raw);
  if (!result.success) {
    throw new ApiClientError('Received response did not match frozen TripResponse contract.', {
      status: 502,
      details: result.error.issues.map((issue) => `${issue.path.join('.') || '$'}: ${issue.message}`),
    });
  }
  return result.data;
}

export const tripService = {
  async createTrip(payload: TripRequest): Promise<TripResponse> {
    const valid = validateTripRequestStrict(payload);
    const baseUrl = getApiBaseUrl();
    if (!baseUrl) {
      return mockTripService.createTrip(valid);
    }
    const raw = await requestJson<unknown>(baseUrl, '/trips', {
      method: 'POST',
      body: JSON.stringify(valid),
      timeoutMs: 10000,
    });
    return parseTripResponseOrThrow(raw);
  },

  async getTrip(tripId: string): Promise<TripResponse> {
    const baseUrl = getApiBaseUrl();
    if (!baseUrl) {
      return mockTripService.getTrip(tripId);
    }
    const raw = await requestJson<unknown>(baseUrl, `/trips/${encodeURIComponent(tripId)}`, {
      method: 'GET',
      timeoutMs: 8000,
    });
    return parseTripResponseOrThrow(raw);
  },

  async simulateScenario(
    tripId: string,
    scenario: SimulatorScenario,
    useLiveWeather = false,
  ): Promise<{ accepted: SimulateResponse; immediateMockState?: TripResponse }> {
    const baseUrl = getApiBaseUrl();
    if (!baseUrl) {
      const { accepted, nextState } = await mockTripService.simulateScenario(tripId, scenario);
      return { accepted, immediateMockState: nextState };
    }
    const accepted = await requestJson<SimulateResponse>(
      baseUrl,
      `/trips/${encodeURIComponent(tripId)}/simulate`,
      {
        method: 'POST',
        body: JSON.stringify({ scenario, use_live_weather: useLiveWeather }),
        timeoutMs: 10000,
      },
    );
    return { accepted };
  },

  async getLiveStationBoard(stationCode: string): Promise<LiveStationBoardResponse> {
    const cleanCode = stationCode.trim().toUpperCase();
    const baseUrl = getApiBaseUrl();
    if (!baseUrl) {
      return { status: 'disabled', station_code: cleanCode, trains: [] };
    }
    return requestJson<LiveStationBoardResponse>(
      baseUrl,
      `/live/station/${encodeURIComponent(cleanCode)}`,
      { method: 'GET', timeoutMs: 8000 },
    );
  },

  async searchStations(query: string): Promise<StationSearchResponse> {
    const cleanQ = query.trim();
    const baseUrl = getApiBaseUrl();
    if (!baseUrl || cleanQ.length < 2) {
      return { status: 'disabled', stations: [] };
    }
    return requestJson<StationSearchResponse>(
      baseUrl,
      `/live/stations?q=${encodeURIComponent(cleanQ)}`,
      { method: 'GET', timeoutMs: 6000 },
    );
  },

  async searchTrains(
    fromCode: string,
    toCode: string,
    dateIso: string,
  ): Promise<LiveTrainSearchResponse> {
    const baseUrl = getApiBaseUrl();
    if (!baseUrl) {
      return { status: 'disabled', trains: [] };
    }
    const qs = new URLSearchParams({
      from: fromCode.trim().toUpperCase(),
      to: toCode.trim().toUpperCase(),
      date: dateIso.trim().slice(0, 10),
    });
    return requestJson<LiveTrainSearchResponse>(baseUrl, `/live/search?${qs.toString()}`, {
      method: 'GET',
      timeoutMs: 8000,
    });
  },
};
