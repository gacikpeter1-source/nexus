/**
 * Tournament bracket section: group standings + full match schedule
 * (group stage + playoffs), rendered on TournamentDetail.tsx.
 * Every team slot is editable free text for staff; auto-resolved
 * slots (group standing / match winner / match loser) can be
 * pinned to a fixed name and reset back to auto at any time.
 */

import { useState, useEffect, useRef } from 'react';
import { useLanguage } from '../../contexts/LanguageContext';
import { computeGroupStandings, resolveTeamRef, isOverridden, allTeams, renameTeamInBracket, roundRobinPairs, allSurfaces, setsNeededToWin, scoreFromSets, applyRinkAwareSchedule } from '../../utils/tournamentBracket';
import { downloadTeamsTemplate, parseTeamsWorkbook } from '../../utils/tournamentExcel';
import RinkManager from './RinkManager';
import { SPORTS } from '../../constants/sports';
import type { TournamentBracket, BracketMatch, BracketGroup, BracketSet, BracketTeamRef, BracketTeamRefType, TournamentRink, MaintenanceWindow } from '../../types';

interface Props {
  id: string; // nominationId or standalone tournamentId — used only as a localStorage key
  bracket: TournamentBracket;
  isStaff: boolean;
  sport?: string; // drives venue terminology (Rink/Pitch/Court/...) — defaults to hockey wording when absent
  favoriteTeamName?: string; // persisted canonical pick (shared with every viewer + feeds Stats)
  onUpdateBracket: (bracket: TournamentBracket) => Promise<void>;
  onUpdateFavoriteTeam?: (team: string | null) => Promise<void>; // omit to skip persisting the favorite team pick (e.g. no shared-viewer concept)
}

const favoriteTeamKey = (id: string) => `nexus_favorite_team_${id}`;

export default function TournamentBracketSection({ id, bracket, isStaff, sport, favoriteTeamName, onUpdateBracket, onUpdateFavoriteTeam }: Props) {
  const { t } = useLanguage();

  const isSetBased = SPORTS.find(s => s.id === sport)?.format === 'setBased';
  const setsToWin = setsNeededToWin(bracket.bestOf);

  const [editingMatchId, setEditingMatchId] = useState<string | null>(null);
  const [homeInput, setHomeInput] = useState('');
  const [awayInput, setAwayInput] = useState('');
  const [homeScoreInput, setHomeScoreInput] = useState('');
  const [awayScoreInput, setAwayScoreInput] = useState('');
  const [setsInput, setSetsInput] = useState<{ home: string; away: string }[]>([]);
  const [liveInput, setLiveInput] = useState(false);
  const [startTimeInput, setStartTimeInput] = useState('');
  const [groupIdInput, setGroupIdInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [favoriteTeam, setFavoriteTeam] = useState('');

  // Bracket structure builder (staff only) — add/remove groups and matches
  const [showAddGroup, setShowAddGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [showAddMatch, setShowAddMatch] = useState(false);
  const [matchGroupId, setMatchGroupId] = useState('');
  const [homeRef, setHomeRef] = useState<BracketTeamRef>({ type: 'manual', name: '' });
  const [awayRef, setAwayRef] = useState<BracketTeamRef>({ type: 'manual', name: '' });
  const [matchTime, setMatchTime] = useState('');
  const [matchLabelInput, setMatchLabelInput] = useState('');
  const [matchSurface, setMatchSurface] = useState('');
  const [savingStructure, setSavingStructure] = useState(false);

  // Rename a team everywhere it appears — group stage + playoffs — since a
  // team is just a name string repeated across matches, not a separate
  // entity. Lets staff fix a typo'd/wrong name at any point, bracket
  // already started or not.
  const [showRenameTeam, setShowRenameTeam] = useState(false);
  const [renameOldName, setRenameOldName] = useState('');
  const [renameNewName, setRenameNewName] = useState('');
  const [savingRename, setSavingRename] = useState(false);

  // Recalculate every match's start time from a first-game time + game
  // length + cleaning/break gap — same math the creation wizard uses
  // (applyRinkAwareSchedule), exposed here too so staff can redo it after
  // the tournament already exists (a later start-time change, a longer
  // break needed, etc.) rather than only once at creation.
  const [showRecalcSchedule, setShowRecalcSchedule] = useState(false);
  const [recalcFirstStartTime, setRecalcFirstStartTime] = useState('09:00');
  const [recalcGameMinutes, setRecalcGameMinutes] = useState(45);
  const [recalcBreakMinutes, setRecalcBreakMinutes] = useState(10);
  const [recalcMaintenanceWindows, setRecalcMaintenanceWindows] = useState<{ start: string; end: string }[]>([]);
  const [savingRecalc, setSavingRecalc] = useState(false);

  // Excel import — download a fill-in template, upload it back, preview before saving
  const [importing, setImporting] = useState(false);
  const [importPreview, setImportPreview] = useState<{ newGroups: BracketGroup[]; newMatches: BracketMatch[] } | null>(null);
  const excelFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // The persisted, shared pick (set by staff) wins — falls back to this
    // viewer's own local pick when nobody has set one yet.
    if (favoriteTeamName) {
      setFavoriteTeam(favoriteTeamName);
      return;
    }
    try {
      setFavoriteTeam(localStorage.getItem(favoriteTeamKey(id)) || '');
    } catch {
      // localStorage unavailable — filter just won't persist across visits
    }
  }, [id, favoriteTeamName]);

  const handleFavoriteChange = (team: string) => {
    setFavoriteTeam(team);
    try {
      if (team) localStorage.setItem(favoriteTeamKey(id), team);
      else localStorage.removeItem(favoriteTeamKey(id));
    } catch {
      // localStorage unavailable — selection still works for this page view
    }
    // Staff picks are persisted so every viewer sees the same highlight and so
    // this tournament's games can be pulled into the team's Stats dashboards.
    if (isStaff) {
      onUpdateFavoriteTeam?.(team || null)?.catch(err =>
        console.error('TournamentBracketSection: failed to save favorite team', err)
      );
    }
  };

  const teams = allTeams(bracket);

  const groupName = (groupId?: string) => bracket.groups.find(g => g.id === groupId)?.name || '';

  const startEdit = (m: BracketMatch) => {
    setEditingMatchId(m.id);
    setHomeInput(resolveTeamRef(m.home, bracket));
    setAwayInput(resolveTeamRef(m.away, bracket));
    setHomeScoreInput(m.homeScore !== undefined ? String(m.homeScore) : '');
    setAwayScoreInput(m.awayScore !== undefined ? String(m.awayScore) : '');
    setSetsInput(m.sets ? m.sets.map(s => ({ home: String(s.home), away: String(s.away) })) : [{ home: '', away: '' }]);
    setLiveInput(!!m.live);
    setStartTimeInput(m.startTime || '');
    setGroupIdInput(m.groupId || '');
  };

  const updateSetRow = (i: number, side: 'home' | 'away', value: string) => {
    setSetsInput(prev => prev.map((s, idx) => (idx === i ? { ...s, [side]: value } : s)));
  };
  const addSetRow = () => setSetsInput(prev => [...prev, { home: '', away: '' }]);
  const removeSetRow = (i: number) => setSetsInput(prev => prev.filter((_, idx) => idx !== i));

  const saveMatch = async (matchId: string) => {
    const match = bracket.matches.find(m => m.id === matchId);
    if (!match) return;

    setSaving(true);
    try {
      const newHomeName = homeInput.trim();
      const newAwayName = awayInput.trim();

      const validSets: BracketSet[] = setsInput
        .filter(s => s.home.trim() !== '' && s.away.trim() !== '')
        .map(s => ({ home: Number(s.home), away: Number(s.away) }))
        .filter(s => !Number.isNaN(s.home) && !Number.isNaN(s.away));
      const setsScore = isSetBased && validSets.length > 0 ? scoreFromSets(validSets) : null;

      const homeScore = isSetBased ? setsScore?.homeScore : (homeScoreInput === '' ? undefined : Number(homeScoreInput));
      const awayScore = isSetBased ? setsScore?.awayScore : (awayScoreInput === '' ? undefined : Number(awayScoreInput));

      const updatedMatches = bracket.matches.map(m => {
        if (m.id !== matchId) return m;
        let home = m.home;
        let away = m.away;
        if (newHomeName && newHomeName !== resolveTeamRef(m.home, bracket)) {
          home = m.home.type === 'manual' ? { ...m.home, name: newHomeName } : { ...m.home, override: newHomeName };
        }
        if (newAwayName && newAwayName !== resolveTeamRef(m.away, bracket)) {
          away = m.away.type === 'manual' ? { ...m.away, name: newAwayName } : { ...m.away, override: newAwayName };
        }
        const updated: BracketMatch = { ...m, home, away };
        // Clearing the score input (homeScore/awayScore both end up
        // undefined here) must actually remove the field, not just skip
        // overwriting it — `...m` above already carries whatever score was
        // there before, so leaving it out of this object wouldn't drop it;
        // same drop-the-key-entirely reasoning as live/startTime/sets below.
        if (homeScore !== undefined && !Number.isNaN(homeScore)) updated.homeScore = homeScore;
        else delete updated.homeScore;
        if (awayScore !== undefined && !Number.isNaN(awayScore)) updated.awayScore = awayScore;
        else delete updated.awayScore;
        // Never write `live`/`startTime`/`sets` as `undefined` — Firestore
        // rejects that — so drop the key entirely rather than setting it empty.
        if (liveInput) updated.live = true;
        else delete updated.live;
        if (startTimeInput) updated.startTime = startTimeInput;
        else delete updated.startTime;
        if (groupIdInput) updated.groupId = groupIdInput;
        else delete updated.groupId;
        if (isSetBased && validSets.length > 0) updated.sets = validSets;
        else if (isSetBased) delete updated.sets;
        return updated;
      });

      await onUpdateBracket({ ...bracket, matches: updatedMatches });
      setEditingMatchId(null);
    } catch (err) {
      console.error('TournamentBracketSection: save failed', err);
      alert(t('nominations.errors.scoreSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const toggleLive = async (matchId: string, live: boolean) => {
    if (live) {
      const match = bracket.matches.find(m => m.id === matchId);
      if (match?.surface) {
        const conflicting = bracket.matches.find(
          m => m.id !== matchId && m.live && m.surface === match.surface
        );
        if (conflicting) {
          const now = new Date();
          const nowHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
          const startingEarly = match.startTime ? nowHHMM < match.startTime : false;
          if (startingEarly && !confirm(t('nominations.bracket.confirmEarlyStart', { surface: match.surface }))) {
            return;
          }
        }
      }
    }
    const updatedMatches = bracket.matches.map(m => {
      if (m.id !== matchId) return m;
      const updated: BracketMatch = { ...m };
      if (live) updated.live = true;
      else delete updated.live;
      return updated;
    });
    try {
      await onUpdateBracket({ ...bracket, matches: updatedMatches });
    } catch (err) {
      console.error('TournamentBracketSection: toggle live failed', err);
      alert(t('nominations.errors.scoreSaveFailed'));
    }
  };

  const resetOverride = async (matchId: string, side: 'home' | 'away') => {
    const updatedMatches = bracket.matches.map(m => {
      if (m.id !== matchId) return m;
      const ref = { ...m[side] };
      delete ref.override;
      return { ...m, [side]: ref };
    });
    try {
      await onUpdateBracket({ ...bracket, matches: updatedMatches });
    } catch (err) {
      console.error('TournamentBracketSection: reset override failed', err);
    }
  };

  // Every manual team name used anywhere in the bracket — offered as autocomplete
  // suggestions so staff don't retype (and typo) the same opponent name twice.
  const knownTeamNames = Array.from(new Set(
    bracket.matches
      .flatMap(m => [m.home, m.away])
      .filter(ref => ref.type === 'manual' && ref.name)
      .map(ref => ref.name as string)
  ));

  const renameTeam = async () => {
    const oldName = renameOldName;
    const newName = renameNewName.trim();
    if (!oldName || !newName || oldName === newName) return;
    setSavingRename(true);
    try {
      await onUpdateBracket(renameTeamInBracket(bracket, oldName, newName));
      setRenameOldName('');
      setRenameNewName('');
      setShowRenameTeam(false);
    } catch (err) {
      console.error('TournamentBracketSection: rename team failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    } finally {
      setSavingRename(false);
    }
  };

  const recalcSchedule = async () => {
    setSavingRecalc(true);
    try {
      await onUpdateBracket(applyRinkAwareSchedule(bracket, {
        firstStartTime: recalcFirstStartTime,
        gameMinutes: Math.max(1, recalcGameMinutes),
        breakMinutes: Math.max(0, recalcBreakMinutes),
        maintenanceWindows: recalcMaintenanceWindows,
      }));
      setShowRecalcSchedule(false);
    } catch (err) {
      console.error('TournamentBracketSection: recalculate schedule failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    } finally {
      setSavingRecalc(false);
    }
  };

  const addGroup = async () => {
    const name = newGroupName.trim();
    if (!name) return;
    setSavingStructure(true);
    try {
      const newGroup: BracketGroup = { id: crypto.randomUUID(), name };
      await onUpdateBracket({ ...bracket, groups: [...bracket.groups, newGroup] });
      setNewGroupName('');
      setShowAddGroup(false);
    } catch (err) {
      console.error('TournamentBracketSection: add group failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    } finally {
      setSavingStructure(false);
    }
  };

  const removeGroup = async (groupId: string) => {
    if (bracket.matches.some(m => m.groupId === groupId)) {
      alert(t('nominations.errors.groupHasMatches'));
      return;
    }
    if (!confirm(t('nominations.bracket.confirmRemoveGroup'))) return;
    setSavingStructure(true);
    try {
      await onUpdateBracket({ ...bracket, groups: bracket.groups.filter(g => g.id !== groupId) });
    } catch (err) {
      console.error('TournamentBracketSection: remove group failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    } finally {
      setSavingStructure(false);
    }
  };

  const addRink = async (newRink: TournamentRink) => {
    try {
      await onUpdateBracket({ ...bracket, rinks: [...(bracket.rinks || []), newRink] });
    } catch (err) {
      console.error('TournamentBracketSection: add rink failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    }
  };

  const removeRink = async (rinkId: string) => {
    try {
      await onUpdateBracket({ ...bracket, rinks: (bracket.rinks || []).filter(r => r.id !== rinkId) });
    } catch (err) {
      console.error('TournamentBracketSection: remove rink failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    }
  };

  const isRefValid = (ref: BracketTeamRef): boolean => {
    if (ref.type === 'manual') return !!ref.name?.trim();
    if (ref.type === 'groupStanding') return !!ref.group && !!ref.position;
    return !!ref.matchId; // matchWinner / matchLoser
  };

  const addMatch = async () => {
    if (!isRefValid(homeRef) || !isRefValid(awayRef)) return;
    setSavingStructure(true);
    try {
      const nextNumber = bracket.matches.length > 0 ? Math.max(...bracket.matches.map(m => m.matchNumber)) + 1 : 1;
      const newMatch: BracketMatch = {
        id: crypto.randomUUID(),
        matchNumber: nextNumber,
        ...(matchGroupId ? { groupId: matchGroupId } : {}),
        ...(matchLabelInput.trim() ? { label: matchLabelInput.trim() } : {}),
        ...(matchTime ? { startTime: matchTime } : {}),
        ...(matchSurface ? { surface: matchSurface } : {}),
        home: homeRef.type === 'manual' ? { type: 'manual', name: homeRef.name!.trim() } : homeRef,
        away: awayRef.type === 'manual' ? { type: 'manual', name: awayRef.name!.trim() } : awayRef,
      };
      await onUpdateBracket({ ...bracket, matches: [...bracket.matches, newMatch] });
      setHomeRef({ type: 'manual', name: '' });
      setAwayRef({ type: 'manual', name: '' });
      setMatchTime('');
      setMatchLabelInput('');
      setMatchSurface('');
      setMatchGroupId('');
      setShowAddMatch(false);
    } catch (err) {
      console.error('TournamentBracketSection: add match failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    } finally {
      setSavingStructure(false);
    }
  };

  const removeMatch = async (matchId: string) => {
    if (!confirm(t('nominations.bracket.confirmRemoveMatch'))) return;
    try {
      await onUpdateBracket({ ...bracket, matches: bracket.matches.filter(m => m.id !== matchId) });
    } catch (err) {
      console.error('TournamentBracketSection: remove match failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    }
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
        t('nominations.bracket.excel.instr1'),
        t('nominations.bracket.excel.instr2'),
        t('nominations.bracket.excel.instr3'),
        t('nominations.bracket.excel.instr4'),
      ],
    }).catch(err => console.error('TournamentBracketSection: template download failed', err));
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImporting(true);
    try {
      const rows = await parseTeamsWorkbook(file, t('nominations.bracket.excel.sheetTeams'));
      if (rows.length === 0) {
        alert(t('nominations.bracket.excel.noRows'));
        return;
      }

      const teamsByGroupName = new Map<string, string[]>();
      for (const row of rows) {
        const list = teamsByGroupName.get(row.group) || [];
        if (!list.includes(row.teamName)) list.push(row.teamName);
        teamsByGroupName.set(row.group, list);
      }

      const groupsByName = new Map(bracket.groups.map(g => [g.name, g]));
      const newGroups: BracketGroup[] = [];
      const newMatches: BracketMatch[] = [];
      let nextNumber = bracket.matches.length > 0 ? Math.max(...bracket.matches.map(m => m.matchNumber)) + 1 : 1;

      for (const [groupName, teamNames] of teamsByGroupName) {
        let group = groupsByName.get(groupName);
        if (!group) {
          group = { id: crypto.randomUUID(), name: groupName };
          groupsByName.set(groupName, group);
          newGroups.push(group);
        }

        // Skip pairs that already exist as a match in this group (either order) —
        // protects against accidentally re-importing the same file twice.
        const existingPairs = new Set(
          bracket.matches
            .filter(m => m.groupId === group!.id && m.home.type === 'manual' && m.away.type === 'manual')
            .map(m => [m.home.name, m.away.name].sort().join('__'))
        );

        for (const [a, b] of roundRobinPairs(teamNames)) {
          const key = [a, b].sort().join('__');
          if (existingPairs.has(key)) continue;
          newMatches.push({
            id: crypto.randomUUID(),
            matchNumber: nextNumber++,
            groupId: group.id,
            home: { type: 'manual', name: a },
            away: { type: 'manual', name: b },
          });
        }
      }

      setImportPreview({ newGroups, newMatches });
    } catch (err) {
      console.error('TournamentBracketSection: import parse failed', err);
      alert(t('nominations.bracket.excel.parseFailed'));
    } finally {
      setImporting(false);
    }
  };

  const confirmImport = async () => {
    if (!importPreview) return;
    setSavingStructure(true);
    try {
      await onUpdateBracket({
        groups: [...bracket.groups, ...importPreview.newGroups],
        matches: [...bracket.matches, ...importPreview.newMatches],
      });
      setImportPreview(null);
    } catch (err) {
      console.error('TournamentBracketSection: import save failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    } finally {
      setSavingStructure(false);
    }
  };

  const sortedMatches = [...bracket.matches].sort((a, b) => a.matchNumber - b.matchNumber);

  // Interleaves maintenance breaks into the schedule list at their actual
  // clock time, alongside the matches — a match with no startTime yet
  // (scheduling off, or manually added) sorts after every timed entry,
  // in its original matchNumber order.
  type ScheduleItem = { kind: 'match'; match: BracketMatch } | { kind: 'maintenance'; window: MaintenanceWindow };
  const scheduleItems: ScheduleItem[] = [
    ...sortedMatches.map((match): ScheduleItem => ({ kind: 'match', match })),
    ...(bracket.maintenanceWindows || []).map((window): ScheduleItem => ({ kind: 'maintenance', window })),
  ].sort((a, b) => {
    const timeOf = (item: ScheduleItem) => item.kind === 'match' ? (item.match.startTime || '99:99') : item.window.start;
    return timeOf(a).localeCompare(timeOf(b));
  });

  return (
    <div className="space-y-4">
      {/* Favorite team filter — highlights matches (and standings row) for the selected team */}
      {teams.length > 0 && (
        <div className="bg-app-card rounded-2xl shadow-card border border-white/10 p-3 sm:p-4 flex items-center gap-2">
          <label className="text-xs font-semibold text-text-secondary whitespace-nowrap">{t('nominations.myTeam')}</label>
          <select
            value={favoriteTeam}
            onChange={e => handleFavoriteChange(e.target.value)}
            className="flex-1 px-2.5 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary focus:outline-none focus:ring-2 focus:ring-app-blue"
          >
            <option value="">{t('nominations.myTeamNone')}</option>
            {teams.map(team => <option key={team} value={team}>{team}</option>)}
          </select>
        </div>
      )}

      {/* Bracket builder (staff only) — add/remove groups and matches */}
      {isStaff && (
        <div className="bg-app-card rounded-2xl shadow-card border border-white/10 p-3 sm:p-4 space-y-2">
          <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.manage')}</h2>

          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setShowAddGroup(v => !v)}
              className="px-2.5 py-1.5 text-[10px] font-semibold bg-app-secondary border border-white/10 text-app-cyan rounded-lg hover:border-app-cyan transition-colors"
            >
              + {t('nominations.bracket.addGroup')}
            </button>
            <button
              onClick={() => setShowAddMatch(v => !v)}
              className="px-2.5 py-1.5 text-[10px] font-semibold bg-app-secondary border border-white/10 text-app-cyan rounded-lg hover:border-app-cyan transition-colors"
            >
              + {t('nominations.bracket.addMatch')}
            </button>
            <button
              onClick={handleDownloadTemplate}
              className="px-2.5 py-1.5 text-[10px] font-semibold bg-app-secondary border border-white/10 text-text-secondary rounded-lg hover:border-app-cyan hover:text-app-cyan transition-colors"
            >
              {t('nominations.bracket.excel.downloadTemplate')}
            </button>
            <button
              onClick={() => excelFileInputRef.current?.click()}
              disabled={importing}
              className="px-2.5 py-1.5 text-[10px] font-semibold bg-app-secondary border border-white/10 text-text-secondary rounded-lg hover:border-app-cyan hover:text-app-cyan transition-colors disabled:opacity-50"
            >
              {importing ? t('common.loading') : t('nominations.bracket.excel.importButton')}
            </button>
            <input
              ref={excelFileInputRef}
              type="file"
              accept=".xlsx,.xls"
              onChange={handleFileSelected}
              className="hidden"
            />
            {knownTeamNames.length > 0 && (
              <button
                onClick={() => setShowRenameTeam(v => !v)}
                className="px-2.5 py-1.5 text-[10px] font-semibold bg-app-secondary border border-white/10 text-app-cyan rounded-lg hover:border-app-cyan transition-colors"
              >
                {t('nominations.bracket.renameTeam')}
              </button>
            )}
            <button
              onClick={() => setShowRecalcSchedule(v => !v)}
              className="px-2.5 py-1.5 text-[10px] font-semibold bg-app-secondary border border-white/10 text-app-cyan rounded-lg hover:border-app-cyan transition-colors"
            >
              {t('nominations.bracket.recalcSchedule')}
            </button>
          </div>

          {showRenameTeam && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <select
                value={renameOldName}
                onChange={e => setRenameOldName(e.target.value)}
                className="flex-1 min-w-[120px] px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
              >
                <option value="">{t('nominations.bracket.renameTeamPick')}</option>
                {knownTeamNames.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
              <input
                value={renameNewName}
                onChange={e => setRenameNewName(e.target.value)}
                placeholder={t('nominations.bracket.renameTeamNewName')}
                className="flex-1 min-w-[120px] px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
              />
              <button
                onClick={renameTeam}
                disabled={savingRename || !renameOldName || !renameNewName.trim()}
                className="px-3 py-1.5 text-xs font-semibold bg-gradient-primary text-white rounded-lg disabled:opacity-50"
              >
                {savingRename ? t('common.saving') : t('common.save')}
              </button>
            </div>
          )}

          {showRecalcSchedule && (
            <div className="space-y-1.5 pt-1">
              <p className="text-[10px] text-text-muted">{t('nominations.bracket.recalcScheduleHint')}</p>
              <div className="flex flex-wrap items-center gap-1.5">
                <div>
                  <label className="text-[9px] text-text-muted block">{t('nominations.bracket.wizard.firstStartTimeLabel')}</label>
                  <input
                    type="time"
                    value={recalcFirstStartTime}
                    onChange={e => setRecalcFirstStartTime(e.target.value)}
                    className="w-24 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                  />
                </div>
                <div>
                  <label className="text-[9px] text-text-muted block">{t('nominations.bracket.wizard.standaloneGameMinutesLabel')}</label>
                  <input
                    type="number"
                    min={1}
                    value={recalcGameMinutes}
                    onChange={e => setRecalcGameMinutes(parseInt(e.target.value, 10) || 1)}
                    className="w-16 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                  />
                </div>
                <div>
                  <label className="text-[9px] text-text-muted block">{t('nominations.bracket.wizard.standaloneBreakMinutesLabel')}</label>
                  <input
                    type="number"
                    min={0}
                    value={recalcBreakMinutes}
                    onChange={e => setRecalcBreakMinutes(parseInt(e.target.value, 10) || 0)}
                    className="w-16 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                  />
                </div>
              </div>

              <div className="space-y-1.5 pt-1">
                <label className="text-[10px] text-text-secondary">{t('nominations.bracket.wizard.maintenanceWindowsLabel')}</label>
                {recalcMaintenanceWindows.map((w, i) => (
                  <div key={i} className="flex items-center gap-1.5">
                    <input
                      type="time"
                      value={w.start}
                      onChange={e => setRecalcMaintenanceWindows(prev => prev.map((p, idx) => idx === i ? { ...p, start: e.target.value } : p))}
                      className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                    />
                    <span className="text-text-muted text-xs">–</span>
                    <input
                      type="time"
                      value={w.end}
                      onChange={e => setRecalcMaintenanceWindows(prev => prev.map((p, idx) => idx === i ? { ...p, end: e.target.value } : p))}
                      className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                    />
                    <button
                      onClick={() => setRecalcMaintenanceWindows(prev => prev.filter((_, idx) => idx !== i))}
                      className="flex-shrink-0 p-1.5 text-text-muted hover:text-chart-pink transition-colors"
                      title={t('common.remove')}
                    >
                      ✕
                    </button>
                  </div>
                ))}
                <button
                  onClick={() => setRecalcMaintenanceWindows(prev => [...prev, { start: '10:30', end: '10:45' }])}
                  className="text-[10px] font-semibold text-app-cyan hover:text-app-cyan/80"
                >
                  + {t('nominations.bracket.wizard.addMaintenanceWindow')}
                </button>
              </div>

              <button
                onClick={recalcSchedule}
                disabled={savingRecalc}
                className="px-3 py-1.5 text-xs font-semibold bg-gradient-primary text-white rounded-lg disabled:opacity-50"
              >
                {savingRecalc ? t('common.saving') : t('common.save')}
              </button>
            </div>
          )}

          {showAddGroup && (
            <div className="flex items-center gap-1.5 pt-1">
              <input
                value={newGroupName}
                onChange={e => setNewGroupName(e.target.value)}
                placeholder={t('nominations.bracket.groupNamePlaceholder')}
                className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
              />
              <button
                onClick={addGroup}
                disabled={savingStructure || !newGroupName.trim()}
                className="px-2.5 py-1.5 text-[10px] font-semibold bg-gradient-primary text-white rounded-lg disabled:opacity-50 flex-shrink-0"
              >
                {t('common.save')}
              </button>
            </div>
          )}

          {bracket.groups.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {bracket.groups.map(g => (
                <span key={g.id} className="flex items-center gap-1 px-2 py-1 text-[10px] bg-app-secondary border border-white/10 rounded-lg text-text-primary">
                  {t('nominations.group')} {g.name}
                  <button onClick={() => removeGroup(g.id)} className="text-text-muted hover:text-chart-pink">×</button>
                </span>
              ))}
            </div>
          )}

          {/* Match format — set-based sports only (volleyball/tennis/table tennis) */}
          {isSetBased && (
            <div className="pt-1 border-t border-white/5 space-y-1.5">
              <h3 className="text-[10px] font-semibold text-text-secondary uppercase pt-1.5">{t('nominations.bracket.wizard.bestOfLabel')}</h3>
              <div className="flex gap-1.5">
                {([3, 5] as const).map(n => (
                  <button
                    key={n}
                    onClick={() => onUpdateBracket({ ...bracket, bestOf: n }).catch(err => console.error('TournamentBracketSection: set bestOf failed', err))}
                    className={`flex-1 px-2.5 py-1.5 text-[10px] font-semibold rounded-lg border transition-colors ${
                      (bracket.bestOf || 3) === n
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

          {/* Rinks — physical surfaces this tournament plays on */}
          <RinkManager rinks={bracket.rinks || []} sport={sport} onAdd={addRink} onRemove={removeRink} />

          {showAddMatch && (
            <div className="space-y-1.5 pt-1">
              <select
                value={matchGroupId}
                onChange={e => setMatchGroupId(e.target.value)}
                className="w-full px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
              >
                <option value="">{t('nominations.bracket.noGroupPlayoff')}</option>
                {bracket.groups.map(g => <option key={g.id} value={g.id}>{t('nominations.group')} {g.name}</option>)}
              </select>
              <TeamRefPicker label={t('nominations.bracket.homeTeam')} value={homeRef} onChange={setHomeRef} bracket={bracket} />
              <TeamRefPicker label={t('nominations.bracket.awayTeam')} value={awayRef} onChange={setAwayRef} bracket={bracket} />
              <datalist id="bracket-team-names">
                {knownTeamNames.map(name => <option key={name} value={name} />)}
              </datalist>
              <div className="flex items-center gap-1.5">
                <input
                  type="time"
                  value={matchTime}
                  onChange={e => setMatchTime(e.target.value)}
                  className="px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary flex-shrink-0"
                />
                <input
                  value={matchLabelInput}
                  onChange={e => setMatchLabelInput(e.target.value)}
                  placeholder={t('nominations.bracket.matchLabelPlaceholder')}
                  className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                />
              </div>
              {allSurfaces(bracket.rinks || []).length > 0 && (
                <select
                  value={matchSurface}
                  onChange={e => setMatchSurface(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                >
                  <option value="">{t('nominations.bracket.noSurface')}</option>
                  {allSurfaces(bracket.rinks || []).map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              )}
              <button
                onClick={addMatch}
                disabled={savingStructure || !isRefValid(homeRef) || !isRefValid(awayRef)}
                className="w-full px-2.5 py-1.5 text-[10px] font-semibold bg-gradient-primary text-white rounded-lg disabled:opacity-50"
              >
                {t('common.save')}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Standings */}
      {bracket.groups.length > 0 && (
        <div className="bg-app-card rounded-2xl shadow-card border border-white/10 p-4 sm:p-5 space-y-3">
          <h2 className="text-sm font-bold text-text-primary">{t('nominations.standings')}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {bracket.groups.map(group => {
              const standings = computeGroupStandings(bracket, group.id);
              return (
                <div key={group.id} className="overflow-x-auto">
                  <h3 className="text-xs font-semibold text-app-cyan mb-1.5">{t('nominations.group')} {group.name}</h3>
                  <table className="w-full text-[10px] sm:text-xs">
                    <thead>
                      <tr className="text-text-muted">
                        <th className="text-left font-medium pb-1">{t('nominations.team')}</th>
                        <th className="w-6 pb-1">P</th>
                        <th className="w-6 pb-1">V</th>
                        <th className="w-6 pb-1">R</th>
                        <th className="w-6 pb-1">P</th>
                        <th className="w-8 pb-1">+/-</th>
                        <th className="w-6 pb-1">B</th>
                      </tr>
                    </thead>
                    <tbody>
                      {standings.map((row, i) => (
                        <tr
                          key={row.team}
                          className={
                            row.team === favoriteTeam
                              ? 'text-app-cyan font-bold bg-app-cyan/10'
                              : i === 0 ? 'text-text-primary font-semibold' : 'text-text-secondary'
                          }
                        >
                          <td className="truncate max-w-[100px]">{row.team}</td>
                          <td className="text-center">{row.played}</td>
                          <td className="text-center">{row.won}</td>
                          <td className="text-center">{row.drawn}</td>
                          <td className="text-center">{row.lost}</td>
                          <td className="text-center">{row.goalDiff > 0 ? `+${row.goalDiff}` : row.goalDiff}</td>
                          <td className="text-center font-bold">{row.points}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Schedule */}
      <div className="bg-app-card rounded-2xl shadow-card border border-white/10 p-4 sm:p-5 space-y-2">
        <h2 className="text-sm font-bold text-text-primary">{t('nominations.schedule')}</h2>
        <div className="space-y-1.5">
          {scheduleItems.map(item => {
            if (item.kind === 'maintenance') {
              return (
                <div
                  key={`maint-${item.window.start}-${item.window.end}`}
                  className="p-2 rounded-lg border border-dashed border-chart-yellow/40 bg-chart-yellow/10 flex items-center gap-1.5"
                >
                  <span className="text-xs">🧹</span>
                  <span className="text-[9px] font-mono text-chart-yellow">{item.window.start}–{item.window.end}</span>
                  <span className="text-[10px] font-semibold text-chart-yellow">{item.window.label || t('nominations.bracket.maintenanceLabel')}</span>
                </div>
              );
            }
            const m = item.match;
            const home = resolveTeamRef(m.home, bracket);
            const away = resolveTeamRef(m.away, bracket);
            const isEditing = editingMatchId === m.id;
            const isFavoriteMatch = !!favoriteTeam && (home === favoriteTeam || away === favoriteTeam);

            return (
              <div
                key={m.id}
                className={`p-2 rounded-lg border ${
                  isFavoriteMatch
                    ? 'bg-app-cyan/10 border-app-cyan/40'
                    : 'bg-app-secondary border-white/10'
                }`}
              >
                <div className="flex items-center gap-1.5 mb-1">
                  <span className="text-[9px] font-mono text-text-muted">#{m.matchNumber}</span>
                  {m.startTime && <span className="text-[9px] text-text-muted">{m.startTime}</span>}
                  {m.groupId && (
                    <span className="px-1 py-0.5 text-[8px] font-semibold rounded bg-chart-blue/20 text-chart-blue">
                      {groupName(m.groupId)}
                    </span>
                  )}
                  {m.label && (
                    <span className="px-1 py-0.5 text-[8px] font-semibold rounded bg-chart-purple/20 text-chart-purple">
                      {m.label}
                    </span>
                  )}
                  {m.surface && (
                    <span className="px-1 py-0.5 text-[8px] font-semibold rounded bg-chart-cyan/20 text-chart-cyan">
                      {m.surface}
                    </span>
                  )}
                  {m.live && (
                    <span className="px-1 py-0.5 text-[8px] font-semibold rounded bg-chart-pink/20 text-chart-pink animate-pulse">
                      {t('nominations.bracket.live')}
                    </span>
                  )}
                  {!m.live && m.homeScore !== undefined && m.awayScore !== undefined && (
                    <span className="px-1 py-0.5 text-[8px] font-semibold rounded bg-white/10 text-text-muted">
                      {t('nominations.bracket.ended')}
                    </span>
                  )}
                </div>

                {isEditing ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1 flex-wrap">
                      <input
                        type="time"
                        value={startTimeInput}
                        onChange={e => setStartTimeInput(e.target.value)}
                        className="px-1.5 py-1 text-xs bg-app-card border border-white/10 rounded text-text-primary flex-shrink-0"
                      />
                      {bracket.groups.length > 0 && (
                        <select
                          value={groupIdInput}
                          onChange={e => setGroupIdInput(e.target.value)}
                          className="px-1.5 py-1 text-xs bg-app-card border border-white/10 rounded text-text-primary flex-shrink-0"
                        >
                          <option value="">{t('nominations.bracket.noGroupPlayoff')}</option>
                          {bracket.groups.map(g => <option key={g.id} value={g.id}>{t('nominations.group')} {g.name}</option>)}
                        </select>
                      )}
                      <input
                        value={homeInput}
                        onChange={e => setHomeInput(e.target.value)}
                        className="flex-1 min-w-[80px] px-1.5 py-1 text-xs bg-app-card border border-white/10 rounded text-text-primary"
                      />
                      {!isSetBased && (
                        <>
                          <input
                            type="number"
                            value={homeScoreInput}
                            onChange={e => setHomeScoreInput(e.target.value)}
                            className="w-10 px-1 py-1 text-xs text-center bg-app-card border border-white/10 rounded text-text-primary"
                          />
                          <span className="text-text-muted text-xs">:</span>
                          <input
                            type="number"
                            value={awayScoreInput}
                            onChange={e => setAwayScoreInput(e.target.value)}
                            className="w-10 px-1 py-1 text-xs text-center bg-app-card border border-white/10 rounded text-text-primary"
                          />
                        </>
                      )}
                      <input
                        value={awayInput}
                        onChange={e => setAwayInput(e.target.value)}
                        className="flex-1 min-w-[80px] px-1.5 py-1 text-xs bg-app-card border border-white/10 rounded text-text-primary"
                      />
                    </div>

                    {isSetBased && (
                      <div className="space-y-1 pl-1">
                        <p className="text-[9px] text-text-muted">
                          {t('nominations.bracket.setsToWinHint', { count: setsToWin, bestOf: bracket.bestOf || 3 })}
                        </p>
                        {setsInput.map((s, i) => (
                          <div key={i} className="flex items-center gap-1.5">
                            <span className="text-[9px] text-text-muted w-3.5 flex-shrink-0">{i + 1}.</span>
                            <input
                              type="number"
                              value={s.home}
                              onChange={e => updateSetRow(i, 'home', e.target.value)}
                              className="w-10 px-1 py-1 text-xs text-center bg-app-card border border-white/10 rounded text-text-primary"
                            />
                            <span className="text-text-muted text-xs">:</span>
                            <input
                              type="number"
                              value={s.away}
                              onChange={e => updateSetRow(i, 'away', e.target.value)}
                              className="w-10 px-1 py-1 text-xs text-center bg-app-card border border-white/10 rounded text-text-primary"
                            />
                            {setsInput.length > 1 && (
                              <button onClick={() => removeSetRow(i)} className="text-text-muted hover:text-chart-pink px-1">×</button>
                            )}
                          </div>
                        ))}
                        <button
                          onClick={addSetRow}
                          className="px-2 py-1 text-[10px] font-semibold bg-app-card border border-white/10 text-app-cyan rounded hover:border-app-cyan transition-colors"
                        >
                          + {t('nominations.bracket.addSet')}
                        </button>
                      </div>
                    )}

                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => saveMatch(m.id)}
                        disabled={saving}
                        className="px-2 py-1 text-[10px] font-semibold bg-gradient-primary text-white rounded disabled:opacity-50"
                      >
                        {t('common.save')}
                      </button>
                      <button
                        onClick={() => setEditingMatchId(null)}
                        className="px-2 py-1 text-[10px] bg-app-card border border-white/10 text-text-muted rounded"
                      >
                        {t('common.cancel')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className={`flex-1 min-w-0 truncate ${home === favoriteTeam ? 'text-app-cyan font-bold' : 'text-text-primary'}`}>
                        {home}
                        {isStaff && isOverridden(m.home) && (
                          <button onClick={() => resetOverride(m.id, 'home')} title={t('nominations.resetAuto')} className="ml-1 text-[9px] text-text-muted hover:text-app-cyan">↺</button>
                        )}
                      </span>
                      <span className="font-bold text-text-primary flex-shrink-0">
                        {m.homeScore !== undefined && m.awayScore !== undefined ? `${m.homeScore} : ${m.awayScore}` : '–'}
                      </span>
                      <span className={`flex-1 min-w-0 truncate text-right ${away === favoriteTeam ? 'text-app-cyan font-bold' : 'text-text-primary'}`}>
                        {isStaff && isOverridden(m.away) && (
                          <button onClick={() => resetOverride(m.id, 'away')} title={t('nominations.resetAuto')} className="mr-1 text-[9px] text-text-muted hover:text-app-cyan">↺</button>
                        )}
                        {away}
                      </span>
                    </div>
                    {isSetBased && m.sets && m.sets.length > 0 && (
                      <p className="text-[9px] text-text-muted text-center mt-0.5 tabular-nums">
                        {m.sets.map(s => `${s.home}:${s.away}`).join(', ')}
                      </p>
                    )}
                    {isStaff && (
                      <div className="flex items-center flex-wrap gap-1.5 mt-1.5 pt-1.5 border-t border-white/5">
                        <button
                          onClick={() => toggleLive(m.id, true)}
                          disabled={!!m.live}
                          title={t('nominations.bracket.startedHint')}
                          className={`px-1.5 py-0.5 text-[9px] font-semibold rounded ${
                            m.live
                              ? 'bg-chart-pink/20 text-chart-pink cursor-default'
                              : 'bg-app-card border border-white/10 text-text-muted hover:text-chart-pink hover:border-chart-pink/40'
                          }`}
                        >
                          {t('nominations.bracket.started')}
                        </button>
                        <button
                          onClick={() => toggleLive(m.id, false)}
                          disabled={!m.live}
                          title={t('nominations.bracket.endedHint')}
                          className={`px-1.5 py-0.5 text-[9px] font-semibold rounded ${
                            !m.live
                              ? 'bg-white/10 text-text-secondary cursor-default'
                              : 'bg-app-card border border-white/10 text-text-muted hover:text-text-primary hover:border-app-cyan/40'
                          }`}
                        >
                          {t('nominations.bracket.ended')}
                        </button>
                        <button
                          onClick={() => startEdit(m)}
                          className="ml-auto text-[10px] font-semibold text-app-cyan hover:text-app-cyan/80"
                        >
                          {t('common.edit')}
                        </button>
                        <button
                          onClick={() => removeMatch(m.id)}
                          className="text-[10px] font-semibold text-text-muted hover:text-chart-pink"
                        >
                          {t('common.delete')}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Excel import preview — confirm before writing new groups/matches */}
      {importPreview && (
        <>
          <div className="fixed inset-0 bg-black/60 z-40 backdrop-blur-sm" onClick={() => setImportPreview(null)} />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="bg-app-card w-full max-w-sm rounded-2xl border border-white/10 shadow-2xl p-5 max-h-[80vh] overflow-y-auto">
              <h2 className="text-base font-bold text-text-primary mb-1">{t('nominations.bracket.excel.previewTitle')}</h2>
              <p className="text-xs text-text-secondary mb-3">
                {t('nominations.bracket.excel.previewSummary', {
                  groups: importPreview.newGroups.length,
                  matches: importPreview.newMatches.length,
                })}
              </p>
              <div className="space-y-1.5 mb-4">
                {importPreview.newMatches.map(m => (
                  <div key={m.id} className="text-xs text-text-primary bg-app-secondary rounded-lg px-2 py-1.5">
                    <span className="text-app-cyan font-semibold">
                      {[...bracket.groups, ...importPreview.newGroups].find(g => g.id === m.groupId)?.name}
                    </span>
                    {' · '}
                    {m.home.type === 'manual' ? m.home.name : ''} – {m.away.type === 'manual' ? m.away.name : ''}
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => setImportPreview(null)}
                  disabled={savingStructure}
                  className="flex-1 px-4 py-2.5 bg-app-secondary border border-white/10 rounded-xl text-sm font-semibold text-text-secondary hover:text-text-primary transition-colors disabled:opacity-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  onClick={confirmImport}
                  disabled={savingStructure}
                  className="flex-1 px-4 py-2.5 bg-gradient-primary rounded-xl text-sm font-semibold text-white shadow-button hover:shadow-button-hover transition-all disabled:opacity-50"
                >
                  {savingStructure ? t('common.saving') : t('nominations.bracket.excel.confirmImport')}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ── team-slot picker (used in the Add Match form) ───────────────────────────
// Lets staff choose what a match's home/away slot actually IS: a typed name,
// a group's Nth-place finisher, or the winner/loser of an earlier match —
// the latter two then resolve themselves automatically as results come in.
function TeamRefPicker({
  label, value, onChange, bracket,
}: {
  label: string;
  value: BracketTeamRef;
  onChange: (ref: BracketTeamRef) => void;
  bracket: TournamentBracket;
}) {
  const { t } = useLanguage();

  const changeType = (newType: BracketTeamRefType) => {
    if (newType === 'manual') onChange({ type: 'manual', name: '' });
    else if (newType === 'groupStanding') onChange({ type: 'groupStanding', group: bracket.groups[0]?.id, position: 1 });
    else onChange({ type: newType, matchId: bracket.matches[0]?.id });
  };

  return (
    <div className="flex items-center gap-1.5">
      <select
        value={value.type}
        onChange={e => changeType(e.target.value as BracketTeamRefType)}
        className="px-1.5 py-1.5 text-[10px] bg-app-secondary border border-white/10 rounded-lg text-text-primary flex-shrink-0"
      >
        <option value="manual">{t('nominations.bracket.slotManual')}</option>
        {bracket.groups.length > 0 && <option value="groupStanding">{t('nominations.bracket.slotGroupStanding')}</option>}
        {bracket.matches.length > 0 && <option value="matchWinner">{t('nominations.bracket.slotMatchWinner')}</option>}
        {bracket.matches.length > 0 && <option value="matchLoser">{t('nominations.bracket.slotMatchLoser')}</option>}
      </select>

      {value.type === 'manual' && (
        <input
          value={value.name || ''}
          onChange={e => onChange({ type: 'manual', name: e.target.value })}
          list="bracket-team-names"
          placeholder={label}
          className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
        />
      )}

      {value.type === 'groupStanding' && (
        <>
          <select
            value={value.group || ''}
            onChange={e => onChange({ ...value, group: e.target.value })}
            className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
          >
            {bracket.groups.map(g => <option key={g.id} value={g.id}>{t('nominations.group')} {g.name}</option>)}
          </select>
          <select
            value={value.position || 1}
            onChange={e => onChange({ ...value, position: Number(e.target.value) })}
            className="px-1.5 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary flex-shrink-0"
          >
            {[1, 2, 3, 4, 5, 6, 7, 8].map(p => <option key={p} value={p}>{p}.</option>)}
          </select>
        </>
      )}

      {(value.type === 'matchWinner' || value.type === 'matchLoser') && (
        <select
          value={value.matchId || ''}
          onChange={e => onChange({ ...value, matchId: e.target.value })}
          className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
        >
          {bracket.matches.map(m => (
            <option key={m.id} value={m.id}>
              #{m.matchNumber} {resolveTeamRef(m.home, bracket)} – {resolveTeamRef(m.away, bracket)}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
