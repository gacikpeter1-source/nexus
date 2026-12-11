/**
 * Public, no-account page for a tournament's score entry — the other half
 * of TournamentMobile.tsx. Instead of app staff permissions, access is
 * gated by a short code the tournament creator generates and hands out
 * (see StandaloneTournamentDetail.tsx's "scoreAccessCode" section). Anyone
 * with the code gets signed in anonymously (so the Cloud Functions below
 * have a request.auth to work with) and can then enter scores — nothing
 * else: no team links, no managers, no deleting the tournament. The actual
 * authorization and write both happen server-side in
 * updateStandaloneTournamentMatchScore (Cloud Function), not through
 * Firestore rules — a rule can't cheaply restrict a write to just two
 * fields on one match buried inside a bracket array.
 */

import { useState, useEffect, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { signInAnonymously } from 'firebase/auth';
import { auth } from '../../config/firebase';
import { useLanguage } from '../../contexts/LanguageContext';
import Container from '../../components/layout/Container';
import { subscribeToPublicTournament } from '../../services/firebase/tournamentPublic';
import { validateScoreAccessCode, updateMatchScoreByCode } from '../../services/firebase/standaloneTournaments';
import { resolveTeamRef, scoreFromSets } from '../../utils/tournamentBracket';
import { SPORTS } from '../../constants/sports';
import type { PublicTournament, BracketMatch, BracketSet } from '../../types';

const STORAGE_PREFIX = 'nexus_scorekeeper_code_';

export default function ScorekeeperAccess() {
  const { nominationId } = useParams<{ nominationId: string }>();
  const { t } = useLanguage();

  const [data, setData] = useState<PublicTournament | null>(null);
  const [loading, setLoading] = useState(true);

  const [code, setCode] = useState('');
  const [validatedCode, setValidatedCode] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [codeError, setCodeError] = useState('');

  useEffect(() => {
    if (!nominationId) return;
    const unsub = subscribeToPublicTournament(nominationId, d => {
      setData(d);
      setLoading(false);
    });
    return unsub;
  }, [nominationId]);

  // Remembered from a previous visit so re-opening a shared link doesn't
  // require retyping the code every time — cleared automatically below if
  // the code turns out to have been revoked since.
  useEffect(() => {
    if (!nominationId) return;
    const stored = localStorage.getItem(STORAGE_PREFIX + nominationId);
    if (stored) {
      setCode(stored);
      void attemptUnlock(stored);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nominationId]);

  const bracket = data?.bracket;
  const isSetBased = SPORTS.find(s => s.id === data?.sport)?.format === 'setBased';

  const matches = useMemo(() => {
    if (!bracket) return [];
    return bracket.matches.slice().sort((a, b) => (a.startTime || '').localeCompare(b.startTime || '') || a.matchNumber - b.matchNumber);
  }, [bracket]);

  const groupName = (groupId?: string) => bracket?.groups.find(g => g.id === groupId)?.name || '';

  async function attemptUnlock(candidate: string) {
    if (!nominationId || !candidate.trim()) return;
    setChecking(true);
    setCodeError('');
    try {
      if (!auth.currentUser) await signInAnonymously(auth);
      const ok = await validateScoreAccessCode(nominationId, candidate.trim());
      if (ok) {
        setValidatedCode(candidate.trim());
        localStorage.setItem(STORAGE_PREFIX + nominationId, candidate.trim());
      } else {
        setCodeError(t('tv.scorekeeper.invalidCode'));
        localStorage.removeItem(STORAGE_PREFIX + nominationId);
      }
    } catch (err) {
      console.error('ScorekeeperAccess: validate failed', err);
      setCodeError(t('tv.scorekeeper.invalidCode'));
    } finally {
      setChecking(false);
    }
  }

  function lockAgain(message: string) {
    if (nominationId) localStorage.removeItem(STORAGE_PREFIX + nominationId);
    setValidatedCode(null);
    setCodeError(message);
  }

  if (loading) {
    return (
      <Container>
        <div className="flex justify-center py-16">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-app-cyan" />
        </div>
      </Container>
    );
  }

  if (!data || !bracket) {
    return (
      <Container>
        <div className="py-16 text-center">
          <p className="text-sm text-text-secondary">{t('tv.notFound')}</p>
        </div>
      </Container>
    );
  }

  return (
    <Container>
      <div className="py-4 sm:py-6 max-w-xl mx-auto space-y-3">
        <div className="bg-app-card rounded-2xl shadow-card border border-white/10 p-4">
          <h1 className="text-lg font-bold text-text-primary break-words">{data.title}</h1>
          <p className="text-xs text-app-cyan font-semibold mt-1">{t('tv.scorekeeper.title')}</p>
        </div>

        {!validatedCode ? (
          <div className="bg-app-card rounded-2xl shadow-card border border-white/10 p-4 space-y-3">
            <p className="text-xs text-text-secondary">{t('tv.scorekeeper.intro')}</p>
            <div className="space-y-1.5">
              <label className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">{t('tv.scorekeeper.codeLabel')}</label>
              <input
                type="text"
                value={code}
                onChange={e => { setCode(e.target.value.toUpperCase()); setCodeError(''); }}
                placeholder={t('tv.scorekeeper.codePlaceholder')}
                disabled={checking}
                className="w-full px-3 py-2 text-sm font-mono tracking-widest text-center bg-app-secondary border border-white/10 rounded-lg text-text-primary disabled:opacity-50"
                autoCapitalize="characters"
                autoCorrect="off"
                autoComplete="off"
              />
            </div>
            {codeError && <p className="text-xs text-chart-pink">{codeError}</p>}
            <button
              type="button"
              onClick={() => attemptUnlock(code)}
              disabled={checking || !code.trim()}
              className="w-full px-3 py-2 text-sm font-semibold bg-app-cyan/20 border border-app-cyan text-app-cyan rounded-lg disabled:opacity-30"
            >
              {checking ? t('tv.scorekeeper.unlocking') : t('tv.scorekeeper.unlock')}
            </button>
          </div>
        ) : matches.length === 0 ? (
          <div className="bg-app-card rounded-2xl shadow-card border border-white/10 p-4">
            <p className="text-xs text-text-secondary">{t('tv.scorekeeper.noMatches')}</p>
          </div>
        ) : (
          <div className="space-y-2">
            {matches.map(match => (
              <MatchScoreCard
                key={match.id}
                match={match}
                bracket={bracket}
                groupLabel={match.groupId ? groupName(match.groupId) : (match.label || '')}
                isSetBased={isSetBased}
                onSave={async update => {
                  if (!nominationId || !validatedCode) return;
                  try {
                    await updateMatchScoreByCode({ tournamentId: nominationId, code: validatedCode, matchId: match.id, ...update });
                  } catch (err) {
                    const message = err instanceof Error ? err.message : '';
                    if (message.includes('permission-denied')) {
                      lockAgain(t('tv.scorekeeper.revokedMidSession'));
                    }
                    throw err;
                  }
                }}
              />
            ))}
            <button
              type="button"
              onClick={() => lockAgain('')}
              className="w-full px-3 py-2 text-xs font-semibold text-text-muted hover:text-text-primary transition-colors"
            >
              {t('tv.scorekeeper.useDifferentCode')}
            </button>
          </div>
        )}

        <p className="text-[10px] text-text-muted text-center px-4 pt-2">{t('tv.footerNote')}</p>
      </div>
    </Container>
  );
}

function MatchScoreCard({
  match,
  bracket,
  groupLabel,
  isSetBased,
  onSave,
}: {
  match: BracketMatch;
  bracket: NonNullable<PublicTournament['bracket']>;
  groupLabel: string;
  isSetBased: boolean;
  onSave: (update: { homeScore?: number; awayScore?: number; live?: boolean; sets?: BracketSet[] }) => Promise<void>;
}) {
  const { t } = useLanguage();
  const [homeScoreInput, setHomeScoreInput] = useState(match.homeScore !== undefined ? String(match.homeScore) : '');
  const [awayScoreInput, setAwayScoreInput] = useState(match.awayScore !== undefined ? String(match.awayScore) : '');
  const [setsInput, setSetsInput] = useState<{ home: string; away: string }[]>(
    match.sets && match.sets.length > 0 ? match.sets.map(s => ({ home: String(s.home), away: String(s.away) })) : [{ home: '', away: '' }]
  );
  const [live, setLive] = useState(!!match.live);

  // Three separate one-tap actions (score / clear / live), each tracked and
  // confirmed independently — mirrors the staff bracket editor's distinct
  // "Začaté"/"Ukončené"/"Upraviť"/"Vymazať" buttons instead of bundling
  // everything behind one generic Save, which left a volunteer scorer with
  // no clear way to end a match or confirm an emptied score actually saved.
  const [busy, setBusy] = useState<'score' | 'clear' | 'live' | null>(null);
  const [savedAction, setSavedAction] = useState<'score' | 'clear' | 'live' | null>(null);
  const [error, setError] = useState('');

  // The Cloud Function replaces the whole match record from what's sent —
  // omitting a field clears it (see updateStandaloneTournamentMatchScore) —
  // so every action below must resend the CURRENT score/sets alongside
  // whatever it's actually changing, or it would wipe them out as a
  // side effect (e.g. toggling live would otherwise erase the score).
  const currentScorePayload = (): { homeScore?: number; awayScore?: number; sets?: BracketSet[] } => {
    if (isSetBased) {
      const validSets: BracketSet[] = setsInput
        .filter(s => s.home !== '' && s.away !== '')
        .map(s => ({ home: Number(s.home), away: Number(s.away) }));
      const setsScore = validSets.length > 0 ? scoreFromSets(validSets) : null;
      return { homeScore: setsScore?.homeScore, awayScore: setsScore?.awayScore, sets: validSets.length > 0 ? validSets : undefined };
    }
    return {
      homeScore: homeScoreInput === '' ? undefined : Number(homeScoreInput),
      awayScore: awayScoreInput === '' ? undefined : Number(awayScoreInput),
    };
  };

  const runSave = async (action: 'score' | 'clear' | 'live', update: Parameters<typeof onSave>[0]) => {
    setBusy(action);
    setError('');
    setSavedAction(null);
    try {
      await onSave(update);
      setSavedAction(action);
      setTimeout(() => setSavedAction(prev => (prev === action ? null : prev)), 2000);
    } catch (err) {
      console.error('MatchScoreCard: save failed', err);
      setError(t('tv.scorekeeper.saveFailed'));
    } finally {
      setBusy(null);
    }
  };

  const handleSaveScore = () => runSave('score', { ...currentScorePayload(), live });

  const handleClearScore = () => {
    setHomeScoreInput('');
    setAwayScoreInput('');
    setSetsInput([{ home: '', away: '' }]);
    runSave('clear', { homeScore: undefined, awayScore: undefined, sets: undefined, live });
  };

  const handleSetLive = (next: boolean) => {
    setLive(next);
    runSave('live', { ...currentScorePayload(), live: next });
  };

  return (
    <div className={`bg-app-card rounded-xl border p-3 space-y-2 ${live ? 'border-red-500/30' : 'border-white/10'}`}>
      <div className="flex items-center justify-between text-[10px] text-text-muted">
        <span>{match.startTime ? `${match.startTime} · ` : ''}{groupLabel}</span>
        {match.surface && <span className="text-app-cyan font-semibold">{match.surface}</span>}
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="flex-1 min-w-0 text-sm font-semibold text-text-primary truncate">{resolveTeamRef(match.home, bracket)}</span>
        <span className="flex-1 min-w-0 text-sm font-semibold text-text-primary text-right truncate">{resolveTeamRef(match.away, bracket)}</span>
      </div>

      {isSetBased ? (
        <div className="space-y-1.5">
          {setsInput.map((s, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                type="number"
                inputMode="numeric"
                value={s.home}
                onChange={e => setSetsInput(prev => prev.map((row, idx) => idx === i ? { ...row, home: e.target.value } : row))}
                className="flex-1 min-w-0 px-2 py-1.5 text-sm text-center bg-app-secondary border border-white/10 rounded-lg text-text-primary"
              />
              <span className="text-text-muted text-xs">:</span>
              <input
                type="number"
                inputMode="numeric"
                value={s.away}
                onChange={e => setSetsInput(prev => prev.map((row, idx) => idx === i ? { ...row, away: e.target.value } : row))}
                className="flex-1 min-w-0 px-2 py-1.5 text-sm text-center bg-app-secondary border border-white/10 rounded-lg text-text-primary"
              />
              {setsInput.length > 1 && (
                <button
                  type="button"
                  onClick={() => setSetsInput(prev => prev.filter((_, idx) => idx !== i))}
                  className="flex-shrink-0 p-1 text-text-muted hover:text-chart-pink transition-colors"
                  title={t('tv.scorekeeper.removeSet')}
                >
                  ✕
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={() => setSetsInput(prev => [...prev, { home: '', away: '' }])}
            className="text-[10px] font-semibold text-app-cyan hover:text-app-cyan/80 transition-colors"
          >
            {t('tv.scorekeeper.addSet')}
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <input
            type="number"
            inputMode="numeric"
            value={homeScoreInput}
            onChange={e => setHomeScoreInput(e.target.value)}
            className="flex-1 min-w-0 px-2 py-1.5 text-sm text-center bg-app-secondary border border-white/10 rounded-lg text-text-primary"
          />
          <span className="text-text-muted text-xs">:</span>
          <input
            type="number"
            inputMode="numeric"
            value={awayScoreInput}
            onChange={e => setAwayScoreInput(e.target.value)}
            className="flex-1 min-w-0 px-2 py-1.5 text-sm text-center bg-app-secondary border border-white/10 rounded-lg text-text-primary"
          />
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleSaveScore}
          disabled={busy !== null}
          className="flex-1 px-3 py-1.5 text-xs font-semibold bg-app-cyan/20 border border-app-cyan text-app-cyan rounded-lg disabled:opacity-50"
        >
          {savedAction === 'score' ? t('tv.scorekeeper.saved') : busy === 'score' ? '…' : t('tv.scorekeeper.save')}
        </button>
        <button
          type="button"
          onClick={handleClearScore}
          disabled={busy !== null}
          className="flex-1 px-3 py-1.5 text-xs font-semibold bg-app-secondary border border-white/10 text-text-secondary rounded-lg hover:border-chart-pink/40 hover:text-chart-pink transition-colors disabled:opacity-50"
        >
          {savedAction === 'clear' ? t('tv.scorekeeper.saved') : busy === 'clear' ? '…' : t('tv.scorekeeper.clearScore')}
        </button>
      </div>

      <div className="flex items-center gap-2 pt-1 border-t border-white/5">
        <button
          type="button"
          onClick={() => handleSetLive(true)}
          disabled={busy !== null || live}
          className={`flex-1 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors disabled:opacity-40 ${
            live ? 'bg-red-500/15 border-red-500/30 text-red-400' : 'bg-app-secondary border-white/10 text-text-secondary hover:border-red-500/40 hover:text-red-400'
          }`}
        >
          {busy === 'live' && live ? '…' : `● ${t('tv.scorekeeper.startLive')}`}
        </button>
        <button
          type="button"
          onClick={() => handleSetLive(false)}
          disabled={busy !== null || !live}
          className="flex-1 px-3 py-1.5 text-xs font-semibold bg-app-secondary border border-white/10 text-text-secondary rounded-lg hover:border-app-cyan/40 hover:text-app-cyan transition-colors disabled:opacity-40"
        >
          {busy === 'live' && !live ? '…' : `■ ${t('tv.scorekeeper.endMatch')}`}
        </button>
      </div>
      {savedAction === 'live' && <p className="text-[10px] text-app-cyan">{t('tv.scorekeeper.saved')}</p>}
      {error && <p className="text-[10px] text-chart-pink">{error}</p>}
    </div>
  );
}
