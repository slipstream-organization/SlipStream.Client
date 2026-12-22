import type { RaceReport } from '../model/types';
import { statsHttp } from './http';
import { orUndefined } from './events';

/**
 * Feeds service — race report (SeasonController):
 *   GET /v1/seasons/{year}/events/{round}/report   (404 → undefined: no report yet, not an error)
 */
export const getRaceReport = (year: number, round: number) =>
  orUndefined(statsHttp.get<RaceReport>(`/v1/seasons/${year}/events/${round}/report`));
