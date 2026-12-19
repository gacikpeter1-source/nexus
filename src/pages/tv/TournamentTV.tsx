/**
 * Public Tournament TV / scoreboard page — no login required.
 * Reads only tournamentPublic/{nominationId} (title + bracket, no roster —
 * see PublicTournament in types/index.ts and mirrorTournamentPublicData in
 * functions/src/index.ts for why). Renders one fixed-design-width board
 * (see .fit-inner in TournamentTV.css) and scales it as a whole to fill
 * the screen, so it never needs to scroll on any device — see the scale-
 * to-fit effect below for the full rationale.
 */

import { useState, useEffect, useRef, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import { useLanguage } from '../../contexts/LanguageContext';
import { subscribeToPublicTournament } from '../../services/firebase/tournamentPublic';
import { getCommercialQrConfig } from '../../services/firebase/commercialQr';
import { computeGroupStandings, resolveTeamRef, allSurfaces } from '../../utils/tournamentBracket';
import type { StandingRow } from '../../utils/tournamentBracket';
import { resolveCombatSlot, computeCombatPlacements } from '../../utils/combatBracket';
import { getShareableOrigin } from '../../config/siteOrigin';
import type { PublicTournament, BracketMatch, BracketGroup, TournamentBracket, CombatMatch, CombatDivision, CommercialQrConfig, MaintenanceWindow } from '../../types';
import './TournamentTV.css';

/**
 * The small badge next to a group's name needs a short token, not the name
 * itself — fine for a round-robin group ("A", "B"), but a cross-group
 * placement tier's real name is a full descriptive string ("O 11.-12.
 * miesto") that would overflow the badge and overlap the heading beside it.
 * Pull just the rank span out of that one known shape; anything else
 * (custom group names, a tier label that doesn't match) passes through as-is
 * — those are already short enough for the badge to hold.
 */
function badgeLabel(groupName: string): string {
  const placement = groupName.match(/^O\s+(\d+)\.-(\d+)\.\s*miesto$/i);
  return placement ? `${placement[1]}-${placement[2]}` : groupName;
}

/**
 * A placement-tier group (appendSingleGroupPlacementPlayoffs /
 * appendCrossGroupPlacementPlayoffs in tournamentBracket.ts) only ever
 * contains matches built from groupStandingRef on both sides — structural,
 * so it works regardless of language or a custom group name, unlike
 * matching the generated label's text. A real round-robin group's matches
 * come from actual team entries instead, never both sides referencing a
 * standings position. Used to keep those tiers (all "TBD" until the real
 * groups finish) visually secondary instead of filling the board with
 * empty tables the same size as the groups that matter right now.
 */
function isPlacementTierGroup(bracket: TournamentBracket, group: BracketGroup): boolean {
  const matches = bracket.matches.filter(m => m.groupId === group.id);
  return matches.length > 0 && matches.every(m => m.home.type === 'groupStanding' && m.away.type === 'groupStanding');
}

/**
 * appendCrossGroupPlacementPlayoffs gives a tier exactly one match when
 * there are 2 real groups (same rank from each plays the other directly —
 * no standings to speak of, just a single deciding game) and a genuine
 * mini round-robin (several matches) with 3+ groups. A "group" with one
 * match in it isn't a group at all — it's the final for that placement —
 * so it has no business getting its own standings table; it already shows
 * up as an ordinary game in the live/recent/upcoming strips below, labeled
 * with its own group name there via groupName(match.groupId).
 */
function isSingleMatchTier(bracket: TournamentBracket, group: BracketGroup): boolean {
  return bracket.matches.filter(m => m.groupId === group.id).length === 1;
}

/** One group's standings table — shared between the large "main groups"
 * row and the smaller "placements" row below it (toggled via `compact`,
 * see .group-card.compact in TournamentTV.css), so the two stay visually
 * consistent instead of drifting apart as separate markup. */
function GroupStandingsCard({
  group, rows, compact, teamLabel, groupLabel,
}: {
  group: BracketGroup;
  rows: StandingRow[];
  compact?: boolean;
  teamLabel: string;
  groupLabel: string;
}) {
  return (
    <div className={compact ? 'group-card compact' : 'group-card'}>
      <div className="head">
        <span className="badge">{badgeLabel(group.name)}</span>
        <h2>{groupLabel} {group.name}</h2>
      </div>
      <table className="tbl">
        <thead>
          <tr>
            <th className="team-col">{teamLabel}</th>
            <th>Z</th><th>V</th><th>R</th><th>P</th>
            <th className="score-col">Skóre</th><th>B</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={row.team} className={i === 0 ? 'leader' : undefined}>
              <td className="team-col">
                {i > 0 && <span className="rank">{i + 1}.</span>}
                {row.team}
              </td>
              <td className="num">{row.played}</td>
              <td className="num">{row.won}</td>
              <td className="num">{row.drawn}</td>
              <td className="num">{row.lost}</td>
              <td className="num score-col">{row.goalsFor}:{row.goalsAgainst}</td>
              <td className="num pts">{row.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Smaller than it looks: every size in TournamentTV.css (fonts, cards,
// badges, gaps) is a flat px number against this virtual canvas, which then
// gets scaled up as one unit to fit the real screen (scale = availW /
// STAGE_WIDTH on an ordinary width-bound screen). Shrinking this constant
// raises that scale factor and so enlarges everything uniformly — it's the
// lever for "the whole board reads too small from a distance", not a
// per-element font bump, which is what keeps every section's proportions
// to each other identical to before.
const STAGE_WIDTH = 1500;
// On a wide-but-short screen (common TV/monitor aspect ratios), height ends
// up the binding constraint at the baseline STAGE_WIDTH, which leaves the
// whole board narrower than the viewport — visible background down both
// sides, standings tables bunched in the middle. The fit effect below may
// widen the virtual canvas up to this cap (never past it, and never below
// STAGE_WIDTH) so the board actually fills the available width instead.
const MAX_STAGE_WIDTH = 2400;
const MAX_SCALE = 2.4;

/**
 * Fixed to the real viewport (not the scaled board) so it stays a
 * consistent, tappable size regardless of how far the board itself is
 * scaled down to fit a phone screen.
 *
 * Goes back through real browser history when there is any (React
 * Router stamps an idx > 0 on its own history entries) instead of always
 * pushing forward to the mobile page — pushing unconditionally meant this
 * button and the device's native back gesture fought each other: press
 * this → pushes the mobile page on top of TV; press native back → lands
 * back on TV (mobile was on top); press this again → pushes mobile again,
 * forever. Falls back to the mobile view only when there's truly nothing
 * to go back to (e.g. opened cold from a shared QR code/short link), and
 * replaces rather than pushes there so that fallback itself can't start
 * the same loop.
 */
function TvBackButton({ nominationId }: { nominationId?: string }) {
  const navigate = useNavigate();
  if (!nominationId) return null;
  const handleBack = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) {
      navigate(-1);
    } else {
      navigate(`/tournament/${nominationId}`, { replace: true });
    }
  };
  return (
    <button type="button" onClick={handleBack} className="tv-back-button" aria-label="Back">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
      </svg>
    </button>
  );
}

export default function TournamentTV() {
  const { nominationId } = useParams<{ nominationId: string }>();
  const { t } = useLanguage();

  const [data, setData] = useState<PublicTournament | null>(null);
  const [loading, setLoading] = useState(true);
  const [clock, setClock] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [commercialQr, setCommercialQr] = useState<CommercialQrConfig | null>(null);
  const [commercialQrDataUrl, setCommercialQrDataUrl] = useState('');
  const [customQrDataUrl, setCustomQrDataUrl] = useState('');

  const stageRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);

  // Lock page scroll and paint the ink background behind this page while
  // mounted — reverted on unmount so navigating elsewhere in the SPA isn't
  // affected. Deliberately not baked into a global CSS selector.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    const prevBg = document.body.style.background;
    document.body.style.overflow = 'hidden';
    document.body.style.background = '#080B1E';
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.background = prevBg;
    };
  }, []);

  // Some smart-TV / kiosk browsers silently drop their Firestore WebSocket
  // after sitting idle for a while and never reconnect on their own — this
  // board is meant to run unattended for hours, so don't rely on that.
  // Tearing the listener down and recreating it every few minutes is cheap
  // (onSnapshot delivers the current doc immediately on (re)subscribe) and
  // self-heals a dead connection with no visible interruption — the data
  // just refreshes in place like any other update.
  const [reconnectTick, setReconnectTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setReconnectTick(n => n + 1), 3 * 60 * 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!nominationId) return;
    const unsub = subscribeToPublicTournament(nominationId, d => {
      setData(d);
      setLoading(false);
    });
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nominationId, reconnectTick]);

  useEffect(() => {
    const tick = () => {
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      setClock(`${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  // QR code for the mobile-friendly page (TournamentMobile.tsx) — a normal
  // scrolling page, not this board scaled down to phone size. Scan it to
  // follow along without squinting at a shrunk TV layout. Generated large
  // (see also .qr-box in TournamentTV.css) since this whole board is
  // typically viewed — and scanned from — several meters away on an actual
  // TV, not up close on a monitor.
  useEffect(() => {
    if (!nominationId) return;
    const mobileUrl = `${getShareableOrigin()}/tournament/${nominationId}`;
    QRCode.toDataURL(mobileUrl, {
      width: 360,
      margin: 2,
      color: { dark: '#080B1E', light: '#ffffff' },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [nominationId]);

  // App owner's own contact QR (see Admin Panel's "Kontaktné QR" section +
  // ContactChoice.tsx) — admin-wide, same on every tournament's board, so
  // it's fetched once rather than threaded through the per-tournament
  // mirror. A QR can only encode one URL, so it points at /kontakt, a tiny
  // page offering WhatsApp or SMS rather than encoding one directly.
  useEffect(() => {
    getCommercialQrConfig().then(setCommercialQr).catch(() => {});
  }, []);

  useEffect(() => {
    if (!commercialQr?.enabled) { setCommercialQrDataUrl(''); return; }
    const contactUrl = `${getShareableOrigin()}/kontakt`;
    QRCode.toDataURL(contactUrl, {
      width: 360,
      margin: 2,
      color: { dark: '#080B1E', light: '#ffffff' },
    })
      .then(setCommercialQrDataUrl)
      .catch(() => {});
  }, [commercialQr]);

  // This tournament's own custom QR (StandaloneTournament.customQr), shown
  // centered in the footer row between the two above. 'url' mode generates
  // the image the same way as the other two; 'image' mode already has a
  // ready-made image (see the .qr-box <img> in the footer JSX below), so
  // there's nothing to generate here for it.
  useEffect(() => {
    const customQr = data?.customQr;
    if (!customQr?.enabled || customQr.mode !== 'url' || !customQr.url) { setCustomQrDataUrl(''); return; }
    QRCode.toDataURL(customQr.url, {
      width: 360,
      margin: 2,
      color: { dark: '#080B1E', light: '#ffffff' },
    })
      .then(setCustomQrDataUrl)
      .catch(() => {});
  }, [data?.customQr]);

  // Scale-to-fit — the whole board as ONE unit. On a narrow phone, width is
  // the binding constraint for every section equally, so one measurement
  // keeps every section's proportions matched to its content, with no
  // leftover gaps (splitting into independently-sized boxes per section
  // was tried and produced exactly that mismatch). Two ResizeObservers:
  // one on the stage (screen/layout size changes), one on the fit-inner
  // content itself (refit when live data changes what's on screen — a new
  // score, an extra upcoming match — without every state update needing to
  // remember to trigger a refit). maxScale keeps a light tournament (one
  // group, no live games) from blowing up oversized on a big display.
  useEffect(() => {
    const stage = stageRef.current;
    const inner = innerRef.current;
    if (!stage || !inner) return;

    let raf: number | null = null;

    const fit = () => {
      inner.style.width = `${STAGE_WIDTH}px`;
      const naturalH = inner.scrollHeight;
      if (naturalH === 0) return;
      const availW = stage.clientWidth;
      const availH = stage.clientHeight;

      let stageWidth = STAGE_WIDTH;
      let contentH = naturalH;
      const heightBoundScale = Math.min(availH / naturalH, MAX_SCALE);
      const widthBoundScale = availW / STAGE_WIDTH;
      // Height is the tighter constraint, meaning there's spare width this
      // screen isn't using — widen the virtual canvas so the SAME uniform
      // scale below stretches every section (not just one) to use it, then
      // re-measure since reflowing at a wider width can itself change the
      // natural height (e.g. a row of cards that no longer needs to wrap).
      if (heightBoundScale < widthBoundScale) {
        stageWidth = Math.min(MAX_STAGE_WIDTH, availW / heightBoundScale);
        inner.style.width = `${stageWidth}px`;
        contentH = inner.scrollHeight;
      }

      const scale = Math.min(availW / stageWidth, availH / contentH, MAX_SCALE);
      if (!isFinite(scale) || scale <= 0) return;
      inner.style.transform = `translateX(-50%) scale(${scale})`;
      inner.style.opacity = '1';
    };

    const schedule = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(fit);
    };

    const ro1 = new ResizeObserver(schedule);
    ro1.observe(stage);
    const ro2 = new ResizeObserver(schedule);
    ro2.observe(inner);
    document.fonts?.ready.then(schedule).catch(() => {});
    schedule();

    return () => {
      ro1.disconnect();
      ro2.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [data]);

  const bracket = data?.bracket;

  const standingsByGroup = useMemo(() => {
    if (!bracket) return [];
    return bracket.groups.map(g => ({ group: g, rows: computeGroupStandings(bracket, g.id) }));
  }, [bracket]);

  // Split so the groups that matter right now (actual round-robin play)
  // stay large, while placement tiers — all "TBD vs TBD" until those
  // finish — render as a smaller, secondary row instead of competing for
  // the same amount of space on the board.
  const mainStandings = useMemo(
    () => (bracket ? standingsByGroup.filter(({ group }) => !isPlacementTierGroup(bracket, group)) : []),
    [bracket, standingsByGroup]
  );
  const placementStandings = useMemo(
    () => (bracket
      ? standingsByGroup.filter(({ group }) => isPlacementTierGroup(bracket, group) && !isSingleMatchTier(bracket, group))
      : []),
    [bracket, standingsByGroup]
  );

  // The single deciding match for each placement tier (see isSingleMatchTier
  // above) — pulled out of the ordinary upcoming/recent strips into their
  // own always-visible section below, by id so both that section and the
  // exclusion filters stay in sync with exactly the same set of matches.
  const singleMatchTierGroupIds = useMemo(() => {
    if (!bracket) return new Set<string>();
    return new Set(
      bracket.groups
        .filter(g => isPlacementTierGroup(bracket, g) && isSingleMatchTier(bracket, g))
        .map(g => g.id)
    );
  }, [bracket]);

  const placementMatches = useMemo(() => {
    if (!bracket) return [];
    return bracket.matches
      .filter(m => m.groupId && singleMatchTierGroupIds.has(m.groupId))
      .sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));
  }, [bracket, singleMatchTierGroupIds]);

  const liveMatches = useMemo(
    () => (bracket ? bracket.matches.filter(m => m.live) : []),
    [bracket]
  );

  const upcomingMatches = useMemo(() => {
    if (!bracket) return [];
    return bracket.matches
      .filter(m => !m.live && (m.homeScore === undefined || m.awayScore === undefined))
      .filter(m => !(m.groupId && singleMatchTierGroupIds.has(m.groupId)))
      .sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));
  }, [bracket, singleMatchTierGroupIds]);

  // Most recently finished first — the "what just happened" strip, split
  // out from "what's next" so a viewer tuning in mid-tournament sees both
  // at a glance instead of scrolling a single long row of only-upcoming
  // games to find the latest result.
  const recentMatches = useMemo(() => {
    if (!bracket) return [];
    return bracket.matches
      .filter(m => !m.live && m.homeScore !== undefined && m.awayScore !== undefined)
      .filter(m => !(m.groupId && singleMatchTierGroupIds.has(m.groupId)))
      .sort((a, b) => (b.startTime || '').localeCompare(a.startTime || ''));
  }, [bracket, singleMatchTierGroupIds]);

  // Maintenance windows not yet over — merged into the upcoming strip by
  // clock time, same as the schedule list on the management page.
  const upcomingMaintenance = useMemo(() => {
    const nowHHMM = clock.slice(0, 5);
    return (bracket?.maintenanceWindows || []).filter(w => w.end > nowHHMM);
  }, [bracket, clock]);

  type UpcomingItem = { kind: 'match'; match: BracketMatch } | { kind: 'maintenance'; window: MaintenanceWindow };
  const upcomingItems = useMemo((): UpcomingItem[] => {
    return [
      ...upcomingMatches.map((match): UpcomingItem => ({ kind: 'match', match })),
      ...upcomingMaintenance.map((window): UpcomingItem => ({ kind: 'maintenance', window })),
    ].sort((a, b) => {
      const timeOf = (item: UpcomingItem) => item.kind === 'match' ? (item.match.startTime || '99:99') : item.window.start;
      return timeOf(a).localeCompare(timeOf(b));
    });
  }, [upcomingMatches, upcomingMaintenance]);

  const groupName = (groupId?: string) => bracket?.groups.find(g => g.id === groupId)?.name || '';

  if (loading) {
    return (
      <div className="tv-page">
        <TvBackButton nominationId={nominationId} />
        <div className="tv-status">{t('common.loading')}</div>
      </div>
    );
  }

  if (data?.combatBracket) {
    return <CombatBoard data={data} clock={clock} t={t} nominationId={nominationId} />;
  }

  if (!data || !bracket) {
    return (
      <div className="tv-page">
        <TvBackButton nominationId={nominationId} />
        <div className="tv-status">{t('tv.notFound')}</div>
      </div>
    );
  }

  // Optional creator-supplied background image (see backgroundImageUrl on
  // StandaloneTournament) — passed through as a CSS custom property so
  // TournamentTV.css's .has-bg rules (a single overlay layer + translucent
  // panel variables) can apply it without any extra DOM.
  const bgStyle = data.backgroundImageUrl
    ? ({ '--tv-bg-image': `url(${data.backgroundImageUrl})` } as React.CSSProperties)
    : undefined;

  return (
    <div className={`tv-page${data.backgroundImageUrl ? ' has-bg' : ''}`} style={bgStyle}>
      <TvBackButton nominationId={nominationId} />
      <div className="stage" ref={stageRef}>
        <div className="fit-inner" ref={innerRef}>
          <div className="screen">

            <header className="masthead">
              <div className="brand">
                <span className="mark">NEXUS TV</span>
                <h1>{data.title}</h1>
              </div>
              <div className="meta">
                {data.date && (
                  <div className="venue">{new Date(data.date + 'T00:00:00').toLocaleDateString()}</div>
                )}
                {data.location && <div className="venue">{data.location}</div>}
                <div className="clock">{clock}</div>
              </div>
            </header>

            {mainStandings.length > 0 && (
              <section>
                <div className="section-label">{t('tv.standings')}<span className="rule" /></div>
                <div className="standings">
                  {mainStandings.map(({ group, rows }) => (
                    <GroupStandingsCard
                      key={group.id}
                      group={group}
                      rows={rows}
                      teamLabel={t('nominations.team')}
                      groupLabel={t('nominations.group')}
                    />
                  ))}
                </div>
              </section>
            )}

            {placementStandings.length > 0 && (
              <section>
                <div className="section-label">{t('tv.placements')}<span className="rule" /></div>
                <div className="standings standings-compact">
                  {placementStandings.map(({ group, rows }) => (
                    <GroupStandingsCard
                      key={group.id}
                      group={group}
                      rows={rows}
                      compact
                      teamLabel={t('nominations.team')}
                      groupLabel={t('nominations.group')}
                    />
                  ))}
                </div>
              </section>
            )}

            {placementMatches.length > 0 && (
              <section>
                <div className="section-label">{t('tv.placementGames')}<span className="rule" /></div>
                <div className="placement-grid">
                  {placementMatches.map(match => {
                    const decided = match.homeScore !== undefined && match.awayScore !== undefined;
                    return (
                      <div
                        className={`up-card${match.live ? ' live' : decided ? ' result' : ''}`}
                        key={match.id}
                      >
                        <div className="time">
                          {match.live ? t('nominations.bracket.live') : match.startTime}
                        </div>
                        <div className="matchup">
                          {decided ? (
                            <>
                              {resolveTeamRef(match.home, bracket)} <b>{match.homeScore}</b>
                              {' – '}
                              <b>{match.awayScore}</b> {resolveTeamRef(match.away, bracket)}
                            </>
                          ) : (
                            <>{resolveTeamRef(match.home, bracket)} – {resolveTeamRef(match.away, bracket)}</>
                          )}
                        </div>
                        <div className="surface">{groupName(match.groupId)}</div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {liveMatches.length > 0 && (
              <section className="live-band">
                <div className="section-label">{t('tv.liveNow')}<span className="rule" /></div>
                <div className="live-grid">
                  {liveMatches.map(m => (
                    <LiveCard key={m.id} match={m} bracket={bracket} groupName={groupName} liveLabel={t('nominations.bracket.live')} />
                  ))}
                </div>
              </section>
            )}

            {(recentMatches.length > 0 || upcomingItems.length > 0) && (
              <section className="split-strip">
                {recentMatches.length > 0 && (
                  <div className="split-half">
                    <div className="section-label">{t('tv.recentResults')}<span className="rule" /></div>
                    <div className="upcoming-strip">
                      {recentMatches.map(match => (
                        <div className="up-card result" key={match.id}>
                          {match.startTime && <div className="time">{match.startTime}</div>}
                          <div className="matchup">
                            {resolveTeamRef(match.home, bracket)} <b>{match.homeScore}</b>
                            {' – '}
                            <b>{match.awayScore}</b> {resolveTeamRef(match.away, bracket)}
                          </div>
                          {(match.surface || match.groupId || match.label) && (
                            <div className="surface">{match.surface || groupName(match.groupId) || match.label}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {upcomingItems.length > 0 && (
                  <div className="split-half">
                    <div className="section-label">{t('tv.upcoming')}<span className="rule" /></div>
                    <div className="upcoming-strip">
                      {upcomingItems.map(item => item.kind === 'maintenance' ? (
                        <div className="up-card maintenance" key={`maint-${item.window.start}-${item.window.end}`}>
                          <div className="time">{item.window.start}–{item.window.end}</div>
                          <div className="matchup">🧹 {item.window.label || t('nominations.bracket.maintenanceLabel')}</div>
                        </div>
                      ) : (
                        <div className="up-card" key={item.match.id}>
                          {item.match.startTime && <div className="time">{item.match.startTime}</div>}
                          <div className="matchup">
                            {resolveTeamRef(item.match.home, bracket)} – {resolveTeamRef(item.match.away, bracket)}
                          </div>
                          {(item.match.surface || item.match.groupId || item.match.label) && (
                            <div className="surface">{item.match.surface || groupName(item.match.groupId) || item.match.label}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            <div className="footer-row">
              <div className="footer-side">
                {commercialQr?.enabled && commercialQrDataUrl && (
                  <div className="qr-panel">
                    <div className="qr-box"><img src={commercialQrDataUrl} alt="QR" /></div>
                    <div className="qr-copy">
                      <div className="label">{commercialQr.label}</div>
                    </div>
                  </div>
                )}
              </div>

              <div className="footer-center">
                <p className="footer-note">
                  <b>{t('tv.footerBold')}</b> {t('tv.footerNote')}
                </p>
                {data?.customQr?.enabled && (() => {
                  const src = data.customQr.mode === 'image' ? data.customQr.imageUrl : customQrDataUrl;
                  if (!src) return null;
                  return (
                    <div className="qr-panel">
                      <div className="qr-box"><img src={src} alt="QR" /></div>
                      {data.customQr.label && (
                        <div className="qr-copy">
                          <div className="label">{data.customQr.label}</div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="footer-side">
                {qrDataUrl && (
                  <div className="qr-panel">
                    <div className="qr-box"><img src={qrDataUrl} alt="QR" /></div>
                    <div className="qr-copy">
                      <div className="label">{t('tv.scanToFollow')}</div>
                    </div>
                  </div>
                )}
              </div>
            </div>

          </div>
        </div>
      </div>
    </div>
  );
}

function LiveCard({
  match, bracket, groupName, liveLabel,
}: {
  match: BracketMatch;
  bracket: NonNullable<PublicTournament['bracket']>;
  groupName: (groupId?: string) => string;
  liveLabel: string;
}) {
  return (
    <div className="live-card">
      <span className="live-tag"><span className="dot" />{liveLabel}</span>
      <div className="live-meta">
        <span className="period">{match.startTime || ''}</span>
        <span>{match.groupId ? groupName(match.groupId) : (match.label || '')}</span>
      </div>
      <div className="live-score">
        <div className="team home"><div className="name">{resolveTeamRef(match.home, bracket)}</div></div>
        <div className="score">
          {match.homeScore ?? '–'}<span className="sep">:</span>{match.awayScore ?? '–'}
        </div>
        <div className="team away"><div className="name">{resolveTeamRef(match.away, bracket)}</div></div>
      </div>
      {match.surface && <div className="live-surface"><b>{match.surface}</b></div>}
    </div>
  );
}

// ── Combat board (karate/taekwondo/kickboxing/MMA) ──────────────────────────
// A grid of independent "mats" instead of one score/standings page — each
// mat shows whichever bout is live there plus the next two queued. Grouped
// by the surface staff actually assigned matches to (allSurfaces, shared
// with the team-score rink system); falls back to one panel per division
// when no mats have been set up yet, so the board still shows something
// useful immediately after creating the tournament.

type CombatEntry = { match: CombatMatch; division: CombatDivision };

interface CombatPanelData {
  key: string;
  colorIndex: number;
  chipLabel: string;
  surfaceLabel: string;
  live: CombatEntry | null;
  upcoming: CombatEntry[];
}

function sortEntries(entries: CombatEntry[]): CombatEntry[] {
  return entries.slice().sort((a, b) => a.match.round - b.match.round || a.match.matchNumber - b.match.matchNumber);
}

function buildCombatPanels(bracket: NonNullable<PublicTournament['combatBracket']>): CombatPanelData[] {
  const allEntries: CombatEntry[] = bracket.divisions.flatMap(d => d.matches.map(m => ({ match: m, division: d })));
  const surfaces = allSurfaces(bracket.rinks || []);

  // Staff commonly assign a mat only once per division (when starting its
  // first fight), expecting the rest of that division's bracket to stay on
  // the same tatami — without this, a later match with no explicit
  // `surface` of its own (e.g. the final, waiting on two still-open
  // semifinals) would never appear in any panel's upcoming list.
  const divisionSurface = new Map<string, string>();
  for (const d of bracket.divisions) {
    const withSurface = d.matches.find(m => m.surface);
    if (withSurface?.surface) divisionSurface.set(d.id, withSurface.surface);
  }
  const effectiveSurface = (e: CombatEntry) => e.match.surface || divisionSurface.get(e.division.id);

  if (surfaces.length > 0) {
    return surfaces.map((surface, i) => {
      const onSurface = allEntries.filter(e => effectiveSurface(e) === surface);
      return {
        key: surface,
        colorIndex: i % 4,
        chipLabel: String(i + 1),
        surfaceLabel: surface,
        live: onSurface.find(e => e.match.live) || null,
        upcoming: sortEntries(onSurface.filter(e => !e.match.winner && !e.match.live)).slice(0, 2),
      };
    });
  }

  // No mats configured yet — one panel per division instead.
  return bracket.divisions.map((d, i) => {
    const entries: CombatEntry[] = d.matches.map(m => ({ match: m, division: d }));
    return {
      key: d.id,
      colorIndex: i % 4,
      chipLabel: String(i + 1),
      surfaceLabel: d.name,
      live: entries.find(e => e.match.live) || null,
      upcoming: sortEntries(entries.filter(e => !e.match.winner && !e.match.live)).slice(0, 2),
    };
  });
}

function CombatBoard({ data, clock, t, nominationId }: { data: PublicTournament; clock: string; t: ReturnType<typeof useLanguage>['t']; nominationId?: string }) {
  const bracket = data.combatBracket!;
  const panels = buildCombatPanels(bracket);
  const gridCount = panels.length > 0 && panels.length <= 4 ? String(panels.length) : 'many';

  const byeLabel = t('nominations.bracket.wizard.standaloneBye');
  const results = bracket.divisions
    .map(division => ({ division, placements: computeCombatPlacements(division, byeLabel) }))
    .filter(r => r.placements.length > 0);

  const bgStyle = data.backgroundImageUrl
    ? ({ '--tv-bg-image': `url(${data.backgroundImageUrl})` } as React.CSSProperties)
    : undefined;

  return (
    <div className={`tv-page${data.backgroundImageUrl ? ' has-bg' : ''}`} style={bgStyle}>
      <TvBackButton nominationId={nominationId} />
      <div className="combat-board">
        <header className="combat-masthead">
          <h1>{data.title}</h1>
          <div className="clock">{clock}</div>
        </header>
        <div className="combat-grid" data-count={gridCount}>
          {panels.map(panel => <CombatMat key={panel.key} panel={panel} t={t} />)}
        </div>
        {results.length > 0 && (
          <div className="combat-results">
            <div className="combat-results-label">{t('tv.combatResults')}</div>
            <div className="combat-results-list">
              {results.map(({ division, placements }) => (
                <div className="combat-result-card" key={division.id}>
                  <div className="division">{division.name}</div>
                  {placements.map((p, i) => (
                    <div className={`podium-row place-${p.place}`} key={i}>
                      <span className="medal">{p.place === 1 ? '🥇' : p.place === 2 ? '🥈' : '🥉'}</span>
                      <span className="name">{p.name}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function CombatMat({ panel, t }: { panel: CombatPanelData; t: ReturnType<typeof useLanguage>['t'] }) {
  const { live, upcoming, colorIndex, chipLabel, surfaceLabel } = panel;

  return (
    <div className="combat-mat" data-color={colorIndex}>
      <div className="head">
        <div className="id">
          <div className="chip">{chipLabel}</div>
          <div className="surface-name">{surfaceLabel}</div>
        </div>
        {live ? (
          <span className="live-badge"><span className="dot" />{t('nominations.bracket.live')}</span>
        ) : (
          <span className="idle-tag">{t('tv.combatIdle')}</span>
        )}
      </div>

      {live ? (
        <div className="combat-current">
          <div className="division">{live.division.name}</div>
          <div className="round">{live.match.label}</div>
          <div className="combat-fighters">
            <div className={`fighter home${live.match.winner === 'home' ? ' winning' : ''}`}>
              {resolveCombatSlot(live.match.home, live.division.matches)}
            </div>
            <div className="combat-score">
              <span>{live.match.homeScore ?? 0}</span>
              <span className="sep">:</span>
              <span>{live.match.awayScore ?? 0}</span>
            </div>
            <div className={`fighter away${live.match.winner === 'away' ? ' winning' : ''}`}>
              {resolveCombatSlot(live.match.away, live.division.matches)}
            </div>
          </div>
        </div>
      ) : (
        <div className="combat-idle">{t('tv.combatWaiting')}</div>
      )}

      {upcoming.length > 0 && (
        <div className="combat-upnext">
          <div className="label">{t('tv.upcoming')}</div>
          {upcoming.map(({ match, division }) => (
            <div className="row" key={match.id}>
              <span className="who">
                {match.startTime && <span className="time">{match.startTime}</span>}
                {resolveCombatSlot(match.home, division.matches)} – {resolveCombatSlot(match.away, division.matches)}
              </span>
              <span className="meta">{division.name} · {match.label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
