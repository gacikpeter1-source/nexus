/**
 * Firebase service for standalone (plain) tournaments — a bracket/scoring
 * tool with no club or team attached, no roster, no RSVP. Lives in its own
 * top-level `tournaments` collection so it never depends on club membership.
 * Public viewing goes through the same tournamentPublic mirror + /tv/:id
 * page used by club tournaments (see mirrorStandaloneTournamentPublicData
 * in functions/src/index.ts) — this file only touches the private,
 * staff-facing side.
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  query,
  where,
  orderBy,
  limit,
  Timestamp,
  onSnapshot,
  Unsubscribe,
  arrayUnion,
  arrayRemove,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../config/firebase';
import type { StandaloneTournament, TournamentBracket, TournamentFormat, TournamentFormatKey, CombatBracket } from '../../types';
import { createTvShortCode } from './tvShortCodes';

export async function createStandaloneTournament(params: {
  title: string;
  date?: string; // ISO YYYY-MM-DD
  location?: string;
  // Links this tournament to one of the creator's clubs/teams so that
  // club's own staff (owner/trainers/assistants) get full access too, not
  // just the creator — see StandaloneTournament.clubId.
  clubId?: string;
  teamId?: string;
  sport?: string;
  backgroundImageUrl?: string;
  creatorId: string;
  creatorEmail?: string;
  // Exactly one of (formatId/formatKey/bracket) or (combatBracket) is set,
  // depending on the chosen sport's format — see StandaloneTournament.
  formatId?: string;
  formatKey?: TournamentFormatKey;
  bracket?: TournamentBracket;
  combatBracket?: CombatBracket;
  teamContacts?: Record<string, string>;
  // Team name -> real Nexus club/team, when that team name came from an
  // imported Tournament Registration entry (see CreateStandaloneTournament's
  // "Import from registration" step) rather than being typed/pasted/Excel-
  // imported as free text.
  linkedTeams?: Record<string, { clubId: string; teamId?: string }>;
  emailTag?: string;
}): Promise<{ id: string; shortCode: string }> {
  const now = Timestamp.now();
  // The id is generated up front (not yet written) so the short code's
  // mapping — and the tournament doc's own shortCode field — can both be in
  // place from the very first write. Attaching shortCode via a follow-up
  // update() instead would race sendTournamentCreatedEmail's
  // onDocumentCreated trigger, which fires off that first write and could
  // easily see shortCode still missing.
  const docRef = doc(collection(db, 'tournaments'));
  const shortCode = await createTvShortCode(docRef.id);

  await setDoc(docRef, {
    title: params.title,
    ...(params.date ? { date: params.date } : {}),
    ...(params.location ? { location: params.location } : {}),
    ...(params.clubId ? { clubId: params.clubId } : {}),
    ...(params.teamId ? { teamId: params.teamId } : {}),
    ...(params.sport ? { sport: params.sport } : {}),
    ...(params.backgroundImageUrl ? { backgroundImageUrl: params.backgroundImageUrl } : {}),
    creatorId: params.creatorId,
    ...(params.creatorEmail ? { creatorEmail: params.creatorEmail } : {}),
    siteOrigin: window.location.origin,
    ...(params.combatBracket
      ? { combatBracket: params.combatBracket }
      : { formatId: params.formatId, formatKey: params.formatKey, bracket: params.bracket }),
    ...(params.teamContacts && Object.keys(params.teamContacts).length > 0 ? { teamContacts: params.teamContacts } : {}),
    ...(params.linkedTeams && Object.keys(params.linkedTeams).length > 0 ? { linkedTeams: params.linkedTeams } : {}),
    ...(params.emailTag ? { emailTag: params.emailTag } : {}),
    shortCode,
    createdAt: now,
    updatedAt: now,
  });

  return { id: docRef.id, shortCode };
}

export async function getStandaloneTournament(tournamentId: string): Promise<StandaloneTournament | null> {
  const snap = await getDoc(doc(db, 'tournaments', tournamentId));
  return snap.exists() ? ({ id: snap.id, ...snap.data() } as StandaloneTournament) : null;
}

export function subscribeToStandaloneTournament(
  tournamentId: string,
  callback: (tournament: StandaloneTournament | null) => void
): Unsubscribe {
  return onSnapshot(doc(db, 'tournaments', tournamentId), snap => {
    callback(snap.exists() ? ({ id: snap.id, ...snap.data() } as StandaloneTournament) : null);
  });
}

/** Tournaments this user created — shown on the Tools > Tournaments hub. */
export async function getMyStandaloneTournaments(userId: string): Promise<StandaloneTournament[]> {
  const q = query(
    collection(db, 'tournaments'),
    where('creatorId', '==', userId),
    orderBy('createdAt', 'desc')
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as StandaloneTournament));
}

/** Tournaments linked to this club (see StandaloneTournament.clubId) — shown
 * on the Tools > Tournaments hub to any staff of that club, not just the
 * creator. */
export async function getClubStandaloneTournaments(clubId: string): Promise<StandaloneTournament[]> {
  const q = query(
    collection(db, 'tournaments'),
    where('clubId', '==', clubId),
    orderBy('createdAt', 'desc')
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as StandaloneTournament));
}

/** Tournaments this user co-manages (see StandaloneTournament.managerIds) —
 * shown on the Tools > Tournaments hub to a manager the creator added, not
 * just the creator or linked-club staff. */
export async function getManagedStandaloneTournaments(userId: string): Promise<StandaloneTournament[]> {
  const q = query(
    collection(db, 'tournaments'),
    where('managerIds', 'array-contains', userId)
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as StandaloneTournament));
}

/** Every standalone tournament in the app — for the platform admin role only.
 * firestore.rules' isAdmin() already grants an admin full read/write on any
 * tournament doc regardless of creatorId/managerIds/clubId, but the hub's
 * other list queries are all scoped to "mine" — without this, an admin who
 * didn't happen to create or get added to a tournament could open it
 * directly by link yet never see it listed. */
export async function getAllStandaloneTournaments(): Promise<StandaloneTournament[]> {
  const q = query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as StandaloneTournament));
}

/**
 * Adds a co-manager by email — looks up that address in `users` (anyone's
 * profile is readable, see firestore.rules) and, if found, grants them the
 * same full management access as the creator (see StandaloneTournament.
 * managerIds). Throws a clear error if nobody with that email has a Nexus
 * account yet, or if they're already the creator/a manager.
 */
export async function addTournamentManager(tournamentId: string, email: string): Promise<void> {
  const normalized = email.trim().toLowerCase();
  const usersSnap = await getDocs(query(collection(db, 'users'), where('email', '==', normalized), limit(1)));
  if (usersSnap.empty) {
    throw new Error('NO_ACCOUNT_WITH_EMAIL');
  }
  const userId = usersSnap.docs[0].id;

  const tournamentSnap = await getDoc(doc(db, 'tournaments', tournamentId));
  const tournament = tournamentSnap.data() as StandaloneTournament | undefined;
  if (tournament?.creatorId === userId) {
    throw new Error('ALREADY_CREATOR');
  }
  if ((tournament?.managerIds || []).includes(userId)) {
    throw new Error('ALREADY_MANAGER');
  }

  await updateDoc(doc(db, 'tournaments', tournamentId), {
    managerIds: arrayUnion(userId),
    updatedAt: Timestamp.now(),
  });
}

export async function removeTournamentManager(tournamentId: string, userId: string): Promise<void> {
  await updateDoc(doc(db, 'tournaments', tournamentId), {
    managerIds: arrayRemove(userId),
    updatedAt: Timestamp.now(),
  });
}

/**
 * Generates (or replaces) the tournament's score-entry access code — see
 * StandaloneTournament.scoreAccessCode. Regenerating invalidates the old
 * code immediately, since this is a full overwrite, not an addition.
 */
export async function generateScoreAccessCode(tournamentId: string): Promise<string> {
  const code = Math.random().toString(36).substring(2, 8).toUpperCase();
  await updateDoc(doc(db, 'tournaments', tournamentId), {
    scoreAccessCode: code,
    updatedAt: Timestamp.now(),
  });
  return code;
}

/** Revokes code-based score entry — anyone who already has the old code can no longer use it. */
export async function revokeScoreAccessCode(tournamentId: string): Promise<void> {
  await updateDoc(doc(db, 'tournaments', tournamentId), {
    scoreAccessCode: deleteField(),
    updatedAt: Timestamp.now(),
  });
}

/**
 * Sets (or replaces) the tournament's own custom QR on the TV board — see
 * StandaloneTournament.customQr. A full overwrite, same as the score access
 * code above: switching mode (url <-> image) or editing the url/label just
 * calls this again with the new values.
 */
export async function setTournamentCustomQr(
  tournamentId: string,
  qr: { mode: 'url' | 'image'; url?: string; imageUrl?: string; label?: string }
): Promise<void> {
  // Firestore rejects undefined field values, so only include whichever of
  // url/imageUrl/label the caller actually passed (the other mode's leftover
  // value, if any, is simply overwritten away rather than preserved).
  const customQr: Record<string, unknown> = { enabled: true, mode: qr.mode, updatedAt: Timestamp.now() };
  if (qr.url) customQr.url = qr.url;
  if (qr.imageUrl) customQr.imageUrl = qr.imageUrl;
  if (qr.label) customQr.label = qr.label;
  await updateDoc(doc(db, 'tournaments', tournamentId), {
    customQr,
    updatedAt: Timestamp.now(),
  });
}

/** Removes the tournament's custom QR — the TV board stops showing it. */
export async function clearTournamentCustomQr(tournamentId: string): Promise<void> {
  await updateDoc(doc(db, 'tournaments', tournamentId), {
    customQr: deleteField(),
    updatedAt: Timestamp.now(),
  });
}

/**
 * Sets (or replaces) the TV board background image — see
 * StandaloneTournament.backgroundImageUrl. Previously only settable once,
 * during creation (CreateStandaloneTournament.tsx); this lets it be
 * added/changed any time afterward from the tournament's own page.
 */
export async function setTournamentBackgroundImage(tournamentId: string, imageUrl: string): Promise<void> {
  await updateDoc(doc(db, 'tournaments', tournamentId), {
    backgroundImageUrl: imageUrl,
    updatedAt: Timestamp.now(),
  });
}

/** Removes the TV board background image — the board falls back to its plain dark theme. */
export async function clearTournamentBackgroundImage(tournamentId: string): Promise<void> {
  await updateDoc(doc(db, 'tournaments', tournamentId), {
    backgroundImageUrl: deleteField(),
    updatedAt: Timestamp.now(),
  });
}

const validateScoreAccessCodeFn = httpsCallable<{ tournamentId: string; code: string }, { ok: true }>(
  functions,
  'validateScoreAccessCode'
);

/** Checks a code without changing anything — used by the code-entry screen so a typo is caught immediately. */
export async function validateScoreAccessCode(tournamentId: string, code: string): Promise<boolean> {
  try {
    await validateScoreAccessCodeFn({ tournamentId, code });
    return true;
  } catch {
    return false;
  }
}

const updateMatchScoreByCodeFn = httpsCallable<
  {
    tournamentId: string;
    code: string;
    matchId: string;
    homeScore?: number;
    awayScore?: number;
    live?: boolean;
    sets?: { home: number; away: number }[];
  },
  { ok: true }
>(functions, 'updateStandaloneTournamentMatchScore');

/**
 * Updates one match's score/live flag using a tournament's scoreAccessCode
 * instead of being signed in as the creator/a manager — see
 * StandaloneTournament.scoreAccessCode and the matching Cloud Function,
 * which is the only thing that actually checks the code and writes the
 * change (narrowly, to just those fields on that one match). Caller must
 * already be signed in — anonymously (see ScorekeeperAccess.tsx, the only
 * current caller) or otherwise.
 */
export async function updateMatchScoreByCode(params: {
  tournamentId: string;
  code: string;
  matchId: string;
  homeScore?: number;
  awayScore?: number;
  live?: boolean;
  sets?: { home: number; away: number }[];
}): Promise<void> {
  await updateMatchScoreByCodeFn(params);
}

export async function updateStandaloneTournamentBracket(tournamentId: string, bracket: TournamentBracket): Promise<void> {
  await updateDoc(doc(db, 'tournaments', tournamentId), {
    bracket,
    updatedAt: Timestamp.now(),
  });
}

export async function updateStandaloneCombatBracket(tournamentId: string, combatBracket: CombatBracket): Promise<void> {
  await updateDoc(doc(db, 'tournaments', tournamentId), {
    combatBracket,
    updatedAt: Timestamp.now(),
  });
}

/** Edits title/date/location/club link on a tournament already created —
 * the one-time creation form is the only other place these fields are set.
 * Linking clubId/teamId here is how an existing tournament (created before
 * this existed, or left unlinked on purpose) can share full access with
 * that club's staff after the fact — see StandaloneTournament.clubId. */
export async function updateStandaloneTournamentDetails(
  tournamentId: string,
  details: { title: string; date?: string; location?: string; clubId?: string; teamId?: string }
): Promise<void> {
  await updateDoc(doc(db, 'tournaments', tournamentId), {
    title: details.title,
    date: details.date || deleteField(),
    location: details.location || deleteField(),
    clubId: details.clubId || deleteField(),
    teamId: details.teamId || deleteField(),
    updatedAt: Timestamp.now(),
  });
}

/**
 * Links (or unlinks) one bracket team name to a real Nexus club/team, after
 * the tournament already exists — e.g. a bracket built from typed-in names
 * rather than an imported Tournament Registration (see
 * CreateStandaloneTournament's "Import from registration" step, the only
 * other place linkedTeams gets populated). Only a linked team with a teamId
 * can later be synced into that team's Stats tab via
 * finalizeStandaloneTournamentStats.
 */
export async function setTournamentTeamLink(
  tournamentId: string,
  teamName: string,
  link: { clubId: string; teamId?: string } | null
): Promise<void> {
  await updateDoc(doc(db, 'tournaments', tournamentId), {
    [`linkedTeams.${teamName}`]: link ?? deleteField(),
    updatedAt: Timestamp.now(),
  });
}

export async function deleteStandaloneTournament(tournamentId: string): Promise<void> {
  await deleteDoc(doc(db, 'tournaments', tournamentId));
}

/** Backfills a TV short code for a tournament created before shortCode existed. */
export async function ensureTvShortCode(tournamentId: string): Promise<string> {
  const shortCode = await createTvShortCode(tournamentId);
  await updateDoc(doc(db, 'tournaments', tournamentId), { shortCode });
  return shortCode;
}

// ==================== Tournament formats ====================

export async function getTournamentFormats(): Promise<TournamentFormat[]> {
  const snap = await getDocs(query(collection(db, 'tournamentFormats'), orderBy('createdAt', 'asc')));
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as TournamentFormat));
}

export async function addCustomTournamentFormat(params: {
  name: string;
  description?: string;
  createdBy: string;
}): Promise<string> {
  const docRef = await addDoc(collection(db, 'tournamentFormats'), {
    key: 'custom',
    name: params.name,
    ...(params.description ? { description: params.description } : {}),
    isCustom: true,
    createdBy: params.createdBy,
    createdAt: Timestamp.now(),
  });
  return docRef.id;
}

export async function deleteCustomTournamentFormat(formatId: string): Promise<void> {
  await deleteDoc(doc(db, 'tournamentFormats', formatId));
}

// ==================== Cross-club tournament stats (Phase 4) ====================

const finalizeStandaloneTournamentStatsFn = httpsCallable<{ tournamentId: string }, { synced: number }>(
  functions,
  'finalizeStandaloneTournamentStats'
);

/**
 * Organizer-triggered: copies this tournament's completed, linked-team
 * matches into teamGameResults (see finalizeStandaloneTournamentStats,
 * Cloud Functions) so each linked club's own Stats tab picks them up.
 * Safe to re-run any time — e.g. after correcting a score post-finalization.
 */
export async function finalizeStandaloneTournamentStats(tournamentId: string): Promise<number> {
  const result = await finalizeStandaloneTournamentStatsFn({ tournamentId });
  return result.data.synced;
}
