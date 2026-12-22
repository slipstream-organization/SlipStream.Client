import type { CurrentSeason, QualiRow, RaceResultRow, RaceWeekendResult, ResultStatus } from '../model/types';
import { statsHttp } from './http';
import { teamKey } from './standings';
import { orUndefined } from './events';

/**
 * Feeds service — results and the season (SeasonController):
 *   GET /v1/seasons/{year}/events/{round}/results   (404 → undefined)
 *   GET /v1/seasons/current                         (404 → undefined, not imported yet)
 */

interface RaceResultDto {
  position: number | null;
  driverCode: string;
  teamId: string;
  grid: number;
  laps: number;
  time: string;
  points: number;
  fastestLap: boolean;
  status: ResultStatus;
}

interface QualifyingResultDto {
  position: number;
  driverCode: string;
  teamId: string;
  q1: string | null;
  q2: string | null;
  q3: string | null;
}

interface RaceResultsDto {
  round: number;
  race: RaceResultDto[] | null;
  sprint: RaceResultDto[] | null;
  qualifying: QualifyingResultDto[] | null;
  poleTime: number | null;
}

const toRow = (r: RaceResultDto): RaceResultRow => ({
  position: r.position,
  driverCode: r.driverCode,
  teamId: teamKey(r.teamId),
  grid: r.grid,
  laps: r.laps,
  time: r.time,
  points: r.points,
  fastestLap: r.fastestLap,
  status: r.status,
});

const toQuali = (q: QualifyingResultDto): QualiRow => ({
  position: q.position,
  driverCode: q.driverCode,
  teamId: teamKey(q.teamId),
  q1: q.q1 ?? undefined,
  q2: q.q2 ?? undefined,
  q3: q.q3 ?? undefined,
});

/**
 * One request per round for every widget that needs it at the same time (the race page, the
 * report, the season cards); a failed request is dropped so the next call retries.
 */
const resultsRequests = new Map<string, Promise<RaceWeekendResult | undefined>>();

/** The weekend's results; undefined until the race itself has a classification. */
export function getRaceResults(year: number, round: number): Promise<RaceWeekendResult | undefined> {
  const key = `${year}/${round}`;
  let request = resultsRequests.get(key);
  if (!request) {
    request = fetchRaceResults(year, round);
    request.catch(() => resultsRequests.delete(key));
    resultsRequests.set(key, request);
  }
  return request;
}

async function fetchRaceResults(year: number, round: number): Promise<RaceWeekendResult | undefined> {
  const dto = await orUndefined(statsHttp.get<RaceResultsDto>(`/v1/seasons/${year}/events/${round}/results`));
  if (!dto?.race?.length) return undefined;
  return {
    round: dto.round,
    race: dto.race.map(toRow),
    sprint: dto.sprint?.map(toRow),
    qualifying: (dto.qualifying ?? []).map(toQuali),
    poleTime: dto.poleTime ?? 0,
  };
}

export const getCurrentSeason = () => orUndefined(statsHttp.get<CurrentSeason>('/v1/seasons/current'));
