import type { Driver, StandingRow, StandingsHistory, TeamId } from '../model/types';
import { DRIVER_BY_CODE, TEAM_BY_ID } from '../mock/season';
import { statsHttp } from './http';

/** Backend team ids that differ from the client's TeamId. */
const TEAM_ALIASES: Record<string, TeamId> = { rb: 'racing_bulls' };
export const teamKey = (id: string) => TEAM_ALIASES[id] ?? id;

/** Row of GET /v1/seasons/{season}/standings/{drivers|constructor}. */
interface StandingRowDto {
  position: number;
  id: string;
  points: number;
  wins: number;
  podiums: number;
  name?: string | null;
  teamId?: string | null;
  teamName?: string | null;
  color?: string | null;
  headshotUrl?: string | null;
}

interface StandingsDto {
  season: number;
  asOfRound: number | null;
  table: StandingRowDto[];
  history: {
    rounds: { round: number; label: string }[];
    series: Record<string, { points: (number | null)[]; positions: (number | null)[] }>;
  };
}

export interface Standings {
  season: number;
  asOfRound: number | null;
  table: StandingRow[];
  history: StandingsHistory;
}

/** Fill gaps (rounds before an entry joined) so the charts always get numbers. */
function fill(values: (number | null)[] | undefined, length: number, fallback: number) {
  const out: number[] = [];
  let last = fallback;
  for (let i = 0; i < length; i++) {
    const v = values?.[i];
    if (v !== null && v !== undefined) last = v;
    out.push(last);
  }
  return out;
}

function normalize(dto: StandingsDto): Standings {
  const rounds = dto.history?.rounds ?? [];
  const raw = dto.history?.series ?? {};
  const table: StandingRow[] = [...(dto.table ?? [])]
    .sort((a, b) => a.position - b.position)
    .map((r) => ({
      position: r.position,
      id: r.id,
      points: r.points,
      wins: r.wins,
      podiums: r.podiums,
      name: r.name ?? undefined,
      teamId: r.teamId ?? undefined,
      teamName: r.teamName ?? undefined,
      color: r.color ?? undefined,
      // only a real link — the backend sends a placeholder ("photo") until media is wired up
      headshotUrl: r.headshotUrl && /^https?:\/\//i.test(r.headshotUrl) ? r.headshotUrl : undefined,
    }));

  const ids = new Set([...table.map((r) => r.id), ...Object.keys(raw)]);
  const series: StandingsHistory['series'] = {};
  for (const id of ids) {
    series[id] = {
      points: fill(raw[id]?.points, rounds.length, 0),
      positions: fill(raw[id]?.positions, rounds.length, ids.size),
    };
  }

  return { season: dto.season, asOfRound: dto.asOfRound, table, history: { rounds, series } };
}

async function fetchStandings(season: number, kind: 'drivers' | 'constructor') {
  const { data } = await statsHttp.get<StandingsDto | StandingsDto[]>(`/v1/seasons/${season}/standings/${kind}`);
  const dto = Array.isArray(data) ? data[0] : data;
  if (!dto) return normalize({ season, asOfRound: null, table: [], history: { rounds: [], series: {} } });
  // constructors are keyed by team id — map backend ids onto the client's
  const teamIds = kind === 'constructor';
  return normalize({
    ...dto,
    table: dto.table.map((r) => ({ ...r, id: teamIds ? teamKey(r.id) : r.id, teamId: r.teamId ? teamKey(r.teamId) : r.teamId })),
    history: {
      ...dto.history,
      series: teamIds ? Object.fromEntries(Object.entries(dto.history.series).map(([k, v]) => [teamKey(k), v])) : dto.history.series,
    },
  });
}

/** What a standings row needs on screen: the local roster first, the API's own fields for anyone it does not know. */
export interface DriverDisplay {
  code: string;
  firstName: string;
  lastName: string;
  teamId?: TeamId;
  teamName: string;
  color: string;
  /** set when the driver is in the local roster (has a page, photo, number) */
  driver?: Driver;
}

const FALLBACK_COLOR = '#888888';

export function driverDisplay(row: Pick<StandingRow, 'id' | 'name' | 'teamId' | 'teamName'>): DriverDisplay {
  const driver = DRIVER_BY_CODE[row.id];
  const apiTeam = row.teamId && TEAM_BY_ID[row.teamId as TeamId] ? (row.teamId as TeamId) : undefined;
  const teamId = apiTeam ?? driver?.teamId;
  const team = teamId ? TEAM_BY_ID[teamId] : undefined;
  const [first = row.id, ...rest] = (row.name ?? '').trim().split(/\s+/).filter(Boolean);
  return {
    code: row.id,
    firstName: driver?.firstName ?? (rest.length ? first : ''),
    lastName: driver?.lastName ?? (rest.length ? rest.join(' ') : first),
    teamId,
    teamName: team?.name ?? row.teamName ?? '',
    color: team?.color ?? FALLBACK_COLOR,
    driver,
  };
}

export function teamDisplay(row: StandingRow) {
  const team = TEAM_BY_ID[row.id as TeamId];
  return {
    id: row.id,
    team,
    name: team?.name ?? row.name ?? row.id,
    fullName: team?.fullName ?? row.name ?? row.id,
    color: team?.color ?? FALLBACK_COLOR,
  };
}

export const getDriverStandings = (season: number) => fetchStandings(season, 'drivers');
export const getConstructorStandings = (season: number) => fetchStandings(season, 'constructor');
