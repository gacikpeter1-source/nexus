/**
 * Pure computation helpers for TournamentBracket (see types/index.ts).
 * No Firestore here — just standings math and team-reference resolution,
 * shared between the results page and (later) any other consumer.
 */

import type { BracketGroup, BracketMatch, BracketSet, BracketTeamRef, MaintenanceWindow, TournamentBracket, TournamentRink } from '../types';

export interface StandingRow {
  team: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
}

/** Sets a side must win to take a best-of-N match (best of 3 → 2, best of 5 → 3). */
export function setsNeededToWin(bestOf: 3 | 5 = 3): number {
  return Math.ceil(bestOf / 2);
}

/**
 * Recomputes a set-based match's homeScore/awayScore (sets won) from its
 * set-by-set scores — the derived, match-level tally everything else
 * (standings, matchWinner/matchLoser resolution, the score badge) already
 * reads, so entering sets never needs to touch those consumers.
 */
export function scoreFromSets(sets: BracketSet[]): { homeScore: number; awayScore: number } {
  let homeScore = 0;
  let awayScore = 0;
  for (const s of sets) {
    if (s.home > s.away) homeScore++;
    else if (s.away > s.home) awayScore++;
  }
  return { homeScore, awayScore };
}

/**
 * Every distinct team that has appeared in this group's matches, in
 * first-seen order. Resolves every slot through resolveTeamRef rather than
 * only recognizing 'manual' names, so a group whose matches pair up OTHER
 * groups' standings (see appendCrossGroupPlacementPlayoffs — a cross-group
 * placement tier, e.g. "1st of A vs 1st of B") still gets a real team list
 * and standings table of its own; for a plain manual-only group this
 * resolves to exactly the same names as before.
 */
export function teamsInGroup(bracket: TournamentBracket, groupId: string): string[] {
  const seen: string[] = [];
  for (const m of bracket.matches) {
    if (m.groupId !== groupId) continue;
    for (const ref of [m.home, m.away]) {
      const name = resolveTeamRef(ref, bracket);
      if (name && !seen.includes(name)) seen.push(name);
    }
  }
  return seen;
}

/**
 * Standings for one group — 2 points win / 1 draw / 0 loss, sorted by points,
 * then goal difference, then goals scored. Only counts matches with both
 * scores entered; unplayed matches don't affect the table.
 *
 * Tiebreak: when exactly TWO teams are level on points, their own head-to-
 * head result decides the order (not overall goal difference) — the played
 * match between them wins over goal difference. A 3+-way points tie falls
 * back to goal difference / goals scored, since a pairwise rule doesn't
 * generalize to a group of three or more without a specified mini-league
 * rule, and a draw or an unplayed head-to-head match also falls back.
 */
export function computeGroupStandings(bracket: TournamentBracket, groupId: string): StandingRow[] {
  const rows = new Map<string, StandingRow>();
  const ensure = (team: string): StandingRow => {
    let row = rows.get(team);
    if (!row) {
      row = { team, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalDiff: 0, points: 0 };
      rows.set(team, row);
    }
    return row;
  };

  for (const team of teamsInGroup(bracket, groupId)) ensure(team);

  for (const m of bracket.matches) {
    if (m.groupId !== groupId) continue;
    const homeName = resolveTeamRef(m.home, bracket);
    const awayName = resolveTeamRef(m.away, bracket);
    if (!homeName || !awayName) continue;
    if (m.homeScore === undefined || m.awayScore === undefined) continue;
    if (m.live) continue; // in progress — not final yet, doesn't count until staff end it

    const home = ensure(homeName);
    const away = ensure(awayName);
    home.played++; away.played++;
    home.goalsFor += m.homeScore; home.goalsAgainst += m.awayScore;
    away.goalsFor += m.awayScore; away.goalsAgainst += m.homeScore;

    if (m.homeScore > m.awayScore) { home.won++; home.points += 2; away.lost++; }
    else if (m.homeScore < m.awayScore) { away.won++; away.points += 2; home.lost++; }
    else { home.drawn++; away.drawn++; home.points += 1; away.points += 1; }
  }

  for (const row of rows.values()) row.goalDiff = row.goalsFor - row.goalsAgainst;

  const baseCompare = (a: StandingRow, b: StandingRow) =>
    b.points - a.points || b.goalDiff - a.goalDiff || b.goalsFor - a.goalsFor || a.team.localeCompare(b.team);

  const list = Array.from(rows.values()).sort(baseCompare);

  // Adjacent-pair pass: swap two teams level on points if they played each
  // other and it wasn't a draw. Skipped when either neighbor also shares
  // the same points total, since that means 3+ teams are tied and a simple
  // pairwise swap doesn't correctly resolve a group tie.
  for (let i = 0; i < list.length - 1; i++) {
    const a = list[i], b = list[i + 1];
    if (a.points !== b.points) continue;
    const prevTied = i > 0 && list[i - 1].points === a.points;
    const nextTied = i + 2 < list.length && list[i + 2].points === b.points;
    if (prevTied || nextTied) continue;

    const h2h = bracket.matches.find(m => {
      if (m.groupId !== groupId || m.homeScore === undefined || m.awayScore === undefined) return false;
      const h = resolveTeamRef(m.home, bracket);
      const w = resolveTeamRef(m.away, bracket);
      return (h === a.team && w === b.team) || (h === b.team && w === a.team);
    });
    if (!h2h || h2h.homeScore === h2h.awayScore) continue; // not played, or a draw

    const aIsHome = resolveTeamRef(h2h.home, bracket) === a.team;
    const aWon = aIsHome ? h2h.homeScore! > h2h.awayScore! : h2h.awayScore! > h2h.homeScore!;
    if (!aWon) {
      list[i] = b;
      list[i + 1] = a;
    }
  }

  return list;
}

/**
 * Resolve a team-reference slot to a display name. 'manual' is literal text;
 * 'groupStanding' reads the computed table; 'matchWinner'/'matchLoser' read
 * another match's result. Falls back to a readable placeholder (e.g. "A1",
 * "Winner TBD") when the underlying result isn't in yet.
 */
export function resolveTeamRef(ref: BracketTeamRef, bracket: TournamentBracket): string {
  if (ref.type === 'manual') return ref.name || '';
  if (ref.override) return ref.override;

  if (ref.type === 'groupStanding') {
    const group = bracket.groups.find(g => g.id === ref.group);
    const placeholder = `${group?.name || ref.group || '?'}${ref.position ?? ''}`;
    if (!group || !ref.position) return placeholder;

    // Don't resolve to a real team until every one of this group's own
    // matches has a result — computeGroupStandings otherwise still
    // returns a full, specifically-ordered table from 0-0/alphabetical
    // sorting alone, so a placement game (final, O 3. miesto, ...) would
    // show two concrete, real-looking team names well before the group
    // stage decides who they actually are. "TBD" here mirrors the
    // matchWinner/matchLoser placeholders below for the same reason.
    const groupMatches = bracket.matches.filter(m => m.groupId === group.id);
    const stageDecided = groupMatches.length > 0 &&
      groupMatches.every(m => m.homeScore !== undefined && m.awayScore !== undefined && !m.live);
    if (!stageDecided) return 'TBD';

    const standings = computeGroupStandings(bracket, group.id);
    return standings[ref.position - 1]?.team || placeholder;
  }

  // matchWinner / matchLoser
  const match = bracket.matches.find(m => m.id === ref.matchId);
  if (!match || match.homeScore === undefined || match.awayScore === undefined) {
    return ref.type === 'matchWinner' ? 'Winner TBD' : 'Loser TBD';
  }
  if (match.homeScore === match.awayScore) return 'TBD';
  const homeTeam = resolveTeamRef(match.home, bracket);
  const awayTeam = resolveTeamRef(match.away, bracket);
  const homeWon = match.homeScore > match.awayScore;
  return ref.type === 'matchWinner' ? (homeWon ? homeTeam : awayTeam) : (homeWon ? awayTeam : homeTeam);
}

/** Every distinct team name across the whole bracket (all groups), in first-seen order. */
export function allTeams(bracket: TournamentBracket): string[] {
  const seen: string[] = [];
  for (const group of bracket.groups) {
    for (const team of teamsInGroup(bracket, group.id)) {
      if (!seen.includes(team)) seen.push(team);
    }
  }
  return seen;
}

/**
 * Renames a team everywhere it appears as a manual slot — every match it's
 * the home or away side of, group stage or playoffs alike. Team identity is
 * just this literal name string (there's no separate team entity), so a
 * find-and-replace across every match is the whole operation; standings and
 * resolved winner/loser slots pick up the new name automatically since they
 * derive from match participants.
 */
export function renameTeamInBracket(bracket: TournamentBracket, oldName: string, newName: string): TournamentBracket {
  const rename = (ref: BracketTeamRef): BracketTeamRef =>
    ref.type === 'manual' && ref.name === oldName ? { ...ref, name: newName } : ref;
  return {
    ...bracket,
    matches: bracket.matches.map(m => ({ ...m, home: rename(m.home), away: rename(m.away) })),
  };
}

/** Every selectable surface a rink offers, given how it's split. */
export function rinkSurfaces(rink: TournamentRink): string[] {
  switch (rink.layout) {
    case 'halfCrossIce':
    case 'halfLengthwise':
      return [`${rink.name} – A`, `${rink.name} – B`];
    case 'thirdsCrossIce':
      return [`${rink.name} – 1`, `${rink.name} – 2`, `${rink.name} – 3`];
    case 'full':
    default:
      return [rink.name];
  }
}

/** Every selectable surface across every rink defined for this tournament. */
export function allSurfaces(rinks: TournamentRink[]): string[] {
  return rinks.flatMap(rinkSurfaces);
}

/**
 * Every unique unordered pair from a list of team names (single
 * round-robin), ordered round-by-round via the standard "circle method" —
 * one team fixed, the rest rotating one step after each round — rather
 * than simply nesting "i plays j for every j > i". The naive nesting lists
 * every one of the first team's games before anyone else's second game,
 * so with one rink that team plays 5 games in a row at the very start of
 * the day while the others sit idle; the circle method spreads every
 * team's games out evenly across the whole schedule instead, matching how
 * a real tournament's time slots are actually run. An odd team count gets
 * a bye that rotates the same way and is simply dropped from the output.
 */
export function roundRobinPairs(teamNames: string[]): [string, string][] {
  if (teamNames.length < 2) return [];

  const items: (string | null)[] = teamNames.length % 2 !== 0 ? [...teamNames, null] : [...teamNames];
  const size = items.length; // always even
  const fixed = items[0];
  let rotating = items.slice(1);
  const m = rotating.length; // always odd (size - 1)

  const pairs: [string, string][] = [];
  for (let round = 0; round < size - 1; round++) {
    const roundPairs: [string | null, string | null][] = [[fixed, rotating[0]]];
    for (let i = 1; i <= (m - 1) / 2; i++) {
      roundPairs.push([rotating[i], rotating[m - i]]);
    }
    for (const [a, b] of roundPairs) {
      if (a !== null && b !== null) pairs.push([a, b]);
    }
    rotating = [rotating[m - 1], ...rotating.slice(0, m - 1)];
  }
  return pairs;
}

/** True when a non-'manual' slot has been pinned to a fixed name and could be reset back to auto. */
export function isOverridden(ref: BracketTeamRef): boolean {
  return ref.type !== 'manual' && !!ref.override;
}

export function matchLabel(m: BracketMatch, bracket: TournamentBracket): string {
  return `${resolveTeamRef(m.home, bracket)} – ${resolveTeamRef(m.away, bracket)}`;
}

// ── Setup wizard — builds a full bracket from a few guided questions ────────

export interface WizardGroupInput {
  name: string;
  teamNames: string[];
}

export interface WizardScheduleInput {
  firstStartTime: string; // "HH:MM"
  minutesPerGame: number;
}

/**
 * How many per-group rank tiers advance out of a 2-group stage into
 * playoffs. 1 = final only (decides places 1-2); 2 = + semifinals + 3rd
 * place (decides 1-4); each tier beyond that adds one placement game
 * between the same-rank teams of both groups, deciding two more places
 * (3 → 1-6, 4 → 1-8, 5 → 1-10, ...). Total final places decided = 2 for
 * tier 1, otherwise tier count × 2.
 */
export type WizardAdvanceCount = number;

const groupStandingRef = (groupId: string, position: number): BracketTeamRef => ({
  type: 'groupStanding',
  group: groupId,
  position,
});

const matchWinnerRef = (matchId: string): BracketTeamRef => ({ type: 'matchWinner', matchId });
const matchLoserRef = (matchId: string): BracketTeamRef => ({ type: 'matchLoser', matchId });

function addMinutes(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = ((h * 60 + m + minutes) % (24 * 60) + 24 * 60) % (24 * 60);
  const hh = Math.floor(total / 60).toString().padStart(2, '0');
  const mm = (total % 60).toString().padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Builds groups + round-robin group-stage matches from the wizard's group
 * inputs. Playoffs (only offered for exactly 2 groups — the one shape with a
 * proven, unambiguous cross-seeding convention) are generated as a separate
 * step by appendCrossSeededPlayoffs so the group stage alone stays usable for
 * any group count.
 */
export function buildGroupStageBracket(groupInputs: WizardGroupInput[]): TournamentBracket {
  const groups: BracketGroup[] = groupInputs.map(g => ({ id: crypto.randomUUID(), name: g.name }));
  const matches: BracketMatch[] = [];
  let matchNumber = 1;

  groupInputs.forEach((input, i) => {
    const groupId = groups[i].id;
    for (const [a, b] of roundRobinPairs(input.teamNames)) {
      matches.push({
        id: crypto.randomUUID(),
        matchNumber: matchNumber++,
        groupId,
        home: { type: 'manual', name: a },
        away: { type: 'manual', name: b },
      });
    }
  });

  return { groups, matches };
}

/**
 * Appends the standard 2-group playoff cross-seeding on top of an existing
 * group-stage bracket: SF1 = 1st-A vs 2nd-B, SF2 = 1st-B vs 2nd-A, Final =
 * winner(SF1) vs winner(SF2), plus a 3rd-place game and, at higher advance
 * counts, extra placement games for the remaining seeds. With advanceCount 1
 * there's no semifinal — just a single Final between the two group winners.
 * Caller is responsible for only offering this when there are exactly 2
 * groups; other group counts don't have one standard seeding convention.
 */
export interface WizardPlayoffLabels {
  semifinal1: string;
  semifinal2: string;
  thirdPlace: string;
  final: string;
  // Label for the placement game deciding ranks lowRank/highRank (e.g. 5/6,
  // then 7/8, 9/10, ...) — covers every tier beyond the semis+final+bronze.
  placementRange: (lowRank: number, highRank: number) => string;
}

/** Total final places decided when `advanceCount` tiers are generated. */
export function playoffPlacesForAdvanceCount(advanceCount: WizardAdvanceCount): number {
  return advanceCount <= 1 ? 2 : advanceCount * 2;
}

/** Number of playoff matches generated for a given tier count. */
export function playoffMatchCountForAdvanceCount(advanceCount: WizardAdvanceCount): number {
  return advanceCount <= 1 ? 1 : advanceCount + 2;
}

export function appendCrossSeededPlayoffs(
  bracket: TournamentBracket,
  advanceCount: WizardAdvanceCount,
  labels: WizardPlayoffLabels
): TournamentBracket {
  if (bracket.groups.length !== 2) return bracket;
  const [groupA, groupB] = bracket.groups;
  let matchNumber = bracket.matches.length > 0 ? Math.max(...bracket.matches.map(m => m.matchNumber)) + 1 : 1;
  const newMatches: BracketMatch[] = [];

  if (advanceCount <= 1) {
    newMatches.push({
      id: crypto.randomUUID(),
      matchNumber: matchNumber++,
      label: labels.final,
      home: groupStandingRef(groupA.id, 1),
      away: groupStandingRef(groupB.id, 1),
    });
  } else {
    const sf1: BracketMatch = {
      id: crypto.randomUUID(),
      matchNumber: matchNumber++,
      label: labels.semifinal1,
      home: groupStandingRef(groupA.id, 1),
      away: groupStandingRef(groupB.id, 2),
    };
    const sf2: BracketMatch = {
      id: crypto.randomUUID(),
      matchNumber: matchNumber++,
      label: labels.semifinal2,
      home: groupStandingRef(groupB.id, 1),
      away: groupStandingRef(groupA.id, 2),
    };
    newMatches.push(sf1, sf2);
    newMatches.push({
      id: crypto.randomUUID(),
      matchNumber: matchNumber++,
      label: labels.thirdPlace,
      home: matchLoserRef(sf1.id),
      away: matchLoserRef(sf2.id),
    });
    newMatches.push({
      id: crypto.randomUUID(),
      matchNumber: matchNumber++,
      label: labels.final,
      home: matchWinnerRef(sf1.id),
      away: matchWinnerRef(sf2.id),
    });

    // Tier 3 decides places 5-6, tier 4 decides 7-8, tier 5 decides 9-10, etc.
    // — one extra placement game per tier between the same-rank group teams,
    // scheduled (like the rest) only after both groups finish their games.
    for (let tier = 3; tier <= advanceCount; tier++) {
      newMatches.push({
        id: crypto.randomUUID(),
        matchNumber: matchNumber++,
        label: labels.placementRange(tier * 2 - 1, tier * 2),
        home: groupStandingRef(groupA.id, tier),
        away: groupStandingRef(groupB.id, tier),
      });
    }
  }

  return { ...bracket, matches: [...bracket.matches, ...newMatches] };
}

export interface WizardSingleGroupPlayoffLabels {
  final: string;
  thirdPlace: string;
  // Label for the game deciding the pair starting at `place` (place vs
  // place+1) — e.g. place=5 → "O 5. miesto". Covers every tier below the
  // final/bronze.
  placementFor: (place: number) => string;
}

/**
 * Appends one placement game per pair of adjacent final standings within a
 * SINGLE round-robin group — final (1v2), third-place (3v4), then one more
 * game per remaining pair (5v6, 7v8, ...), covering every team in the
 * group. Unlike appendCrossSeededPlayoffs (which cross-seeds between
 * exactly two groups into semifinals), there's no semifinal here —
 * standings alone decide both sides of every placement game, the same way
 * a standard single round-robin tournament settles every final rank in one
 * closing round (see e.g. a 6-team cup: O 5. miesto, O 3. miesto, Finále).
 * Caller is responsible for only offering this when there's exactly one
 * group with an even team count — an odd count leaves one team unpaired,
 * so this returns the bracket unchanged rather than guessing what to do
 * with it.
 */
export function appendSingleGroupPlacementPlayoffs(
  bracket: TournamentBracket,
  labels: WizardSingleGroupPlayoffLabels
): TournamentBracket {
  if (bracket.groups.length !== 1) return bracket;
  const group = bracket.groups[0];
  const teamCount = teamsInGroup(bracket, group.id).length;
  if (teamCount < 2 || teamCount % 2 !== 0) return bracket;

  let matchNumber = bracket.matches.length > 0 ? Math.max(...bracket.matches.map(m => m.matchNumber)) + 1 : 1;
  const newMatches: BracketMatch[] = [];

  // Lowest stakes first, final last — e.g. for 6 teams: place=5 (O 5.
  // miesto), place=3 (O 3. miesto), place=1 (Finále) — matching both the
  // usual running order of these events and, via matchNumber, the
  // schedule's own display/scheduling order.
  for (let place = teamCount - 1; place >= 1; place -= 2) {
    newMatches.push({
      id: crypto.randomUUID(),
      matchNumber: matchNumber++,
      label: place === 1 ? labels.final : place === 3 ? labels.thirdPlace : labels.placementFor(place),
      home: groupStandingRef(group.id, place),
      away: groupStandingRef(group.id, place + 1),
    });
  }

  return { ...bracket, matches: [...bracket.matches, ...newMatches] };
}

export interface WizardCrossGroupPlayoffLabels {
  // Name for the placement group deciding overall places lowPlace..highPlace
  // (e.g. 1-2 with 2 groups, 1-3 with 3 groups, then 3-4 / 4-6, ...).
  placementRange: (lowPlace: number, highPlace: number) => string;
}

/**
 * Appends one placement GROUP per rank tier across 2+ EQUAL-SIZE groups:
 * for rank r, the one team holding rank r in each of the M groups plays a
 * round-robin among themselves (just one game when M=2 — same rank vs
 * same rank decides that pair directly; a genuine mini-league for M>=3),
 * and that tier's own standings decide overall places (r-1)*M+1 through
 * r*M. A new BracketGroup is created for each tier (so it gets its own
 * standings table, same as any other group) with round-robin matches
 * referencing groupStandingRef into each of the real groups.
 *
 * Different from appendCrossSeededPlayoffs, which only supports exactly 2
 * groups via a semifinal+final structure — this pairs every rank directly
 * with no semifinal, and generalizes to any group count. Caller is
 * responsible for only offering this when there are 2+ groups all the
 * same size.
 */
export function appendCrossGroupPlacementPlayoffs(
  bracket: TournamentBracket,
  labels: WizardCrossGroupPlayoffLabels
): TournamentBracket {
  const groupCount = bracket.groups.length;
  if (groupCount < 2) return bracket;
  const sizes = bracket.groups.map(g => teamsInGroup(bracket, g.id).length);
  const teamsPerGroup = sizes[0];
  if (teamsPerGroup < 1 || sizes.some(s => s !== teamsPerGroup)) return bracket;

  let matchNumber = bracket.matches.length > 0 ? Math.max(...bracket.matches.map(m => m.matchNumber)) + 1 : 1;
  const newGroups: BracketGroup[] = [];
  const newMatches: BracketMatch[] = [];

  // Lowest stakes first (the tier deciding the worst places), decisive
  // tier (1st place) last — same running-order convention as every other
  // playoff generator here, and matches scheduling order via matchNumber.
  for (let rank = teamsPerGroup; rank >= 1; rank--) {
    const lowPlace = (rank - 1) * groupCount + 1;
    const highPlace = rank * groupCount;
    const tierGroup: BracketGroup = { id: crypto.randomUUID(), name: labels.placementRange(lowPlace, highPlace) };
    newGroups.push(tierGroup);

    const refs = bracket.groups.map(g => groupStandingRef(g.id, rank));
    for (let i = 0; i < refs.length; i++) {
      for (let j = i + 1; j < refs.length; j++) {
        newMatches.push({
          id: crypto.randomUUID(),
          matchNumber: matchNumber++,
          groupId: tierGroup.id,
          home: refs[i],
          away: refs[j],
        });
      }
    }
  }

  return {
    ...bracket,
    groups: [...bracket.groups, ...newGroups],
    matches: [...bracket.matches, ...newMatches],
  };
}

/**
 * Stamps sequential `startTime` values onto every match in matchNumber
 * order, starting at `firstStartTime` and advancing by `minutesPerGame` each
 * game — the same slot is reused across every rink, so with multiple rinks
 * defined this produces one shared kickoff time per round rather than a
 * true per-surface schedule; staff can still hand-adjust individual matches
 * afterward.
 */
export function applySequentialSchedule(bracket: TournamentBracket, schedule: WizardScheduleInput): TournamentBracket {
  const sorted = [...bracket.matches].sort((a, b) => a.matchNumber - b.matchNumber);
  let time = schedule.firstStartTime;
  const times = new Map<string, string>();
  for (const m of sorted) {
    times.set(m.id, time);
    time = addMinutes(time, schedule.minutesPerGame);
  }
  return { ...bracket, matches: bracket.matches.map(m => ({ ...m, startTime: times.get(m.id) || m.startTime })) };
}

export interface WizardRinkAwareScheduleInput {
  firstStartTime: string; // "HH:MM"
  gameMinutes: number;
  breakMinutes: number;
  // Fixed-clock-time pauses (ice resurfacing, etc.) that block every
  // surface at once — a slot whose game would run into one gets pushed to
  // start right after it ends instead, rather than just being spaced by
  // gameMinutes+breakMinutes like every other slot.
  maintenanceWindows?: MaintenanceWindow[];
  // Alternative (or addition) to maintenanceWindows above: insert a
  // maintenance break of `minutes` after every `games` ROUNDS (not raw
  // games — with N surfaces, each round schedules N games at the same
  // start time, and maintenance blocks every surface at once, so it can
  // only ever land on a round boundary; with 1 surface a round is just one
  // game). Repeats for as long as games remain — e.g. resurface the ice
  // every 3 rounds instead of having to pick each break's clock time by
  // hand. Resolved into concrete clock-time windows here and merged into
  // the returned maintenanceWindows, so it displays and persists exactly
  // like a manually-added one; both can be used together.
  maintenanceEvery?: { games: number; minutes: number };
}

function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function minutesToTime(total: number): string {
  const wrapped = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const hh = Math.floor(wrapped / 60).toString().padStart(2, '0');
  const mm = (wrapped % 60).toString().padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Schedules every match across the tournament's playing surfaces (each rink,
 * or each half/third of a split rink counts as its own surface) instead of
 * one single queue — matches land round-robin onto surfaces in matchNumber
 * order, so matches on different surfaces share the same start time (they
 * can be played at once) while matches sharing one surface are spaced out
 * by gameMinutes + breakMinutes. With no rinks defined, this is equivalent
 * to one surface (a plain sequential schedule). Any maintenanceWindows are
 * treated as blocking every surface — a slot pushed past one naturally
 * re-checks the next slot's turn against the (possibly still-overlapping,
 * e.g. two adjacent windows) schedule before placing it.
 */
export function applyRinkAwareSchedule(bracket: TournamentBracket, schedule: WizardRinkAwareScheduleInput): TournamentBracket {
  const surfaces = allSurfaces(bracket.rinks || []);
  const surfaceCount = Math.max(1, surfaces.length);
  const sorted = [...bracket.matches].sort((a, b) => a.matchNumber - b.matchNumber);
  const windows = (schedule.maintenanceWindows || [])
    .map(w => ({ start: timeToMinutes(w.start), end: timeToMinutes(w.end) }))
    .filter(w => w.end > w.start)
    .sort((a, b) => a.start - b.start);

  const generatedWindows: MaintenanceWindow[] = [];
  const updates = new Map<string, { startTime: string; surface?: string }>();
  let cursor = timeToMinutes(schedule.firstStartTime);
  let i = 0;
  // Counts scheduled ROUNDS (one per while-loop iteration — every surface's
  // game at that same start time counts as a single round), not raw games.
  // Maintenance blocks every surface at once (see this function's own
  // comment above), so it can only ever land on a round boundary anyway —
  // counting individual games instead would let a count that doesn't
  // divide evenly by surfaceCount cross the threshold mid-round, landing
  // one round earlier than expected (e.g. "every 3 games" with 2 rinks
  // tripping after round 2, which already has 4 games, instead of round 3).
  let roundsSinceMaintenance = 0;
  let guard = 0; // safety bound — pathological input (e.g. an all-day window) must not loop forever
  while (i < sorted.length && guard++ < 10000) {
    const overlapping = windows.find(w => cursor < w.end && cursor + schedule.gameMinutes > w.start);
    if (overlapping) {
      cursor = overlapping.end;
      continue;
    }
    const startTime = minutesToTime(cursor);
    for (let s = 0; s < surfaceCount && i < sorted.length; s++, i++) {
      updates.set(sorted[i].id, { startTime, surface: surfaces[s] });
    }
    cursor += schedule.gameMinutes + schedule.breakMinutes;
    roundsSinceMaintenance += 1;

    // Every-N-games maintenance: once the threshold is reached (and there
    // are still games left to schedule), push a break in right here, and
    // make it block subsequent slots the same way a fixed window would.
    if (schedule.maintenanceEvery && schedule.maintenanceEvery.games > 0 &&
        i < sorted.length && roundsSinceMaintenance >= schedule.maintenanceEvery.games) {
      const maintStart = cursor;
      const maintEnd = cursor + schedule.maintenanceEvery.minutes;
      generatedWindows.push({ start: minutesToTime(maintStart), end: minutesToTime(maintEnd) });
      windows.push({ start: maintStart, end: maintEnd });
      windows.sort((a, b) => a.start - b.start);
      cursor = maintEnd;
      roundsSinceMaintenance = 0;
    }
  }

  return {
    ...bracket,
    maintenanceWindows: [...(schedule.maintenanceWindows || []), ...generatedWindows],
    matches: bracket.matches.map(m => {
      const u = updates.get(m.id);
      if (!u) return m;
      return { ...m, startTime: u.startTime, ...(u.surface ? { surface: u.surface } : {}) };
    }),
  };
}

// ── Team-list prep for the standalone-tournament wizard ─────────────────────

/** Splits pasted, comma-separated team names into a clean, trimmed list (blanks dropped). */
export function parsePastedTeamNames(text: string): string[] {
  return text.split(',').map(s => s.trim()).filter(Boolean);
}

/** Names that appear more than once (case-insensitive) — surfaced so staff can fix typos before creating the bracket. */
export function findDuplicateTeamNames(names: string[]): string[] {
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const name of names) {
    const key = name.trim().toLowerCase();
    if (!key) continue;
    if (seen.has(key)) dupes.add(name.trim());
    else seen.add(key);
  }
  return Array.from(dupes);
}

/** Randomly deals a flat team list into `groupCount` roughly-even groups. */
export function randomlySplitIntoGroups(teamNames: string[], groupCount: number): string[][] {
  const shuffled = [...teamNames];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const groups: string[][] = Array.from({ length: groupCount }, () => []);
  shuffled.forEach((name, i) => groups[i % groupCount].push(name));
  return groups;
}

// ── Single/double-elimination bracket generation ─────────────────────────
// Both use a standard balanced seeding so the top 2 seeds can only meet in
// the final if they keep winning. Team counts that aren't a power of two are
// padded with byes (a literal placeholder team on the round-1 opponent side,
// auto-decided so the real team advances without anyone entering a score) —
// byes then propagate forward automatically through every later round that
// depends on them, since the winner/loser refs resolve through the actual
// (auto-decided) match results.

export interface WizardEliminationLabels {
  bye: string;
  final: string;
  semifinal: string;
  quarterfinal: string;
  roundOf: (teamsEntering: number) => string;
  grandFinal: string;       // double-elim only
  losersRound: (n: number) => string; // double-elim only, 1-indexed
}

function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/** Balanced seed order for a bracket of `size` (power of 2), e.g. size 8 → [1,8,4,5,2,7,3,6]. */
function seedOrder(size: number): number[] {
  let seeds = [1, 2];
  const rounds = Math.log2(size);
  for (let r = 1; r < rounds; r++) {
    const sum = 2 ** (r + 1) + 1;
    const next: number[] = [];
    for (const s of seeds) next.push(s, sum - s);
    seeds = next;
  }
  return seeds;
}

function roundLabelFor(roundsFromFinal: number, teamsEntering: number, labels: WizardEliminationLabels): string {
  if (roundsFromFinal === 0) return labels.final;
  if (roundsFromFinal === 1) return labels.semifinal;
  if (roundsFromFinal === 2) return labels.quarterfinal;
  return labels.roundOf(teamsEntering);
}

/** Builds the winners bracket (byes seeded and auto-decided) shared by single- and double-elimination. */
function buildWinnersBracket(
  teamNames: string[],
  labels: WizardEliminationLabels
): { matches: BracketMatch[]; roundsById: string[][]; totalRounds: number; nextMatchNumber: number } {
  const size = nextPowerOfTwo(teamNames.length);
  const totalRounds = Math.log2(size);
  const order = seedOrder(size);
  const seedTeam = (seed: number): string | null => (seed <= teamNames.length ? teamNames[seed - 1] : null);

  const matches: BracketMatch[] = [];
  const roundsById: string[][] = [];
  let matchNumber = 1;
  let roundIds: string[] = [];

  for (let i = 0; i < order.length; i += 2) {
    const homeTeam = seedTeam(order[i]);
    const awayTeam = seedTeam(order[i + 1]);
    const id = crypto.randomUUID();
    const match: BracketMatch = {
      id,
      matchNumber: matchNumber++,
      round: 1,
      label: roundLabelFor(totalRounds - 1, size, labels),
      home: { type: 'manual', name: homeTeam ?? labels.bye },
      away: { type: 'manual', name: awayTeam ?? labels.bye },
    };
    if (!homeTeam || !awayTeam) {
      match.homeScore = homeTeam ? 1 : 0;
      match.awayScore = awayTeam ? 1 : 0;
    }
    matches.push(match);
    roundIds.push(id);
  }
  roundsById.push(roundIds);

  let round = 2;
  while (roundIds.length > 1) {
    const nextIds: string[] = [];
    for (let i = 0; i < roundIds.length; i += 2) {
      const id = crypto.randomUUID();
      matches.push({
        id,
        matchNumber: matchNumber++,
        round,
        label: roundLabelFor(totalRounds - round, roundIds.length, labels),
        home: { type: 'matchWinner', matchId: roundIds[i] },
        away: { type: 'matchWinner', matchId: roundIds[i + 1] },
      });
      nextIds.push(id);
    }
    roundsById.push(nextIds);
    roundIds = nextIds;
    round++;
  }

  return { matches, roundsById, totalRounds, nextMatchNumber: matchNumber };
}

/** Auto-decides any still-open match where one side has resolved to the literal bye placeholder, in dependency order, so walkovers propagate through the whole bracket. */
function propagateByes(matches: BracketMatch[], byeLabel: string): void {
  const scratch: TournamentBracket = { groups: [], matches };
  for (const m of matches) {
    if (m.homeScore !== undefined) continue;
    const homeName = resolveTeamRef(m.home, scratch);
    const awayName = resolveTeamRef(m.away, scratch);
    const homeIsBye = homeName === byeLabel;
    const awayIsBye = awayName === byeLabel;
    if (!homeIsBye && !awayIsBye) continue;
    // Both sides empty (two byes met, e.g. deep in a small losers bracket) —
    // there's no real winner to pick, but the match still needs a non-draw
    // result so its own matchWinner/matchLoser refs keep resolving; the
    // "win" stays on the home slot's ref chain, which (since it's still
    // just a bye placeholder) keeps propagating as a bye further downstream.
    m.homeScore = awayIsBye ? 1 : 0;
    m.awayScore = awayIsBye ? 0 : 1;
  }
}

/** Straight knockout bracket — one loss and you're out. */
export function buildSingleEliminationBracket(teamNames: string[], labels: WizardEliminationLabels): TournamentBracket {
  if (teamNames.length < 2) return { groups: [], matches: [] };
  const { matches } = buildWinnersBracket(teamNames, labels);
  propagateByes(matches, labels.bye);
  return { groups: [], matches };
}

/**
 * Winners bracket + losers bracket + a single grand final (winners-bracket
 * champion vs losers-bracket champion). Deliberately does NOT auto-generate
 * a "bracket reset" second grand final for when the losers-bracket team
 * wins it — that depends on a result this generator can't know in advance;
 * staff can add that decisive rematch manually via Add Match if it happens.
 */
export function buildDoubleEliminationBracket(teamNames: string[], labels: WizardEliminationLabels): TournamentBracket {
  if (teamNames.length < 2) return { groups: [], matches: [] };
  const { matches, roundsById, totalRounds, nextMatchNumber } = buildWinnersBracket(teamNames, labels);
  let matchNumber = nextMatchNumber;
  const wbChampionMatchId = roundsById[roundsById.length - 1][0];

  let lbChampionRef: BracketTeamRef;
  if (totalRounds < 2) {
    // Only one winners-bracket round (2 teams total) — the "losers bracket"
    // is just that one loser, no extra matches needed to identify it.
    lbChampionRef = matchLoserRef(roundsById[0][0]);
  } else {
    let lbRoundNum = 1;
    const playLbRound = (refs: BracketTeamRef[]): BracketTeamRef[] => {
      const winners: BracketTeamRef[] = [];
      for (let i = 0; i < refs.length; i += 2) {
        const id = crypto.randomUUID();
        matches.push({
          id,
          matchNumber: matchNumber++,
          round: 100 + lbRoundNum,
          label: labels.losersRound(lbRoundNum),
          home: refs[i],
          away: refs[i + 1],
        });
        winners.push(matchWinnerRef(id));
      }
      lbRoundNum++;
      return winners;
    };

    // LB round 1 (minor): the losers of WB round 1 play each other.
    let lbSurvivors = playLbRound(roundsById[0].map(id => matchLoserRef(id)));

    for (let wbRound = 2; wbRound <= totalRounds; wbRound++) {
      const newLosers = roundsById[wbRound - 1].map(id => matchLoserRef(id));
      // Major round: each LB survivor faces one freshly-eliminated WB team.
      const combined: BracketTeamRef[] = [];
      for (let i = 0; i < lbSurvivors.length; i++) combined.push(lbSurvivors[i], newLosers[i]);
      lbSurvivors = playLbRound(combined);
      if (wbRound < totalRounds && lbSurvivors.length > 1) {
        // Minor round: LB survivors play each other before the next WB round's losers arrive.
        lbSurvivors = playLbRound(lbSurvivors);
      }
    }
    lbChampionRef = lbSurvivors[0];
  }

  propagateByes(matches, labels.bye);

  matches.push({
    id: crypto.randomUUID(),
    matchNumber: matchNumber++,
    label: labels.grandFinal,
    home: { type: 'matchWinner', matchId: wbChampionMatchId },
    away: lbChampionRef,
  });

  return { groups: [], matches };
}
