/**
 * Management page for a standalone (plain, no club/team) tournament —
 * reuses TournamentBracketSection (the same groups/matches/standings UI as
 * the club-tournament results page) wired to the standaloneTournaments
 * service instead of nominations.ts. Only the creator (or an admin) can
 * reach this page — Firestore rules enforce the same restriction server-side.
 */

import { useState, useEffect, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import QRCode from 'qrcode';
import { db } from '../../config/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import Container from '../../components/layout/Container';
import {
  subscribeToStandaloneTournament,
  updateStandaloneTournamentBracket,
  updateStandaloneCombatBracket,
  updateStandaloneTournamentDetails,
  setTournamentTeamLink,
  deleteStandaloneTournament,
  ensureTvShortCode,
  finalizeStandaloneTournamentStats,
  addTournamentManager,
  removeTournamentManager,
  generateScoreAccessCode,
  revokeScoreAccessCode,
} from '../../services/firebase/standaloneTournaments';
import { getUserClubs } from '../../services/firebase/clubs';
import TournamentBracketSection from '../../components/team/TournamentBracketSection';
import CombatBracketSection from '../../components/team/CombatBracketSection';
import { getShareableOrigin } from '../../config/siteOrigin';
import { allTeams } from '../../utils/tournamentBracket';
import type { StandaloneTournament, Club } from '../../types';

export default function StandaloneTournamentDetail() {
  const { tournamentId } = useParams<{ tournamentId: string }>();
  const { user } = useAuth();
  const { t } = useLanguage();

  const [tournament, setTournament] = useState<StandaloneTournament | null>(null);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [copiedMobile, setCopiedMobile] = useState(false);
  const [copiedTv, setCopiedTv] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [finalizeResult, setFinalizeResult] = useState<number | null>(null);

  const [editingDetails, setEditingDetails] = useState(false);
  const [savingDetails, setSavingDetails] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editClubId, setEditClubId] = useState('');
  const [editTeamId, setEditTeamId] = useState('');
  const [myClubs, setMyClubs] = useState<Club[]>([]);

  // Per-bracket-team-name club picker — only tracks the IN-PROGRESS club
  // choice for a row while its team dropdown hasn't been picked yet (and
  // thus hasn't saved); the persisted link itself lives on
  // tournament.linkedTeams and is read from there once saved.
  const [teamLinkClubDraft, setTeamLinkClubDraft] = useState<Record<string, string>>({});
  const [savingTeamLink, setSavingTeamLink] = useState<string | null>(null);

  // Club/team this tournament is linked to (if any) grants that club's
  // staff the same full access as the creator — see
  // StandaloneTournament.clubId and isStandaloneTournamentStaff in
  // firestore.rules.
  const [isClubStaff, setIsClubStaff] = useState(false);

  // Co-managers (StandaloneTournament.managerIds) — added by email, get
  // the same full access as the creator. managerProfiles resolves each id
  // to a display email/name once, refreshed whenever the list changes.
  const [managerEmail, setManagerEmail] = useState('');
  const [addingManager, setAddingManager] = useState(false);
  const [addManagerError, setAddManagerError] = useState('');
  const [removingManagerId, setRemovingManagerId] = useState<string | null>(null);
  const [managerProfiles, setManagerProfiles] = useState<Record<string, { email?: string; name?: string }>>({});

  // No-account score-entry access code (StandaloneTournament.scoreAccessCode)
  // — generate/revoke only, creator/admin-only like managerIds above.
  const [generatingCode, setGeneratingCode] = useState(false);
  const [revokingCode, setRevokingCode] = useState(false);
  const [copiedScoreLink, setCopiedScoreLink] = useState(false);

  // QR code for the mobile share link — previously only ever shown once,
  // right after creation (see CreateStandaloneTournament.tsx), with no way
  // back to it afterward. Rendered here too so staff can download/print or
  // screen-share it again any time from the tournament's own page.
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!tournamentId) return;
    const unsub = subscribeToStandaloneTournament(tournamentId, t => {
      setTournament(t);
      setLoading(false);
    });
    return unsub;
  }, [tournamentId]);

  useEffect(() => {
    if (!user) return;
    getUserClubs(user.id).then(setMyClubs).catch(err => console.error('StandaloneTournamentDetail: load clubs failed', err));
  }, [user?.id]);

  useEffect(() => {
    if (!user || !tournament?.clubId) { setIsClubStaff(false); return; }
    const clubId = tournament.clubId;
    getDoc(doc(db, 'clubs', clubId))
      .then(snap => {
        if (!snap.exists()) { setIsClubStaff(false); return; }
        const club = snap.data();
        setIsClubStaff(
          club.ownerId === user.id ||
          (club.trainers || []).includes(user.id) ||
          (club.assistants || []).includes(user.id)
        );
      })
      .catch(err => { console.error('StandaloneTournamentDetail: club staff check failed', err); setIsClubStaff(false); });
  }, [user, tournament?.clubId]);

  useEffect(() => {
    const ids = tournament?.managerIds || [];
    if (ids.length === 0) return;
    Promise.all(ids.map(id => getDoc(doc(db, 'users', id)).then(snap => [id, snap.exists() ? snap.data() : null] as const)))
      .then(entries => {
        setManagerProfiles(prev => {
          const next = { ...prev };
          for (const [id, data] of entries) {
            if (data) next[id] = { email: data.email, name: data.displayName || data.name };
          }
          return next;
        });
      })
      .catch(err => console.error('StandaloneTournamentDetail: resolve managers failed', err));
  }, [tournament?.managerIds]);

  // Backfill a short TV code for tournaments created before it existed —
  // the subscription above picks up the write and re-renders once it lands.
  useEffect(() => {
    if (!tournamentId || !tournament || tournament.shortCode) return;
    const isCreatorOrAdmin = !!user && (tournament.creatorId === user.id || user.role === 'admin');
    if (!isCreatorOrAdmin) return;
    ensureTvShortCode(tournamentId).catch(err =>
      console.error('StandaloneTournamentDetail: short code backfill failed', err)
    );
  }, [tournamentId, tournament, user]);

  // The canvas only exists in the DOM once the main return below renders
  // (i.e. once `tournament` has loaded), so this has to depend on
  // `tournament` itself, not just `tournamentId`, to re-fire at that point.
  useEffect(() => {
    if (!tournamentId || !tournament || !canvasRef.current) return;
    const url = `${getShareableOrigin()}/tournament/${tournamentId}`;
    QRCode.toCanvas(canvasRef.current, url, {
      width: 220,
      margin: 2,
      color: { dark: '#FFFFFF', light: '#1A1F2E' },
    }).catch(err => console.error('StandaloneTournamentDetail: QR generation failed', err));
  }, [tournamentId, tournament]);

  if (loading) {
    return (
      <Container>
        <div className="flex justify-center py-16">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-app-cyan" />
        </div>
      </Container>
    );
  }

  if (!tournament) {
    return (
      <Container>
        <div className="py-16 text-center">
          <h1 className="text-lg font-bold text-text-primary mb-2">{t('nominations.notFound')}</h1>
          <Link to="/tools/tournaments" className="text-app-cyan hover:text-app-cyan/80">{t('tools.title')}</Link>
        </div>
      </Container>
    );
  }

  const isOwner = !!user && (tournament.creatorId === user.id || user.role === 'admin');
  const isManager = !!user && (tournament.managerIds || []).includes(user.id);
  const canManage = isOwner || isClubStaff || isManager;
  // Adding/removing co-managers is creator/admin-only (not a general
  // canManage power) — see StandaloneTournament.managerIds.
  const canManageManagers = isOwner;
  const selectedEditClub = myClubs.find(c => c.id === editClubId);
  const mobileUrl = `${getShareableOrigin()}/tournament/${tournamentId}`;
  const tvUrl = `${getShareableOrigin()}/tv/${tournamentId}`;
  const tvShortUrl = tournament.shortCode ? `${getShareableOrigin()}/t/${tournament.shortCode}` : '';
  const scoreUrl = `${getShareableOrigin()}/tournament/${tournamentId}/scorekeeper`;

  const copyMobileUrl = () => {
    navigator.clipboard.writeText(mobileUrl);
    setCopiedMobile(true);
    setTimeout(() => setCopiedMobile(false), 2000);
  };
  const copyTvUrl = () => {
    navigator.clipboard.writeText(tvShortUrl || tvUrl);
    setCopiedTv(true);
    setTimeout(() => setCopiedTv(false), 2000);
  };
  const copyScoreUrl = () => {
    navigator.clipboard.writeText(scoreUrl);
    setCopiedScoreLink(true);
    setTimeout(() => setCopiedScoreLink(false), 2000);
  };
  const downloadQr = () => {
    if (!canvasRef.current) return;
    const link = document.createElement('a');
    link.download = `${(tournament.title || 'tournament').replace(/\s+/g, '-').toLowerCase()}-qr.png`;
    link.href = canvasRef.current.toDataURL();
    link.click();
  };

  const startEditDetails = () => {
    setEditTitle(tournament.title);
    setEditDate(tournament.date || '');
    setEditLocation(tournament.location || '');
    setEditClubId(tournament.clubId || '');
    setEditTeamId(tournament.teamId || '');
    setEditingDetails(true);
  };

  const saveDetails = async () => {
    if (!tournamentId || !editTitle.trim()) return;
    setSavingDetails(true);
    try {
      await updateStandaloneTournamentDetails(tournamentId, {
        title: editTitle.trim(),
        date: editDate || undefined,
        location: editLocation.trim() || undefined,
        clubId: editClubId || undefined,
        teamId: editTeamId || undefined,
      });
      setEditingDetails(false);
    } catch (err) {
      console.error('StandaloneTournamentDetail: save details failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    } finally {
      setSavingDetails(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm(t('nominations.bracket.wizard.standaloneConfirmDelete'))) return;
    setDeleting(true);
    try {
      await deleteStandaloneTournament(tournamentId!);
    } catch (err) {
      console.error('StandaloneTournamentDetail: delete failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
      setDeleting(false);
    }
  };

  const handleAddManager = async () => {
    if (!tournamentId || !managerEmail.trim()) return;
    setAddingManager(true);
    setAddManagerError('');
    try {
      await addTournamentManager(tournamentId, managerEmail.trim());
      setManagerEmail('');
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      setAddManagerError(
        code === 'NO_ACCOUNT_WITH_EMAIL' ? t('nominations.errors.managerNoAccount')
        : code === 'ALREADY_CREATOR' ? t('nominations.errors.managerAlreadyCreator')
        : code === 'ALREADY_MANAGER' ? t('nominations.errors.managerAlreadyAdded')
        : t('nominations.errors.bracketSaveFailed')
      );
    } finally {
      setAddingManager(false);
    }
  };

  const handleRemoveManager = async (userId: string) => {
    if (!tournamentId) return;
    setRemovingManagerId(userId);
    try {
      await removeTournamentManager(tournamentId, userId);
    } catch (err) {
      console.error('StandaloneTournamentDetail: remove manager failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    } finally {
      setRemovingManagerId(null);
    }
  };

  const handleGenerateScoreCode = async () => {
    if (!tournamentId) return;
    setGeneratingCode(true);
    try {
      await generateScoreAccessCode(tournamentId);
    } catch (err) {
      console.error('StandaloneTournamentDetail: generate score code failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    } finally {
      setGeneratingCode(false);
    }
  };

  const handleRevokeScoreCode = async () => {
    if (!tournamentId || !confirm(t('nominations.bracket.wizard.scoreAccessRevokeConfirm'))) return;
    setRevokingCode(true);
    try {
      await revokeScoreAccessCode(tournamentId);
    } catch (err) {
      console.error('StandaloneTournamentDetail: revoke score code failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    } finally {
      setRevokingCode(false);
    }
  };

  const handleSetTeamLink = async (teamName: string, clubId: string, teamId: string) => {
    if (!tournamentId) return;
    setSavingTeamLink(teamName);
    try {
      await setTournamentTeamLink(tournamentId, teamName, clubId && teamId ? { clubId, teamId } : null);
      setTeamLinkClubDraft(prev => { const next = { ...prev }; delete next[teamName]; return next; });
    } catch (err) {
      console.error('StandaloneTournamentDetail: set team link failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    } finally {
      setSavingTeamLink(null);
    }
  };

  const handleFinalizeStats = async () => {
    if (!tournamentId) return;
    setFinalizing(true);
    setFinalizeResult(null);
    try {
      const synced = await finalizeStandaloneTournamentStats(tournamentId);
      setFinalizeResult(synced);
    } catch (err) {
      console.error('StandaloneTournamentDetail: finalize stats failed', err);
      alert(t('nominations.errors.bracketSaveFailed'));
    } finally {
      setFinalizing(false);
    }
  };

  return (
    <Container>
      <div className="py-6 max-w-2xl mx-auto space-y-4">
        <div className="bg-app-card rounded-2xl shadow-card border border-white/10 p-4 sm:p-5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            {editingDetails ? (
              <div className="flex-1 space-y-2">
                <input
                  value={editTitle}
                  onChange={e => setEditTitle(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-sm font-bold bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                />
                <div className="flex gap-2">
                  <input
                    type="date"
                    value={editDate}
                    onChange={e => setEditDate(e.target.value)}
                    className="flex-1 px-2.5 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                  />
                  <input
                    value={editLocation}
                    onChange={e => setEditLocation(e.target.value)}
                    placeholder={t('nominations.bracket.wizard.standaloneLocation')}
                    className="flex-1 px-2.5 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                  />
                </div>
                {myClubs.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[9px] text-text-muted">{t('nominations.bracket.wizard.standaloneClubLinkHint')}</p>
                    <div className="flex gap-2">
                      <select
                        value={editClubId}
                        onChange={e => { setEditClubId(e.target.value); setEditTeamId(''); }}
                        className="flex-1 px-2.5 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary"
                      >
                        <option value="">{t('nominations.bracket.wizard.standaloneNoClub')}</option>
                        {myClubs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                      <select
                        value={editTeamId}
                        onChange={e => setEditTeamId(e.target.value)}
                        disabled={!selectedEditClub}
                        className="flex-1 px-2.5 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary disabled:opacity-50"
                      >
                        <option value="">—</option>
                        {(selectedEditClub?.teams || []).map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
                      </select>
                    </div>
                  </div>
                )}
                <div className="flex gap-2">
                  <button
                    onClick={saveDetails}
                    disabled={savingDetails || !editTitle.trim()}
                    className="px-3 py-1.5 text-xs font-semibold bg-gradient-primary text-white rounded-lg disabled:opacity-50"
                  >
                    {savingDetails ? t('common.saving') : t('common.save')}
                  </button>
                  <button
                    onClick={() => setEditingDetails(false)}
                    disabled={savingDetails}
                    className="px-3 py-1.5 text-xs font-semibold bg-app-secondary border border-white/10 text-text-secondary rounded-lg disabled:opacity-50"
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="text-lg font-bold text-text-primary truncate">{tournament.title}</h1>
                  {canManage && (
                    <button
                      onClick={startEditDetails}
                      className="flex-shrink-0 text-text-muted hover:text-app-cyan transition-colors"
                      title={t('common.edit')}
                    >
                      ✎
                    </button>
                  )}
                </div>
                {tournament.date && (
                  <p className="text-xs text-text-secondary mt-0.5">
                    {new Date(tournament.date + 'T00:00:00').toLocaleDateString()}
                  </p>
                )}
                {tournament.location && <p className="text-xs text-text-muted mt-0.5">{tournament.location}</p>}
                {tournament.clubId && (() => {
                  const linkedClub = myClubs.find(c => c.id === tournament.clubId);
                  const linkedTeam = linkedClub?.teams.find(tm => tm.id === tournament.teamId);
                  return linkedClub ? (
                    <p className="text-[10px] text-app-cyan mt-0.5">
                      {linkedClub.name}{linkedTeam ? ` · ${linkedTeam.name}` : ''}
                    </p>
                  ) : null;
                })()}
              </div>
            )}
            <div className="flex-shrink-0 flex flex-col sm:flex-row gap-2">
              <a
                href={`/tournament/${tournamentId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 text-xs font-semibold bg-app-secondary border border-white/10 text-app-cyan rounded-lg hover:border-app-cyan transition-colors text-center"
              >
                {t('nominations.bracket.openMobile')}
              </a>
              <a
                href={`/tv/${tournamentId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 text-xs font-semibold bg-app-secondary border border-white/10 text-app-cyan rounded-lg hover:border-app-cyan transition-colors text-center"
              >
                {t('nominations.bracket.openTv')}
              </a>
            </div>
          </div>

          {/* QR for the mobile share link — same one sent by email when the
              tournament was created, but reachable here any time to
              download/print or show on a screen, not just that one email. */}
          <div className="pt-2 border-t border-white/5">
            <div className="bg-app-secondary border border-white/10 rounded-lg p-3 flex flex-col items-center gap-2">
              <canvas ref={canvasRef} />
              <button
                onClick={downloadQr}
                className="w-full px-3 py-1.5 text-xs font-semibold bg-app-cyan/20 border border-app-cyan text-app-cyan rounded-lg hover:bg-app-cyan/30 transition-colors"
              >
                {t('nominations.bracket.wizard.downloadQr')}
              </button>
            </div>
          </div>

          {/* Plain, readable/copyable URLs — not everyone setting up the TV
              display (a barista, a rink staffer) has the app, so the trainer
              needs to be able to just hand them this text directly. */}
          <div className="pt-2 border-t border-white/5 space-y-2">
            <div className="bg-app-secondary border border-white/10 rounded-lg p-2.5">
              <div className="flex items-center justify-between gap-2 mb-1">
                <p className="text-[10px] text-text-muted">{t('tv.scanToFollow')}</p>
                <button
                  onClick={copyMobileUrl}
                  className="flex-shrink-0 text-[10px] font-semibold text-app-cyan hover:text-app-cyan/80 transition-colors"
                >
                  {copiedMobile ? t('common.copied') : t('common.copyLink')}
                </button>
              </div>
              <p className="text-xs text-text-primary break-all font-mono">{mobileUrl}</p>
            </div>
            <div className="bg-app-secondary border border-white/10 rounded-lg p-2.5">
              <div className="flex items-center justify-between gap-2 mb-1">
                <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.standaloneTvUrlLabel')}</p>
                <button
                  onClick={copyTvUrl}
                  className="flex-shrink-0 text-[10px] font-semibold text-app-cyan hover:text-app-cyan/80 transition-colors"
                >
                  {copiedTv ? t('common.copied') : t('common.copyLink')}
                </button>
              </div>
              {tournament.shortCode && (
                <p className="text-xl font-bold text-app-cyan tracking-widest font-mono">{tournament.shortCode}</p>
              )}
              <p className="text-xs text-text-primary break-all font-mono mt-0.5">{tvShortUrl || tvUrl}</p>
              <p className="text-[9px] text-text-muted mt-1">{t('nominations.bracket.wizard.standaloneTvCodeHint')}</p>
            </div>
          </div>
        </div>

        {tournament.combatBracket ? (
          <CombatBracketSection
            bracket={tournament.combatBracket}
            isStaff={canManage}
            sport={tournament.sport}
            onUpdateBracket={bracket => updateStandaloneCombatBracket(tournamentId!, bracket)}
          />
        ) : (
          <TournamentBracketSection
            id={tournamentId!}
            bracket={tournament.bracket || { groups: [], matches: [] }}
            isStaff={canManage}
            sport={tournament.sport}
            onUpdateBracket={bracket => updateStandaloneTournamentBracket(tournamentId!, bracket)}
          />
        )}

        {canManageManagers && (
          <div className="bg-app-card shadow-card rounded-2xl border border-white/10 p-4 sm:p-5 space-y-3">
            <div>
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.managersTitle')}</h2>
              <p className="text-xs text-text-secondary mt-0.5">{t('nominations.bracket.wizard.managersDesc')}</p>
            </div>
            {(tournament.managerIds || []).length > 0 && (
              <div className="space-y-1.5">
                {(tournament.managerIds || []).map(id => {
                  const profile = managerProfiles[id];
                  return (
                    <div key={id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-app-secondary rounded-lg border border-white/10">
                      <span className="text-xs text-text-primary truncate">{profile?.name || profile?.email || id}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveManager(id)}
                        disabled={removingManagerId === id}
                        className="flex-shrink-0 p-1 text-text-muted hover:text-chart-pink transition-colors disabled:opacity-50"
                        title={t('common.remove')}
                      >
                        ✕
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="flex items-center gap-2">
              <input
                type="email"
                value={managerEmail}
                onChange={e => { setManagerEmail(e.target.value); setAddManagerError(''); }}
                placeholder={t('nominations.bracket.wizard.managersEmailPlaceholder')}
                disabled={addingManager}
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary disabled:opacity-50"
              />
              <button
                type="button"
                onClick={handleAddManager}
                disabled={addingManager || !managerEmail.trim()}
                className="flex-shrink-0 px-2.5 py-1.5 text-xs font-semibold bg-app-cyan/20 border border-app-cyan text-app-cyan rounded-lg disabled:opacity-30"
              >
                + {t('nominations.bracket.wizard.managersAdd')}
              </button>
            </div>
            {addManagerError && <p className="text-[10px] text-chart-pink">{addManagerError}</p>}
          </div>
        )}

        {canManageManagers && !tournament.combatBracket && tournament.bracket && (
          <div className="bg-app-card shadow-card rounded-2xl border border-white/10 p-4 sm:p-5 space-y-3">
            <div>
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.scoreAccessTitle')}</h2>
              <p className="text-xs text-text-secondary mt-0.5">{t('nominations.bracket.wizard.scoreAccessDesc')}</p>
            </div>
            {tournament.scoreAccessCode ? (
              <>
                <div className="bg-app-secondary border border-white/10 rounded-lg p-2.5">
                  <p className="text-[10px] text-text-muted">{t('nominations.bracket.wizard.scoreAccessCodeLabel')}</p>
                  <p className="text-xl font-bold text-app-cyan tracking-widest font-mono">{tournament.scoreAccessCode}</p>
                  <div className="flex items-center justify-between gap-2 mt-1.5">
                    <p className="text-xs text-text-primary break-all font-mono">{scoreUrl}</p>
                    <button
                      type="button"
                      onClick={copyScoreUrl}
                      className="flex-shrink-0 text-[10px] font-semibold text-app-cyan hover:text-app-cyan/80 transition-colors"
                    >
                      {copiedScoreLink ? t('common.copied') : t('common.copyLink')}
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleGenerateScoreCode}
                    disabled={generatingCode}
                    className="flex-1 px-2.5 py-1.5 text-xs font-semibold bg-app-secondary border border-white/10 text-app-cyan rounded-lg hover:border-app-cyan transition-colors disabled:opacity-50"
                  >
                    {t('nominations.bracket.wizard.scoreAccessRegenerate')}
                  </button>
                  <button
                    type="button"
                    onClick={handleRevokeScoreCode}
                    disabled={revokingCode}
                    className="flex-1 px-2.5 py-1.5 text-xs font-semibold bg-chart-pink/10 border border-chart-pink/30 text-chart-pink rounded-lg disabled:opacity-50"
                  >
                    {t('nominations.bracket.wizard.scoreAccessRevoke')}
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={handleGenerateScoreCode}
                disabled={generatingCode}
                className="w-full px-2.5 py-1.5 text-xs font-semibold bg-app-cyan/20 border border-app-cyan text-app-cyan rounded-lg disabled:opacity-50"
              >
                {t('nominations.bracket.wizard.scoreAccessGenerate')}
              </button>
            )}
          </div>
        )}

        {canManage && !tournament.combatBracket && tournament.bracket && allTeams(tournament.bracket).length > 0 && (
          <div className="bg-app-card shadow-card rounded-2xl border border-white/10 p-4 sm:p-5 space-y-3">
            <div>
              <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.standaloneLinkTeamsTitle')}</h2>
              <p className="text-xs text-text-secondary mt-0.5">{t('nominations.bracket.wizard.standaloneLinkTeamsDesc')}</p>
            </div>
            <div className="space-y-2">
              {allTeams(tournament.bracket).map(teamName => {
                const existing = tournament.linkedTeams?.[teamName];
                const draftClubId = teamLinkClubDraft[teamName] ?? existing?.clubId ?? '';
                const draftClub = myClubs.find(c => c.id === draftClubId);
                const draftTeamId = draftClubId === (existing?.clubId || '') ? (existing?.teamId || '') : '';
                return (
                  <div key={teamName} className="flex flex-wrap items-center gap-2">
                    <span className="flex-1 min-w-[100px] text-xs font-medium text-text-primary truncate">{teamName}</span>
                    <select
                      value={draftClubId}
                      onChange={e => setTeamLinkClubDraft(prev => ({ ...prev, [teamName]: e.target.value }))}
                      disabled={savingTeamLink === teamName}
                      className="px-2 py-1 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary disabled:opacity-50"
                    >
                      <option value="">{t('nominations.bracket.wizard.standaloneNoClub')}</option>
                      {myClubs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <select
                      value={draftTeamId}
                      onChange={e => handleSetTeamLink(teamName, draftClubId, e.target.value)}
                      disabled={!draftClub || savingTeamLink === teamName}
                      className="px-2 py-1 text-xs bg-app-secondary border border-white/10 rounded-lg text-text-primary disabled:opacity-50"
                    >
                      <option value="">—</option>
                      {(draftClub?.teams || []).map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
                    </select>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {canManage && !tournament.combatBracket &&
          Object.values(tournament.linkedTeams || {}).some(l => l.teamId) && (
          <div className="bg-app-card shadow-card rounded-2xl border border-white/10 p-4 sm:p-5 space-y-2">
            <h2 className="text-sm font-bold text-text-primary">{t('nominations.bracket.wizard.standaloneFinalizeStatsTitle')}</h2>
            <p className="text-xs text-text-secondary">{t('nominations.bracket.wizard.standaloneFinalizeStatsDesc')}</p>
            <button
              onClick={handleFinalizeStats}
              disabled={finalizing}
              className="px-3 py-1.5 text-xs font-semibold bg-app-secondary border border-white/10 text-app-cyan rounded-lg hover:border-app-cyan transition-colors disabled:opacity-50"
            >
              {finalizing ? t('common.loading') : t('nominations.bracket.wizard.standaloneFinalizeStatsButton')}
            </button>
            {finalizeResult !== null && (
              <p className="text-[10px] text-chart-cyan">
                {t('nominations.bracket.wizard.standaloneFinalizeStatsSynced', { count: finalizeResult })}
              </p>
            )}
            {tournament.statsFinalizedAt && (
              <p className="text-[10px] text-text-muted">
                {t('nominations.bracket.wizard.standaloneFinalizeStatsLastSync')}{' '}
                {new Date(
                  (tournament.statsFinalizedAt as any)?.toDate
                    ? (tournament.statsFinalizedAt as any).toDate()
                    : tournament.statsFinalizedAt
                ).toLocaleString()}
              </p>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <Link to="/tools/tournaments" className="inline-flex items-center gap-1.5 text-xs text-app-cyan hover:text-app-cyan/80 transition-colors">
            ← {t('tools.title')}
          </Link>
          {canManage && (
            <button
              onClick={handleDelete}
              disabled={deleting}
              className="text-xs text-text-muted hover:text-chart-pink transition-colors disabled:opacity-50"
            >
              {deleting ? t('common.saving') : t('common.delete')}
            </button>
          )}
        </div>
      </div>
    </Container>
  );
}
