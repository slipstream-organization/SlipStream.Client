import axios from 'axios';
import type { EventStatus, RaceEvent, Session, SessionKind } from '../model/types';
import { CALENDAR } from '../mock/season';
import { statsHttp } from './http';

/**
 * Feeds service — season calendar (SeasonController):
 *   GET /v1/seasons/{year}/events
 *   GET /v1/seasons/{year}/events/{round}   (404 → undefined)
 *   GET /v1/events/next                     (404 → undefined, season is over)
 *   GET /v1/events/last                     (404 → undefined, season has not started)
 */

interface SessionDto {
  kind: SessionKind;
  startAtUtc: string;
  endAtUtc?: string | null;
  status?: EventStatus | null;
}

interface EventDto {
  season: number;
  round: number;
  slug: string;
  officialName: string;
  name: string;
  country: string;
  countryCode?: string | null;
  city: string;
  circuitId: string;
  startDate: string; // yyyy-MM-dd
  endDate: string;
  laps?: number | null;
  testing: boolean;
  sprint: boolean;
  status: EventStatus;
  sessions?: SessionDto[] | null;
}

/** C# DateTime without a zone ("2026-03-08T04:00:00") is UTC — make it explicit so Date parses it as such. */
const utc = (iso: string) => (/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);

/**
 * The API does not send lap count / reference pole time yet: take them from the local
 * circuit data (matched by circuit id) so the lap simulator and race cards keep working.
 */
const LOCAL_BY_CIRCUIT = Object.fromEntries(CALENDAR.filter((e) => !e.testing).map((e) => [e.circuitId, e]));
const DEFAULT_POLE = 90;
/** Circuits the API has but the local calendar does not. */
const EXTRA_CIRCUITS: Record<string, { laps: number; poleLapTime: number; countryCode: string }> = {
  sepang: { laps: 56, poleLapTime: 92, countryCode: 'my' },
};

function toRaceEvent(dto: EventDto): RaceEvent {
  const local = LOCAL_BY_CIRCUIT[dto.circuitId] ?? EXTRA_CIRCUITS[dto.circuitId];
  const sessions: Session[] = (dto.sessions ?? []).map((s) => ({
    kind: s.kind,
    start: utc(s.startAtUtc),
    end: s.endAtUtc ? utc(s.endAtUtc) : undefined,
    status: s.status ?? undefined,
  }));
  return {
    round: dto.round,
    slug: dto.slug,
    name: dto.name,
    country: dto.country,
    countryCode: (dto.countryCode ?? local?.countryCode ?? '').toLowerCase(),
    officialName: dto.officialName,
    circuitId: dto.circuitId,
    city: dto.city,
    startDate: dto.startDate,
    endDate: dto.endDate,
    laps: dto.laps ?? local?.laps ?? 0,
    poleLapTime: local?.poleLapTime ?? DEFAULT_POLE,
    // testing days are not part of the race weekend UI — keep only the weekend sessions there
    sessions: dto.testing ? [] : sessions,
    testing: dto.testing || undefined,
    sprint: dto.sprint || undefined,
    status: dto.status,
  };
}

/** 404 = "no such event" — everything else is a real error the page should show. */
export async function orUndefined<T>(request: Promise<{ data: T }>): Promise<T | undefined> {
  try {
    return (await request).data;
  } catch (e) {
    if (axios.isAxiosError(e) && e.response?.status === 404) return undefined;
    throw e;
  }
}

export async function getSeasonEvents(year: number): Promise<RaceEvent[]> {
  const { data } = await statsHttp.get<EventDto[]>(`/v1/seasons/${year}/events`);
  return (data ?? []).map(toRaceEvent).sort((a, b) => a.startDate.localeCompare(b.startDate));
}

export async function getSeasonEvent(year: number, round: number): Promise<RaceEvent | undefined> {
  const dto = await orUndefined(statsHttp.get<EventDto>(`/v1/seasons/${year}/events/${round}`));
  return dto && toRaceEvent(dto);
}

export async function getNextEvent(): Promise<RaceEvent | undefined> {
  const dto = await orUndefined(statsHttp.get<EventDto>('/v1/events/next'));
  return dto && toRaceEvent(dto);
}

export async function getLastEvent(): Promise<RaceEvent | undefined> {
  const dto = await orUndefined(statsHttp.get<EventDto>('/v1/events/last'));
  return dto && toRaceEvent(dto);
}
