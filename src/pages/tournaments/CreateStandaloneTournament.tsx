/**
 * Guided, step-by-step creation of a standalone (plain) tournament — no club
 * or team attached, no roster/RSVP. Reached from Tools > Tournaments.
 * Steps: title → import teams (Excel or pasted, comma-separated) → groups →
 * format → background image (optional) → review & create → success (public
 * link + QR, emailed to the creator via the sendTournamentCreatedEmail Cloud
 * Function once the Firebase "Trigger Email" extension is configured).
 *
 * Group re-assignment is a tap-to-move dropdown per team rather than drag-
 * and-drop — native HTML5 drag-and-drop doesn't work on iOS Safari touch,
 * and this app is mobile-first.
 */

import { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import QRCode from 'qrcode';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import Container from '../../components/layout/Container';
import { createStandaloneTournament, getTournamentFormats, addCustomTournamentFormat } from '../../services/firebase/standaloneTournaments';
import { getMyTournamentRegistrations, getRegistrationEntries } from '../../services/firebase/tournamentRegistrations';
import { getUserClubs } from '../../services/firebase/clubs';
import { uploadFile, validateFile } from '../../services/firebase/storage';
import { getShareableOrigin } from '../../config/siteOrigin';
import { downloadTeamsTemplate, parseTeamsWorkbook, parseTeamsWorkbookAnyGroup } from '../../utils/tournamentExcel';
import {
  parsePastedTeamNames,
  findDuplicateTeamNames,
  randomlySplitIntoGroups,
  buildGroupStageBracket,
  appendCrossSeededPlayoffs,
  appendSingleGroupPlacementPlayoffs,
  appendCrossGroupPlacementPlayoffs,
  playoffPlacesForAdvanceCount,
  buildSingleEliminationBracket,
  buildDoubleEliminationBracket,
  allSurfaces,
  applyRinkAwareSchedule,
  type WizardAdvanceCount,
} from '../../utils/tournamentBracket';
import { buildCombatDivisionMatches, applyCombatSchedule } from '../../utils/combatBracket';
import type { TournamentBracket, TournamentFormat, TournamentRink, RinkLayout, CombatBracket, CombatDivision, TournamentRegistration, RegistrationEntry, Club } from '../../types';
import { SPORTS, type SportId } from '../../constants/sports';
import { getVenueLabels } from '../../constants/sportVenue';

const GROUP_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const TEAM_TOTAL_STEPS = 9;
const COMBAT_TOTAL_STEPS = 6;
const STAFF_ROLES = ['clubOwner', 'trainer', 'assistant', 'admin'];
const RINK_LAYOUTS: RinkLayout[] = ['full', 'halfCrossIce', 'thirdsCrossIce', 'halfLengthwise'];

export default function CreateStandaloneTournament() {
  const { user } = useAuth();
  const { t, currentLanguage } = useLanguage();
  const navigate = useNavigate();
  const isStaff = !!user && (STAFF_ROLES.includes(user.role) || user.isSuperAdmin);

  const [step, setStep] = useState(1);
  const [maxStepReached, setMaxStepReached] = useState(1);

  // Step 1 — basic info
  const [title, setTitle] = useState('');
  const [tournamentDate, setTournamentDate] = useState('');
  const [location, setLocation] = useState('');

  // Optional club/team link — grants that club's staff the same full access
  // as the creator (see StandaloneTournament.clubId). Left unset ("—") for
  // a genuine cross-club event only the creator manages.
  const [myClubs, setMyClubs] = useState<Club[]>([]);
  const [selectedClubId, setSelectedClubId] = useState('');
  const [selectedTeamId, setSelectedTeamId] = useState('');

  // Background image step (second-to-last, right before review) — optional
  // photo/graphic shown behind the TV board (see TournamentTV.tsx). Uploaded
  // immediately on selection so only the resulting URL needs to travel
  // through to createStandaloneTournament, same as every other field here.
  const [backgroundImageUrl, setBackgroundImageUrl] = useState('');
  const [uploadingBackground, setUploadingBackground] = useState(false);
  const [backgroundUploadError, setBackgroundUploadError] = useState('');

  // Step 2 — sport
  const [sport, setSport] = useState<SportId | ''>('');
  const venue = getVenueLabels(sport, currentLanguage);
  const isCombatFormat = SPORTS.find(s => s.id === sport)?.format === 'individualElimination';
  const isSetBasedFormat = SPORTS.find(s => s.id === sport)?.format === 'setBased';
  const totalSteps = isCombatFormat ? COMBAT_TOTAL_STEPS : TEAM_TOTAL_STEPS;
  // Combat path step numbers (kept named since they don't line up with the team path's)
  const divisionsStep = 3;
  const combatScheduleStep = 4;
  const matsStep = 6; // team path only — the combat path defines its own tatami per division instead
  const reviewStep = totalSteps;

  // Combat path — divisions (e.g. weight classes), each with its own seeded
  // participant list, tatami assignment, and single-elimination bracket
  const [divisions, setDivisions] = useState<{ id: string; name: string; participantsText: string; tatami: string }[]>([
    { id: crypto.randomUUID(), name: '', participantsText: '', tatami: '' },
  ]);

  // Combat path — fight schedule (one shared start time; each division's
  // tatami then ticks through its own matches independently and in parallel)
  const [combatScheduleEnabled, setCombatScheduleEnabled] = useState(false);
  const [combatFirstStartTime, setCombatFirstStartTime] = useState('09:00');
  const [combatFightMinutes, setCombatFightMinutes] = useState(5);
  const [combatBreakMinutes, setCombatBreakMinutes] = useState(3);

  // Step 3 — team import
  const [pasteText, setPasteText] = useState('');
  const [importedTeams, setImportedTeams] = useState<string[]>([]);
  const [importedGroups, setImportedGroups] = useState<{ name: string; teams: string[] }[] | null>(null);
  const [importing, setImporting] = useState(false);
  const excelFileInputRef = useRef<HTMLInputElement>(null);

  // Step 3 — a third, additive way to bring in teams: import the accepted
  // entries of a Tournament Registration this organizer ran beforehand (see
  // TournamentRegistrationDetail). Existing type/paste/Excel-import options
  // above are untouched — this just feeds the same importedTeams state.
  const [myRegistrations, setMyRegistrations] = useState<TournamentRegistration[]>([]);
  const [selectedRegistrationId, setSelectedRegistrationId] = useState('');
  const [registrationEntries, setRegistrationEntries] = useState<RegistrationEntry[]>([]);
  const [loadingRegistrationEntries, setLoadingRegistrationEntries] = useState(false);
  // Team name -> real Nexus club/team, carried through to createStandaloneTournament's
  // linkedTeams field — only set for entries imported this way.
  const [linkedTeams, setLinkedTeams] = useState<Record<string, { clubId: string; teamId?: string }>>({});

  // Step 3 — groups
  const [groupCount, setGroupCount] = useState(1);
  const [groupNames, setGroupNames] = useState<string[]>(['A']);
  const [groups, setGroups] = useState<string[][]>([[]]);
  const [groupTeamInputs, setGroupTeamInputs] = useState<string[]>(['']);

  // Step 4 — format
  const [formats, setFormats] = useState<TournamentFormat[]>([]);
  const [loadingFormats, setLoadingFormats] = useState(true);
  const [selectedFormatId, setSelectedFormatId] = useState('');
  const [playoffEnabled, setPlayoffEnabled] = useState(true);
  const [advanceCount, setAdvanceCount] = useState<WizardAdvanceCount>(2);
  const [showAddFormat, setShowAddFormat] = useState(false);
  const [customFormatName, setCustomFormatName] = useState('');
  const [customFormatDesc, setCustomFormatDesc] = useState('');
  const [savingFormat, setSavingFormat] = useState(false);
  const [bestOf, setBestOf] = useState<3 | 5>(3); // set-based sports only (volleyball/tennis/table tennis)

  // Step 5 — rinks / playing surfaces
  const [rinkCount, setRinkCount] = useState(1);
  const [rinkNames, setRinkNames] = useState<string[]>(['']);
  const [rinkLayouts, setRinkLayouts] = useState<RinkLayout[]>(['full']);

  // Step 6 — schedule
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [firstStartTime, setFirstStartTime] = useState('09:00');
  const [gameMinutes, setGameMinutes] = useState(45);
  const [breakMinutes, setBreakMinutes] = useState(10);
  // Fixed-clock-time pauses (ice resurfacing, etc.) — blocks every surface
  // at once; games that would run into one are pushed to right after it
  // ends instead, same spacing otherwise. See applyRinkAwareSchedule.
  const [maintenanceWindows, setMaintenanceWindows] = useState<{ start: string; end: string }[]>([]);
  // Alternative to picking each maintenance break's clock time by hand:
  // recur one automatically after every N games instead. Mutually exclusive
  // with the fixed list above in the UI (only one is shown/edited at a
  // time), though applyRinkAwareSchedule itself can combine both.
  const [maintenanceMode, setMaintenanceMode] = useState<'fixed' | 'everyGames'>('fixed');
  const [maintenanceEveryGames, setMaintenanceEveryGames] = useState(3);
  const [maintenanceEveryMinutes, setMaintenanceEveryMinutes] = useState(15);

  // Group-stage matchups: 'random' is the standard round-robin pairing order
  // (every team plays every other team once, auto-assigned to slots);
  // 'manual' lets the creator pick which two teams play in each scheduled
  // slot themselves. Keyed by the group-stage match's position in
  // finalBracket's match list (stable as long as groups/format don't change
  // after switching to manual — reset below whenever they do, so a stale
  // override can never land on the wrong slot).
  const [scheduleMode, setScheduleMode] = useState<'random' | 'manual'>('random');
  const [manualPairings, setManualPairings] = useState<Record<number, { home?: string; away?: string }>>({});
  useEffect(() => {
    setManualPairings({});
  }, [groups, groupNames, selectedFormatId]);

  // Custom format has no auto-generated matches (see finalBracket) — the
  // creator builds the "who plays whom" list by hand here, right in the
  // schedule step, each with its own optional start time (there's no
  // round-robin slot grid to auto-assign times onto, unlike the other
  // formats). Surface/label-level detail can still be added afterward on
  // the tournament's own page, same as any other format.
  const [customMatches, setCustomMatches] = useState<{ id: string; home: string; away: string; startTime?: string; groupIndex: number }[]>([]);
  const [customMatchHome, setCustomMatchHome] = useState('');
  const [customMatchAway, setCustomMatchAway] = useState('');
  const [customMatchTime, setCustomMatchTime] = useState('');
  const addCustomMatch = () => {
    if (!customMatchHome || !customMatchAway || customMatchHome === customMatchAway) return;
    // Credits the match to whichever group (from the Groups step) the home
    // team belongs to, so it counts toward that group's standings table —
    // without this a custom match has no groupId at all and silently never
    // shows up in any group's "Priebežné tabuľky" standings.
    const groupIndex = Math.max(0, groups.findIndex(teamNames => teamNames.includes(customMatchHome)));
    setCustomMatches(prev => [...prev, {
      id: crypto.randomUUID(),
      home: customMatchHome,
      away: customMatchAway,
      groupIndex,
      ...(customMatchTime ? { startTime: customMatchTime } : {}),
    }]);
    setCustomMatchHome('');
    setCustomMatchAway('');
    setCustomMatchTime('');
  };
  const removeCustomMatch = (id: string) => {
    setCustomMatches(prev => prev.filter(m => m.id !== id));
  };
  useEffect(() => {
    setCustomMatches([]);
  }, [groups, groupNames, selectedFormatId]);

  // Step 7 — review & create
  const [creating, setCreating] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [createdShortCode, setCreatedShortCode] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [copied, setCopied] = useState(false);
  const [copiedTv, setCopiedTv] = useState(false);
  const [notifyEmail, setNotifyEmail] = useState('');
  const [emailTag, setEmailTag] = useState('');
  const [teamEmails, setTeamEmails] = useState<Record<string, string>>({});
  const [clubDirectory, setClubDirectory] = useState<{ name: string; email: string }[]>([]);

  useEffect(() => {
    // Pre-fill from the account's own email once it's loaded; staff can
    // still edit it (or clear it to skip the email) — some accounts have
    // no email on file at all, so this can't just be read at submit time.
    if (user?.email) setNotifyEmail(email => email || user.email!);
  }, [user?.email]);

  useEffect(() => {
    if (!user) return;
    getUserClubs(user.id).then(setMyClubs).catch(err => console.error('CreateStandaloneTournament: load clubs failed', err));
  }, [user?.id]);

  const selectedClub = myClubs.find(c => c.id === selectedClubId);

  // Registered clubs' contact email (Club Settings > General) — used to
  // auto-fill a team's invite email when its name matches a registered club,
  // so the creator doesn't have to type an address that's already on file.
  // Club docs are broadly readable (any signed-in user, for the join-request
  // flow), so no rules change is needed for this lookup.
  useEffect(() => {
    getDocs(collection(db, 'clubs'))
      .then(snap => {
        const dir = snap.docs
          .map(d => ({ name: String(d.data().name || ''), email: String(d.data().contactEmail || '') }))
          .filter(c => c.name && c.email);
        setClubDirectory(dir);
      })
      .catch(err => console.error('CreateStandaloneTournament: load club directory failed', err));
  }, []);

  useEffect(() => {
    getTournamentFormats()
      .then(list => {
        setFormats(list);
        if (list.length > 0) setSelectedFormatId(list[0].id);
      })
      .catch(err => console.error('CreateStandaloneTournament: load formats failed', err))
      .finally(() => setLoadingFormats(false));
  }, []);

  const goTo = (s: number) => {
    if (s <= maxStepReached) setStep(s);
  };
  const advanceTo = (s: number) => {
    setStep(s);
    setMaxStepReached(m => Math.max(m, s));
  };

  // ── Step 2: import ──────────────────────────────────────────────────────

  const applyFlatTeams = (names: string[]) => {
    setImportedTeams(names);
    setImportedGroups(null);
  };

  const handlePasteConfirm = () => {
    applyFlatTeams(parsePastedTeamNames(pasteText));
  };

  const handleDownloadTemplate = () => {
    downloadTeamsTemplate({
      fileName: 'nexus_tournament_teams_template.xlsx',
      sheetName: t('nominations.bracket.excel.sheetTeams'),
      teamNameHeader: t('nominations.bracket.excel.colTeamName'),
      groupHeader: t('nominations.bracket.excel.colGroup'),
      exampleTeams: [
        ['HC Example A', 'A'],
        ['HC Example B', 'A'],
        ['HC Example C', 'B'],
        ['HC Example D', 'B'],
      ],
      instructionsSheetName: t('nominations.bracket.excel.sheetInstructions'),
      instructions: [
        t('nominations.bracket.wizard.standaloneTemplateInstr1'),
        t('nominations.bracket.wizard.standaloneTemplateInstr2'),
        t('nominations.bracket.wizard.standaloneTemplateInstr3'),
        t('nominations.bracket.wizard.standaloneTemplateInstr4'),
      ],
    }).catch(err => console.error('CreateStandaloneTournament: template download failed', err));
  };

  const handleExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImporting(true);
    try {
      const sheetName = t('nominations.bracket.excel.sheetTeams');
      const strictRows = await parseTeamsWorkbook(file, sheetName);
      if (strictRows.length > 0) {
        const byGroup = new Map<string, string[]>();
        for (const row of strictRows) {
          const list = byGroup.get(row.group) || [];
          if (!list.includes(row.teamName)) list.push(row.teamName);
          byGroup.set(row.group, list);
        }
        setImportedTeams(strictRows.map(r => r.teamName));
        setImportedGroups(Array.from(byGroup.entries()).map(([name, teams]) => ({ name, teams })));
      } else {
        const anyRows = await parseTeamsWorkbookAnyGroup(file, sheetName);
        applyFlatTeams(Array.from(new Set(anyRows.map(r => r.teamName))));
      }
    } catch (err) {
      console.error('CreateStandaloneTournament: excel import failed', err);
      alert(t('nominations.bracket.excel.parseFailed'));
    } finally {
      setImporting(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    getMyTournamentRegistrations(user.id)
      .then(setMyRegistrations)
      .catch(err => console.error('CreateStandaloneTournament: load registrations failed', err));
  }, [user?.id]);

  useEffect(() => {
    if (!selectedRegistrationId) {
      setRegistrationEntries([]);
      return;
    }
    setLoadingRegistrationEntries(true);
    getRegistrationEntries(selectedRegistrationId)
      .then(entries => setRegistrationEntries(entries.filter(e => e.status === 'accepted')))
      .catch(err => console.error('CreateStandaloneTournament: load registration entries failed', err))
      .finally(() => setLoadingRegistrationEntries(false));
  }, [selectedRegistrationId]);

  const handleImportFromRegistration = () => {
    if (registrationEntries.length === 0) return;
    const names: string[] = [];
    const emails: Record<string, string> = {};
    const linked: Record<string, { clubId: string; teamId?: string }> = {};
    for (const entry of registrationEntries) {
      const base = (entry.squadName || entry.clubName).trim();
      if (!base) continue;
      // Defensive de-dupe — two accepted entries could share a display name
      // (e.g. a club roster split into several same-named squads by mistake).
      let name = base;
      let n = 2;
      while (names.includes(name)) {
        name = `${base} (${n})`;
        n++;
      }
      names.push(name);
      if (entry.email) emails[name] = entry.email;
      if (entry.clubId) linked[name] = { clubId: entry.clubId, ...(entry.teamId ? { teamId: entry.teamId } : {}) };
    }
    applyFlatTeams(Array.from(new Set([...importedTeams, ...names])));
    setTeamEmails(prev => ({ ...prev, ...emails }));
    setLinkedTeams(prev => ({ ...prev, ...linked }));
  };

  const proceedToGroups = () => {
    // Pasted text that was typed but never explicitly confirmed with "Use
    // this list" would otherwise be silently dropped here — merge it in so
    // teams don't vanish just because that extra click was missed.
    const pastedNames = parsePastedTeamNames(pasteText);
    const teams = pastedNames.length > 0
      ? Array.from(new Set([...importedTeams, ...pastedNames]))
      : importedTeams;

    if (importedGroups) {
      setGroupCount(importedGroups.length);
      setGroupNames(importedGroups.map(g => g.name));
      setGroups(importedGroups.map(g => g.teams));
      setGroupTeamInputs(importedGroups.map(() => ''));
    } else {
      setGroupCount(1);
      setGroupNames(['A']);
      setGroups([teams]);
      setGroupTeamInputs(['']);
    }
    advanceTo(4);
  };

  const importedDuplicates = findDuplicateTeamNames(importedTeams);

  // ── Step 3: groups ──────────────────────────────────────────────────────

  const setGroupCountClamped = (n: number) => {
    const clamped = Math.max(1, Math.min(8, n));
    const flat = groups.flat();
    const nextGroups: string[][] = Array.from({ length: clamped }, () => []);
    flat.forEach((team, i) => nextGroups[i % clamped].push(team));
    setGroups(nextGroups);
    setGroupNames(Array.from({ length: clamped }, (_, i) => GROUP_LETTERS[i] || `${i + 1}`));
    setGroupTeamInputs(Array.from({ length: clamped }, () => ''));
    setGroupCount(clamped);
  };

  const randomSplit = () => {
    setGroups(randomlySplitIntoGroups(groups.flat(), groupCount));
  };

  const reassignTeam = (fromGi: number, team: string, toGi: number) => {
    if (fromGi === toGi) return;
    setGroups(prev => prev.map((g, i) => {
      if (i === fromGi) return g.filter(x => x !== team);
      if (i === toGi) return [...g, team];
      return g;
    }));
  };

  const removeTeamFromGroup = (gi: number, team: string) => {
    setGroups(prev => prev.map((g, i) => (i === gi ? g.filter(x => x !== team) : g)));
  };

  const addTeamToGroup = (gi: number) => {
    const name = (groupTeamInputs[gi] || '').trim();
    if (!name) return;
    setGroups(prev => prev.map((g, i) => (i === gi ? [...g, name] : g)));
    setGroupTeamInputs(prev => prev.map((v, i) => (i === gi ? '' : v)));
  };

  const allTeamsFlat = groups.flat();
  const groupDuplicates = findDuplicateTeamNames(allTeamsFlat);
  const canProceedFromGroups = allTeamsFlat.length >= 2;

  // Auto-fill a team's invite email the first time its name matches a
  // registered club — never overwrites an email the creator already typed
  // (or cleared) themselves, since that already exists as a key in teamEmails.
  useEffect(() => {
    if (clubDirectory.length === 0) return;
    const updates: Record<string, string> = {};
    for (const name of allTeamsFlat) {
      if (name in teamEmails) continue;
      const match = clubDirectory.find(c => c.name.trim().toLowerCase() === name.trim().toLowerCase());
      if (match) updates[name] = match.email;
    }
    if (Object.keys(updates).length > 0) {
      setTeamEmails(prev => ({ ...prev, ...updates }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTeamsFlat.join('|'), clubDirectory]);

  // ── Step 4: format ──────────────────────────────────────────────────────

  const selectedFormat = formats.find(f => f.id === selectedFormatId);

  const formatLabel = (f: TournamentFormat) =>
    f.isCustom ? f.name : t(`nominations.bracket.wizard.formats.${f.key}.name`);
  const formatDescription = (f: TournamentFormat) =>
    f.isCustom ? (f.description || '') : t(`nominations.bracket.wizard.formats.${f.key}.description`);

  const handleAddCustomFormat = async () => {
    const name = customFormatName.trim();
    if (!name || !user) return;
    setSavingFormat(true);
    try {
      const id = await addCustomTournamentFormat({ name, description: customFormatDesc.trim() || undefined, createdBy: user.id });
      const list = await getTournamentFormats();
      setFormats(list);
      setSelectedFormatId(id);
      setCustomFormatName('');
      setCustomFormatDesc('');
      setShowAddFormat(false);
    } catch (err) {
      console.error('CreateStandaloneTournament: add custom format failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    } finally {
      setSavingFormat(false);
    }
  };

  // ── Step 5: rinks / playing surfaces ────────────────────────────────────

  const defaultRinkName = (i: number) => venue.defaultName(i + 1);

  const setRinkCountClamped = (n: number) => {
    const clamped = Math.max(1, Math.min(4, n));
    setRinkNames(prev => Array.from({ length: clamped }, (_, i) => prev[i] || ''));
    setRinkLayouts(prev => Array.from({ length: clamped }, (_, i) => prev[i] || 'full'));
    setRinkCount(clamped);
  };

  const rinks: TournamentRink[] = useMemo(
    () => Array.from({ length: rinkCount }, (_, i) => ({
      id: crypto.randomUUID(),
      name: rinkNames[i]?.trim() || defaultRinkName(i),
      layout: rinkLayouts[i] || 'full',
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rinkCount, rinkNames, rinkLayouts, venue]
  );
  const surfaceCount = allSurfaces(rinks).length;

  // ── Steps 6-7: schedule + computed bracket + create ─────────────────────

  const eliminationLabels = useMemo(() => ({
    bye: t('nominations.bracket.wizard.standaloneBye'),
    final: t('nominations.bracket.wizard.labelFinal'),
    semifinal: t('nominations.bracket.wizard.standaloneSemifinal'),
    quarterfinal: t('nominations.bracket.wizard.standaloneQuarterfinal'),
    roundOf: (n: number) => t('nominations.bracket.wizard.standaloneRoundOf', { n }),
    grandFinal: t('nominations.bracket.wizard.standaloneGrandFinal'),
    losersRound: (n: number) => t('nominations.bracket.wizard.standaloneLosersRound', { n }),
  }), [t]);

  const finalBracket: TournamentBracket = useMemo(() => {
    if (!selectedFormat) return { groups: [], matches: [], rinks };
    const groupInputs = groups.map((teams, i) => ({ name: groupNames[i] || GROUP_LETTERS[i] || `${i + 1}`, teamNames: teams }));

    let bracket: TournamentBracket;
    if (selectedFormat.key === 'roundRobin') {
      bracket = buildGroupStageBracket(groupInputs);
    } else if (selectedFormat.key === 'groupsPlayoffs') {
      bracket = buildGroupStageBracket(groupInputs);
      if (groups.length === 2 && playoffEnabled) {
        bracket = appendCrossSeededPlayoffs(bracket, advanceCount, {
          semifinal1: t('nominations.bracket.wizard.labelSemifinal1'),
          semifinal2: t('nominations.bracket.wizard.labelSemifinal2'),
          thirdPlace: t('nominations.bracket.wizard.labelThirdPlace'),
          final: t('nominations.bracket.wizard.labelFinal'),
          placementRange: (low, high) => t('nominations.bracket.wizard.labelPlacementRange', { low, high }),
        });
      }
    } else if (selectedFormat.key === 'singleElimination') {
      bracket = buildSingleEliminationBracket(allTeamsFlat, eliminationLabels);
    } else if (selectedFormat.key === 'doubleElimination') {
      bracket = buildDoubleEliminationBracket(allTeamsFlat, eliminationLabels);
    } else if (selectedFormat.key === 'roundRobinPlacements') {
      bracket = buildGroupStageBracket(groupInputs);
      if (playoffEnabled) {
        if (groups.length === 1) {
          bracket = appendSingleGroupPlacementPlayoffs(bracket, {
            thirdPlace: t('nominations.bracket.wizard.labelThirdPlace'),
            final: t('nominations.bracket.wizard.labelFinal'),
            placementFor: (place) => t('nominations.bracket.wizard.labelPlaceFor', { place }),
          });
        } else if (groups.length >= 2 && groups.every(g => g.length === groups[0].length) && groups[0].length > 0) {
          bracket = appendCrossGroupPlacementPlayoffs(bracket, {
            placementRange: (low, high) => t('nominations.bracket.wizard.labelPlacementRange', { low, high }),
          });
        }
      }
    } else {
      // Custom format — no auto-generated matches; whatever was built by hand
      // in the schedule step (customMatches) becomes the match list. Each
      // match is tagged with its group's id so it counts toward that
      // group's standings table (see groupIndex in customMatches above).
      const customGroups = groupInputs.map(g => ({ id: crypto.randomUUID(), name: g.name }));
      bracket = {
        groups: customGroups,
        matches: customMatches.map((m, i) => ({
          id: m.id,
          matchNumber: i + 1,
          ...(customGroups[m.groupIndex] ? { groupId: customGroups[m.groupIndex].id } : {}),
          home: { type: 'manual', name: m.home },
          away: { type: 'manual', name: m.away },
          ...(m.startTime ? { startTime: m.startTime } : {}),
        })),
      };
    }

    bracket = { ...bracket, rinks, ...(isSetBasedFormat ? { bestOf } : {}) };
    // Custom format's matches already carry their own hand-picked startTime
    // (see customMatches above) — the rink-aware auto-scheduler is for the
    // round-robin-style formats' slot grid and would just overwrite them.
    if (scheduleEnabled && selectedFormat.key !== 'custom') {
      bracket = applyRinkAwareSchedule(bracket, {
        firstStartTime, gameMinutes, breakMinutes, maintenanceWindows,
        ...(maintenanceMode === 'everyGames' && maintenanceEveryGames > 0
          ? { maintenanceEvery: { games: maintenanceEveryGames, minutes: maintenanceEveryMinutes } }
          : {}),
      });
    }

    // Manual matchups: swap the auto round-robin pairing for whatever the
    // creator picked per slot, leaving playoff matches (which reference
    // prior match winners, not team names) untouched either way.
    if (scheduleMode === 'manual' && Object.keys(manualPairings).length > 0) {
      let groupMatchIndex = -1;
      bracket = {
        ...bracket,
        matches: bracket.matches.map((m) => {
          if (!m.groupId) return m;
          groupMatchIndex++;
          const override = manualPairings[groupMatchIndex];
          if (!override) return m;
          return {
            ...m,
            ...(override.home ? { home: { type: 'manual', name: override.home } } : {}),
            ...(override.away ? { away: { type: 'manual', name: override.away } } : {}),
          };
        }),
      };
    }

    return bracket;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFormat, groups, groupNames, playoffEnabled, advanceCount, eliminationLabels, rinks, scheduleEnabled, firstStartTime, gameMinutes, breakMinutes, maintenanceWindows, maintenanceMode, maintenanceEveryGames, maintenanceEveryMinutes, isSetBasedFormat, bestOf, scheduleMode, manualPairings, customMatches]);

  // ── Combat path: divisions + participants → per-division bracket ────────

  // Derived from the unique tatami names entered per division — the combat
  // path assigns one tatami per category directly in the Divisions step
  // instead of using the team path's separate rink-count/layout step.
  const combatRinks: TournamentRink[] = useMemo(() => {
    const byName = new Map<string, TournamentRink>();
    for (const d of divisions) {
      const name = d.tatami.trim();
      if (!name || byName.has(name)) continue;
      byName.set(name, { id: crypto.randomUUID(), name, layout: 'full' });
    }
    return Array.from(byName.values());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [divisions.map(d => d.tatami.trim()).join('|')]);

  const finalCombatDivisions: CombatDivision[] = useMemo(() => {
    const built = divisions
      .filter(d => d.name.trim())
      .map(d => {
        const participants = parsePastedTeamNames(d.participantsText);
        const tatami = d.tatami.trim();
        const matches = buildCombatDivisionMatches(participants, eliminationLabels).map(m =>
          tatami ? { ...m, surface: tatami } : m
        );
        return {
          id: d.id,
          name: d.name.trim(),
          participants,
          matches,
        };
      })
      .filter(d => d.participants.length >= 2);

    return combatScheduleEnabled
      ? applyCombatSchedule(built, {
          firstStartTime: combatFirstStartTime,
          fightMinutes: combatFightMinutes,
          breakMinutes: combatBreakMinutes,
        })
      : built;
  }, [divisions, eliminationLabels, combatScheduleEnabled, combatFirstStartTime, combatFightMinutes, combatBreakMinutes]);

  const finalCombatBracket: CombatBracket = useMemo(
    () => ({ divisions: finalCombatDivisions, rinks: combatRinks }),
    [finalCombatDivisions, combatRinks]
  );

  const groupStageMatchCount = finalBracket.matches.filter(m => m.groupId).length;
  const playoffMatchCount = finalBracket.matches.length - groupStageMatchCount;

  const handleBackgroundImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const validation = validateFile(file, { maxSizeMB: 5, allowedTypes: ['image/jpeg', 'image/png', 'image/webp'] });
    if (!validation.valid) {
      setBackgroundUploadError(validation.error || t('nominations.bracket.wizard.standaloneBackgroundUploadError'));
      return;
    }

    setBackgroundUploadError('');
    setUploadingBackground(true);
    try {
      const { downloadUrl } = await uploadFile(file, { category: 'tournament' });
      setBackgroundImageUrl(downloadUrl);
    } catch (err) {
      console.error('CreateStandaloneTournament: background image upload failed', err);
      setBackgroundUploadError(t('nominations.bracket.wizard.standaloneBackgroundUploadError'));
    } finally {
      setUploadingBackground(false);
    }
  };

  const handleCreate = async () => {
    if (!user) return;
    setCreating(true);
    try {
      const { id, shortCode } = isCombatFormat
        ? await createStandaloneTournament({
            title: title.trim(),
            date: tournamentDate || undefined,
            location: location.trim() || undefined,
            clubId: selectedClubId || undefined,
            teamId: selectedTeamId || undefined,
            sport: sport || undefined,
            backgroundImageUrl: backgroundImageUrl || undefined,
            creatorId: user.id,
            creatorEmail: notifyEmail.trim() || undefined,
            combatBracket: finalCombatBracket,
            emailTag: emailTag.trim() || undefined,
          })
        : await createStandaloneTournament({
            title: title.trim(),
            date: tournamentDate || undefined,
            location: location.trim() || undefined,
            clubId: selectedClubId || undefined,
            teamId: selectedTeamId || undefined,
            sport: sport || undefined,
            backgroundImageUrl: backgroundImageUrl || undefined,
            creatorId: user.id,
            creatorEmail: notifyEmail.trim() || undefined,
            formatId: selectedFormat!.id,
            formatKey: selectedFormat!.key,
            bracket: finalBracket,
            teamContacts: Object.fromEntries(
              Object.entries(teamEmails)
                .map(([name, email]) => [name, email.trim()])
                .filter(([, email]) => email.length > 0)
            ),
            // Only keep links for team names that actually survived into the
            // final groups — a team could've been renamed/removed after import.
            linkedTeams: Object.fromEntries(
              Object.entries(linkedTeams).filter(([name]) => allTeamsFlat.includes(name))
            ),
            emailTag: emailTag.trim() || undefined,
          });
      setCreatedId(id);
      setCreatedShortCode(shortCode);
    } catch (err) {
      console.error('CreateStandaloneTournament: create failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    } finally {
      setCreating(false);
    }
  };

  // The mobile page (a normal scrolling page) is the link/QR people actually
  // get by default — the TV board is a deliberate separate choice for
  // casting to an actual screen, linked to below instead. Pinned to the
  // canonical domain (see config/siteOrigin.ts), not window.location.origin
  // — a trainer creating this from an old bookmarked domain shouldn't hand
  // out a link tied to that instead of the real app address.
  const mobileUrl = createdId ? `${getShareableOrigin()}/tournament/${createdId}` : '';
  const tvUrl = createdId ? `${getShareableOrigin()}/tv/${createdId}` : '';
  // Much easier to type by hand into a smart TV's on-screen keyboard than
  // the full /tv/{id} URL above — see services/firebase/tvShortCodes.ts.
  const tvShortUrl = createdShortCode ? `${getShareableOrigin()}/t/${createdShortCode}` : '';

  useEffect(() => {
    if (createdId && canvasRef.current) {
      QRCode.toCanvas(canvasRef.current, mobileUrl, {
        width: 260,
        margin: 2,
        color: { dark: '#FFFFFF', light: '#1A1F2E' },
      }).catch(err => console.error('CreateStandaloneTournament: QR generation failed', err));
    }
  }, [createdId, mobileUrl]);

  const downloadQr = () => {
    if (!canvasRef.current) return;
    const link = document.createElement('a');
    link.download = `${(title || 'tournament').replace(/\s+/g, '-').toLowerCase()}-qr.png`;
    link.href = canvasRef.current.toDataURL();
    link.click();
  };

  const copyLink = () => {
    navigator.clipboard.writeText(mobileUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const copyTvLink = () => {
    navigator.clipboard.writeText(tvShortUrl || tvUrl);
    setCopiedTv(true);
    setTimeout(() => setCopiedTv(false), 2000);
  };

  if (!isStaff) {
    return (
      <Container>
        <div className="py-16 text-center">
          <h1 className="text-lg font-bold text-text-primary mb-2">{t('tools.noAccess')}</h1>
          <Link to="/" className="text-app-cyan hover:text-app-cyan/80">{t('nav.dashboard')}</Link>
        </div>
      </Container>
    );
  }

  // ── Success screen ──────────────────────────────────────────────────────

  if (createdId) {
    return (
      <Container>
        <div className="py-6 max-w-md mx-auto space-y-4">
          <div className="bg-app-card rounded-2xl shadow-card border border-white/10 p-5 text-center space-y-4">
            <h1 className="text-lg font-bold text-text-primary">{t('nominations.bracket.wizard.standaloneCreatedTitle')}</h1>
            <p className="text-xs text-text-secondary">{t('nominations.bracket.wizard.standaloneCreatedDescription')}</p>

            <div className="bg-app-primary rounded-xl p-4 flex justify-center">
              <canvas ref={canvasRef} />
            </div>

            <div className="bg-app-secondary border border-white/10 rounded-lg p-3 text-left">
              <div className="flex items-center justify-between gap-2 mb-1">
                <p className="text-[10px] text-text-muted">{t('tv.scanToFollow')}</p>
                <button
                  onClick={copyLink}
                  className="flex-shrink-0 text-[10px] font-semibold text-app-cyan hover:text-app-cyan/80 transition-colors"
                >
                  {copied ? t('common.copied') : t('common.copyLink')}
                </button>
              </div>
              <p className="text-xs text-text-primary break-all font-mono">{mobileUrl}</p>
            </div>

            <div className="bg-app-secondary border border-white/10 rounded-lg p-3 text-left">
              <div className="flex items-center justify-between gap-2 mb-1">
                <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneTvUrlLabel')}</p>
                <button
                  onClick={copyTvLink}
                  className="flex-shrink-0 text-[10px] font-semibold text-app-cyan hover:text-app-cyan/80 transition-colors"
                >
                  {copiedTv ? t('common.copied') : t('common.copyLink')}
                </button>
              </div>
              {createdShortCode && (
                <p className="text-2xl font-bold text-app-cyan tracking-widest font-mono">{createdShortCode}</p>
              )}
              <p className="text-xs text-text-primary break-all font-mono mt-1">{tvShortUrl || tvUrl}</p>
              <p className="text-[9px] text-text-muted mt-1">{t('nominations.bracket.wizard.standaloneTvCodeHint')}</p>
              <a
                href={tvShortUrl || tvUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-app-cyan hover:text-app-cyan/80 transition-colors mt-1.5"
              >
                {t('nominations.bracket.openTv')}
              </a>
            </div>

            {notifyEmail.trim() && (
              <p className="text-[10px] text-text-muted">
                {t('nominations.bracket.wizard.standaloneEmailNote', { email: notifyEmail.trim() })}
              </p>
            )}
            {Object.values(teamEmails).some(e => e.trim()) && (
              <p className="text-[10px] text-text-muted">
                {t('nominations.bracket.wizard.standaloneTeamEmailsNote', {
                  count: Object.values(teamEmails).filter(e => e.trim()).length,
                })}
              </p>
            )}

            <button
              onClick={downloadQr}
              className="w-full px-4 py-2.5 bg-gradient-primary rounded-xl text-sm font-semibold text-white shadow-button hover:shadow-button-hover transition-all"
            >
              {t('nominations.bracket.wizard.downloadQr')}
            </button>

            <button
              onClick={() => navigate(`/tournaments/${createdId}`)}
              className="w-full px-4 py-2.5 text-xs font-semibold text-app-cyan hover:text-app-cyan/80 transition-colors"
            >
              {t('nominations.bracket.wizard.manageTournament')} →
            </button>
          </div>
        </div>
      </Container>
    );
  }

  // ── Wizard steps ────────────────────────────────────────────────────────

  return (
    <Container>
      <div className="py-6 max-w-md mx-auto space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-text-primary">{t('nominations.bracket.wizard.standaloneTitle')}</h1>
          <Link to="/tools/tournaments" className="text-xs text-app-cyan hover:text-app-cyan/80">← {t('tools.title')}</Link>
        </div>

        {/* Step pills — jump back to any step already reached */}
        <div className="flex items-center gap-1.5">
          {Array.from({ length: totalSteps }, (_, i) => i + 1).map(s => (
            <button
              key={s}
              onClick={() => goTo(s)}
              disabled={s > maxStepReached}
              className={`flex-1 h-1.5 rounded-full transition-colors ${
                s === step ? 'bg-app-cyan' : s <= maxStepReached ? 'bg-app-cyan/40' : 'bg-white/10'
              }`}
            />
          ))}
        </div>

        <div className="bg-app-card rounded-2xl shadow-card border border-white/10 p-4 sm:p-5 space-y-3">
          {step === 1 && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.standaloneStep1Title')}</h2>
              <div>
                <label className="text-[10px] text-text-muted">{t('nominations.title')}</label>
                <input
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  className="w-full mt-0.5 px-2.5 py-2 text-sm bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                />
              </div>
              <div>
                <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneDate')}</label>
                <input
                  type="date"
                  value={tournamentDate}
                  onChange={e => setTournamentDate(e.target.value)}
                  className="w-full mt-0.5 px-2.5 py-2 text-sm bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                />
              </div>
              <div>
                <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneLocation')}</label>
                <input
                  value={location}
                  onChange={e => setLocation(e.target.value)}
                  className="w-full mt-0.5 px-2.5 py-2 text-sm bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                />
              </div>
              {myClubs.length > 0 && (
                <div>
                  <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneClubLink')}</label>
                  <p className="text-[10px] text-text-muted mb-1">{t('nominations.bracket.wizard.standaloneClubLinkHint')}</p>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={selectedClubId}
                      onChange={e => { setSelectedClubId(e.target.value); setSelectedTeamId(''); }}
                      className="w-full px-2.5 py-2 text-sm bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                    >
                      <option value="">{t('nominations.bracket.wizard.standaloneNoClub')}</option>
                      {myClubs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <select
                      value={selectedTeamId}
                      onChange={e => setSelectedTeamId(e.target.value)}
                      disabled={!selectedClub}
                      className="w-full px-2.5 py-2 text-sm bg-app-secondary border border-white/10 rounded-lg text-text-primary disabled:opacity-50"
                    >
                      <option value="">—</option>
                      {(selectedClub?.teams || []).map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.standaloneSportTitle')}</h2>
              <p className="text-xs text-text-secondary">{t('nominations.bracket.wizard.standaloneSportDescription')}</p>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {SPORTS.map(s => (
                  <button
                    key={s.id}
                    onClick={() => setSport(s.id)}
                    className={`flex flex-col items-center gap-1 p-3 rounded-xl border text-center transition-colors ${
                      sport === s.id
                        ? 'bg-app-cyan/10 border-app-cyan text-app-cyan'
                        : 'bg-app-secondary border-white/10 text-text-secondary hover:border-white/30 hover:text-text-primary'
                    }`}
                  >
                    <span className="text-2xl">{s.icon}</span>
                    <span className="text-[10px] font-semibold">{t(`sports.${s.id}`)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {isCombatFormat && step === divisionsStep && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.combatDivisionsTitle')}</h2>
              <p className="text-xs text-text-secondary">{t('nominations.bracket.wizard.combatDivisionsDescription')}</p>

              <div className="space-y-3">
                {divisions.map(d => (
                  <div key={d.id} className="p-3 bg-app-secondary rounded-xl border border-white/10 space-y-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        value={d.name}
                        onChange={e => setDivisions(prev => prev.map(x => x.id === d.id ? { ...x, name: e.target.value } : x))}
                        placeholder={t('nominations.bracket.wizard.combatDivisionNamePlaceholder')}
                        className="flex-1 min-w-0 px-2.5 py-2 text-sm bg-app-card border border-white/10 rounded-lg text-text-primary"
                      />
                      {divisions.length > 1 && (
                        <button
                          onClick={() => setDivisions(prev => prev.filter(x => x.id !== d.id))}
                          className="flex-shrink-0 text-[10px] text-chart-pink hover:text-chart-pink/80"
                        >
                          {t('common.remove')}
                        </button>
                      )}
                    </div>
                    <textarea
                      value={d.participantsText}
                      onChange={e => setDivisions(prev => prev.map(x => x.id === d.id ? { ...x, participantsText: e.target.value } : x))}
                      rows={3}
                      placeholder={t('nominations.bracket.wizard.combatParticipantsPlaceholder')}
                      className="w-full px-2.5 py-2 text-xs bg-app-card border border-white/10 rounded-lg text-text-primary"
                    />
                    <div>
                      <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.combatTatamiLabel')}</label>
                      <input
                        value={d.tatami}
                        onChange={e => setDivisions(prev => prev.map(x => x.id === d.id ? { ...x, tatami: e.target.value } : x))}
                        placeholder={t('nominations.bracket.wizard.combatTatamiPlaceholder')}
                        className="w-full mt-0.5 px-2.5 py-2 text-xs bg-app-card border border-white/10 rounded-lg text-text-primary"
                      />
                    </div>
                    {(() => {
                      const count = parsePastedTeamNames(d.participantsText).length;
                      return (
                        <p className={`text-[10px] ${count >= 2 || count === 0 ? 'text-text-muted' : 'text-chart-pink'}`}>
                          {t('nominations.bracket.wizard.combatParticipantsCount', { count })}
                        </p>
                      );
                    })()}
                  </div>
                ))}
              </div>

              <button
                onClick={() => setDivisions(prev => [...prev, { id: crypto.randomUUID(), name: '', participantsText: '', tatami: '' }])}
                className="px-2.5 py-1.5 text-[10px] font-semibold bg-app-secondary border border-white/10 text-app-cyan rounded-lg hover:border-app-cyan transition-colors"
              >
                + {t('nominations.bracket.wizard.combatAddDivision')}
              </button>
            </div>
          )}

          {isCombatFormat && step === combatScheduleStep && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.standaloneStep6Title')}</h2>
              <p className="text-xs text-text-secondary">{t('nominations.bracket.wizard.combatScheduleDescription')}</p>

              <label className="flex items-center gap-2 px-3 py-2 bg-app-secondary rounded-xl border border-white/10 cursor-pointer">
                <input type="checkbox" checked={combatScheduleEnabled} onChange={e => setCombatScheduleEnabled(e.target.checked)} />
                <span className="text-xs text-text-primary">{t('nominations.bracket.wizard.enableSchedule')}</span>
              </label>

              {combatScheduleEnabled && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.firstStartTimeLabel')}</label>
                      <input
                        type="time"
                        value={combatFirstStartTime}
                        onChange={e => setCombatFirstStartTime(e.target.value)}
                        className="w-full mt-0.5 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.combatFightMinutesLabel')}</label>
                      <input
                        type="number"
                        min={1}
                        value={combatFightMinutes}
                        onChange={e => setCombatFightMinutes(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full mt-0.5 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneBreakMinutesLabel')}</label>
                      <input
                        type="number"
                        min={0}
                        value={combatBreakMinutes}
                        onChange={e => setCombatBreakMinutes(Math.max(0, Number(e.target.value) || 0))}
                        className="w-full mt-0.5 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.combatScheduleNote')}</p>
                </>
              )}
              <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneScheduleEditLaterNote')}</p>
            </div>
          )}

          {!isCombatFormat && step === 3 && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.standaloneStep2Title')}</h2>
              <p className="text-xs text-text-secondary">{t('nominations.bracket.wizard.standaloneStep2Description')}</p>

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={handleDownloadTemplate}
                  className="px-2.5 py-1.5 text-[10px] font-semibold bg-app-secondary border border-white/10 text-text-secondary rounded-lg hover:border-app-cyan hover:text-app-cyan transition-colors"
                >
                  {t('nominations.bracket.excel.downloadTemplate')}
                </button>
                <button
                  onClick={() => excelFileInputRef.current?.click()}
                  disabled={importing}
                  className="px-2.5 py-1.5 text-[10px] font-semibold bg-app-secondary border border-white/10 text-app-cyan rounded-lg hover:border-app-cyan transition-colors disabled:opacity-50"
                >
                  {importing ? t('common.loading') : t('nominations.bracket.excel.importButton')}
                </button>
                <input ref={excelFileInputRef} type="file" accept=".xlsx,.xls" onChange={handleExcelFile} className="hidden" />
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standalonePasteLabel')}</label>
                <textarea
                  value={pasteText}
                  onChange={e => setPasteText(e.target.value)}
                  rows={3}
                  placeholder={t('nominations.bracket.wizard.standalonePastePlaceholder')}
                  className="w-full px-2.5 py-2 text-sm bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                />
                <button
                  onClick={handlePasteConfirm}
                  disabled={!pasteText.trim()}
                  className="px-2.5 py-1.5 text-[10px] font-semibold bg-app-secondary border border-white/10 text-app-cyan rounded-lg disabled:opacity-30"
                >
                  {t('nominations.bracket.wizard.standaloneUseThisList')}
                </button>
              </div>

              {myRegistrations.length > 0 && (
                <div className="space-y-1.5">
                  <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneRegistrationImportLabel')}</label>
                  <select
                    value={selectedRegistrationId}
                    onChange={e => setSelectedRegistrationId(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                  >
                    <option value="">{t('nominations.bracket.wizard.standaloneRegistrationImportPlaceholder')}</option>
                    {myRegistrations.map(r => (
                      <option key={r.id} value={r.id}>
                        {r.title} — {t(`tournamentRegistration.registrationStatus.${r.status}`)}
                      </option>
                    ))}
                  </select>
                  {selectedRegistrationId && (
                    loadingRegistrationEntries ? (
                      <p className="text-[10px] text-text-muted">{t('common.loading')}</p>
                    ) : registrationEntries.length === 0 ? (
                      <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneRegistrationImportNoAccepted')}</p>
                    ) : (
                      <>
                        <div className="flex flex-wrap gap-1">
                          {registrationEntries.map(entry => (
                            <span key={entry.id} className="px-2 py-0.5 text-[10px] bg-app-secondary border border-white/10 rounded text-text-primary">
                              {entry.squadName || entry.clubName}
                            </span>
                          ))}
                        </div>
                        <button
                          onClick={handleImportFromRegistration}
                          className="px-2.5 py-1.5 text-[10px] font-semibold bg-app-secondary border border-white/10 text-app-cyan rounded-lg hover:border-app-cyan transition-colors"
                        >
                          {t('nominations.bracket.wizard.standaloneRegistrationImportButton', { count: registrationEntries.length })}
                        </button>
                      </>
                    )
                  )}
                </div>
              )}

              {(importedTeams.length > 0 || importedGroups) && (
                <div className="pt-2 border-t border-white/5 space-y-1.5">
                  <p className="text-[10px] font-semibold text-text-secondary uppercase">
                    {importedGroups
                      ? t('nominations.bracket.wizard.standaloneGroupsDetected', { count: importedGroups.length })
                      : t('nominations.bracket.wizard.standaloneTeamsImported', { count: importedTeams.length })}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {importedTeams.map((name, i) => (
                      <span key={i} className="px-2 py-0.5 text-[10px] bg-app-secondary border border-white/10 rounded text-text-primary">{name}</span>
                    ))}
                  </div>
                  {importedDuplicates.length > 0 && (
                    <p className="text-[9px] text-chart-pink">
                      {t('nominations.bracket.wizard.standaloneDuplicatesWarning', { names: importedDuplicates.join(', ') })}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {!isCombatFormat && step === 4 && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.standaloneStep3Title')}</h2>

              {groupDuplicates.length > 0 && (
                <p className="text-[9px] text-chart-pink">
                  {t('nominations.bracket.wizard.standaloneDuplicatesWarning', { names: groupDuplicates.join(', ') })}
                </p>
              )}

              <div className="flex items-center justify-between gap-2">
                <label className="text-[10px] text-text-secondary">{t('nominations.bracket.wizard.groupsTitle')}</label>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setGroupCountClamped(groupCount - 1)}
                    disabled={groupCount <= 1}
                    className="w-7 h-7 rounded-lg bg-app-secondary border border-white/10 text-text-primary font-bold disabled:opacity-30"
                  >
                    −
                  </button>
                  <span className="text-sm font-bold text-text-primary w-5 text-center">{groupCount}</span>
                  <button
                    onClick={() => setGroupCountClamped(groupCount + 1)}
                    disabled={groupCount >= 8}
                    className="w-7 h-7 rounded-lg bg-app-secondary border border-white/10 text-text-primary font-bold disabled:opacity-30"
                  >
                    +
                  </button>
                </div>
              </div>
              {groupCount > 1 && (
                <button
                  onClick={randomSplit}
                  className="w-full px-2.5 py-1.5 text-[10px] font-semibold bg-app-secondary border border-white/10 text-app-cyan rounded-lg hover:border-app-cyan transition-colors"
                >
                  🎲 {t('nominations.bracket.wizard.standaloneRandomSplit')}
                </button>
              )}

              {groups.map((teams, gi) => (
                <div key={gi} className="bg-app-secondary rounded-xl border border-white/10 p-3 space-y-2">
                  <h4 className="text-xs font-semibold text-app-cyan">{t('nominations.group')} {groupNames[gi]}</h4>
                  <div className="space-y-1">
                    {teams.map(team => (
                      <div key={team} className="flex items-center gap-1.5">
                        <span className="flex-1 min-w-0 truncate text-xs text-text-primary px-2 py-1 bg-app-card rounded border border-white/10">{team}</span>
                        {groupCount > 1 && (
                          <select
                            value={gi}
                            onChange={e => reassignTeam(gi, team, Number(e.target.value))}
                            className="px-1.5 py-1 text-[10px] bg-app-card border border-white/10 rounded text-text-primary flex-shrink-0"
                          >
                            {groupNames.map((name, i) => <option key={i} value={i}>{name}</option>)}
                          </select>
                        )}
                        <button onClick={() => removeTeamFromGroup(gi, team)} className="text-text-muted hover:text-chart-pink flex-shrink-0 px-1">×</button>
                      </div>
                    ))}
                  </div>
                  {(groupCount > 1 || teams.length === 0) && (
                    <div className="flex items-center gap-1.5">
                      <input
                        value={groupTeamInputs[gi] || ''}
                        onChange={e => setGroupTeamInputs(prev => prev.map((v, i) => (i === gi ? e.target.value : v)))}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTeamToGroup(gi); } }}
                        placeholder={t('nominations.bracket.wizard.teamNamePlaceholder')}
                        className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-card border border-white/10 rounded-lg text-text-primary"
                      />
                      <button
                        onClick={() => addTeamToGroup(gi)}
                        disabled={!groupTeamInputs[gi]?.trim()}
                        className="px-2.5 py-1.5 text-[10px] font-semibold bg-app-card border border-white/10 text-app-cyan rounded-lg disabled:opacity-30 flex-shrink-0"
                      >
                        + {t('common.add')}
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {groupCount === 1 && groups[0]?.length > 0 && (
                <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneSingleGroupNote')}</p>
              )}
            </div>
          )}

          {!isCombatFormat && step === 5 && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.standaloneStep4Title')}</h2>

              {loadingFormats ? (
                <div className="flex justify-center py-6">
                  <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-app-cyan" />
                </div>
              ) : (
                <div className="space-y-1.5">
                  {formats.map(f => (
                    <label key={f.id} className="flex items-start gap-2 px-3 py-2 bg-app-secondary rounded-xl border border-white/10 cursor-pointer">
                      <input type="radio" name="format" checked={selectedFormatId === f.id} onChange={() => setSelectedFormatId(f.id)} className="mt-0.5" />
                      <span>
                        <span className="block text-xs font-semibold text-text-primary">{formatLabel(f)}</span>
                        <span className="block text-[10px] text-text-muted">{formatDescription(f)}</span>
                      </span>
                    </label>
                  ))}
                </div>
              )}

              {isSetBasedFormat && (
                <div className="pt-2 border-t border-white/5 space-y-1.5">
                  <label className="text-[10px] text-text-secondary">{t('nominations.bracket.wizard.bestOfLabel')}</label>
                  <div className="flex gap-1.5">
                    {([3, 5] as const).map(n => (
                      <button
                        key={n}
                        onClick={() => setBestOf(n)}
                        className={`flex-1 px-3 py-2 text-xs font-semibold rounded-xl border transition-colors ${
                          bestOf === n
                            ? 'bg-app-cyan/10 border-app-cyan text-app-cyan'
                            : 'bg-app-secondary border-white/10 text-text-secondary hover:border-white/30'
                        }`}
                      >
                        {t('nominations.bracket.wizard.bestOfOption', { n })}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selectedFormat?.key === 'groupsPlayoffs' && groups.length === 2 && (
                <div className="pt-2 border-t border-white/5 space-y-1.5">
                  <label className="flex items-center gap-2 px-3 py-2 bg-app-secondary rounded-xl border border-white/10 cursor-pointer">
                    <input type="checkbox" checked={playoffEnabled} onChange={e => setPlayoffEnabled(e.target.checked)} />
                    <span className="text-xs text-text-primary">{t('nominations.bracket.wizard.enablePlayoffs')}</span>
                  </label>
                  {playoffEnabled && (() => {
                    const maxPlaces = groups.length === 2 ? Math.min(groups[0].length, groups[1].length) * 2 : 99;
                    const totalPlaces = playoffPlacesForAdvanceCount(advanceCount);
                    return (
                      <div className="space-y-1">
                        <label className="text-[10px] text-text-secondary">{t('nominations.bracket.wizard.totalPlacesLabel')}</label>
                        <input
                          type="number"
                          min={2}
                          max={maxPlaces}
                          step={2}
                          value={totalPlaces}
                          onChange={e => {
                            const raw = Math.max(2, Math.min(maxPlaces, Number(e.target.value) || 2));
                            setAdvanceCount(Math.max(1, Math.round(raw / 2)));
                          }}
                          className="w-full px-2.5 py-2 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                        />
                        <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.totalPlacesHint', { max: maxPlaces })}</p>
                      </div>
                    );
                  })()}
                </div>
              )}
              {selectedFormat?.key === 'groupsPlayoffs' && groups.length !== 2 && (
                <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.playoffsUnavailableNote')}</p>
              )}
              {selectedFormat?.key === 'roundRobinPlacements' && (() => {
                const equalGroups = groups.length >= 1 && groups.every(g => g.length === groups[0].length) && groups[0].length > 0;
                const singleGroupEven = groups.length === 1 && allTeamsFlat.length % 2 === 0;
                const multiGroupEqual = groups.length >= 2 && equalGroups;
                if (singleGroupEven || multiGroupEqual) {
                  return (
                    <div className="pt-2 border-t border-white/5">
                      <label className="flex items-center gap-2 px-3 py-2 bg-app-secondary rounded-xl border border-white/10 cursor-pointer">
                        <input type="checkbox" checked={playoffEnabled} onChange={e => setPlayoffEnabled(e.target.checked)} />
                        <span className="text-xs text-text-primary">{t('nominations.bracket.wizard.enablePlacementGames')}</span>
                      </label>
                      {playoffEnabled && (
                        <p className="text-[10px] text-text-muted mt-1.5">
                          {singleGroupEven
                            ? t('nominations.bracket.wizard.placementGamesHint', { count: allTeamsFlat.length })
                            : t('nominations.bracket.wizard.placementGamesCrossGroupHint', { groupCount: groups.length, perGroup: groups[0].length })}
                        </p>
                      )}
                    </div>
                  );
                }
                if (groups.length === 1) {
                  return <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.placementGamesNeedsEvenTeams')}</p>;
                }
                return <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.placementGamesNeedsEqualGroups')}</p>;
              })()}
              {(selectedFormat?.key === 'singleElimination' || selectedFormat?.key === 'doubleElimination') && groups.length > 1 && (
                <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneEliminationIgnoresGroups')}</p>
              )}
              {selectedFormat?.key === 'custom' && (
                <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneCustomNote')}</p>
              )}

              <div className="pt-2 border-t border-white/5">
                {showAddFormat ? (
                  <div className="space-y-1.5">
                    <input
                      value={customFormatName}
                      onChange={e => setCustomFormatName(e.target.value)}
                      placeholder={t('nominations.bracket.wizard.customFormatNamePlaceholder')}
                      className="w-full px-2.5 py-2 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                    />
                    <input
                      value={customFormatDesc}
                      onChange={e => setCustomFormatDesc(e.target.value)}
                      placeholder={t('nominations.bracket.wizard.customFormatDescPlaceholder')}
                      className="w-full px-2.5 py-2 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                    />
                    <button
                      onClick={handleAddCustomFormat}
                      disabled={savingFormat || !customFormatName.trim()}
                      className="w-full px-2.5 py-1.5 text-[10px] font-semibold bg-gradient-primary text-white rounded-lg disabled:opacity-50"
                    >
                      {savingFormat ? t('common.saving') : t('common.save')}
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => setShowAddFormat(true)}
                    className="text-[10px] font-semibold text-app-cyan hover:text-app-cyan/80"
                  >
                    + {t('nominations.bracket.wizard.addCustomFormat')}
                  </button>
                )}
              </div>
            </div>
          )}

          {!isCombatFormat && step === matsStep && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.standaloneStep5Title')}</h2>
              <p className="text-xs text-text-secondary">{venue.rinksDescription}</p>

              <div className="flex items-center justify-between gap-2">
                <label className="text-[10px] text-text-secondary">{venue.plural}</label>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setRinkCountClamped(rinkCount - 1)}
                    disabled={rinkCount <= 1}
                    className="w-7 h-7 rounded-lg bg-app-secondary border border-white/10 text-text-primary font-bold disabled:opacity-30"
                  >
                    −
                  </button>
                  <span className="text-sm font-bold text-text-primary w-5 text-center">{rinkCount}</span>
                  <button
                    onClick={() => setRinkCountClamped(rinkCount + 1)}
                    disabled={rinkCount >= 4}
                    className="w-7 h-7 rounded-lg bg-app-secondary border border-white/10 text-text-primary font-bold disabled:opacity-30"
                  >
                    +
                  </button>
                </div>
              </div>

              {Array.from({ length: rinkCount }, (_, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <input
                    value={rinkNames[i] || ''}
                    onChange={e => setRinkNames(prev => prev.map((v, idx) => (idx === i ? e.target.value : v)))}
                    placeholder={defaultRinkName(i)}
                    className="flex-1 min-w-0 px-2.5 py-2 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                  />
                  <select
                    value={rinkLayouts[i] || 'full'}
                    onChange={e => setRinkLayouts(prev => prev.map((v, idx) => (idx === i ? e.target.value as RinkLayout : v)))}
                    className="px-2 py-2 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary flex-shrink-0"
                  >
                    {RINK_LAYOUTS.map(layout => (
                      <option key={layout} value={layout}>
                        {layout === 'full' ? venue.fullLabel : t(`nominations.bracket.layouts.${layout}`)}
                      </option>
                    ))}
                  </select>
                </div>
              ))}

              <p className="text-[10px] text-text-muted">
                {t('nominations.bracket.wizard.standaloneSurfacesSummary', { count: surfaceCount })}
              </p>
            </div>
          )}

          {!isCombatFormat && step === 7 && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.standaloneStep6Title')}</h2>
              <p className="text-xs text-text-secondary">{t('nominations.bracket.wizard.standaloneScheduleDescription')}</p>

              {selectedFormat?.key === 'custom' && (
                <div className="p-3 bg-app-secondary rounded-xl border border-white/10 space-y-2">
                  <label className="text-[10px] text-text-secondary">{t('nominations.bracket.wizard.standaloneCustomMatchesLabel')}</label>
                  <div className="flex items-center gap-2">
                    <select
                      value={customMatchHome}
                      onChange={e => setCustomMatchHome(e.target.value)}
                      className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-primary border border-white/10 rounded-lg text-text-primary"
                    >
                      <option value="">{t('nominations.bracket.wizard.scheduleModeChooseTeam')}</option>
                      {allTeamsFlat.map(name => <option key={name} value={name}>{name}</option>)}
                    </select>
                    <span className="text-[10px] text-text-muted flex-shrink-0">{t('nominations.bracket.wizard.scheduleModeVs')}</span>
                    <select
                      value={customMatchAway}
                      onChange={e => setCustomMatchAway(e.target.value)}
                      className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-primary border border-white/10 rounded-lg text-text-primary"
                    >
                      <option value="">{t('nominations.bracket.wizard.scheduleModeChooseTeam')}</option>
                      {allTeamsFlat.filter(name => name !== customMatchHome).map(name => <option key={name} value={name}>{name}</option>)}
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      value={customMatchTime}
                      onChange={e => setCustomMatchTime(e.target.value)}
                      className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-primary border border-white/10 rounded-lg text-text-primary"
                    />
                    <button
                      type="button"
                      onClick={addCustomMatch}
                      disabled={!customMatchHome || !customMatchAway}
                      className="flex-shrink-0 px-2.5 py-1.5 text-xs font-semibold bg-app-cyan/20 border border-app-cyan text-app-cyan rounded-lg disabled:opacity-30"
                    >
                      + {t('nominations.bracket.addMatch')}
                    </button>
                  </div>

                  {customMatches.length === 0 ? (
                    <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneCustomMatchesEmpty')}</p>
                  ) : (
                    <div className="space-y-1">
                      {customMatches.map(m => (
                        <div key={m.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-app-primary rounded-lg border border-white/10">
                          <span className="text-xs text-text-primary truncate">
                            {m.startTime && <span className="text-text-muted font-mono">{m.startTime} · </span>}
                            {m.home} – {m.away}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeCustomMatch(m.id)}
                            className="flex-shrink-0 p-1 text-text-muted hover:text-chart-pink transition-colors"
                            title={t('common.remove')}
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneCustomMatchesNote')}</p>
                </div>
              )}

              {selectedFormat?.key !== 'custom' && (
              <>
              <label className="flex items-center gap-2 px-3 py-2 bg-app-secondary rounded-xl border border-white/10 cursor-pointer">
                <input type="checkbox" checked={scheduleEnabled} onChange={e => setScheduleEnabled(e.target.checked)} />
                <span className="text-xs text-text-primary">{t('nominations.bracket.wizard.enableSchedule')}</span>
              </label>

              {scheduleEnabled && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.firstStartTimeLabel')}</label>
                      <input
                        type="time"
                        value={firstStartTime}
                        onChange={e => setFirstStartTime(e.target.value)}
                        className="w-full mt-0.5 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneGameMinutesLabel')}</label>
                      <input
                        type="number"
                        min={1}
                        value={gameMinutes}
                        onChange={e => setGameMinutes(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full mt-0.5 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneBreakMinutesLabel')}</label>
                      <input
                        type="number"
                        min={0}
                        value={breakMinutes}
                        onChange={e => setBreakMinutes(Math.max(0, Number(e.target.value) || 0))}
                        className="w-full mt-0.5 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-text-muted">
                    {t('nominations.bracket.wizard.standaloneScheduleSurfaceNote', { count: surfaceCount })}
                  </p>

                  <div className="pt-2 border-t border-white/5 space-y-1.5">
                    <label className="text-[10px] text-text-secondary">{t('nominations.bracket.wizard.maintenanceWindowsLabel')}</label>
                    <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.maintenanceWindowsHint')}</p>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setMaintenanceMode('fixed')}
                        className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors ${
                          maintenanceMode === 'fixed' ? 'bg-app-cyan/20 border-app-cyan text-app-cyan' : 'bg-app-secondary border-white/10 text-text-secondary'
                        }`}
                      >
                        {t('nominations.bracket.wizard.maintenanceModeFixed')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setMaintenanceMode('everyGames')}
                        className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors ${
                          maintenanceMode === 'everyGames' ? 'bg-app-cyan/20 border-app-cyan text-app-cyan' : 'bg-app-secondary border-white/10 text-text-secondary'
                        }`}
                      >
                        {t('nominations.bracket.wizard.maintenanceModeEveryGames')}
                      </button>
                    </div>

                    {maintenanceMode === 'everyGames' ? (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.maintenanceEveryGamesLabel')}</label>
                          <input
                            type="number"
                            min={1}
                            value={maintenanceEveryGames}
                            onChange={e => setMaintenanceEveryGames(Math.max(1, Number(e.target.value) || 1))}
                            className="w-full mt-0.5 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.maintenanceEveryMinutesLabel')}</label>
                          <input
                            type="number"
                            min={1}
                            value={maintenanceEveryMinutes}
                            onChange={e => setMaintenanceEveryMinutes(Math.max(1, Number(e.target.value) || 1))}
                            className="w-full mt-0.5 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                          />
                        </div>
                      </div>
                    ) : null}
                    {maintenanceMode === 'everyGames' && surfaceCount > 1 && (
                      <p className="text-[10px] text-text-muted">
                        {t('nominations.bracket.wizard.maintenanceEveryGamesMultiSurfaceNote', { count: surfaceCount })}
                      </p>
                    )}
                    {maintenanceMode !== 'everyGames' && (
                      <>
                    {maintenanceWindows.map((w, i) => (
                      <div key={i} className="flex items-center gap-1.5">
                        <input
                          type="time"
                          value={w.start}
                          onChange={e => setMaintenanceWindows(prev => prev.map((p, idx) => idx === i ? { ...p, start: e.target.value } : p))}
                          className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                        />
                        <span className="text-text-muted text-xs">–</span>
                        <input
                          type="time"
                          value={w.end}
                          onChange={e => setMaintenanceWindows(prev => prev.map((p, idx) => idx === i ? { ...p, end: e.target.value } : p))}
                          className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                        />
                        <button
                          onClick={() => setMaintenanceWindows(prev => prev.filter((_, idx) => idx !== i))}
                          className="flex-shrink-0 p-1.5 text-text-muted hover:text-chart-pink transition-colors"
                          title={t('common.remove')}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                    <button
                      onClick={() => setMaintenanceWindows(prev => [...prev, { start: '10:30', end: '10:45' }])}
                      className="text-[10px] font-semibold text-app-cyan hover:text-app-cyan/80"
                    >
                      + {t('nominations.bracket.wizard.addMaintenanceWindow')}
                    </button>
                      </>
                    )}
                  </div>

                  {/* Who plays whom in each scheduled slot — auto round-robin
                      order, or picked by hand per slot. Only meaningful for a
                      group stage (round robin / groups+playoffs); single/double
                      elimination seeds the bracket directly from the team list,
                      and custom formats have no auto-generated matches at all. */}
                  {(selectedFormat?.key === 'roundRobin' || selectedFormat?.key === 'groupsPlayoffs') && (
                    <div className="pt-2 border-t border-white/5 space-y-2">
                      <label className="text-[10px] text-text-secondary">{t('nominations.bracket.wizard.scheduleModeLabel')}</label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setScheduleMode('random')}
                          className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors ${
                            scheduleMode === 'random' ? 'bg-app-cyan/20 border-app-cyan text-app-cyan' : 'bg-app-secondary border-white/10 text-text-secondary'
                          }`}
                        >
                          {t('nominations.bracket.wizard.scheduleModeRandom')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setScheduleMode('manual')}
                          className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors ${
                            scheduleMode === 'manual' ? 'bg-app-cyan/20 border-app-cyan text-app-cyan' : 'bg-app-secondary border-white/10 text-text-secondary'
                          }`}
                        >
                          {t('nominations.bracket.wizard.scheduleModeManual')}
                        </button>
                      </div>

                      {scheduleMode === 'manual' && (() => {
                        // Group-stage matches only, in finalBracket's own order — the
                        // same order manualPairings is keyed by (see finalBracket memo).
                        let idx = -1;
                        const rows = finalBracket.matches
                          .map((m) => (m.groupId ? { match: m, index: ++idx } : null))
                          .filter((r): r is { match: typeof finalBracket.matches[number]; index: number } => r !== null)
                          .sort((a, b) => (a.match.startTime || '').localeCompare(b.match.startTime || '') || (a.match.surface || '').localeCompare(b.match.surface || ''));

                        if (rows.length === 0) {
                          return <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.scheduleModeNoSlots')}</p>;
                        }

                        return (
                          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                            {rows.map(({ match, index }) => {
                              const groupIndex = finalBracket.groups.findIndex(g => g.id === match.groupId);
                              const teamOptions = groups[groupIndex] || [];
                              const homeName = match.home.name || '';
                              const awayName = match.away.name || '';
                              return (
                                <div key={match.id} className="p-2.5 bg-app-secondary rounded-lg border border-white/10 space-y-1.5">
                                  <p className="text-[10px] text-text-muted">
                                    {match.surface || venue.singular}
                                    {match.startTime ? ` · ${match.startTime}` : ''}
                                  </p>
                                  <div className="flex items-center gap-2">
                                    <select
                                      value={homeName}
                                      onChange={e => setManualPairings(prev => ({ ...prev, [index]: { ...prev[index], home: e.target.value } }))}
                                      className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-primary border border-white/10 rounded-lg text-text-primary"
                                    >
                                      <option value="">{t('nominations.bracket.wizard.scheduleModeChooseTeam')}</option>
                                      {teamOptions.map(name => (
                                        <option key={name} value={name}>{name}</option>
                                      ))}
                                    </select>
                                    <span className="text-[10px] text-text-muted flex-shrink-0">{t('nominations.bracket.wizard.scheduleModeVs')}</span>
                                    <select
                                      value={awayName}
                                      onChange={e => setManualPairings(prev => ({ ...prev, [index]: { ...prev[index], away: e.target.value } }))}
                                      className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-primary border border-white/10 rounded-lg text-text-primary"
                                    >
                                      <option value="">{t('nominations.bracket.wizard.scheduleModeChooseTeam')}</option>
                                      {teamOptions.filter(name => name !== homeName).map(name => (
                                        <option key={name} value={name}>{name}</option>
                                      ))}
                                    </select>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </>
              )}
              </>
              )}
              <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneScheduleEditLaterNote')}</p>
            </div>
          )}

          {step === totalSteps - 1 && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.standaloneBackgroundTitle')}</h2>
              <p className="text-xs text-text-secondary">{t('nominations.bracket.wizard.standaloneBackgroundDescription')}</p>

              {backgroundImageUrl && (
                <img
                  src={backgroundImageUrl}
                  alt=""
                  className="w-full h-32 object-cover rounded-xl border border-white/10"
                />
              )}

              <input
                id="tournament-background-image"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleBackgroundImageFile}
                className="hidden"
              />
              <div className="flex gap-2">
                <label
                  htmlFor="tournament-background-image"
                  className="flex-1 text-center px-4 py-2.5 bg-app-secondary border border-white/10 rounded-xl text-sm font-semibold text-text-secondary hover:text-text-primary hover:border-white/30 transition-colors cursor-pointer"
                >
                  {uploadingBackground
                    ? t('common.uploading')
                    : backgroundImageUrl
                    ? t('nominations.bracket.wizard.standaloneBackgroundReplace')
                    : t('nominations.bracket.wizard.standaloneBackgroundUpload')}
                </label>
                {backgroundImageUrl && !uploadingBackground && (
                  <button
                    onClick={() => setBackgroundImageUrl('')}
                    className="px-4 py-2.5 bg-app-secondary border border-white/10 rounded-xl text-sm font-semibold text-chart-pink hover:border-chart-pink/40 transition-colors"
                  >
                    {t('common.remove')}
                  </button>
                )}
              </div>
              {backgroundUploadError && (
                <p className="text-[10px] text-chart-pink">{backgroundUploadError}</p>
              )}
            </div>
          )}

          {!isCombatFormat && step === totalSteps && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.reviewTitle')}</h2>
              <div className="space-y-1 text-xs text-text-secondary">
                <p><span className="text-text-muted">{t('nominations.title')}:</span> {title || '—'}</p>
                {location.trim() && <p><span className="text-text-muted">{t('nominations.bracket.wizard.standaloneLocation')}:</span> {location}</p>}
                <p><span className="text-text-muted">{t('nominations.bracket.wizard.groupsTitle')}:</span> {groups.length} ({allTeamsFlat.length} {t('nominations.team')})</p>
                <p><span className="text-text-muted">{t('nominations.bracket.wizard.standaloneStep4Title')}:</span> {selectedFormat ? formatLabel(selectedFormat) : '—'}</p>
                {isSetBasedFormat && (
                  <p><span className="text-text-muted">{t('nominations.bracket.wizard.bestOfLabel')}:</span> {t('nominations.bracket.wizard.bestOfOption', { n: bestOf })}</p>
                )}
                <p><span className="text-text-muted">{venue.plural}:</span> {rinkCount} ({surfaceCount} {t('nominations.bracket.wizard.standaloneSurfacesLabel')})</p>
                <p><span className="text-text-muted">{t('nominations.bracket.wizard.standaloneStep6Title')}:</span> {scheduleEnabled ? `${firstStartTime}, ${gameMinutes}+${breakMinutes} min` : t('nominations.bracket.wizard.standaloneScheduleOff')}</p>
                <p><span className="text-text-muted">{t('nominations.schedule')}:</span> {groupStageMatchCount} + {playoffMatchCount} = {finalBracket.matches.length}</p>
              </div>

              <div className="pt-2 border-t border-white/5">
                <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneNotifyEmailLabel')}</label>
                <input
                  type="email"
                  value={notifyEmail}
                  onChange={e => setNotifyEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full mt-0.5 px-2.5 py-2 text-sm bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                />
                <p className="text-[9px] text-text-muted mt-1">{t('nominations.bracket.wizard.standaloneNotifyEmailHint')}</p>
              </div>

              <div className="pt-2 border-t border-white/5">
                <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneEmailTagLabel')}</label>
                <input
                  type="text"
                  value={emailTag}
                  onChange={e => setEmailTag(e.target.value)}
                  placeholder={t('nominations.bracket.wizard.standaloneEmailTagPlaceholder')}
                  className="w-full mt-0.5 px-2.5 py-2 text-sm bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                />
                <p className="text-[9px] text-text-muted mt-1">{t('nominations.bracket.wizard.standaloneEmailTagHint')}</p>
              </div>

              <div className="pt-2 border-t border-white/5">
                <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneTeamEmailsLabel')}</label>
                <p className="text-[9px] text-text-muted mt-0.5 mb-1.5">{t('nominations.bracket.wizard.standaloneTeamEmailsHint')}</p>
                <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                  {allTeamsFlat.map(name => {
                    const matched = clubDirectory.find(
                      c => c.name.trim().toLowerCase() === name.trim().toLowerCase() && c.email === (teamEmails[name] || '')
                    );
                    return (
                      <div key={name} className="flex items-center gap-2">
                        <span className="w-1/3 text-xs text-text-secondary truncate" title={name}>{name}</span>
                        <div className="flex-1 min-w-0">
                          <input
                            type="email"
                            value={teamEmails[name] || ''}
                            onChange={e => setTeamEmails(prev => ({ ...prev, [name]: e.target.value }))}
                            placeholder={t('nominations.bracket.wizard.standaloneTeamEmailPlaceholder')}
                            className="w-full px-2.5 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                          />
                          {matched && (
                            <p className="text-[9px] text-app-cyan mt-0.5">{t('nominations.bracket.wizard.standaloneTeamEmailMatched')}</p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {isCombatFormat && step === reviewStep && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.reviewTitle')}</h2>
              <div className="space-y-1 text-xs text-text-secondary">
                <p><span className="text-text-muted">{t('nominations.title')}:</span> {title || '—'}</p>
                {location.trim() && <p><span className="text-text-muted">{t('nominations.bracket.wizard.standaloneLocation')}:</span> {location}</p>}
                <p><span className="text-text-muted">{t('nominations.sport')}:</span> {sport ? t(`sports.${sport}`) : '—'}</p>
                <p><span className="text-text-muted">{venue.plural}:</span> {combatRinks.length}</p>
                <p><span className="text-text-muted">{t('nominations.bracket.wizard.standaloneStep6Title')}:</span> {combatScheduleEnabled ? `${combatFirstStartTime}, ${combatFightMinutes}+${combatBreakMinutes} min` : t('nominations.bracket.wizard.standaloneScheduleOff')}</p>
              </div>

              <div className="space-y-1.5">
                {finalCombatDivisions.map(d => {
                  const tatami = divisions.find(x => x.id === d.id)?.tatami.trim();
                  return (
                    <div key={d.id} className="flex items-center justify-between px-2.5 py-1.5 bg-app-secondary border border-white/10 rounded-lg">
                      <span className="text-xs text-text-primary truncate">{d.name}{tatami ? ` — ${tatami}` : ''}</span>
                      <span className="text-[10px] text-text-muted flex-shrink-0">
                        {t('nominations.bracket.wizard.combatParticipantsCount', { count: d.participants.length })}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-white/5">
                <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneNotifyEmailLabel')}</label>
                <input
                  type="email"
                  value={notifyEmail}
                  onChange={e => setNotifyEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full mt-0.5 px-2.5 py-2 text-sm bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                />
                <p className="text-[9px] text-text-muted mt-1">{t('nominations.bracket.wizard.standaloneNotifyEmailHint')}</p>
              </div>

              <div className="pt-2 border-t border-white/5">
                <label className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneEmailTagLabel')}</label>
                <input
                  type="text"
                  value={emailTag}
                  onChange={e => setEmailTag(e.target.value)}
                  placeholder={t('nominations.bracket.wizard.standaloneEmailTagPlaceholder')}
                  className="w-full mt-0.5 px-2.5 py-2 text-sm bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                />
                <p className="text-[9px] text-text-muted mt-1">{t('nominations.bracket.wizard.standaloneEmailTagHint')}</p>
              </div>
            </div>
          )}
        </div>

        <div className="flex gap-2">
          {step > 1 && (
            <button
              onClick={() => goTo(step - 1)}
              className="flex-1 px-4 py-2.5 bg-app-secondary border border-white/10 rounded-xl text-sm font-semibold text-text-secondary hover:text-text-primary transition-colors"
            >
              {t('common.back')}
            </button>
          )}
          {step < totalSteps ? (
            <button
              onClick={() => {
                if (!isCombatFormat && step === 3) proceedToGroups();
                else advanceTo(step + 1);
              }}
              disabled={
                (step === 1 && !title.trim()) ||
                (step === 2 && !sport) ||
                (isCombatFormat && step === divisionsStep && finalCombatDivisions.length === 0) ||
                (!isCombatFormat && step === 4 && !canProceedFromGroups) ||
                (!isCombatFormat && step === 5 && !selectedFormat)
              }
              className="flex-1 px-4 py-2.5 bg-gradient-primary rounded-xl text-sm font-semibold text-white shadow-button hover:shadow-button-hover transition-all disabled:opacity-50"
            >
              {t('common.next')}
            </button>
          ) : (
            <button
              onClick={handleCreate}
              disabled={creating}
              className="flex-1 px-4 py-2.5 bg-gradient-primary rounded-xl text-sm font-semibold text-white shadow-button hover:shadow-button-hover transition-all disabled:opacity-50"
            >
              {creating ? t('common.saving') : t('nominations.bracket.wizard.createButton')}
            </button>
          )}
        </div>
      </div>
    </Container>
  );
}
