import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { LeaderboardEntry, UserProfile } from '../types/game';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

testConnection();

export function createDefaultProfile(uid = 'guest', displayName = 'Guest Striker', photoURL?: string): UserProfile {
  return {
    uid,
    displayName: (displayName || 'Player').slice(0, 80),
    ...(photoURL ? { photoURL: photoURL.slice(0, 500) } : {}),
    correctCount: 0,
    incorrectCount: 0,
    streak: 0,
    bestStreak: 0,
    coins: 100,
    matchesPlayed: 0,
    matchesWon: 0,
    goalsScored: 0,
    careerTier: 0,
    careerMatchIndex: 0,
    equippedKit: 'emerald-home',
    unlockedKits: ['emerald-home'],
    trophies: [],
    squadUpgrades: { pace: 1, shooting: 1, passing: 1, defense: 1 },
    topicStats: {},
    weeklyLeague: {
      division: 'Rising',
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      gf: 0,
      ga: 0,
      points: 0,
    },
    tournamentState: {
      active: false,
      round: 0,
      wins: 0,
      cupName: 'FIFA LEGENDS Cup',
    },
  };
}

export function sanitizeProfileForSave(p: UserProfile, uid: string): Record<string, unknown> {
  const safeKits = p.unlockedKits.slice(0, 20);
  if (safeKits.length === 0) safeKits.push('emerald-home');
  const safeTrophies = p.trophies.slice(0, 30);

  const payload: Record<string, unknown> = {
    uid,
    displayName: (p.displayName || 'Player').slice(0, 80),
    correctCount: Math.max(0, Math.min(1000000, Math.round(p.correctCount))),
    incorrectCount: Math.max(0, Math.min(1000000, Math.round(p.incorrectCount))),
    streak: Math.max(0, Math.min(100000, Math.round(p.streak))),
    bestStreak: Math.max(0, Math.min(100000, Math.round(p.bestStreak))),
    coins: Math.max(0, Math.min(10000000, Math.round(p.coins))),
    matchesPlayed: Math.max(0, Math.min(100000, Math.round(p.matchesPlayed))),
    matchesWon: Math.max(0, Math.min(100000, Math.round(p.matchesWon))),
    goalsScored: Math.max(0, Math.min(1000000, Math.round(p.goalsScored))),
    careerTier: Math.max(0, Math.min(3, Math.round(p.careerTier))),
    careerMatchIndex: Math.max(0, Math.min(10, Math.round(p.careerMatchIndex))),
    equippedKit: (p.equippedKit || 'emerald-home').slice(0, 40),
    unlockedKits: safeKits,
    trophies: safeTrophies,
    squadUpgrades: {
      pace: Math.max(0, Math.min(10, Math.round(p.squadUpgrades.pace))),
      shooting: Math.max(0, Math.min(10, Math.round(p.squadUpgrades.shooting))),
      passing: Math.max(0, Math.min(10, Math.round(p.squadUpgrades.passing))),
      defense: Math.max(0, Math.min(10, Math.round(p.squadUpgrades.defense))),
    },
    topicStats: p.topicStats || {},
    weeklyLeague: {
      division: p.weeklyLeague.division,
      played: Math.max(0, Math.min(20, Math.round(p.weeklyLeague.played))),
      won: Math.max(0, Math.min(20, Math.round(p.weeklyLeague.won))),
      drawn: Math.max(0, Math.min(20, Math.round(p.weeklyLeague.drawn))),
      lost: Math.max(0, Math.min(20, Math.round(p.weeklyLeague.lost))),
      gf: Math.max(0, Math.min(500, Math.round(p.weeklyLeague.gf))),
      ga: Math.max(0, Math.min(500, Math.round(p.weeklyLeague.ga))),
      points: Math.max(0, Math.min(60, Math.round(p.weeklyLeague.points))),
    },
    tournamentState: {
      active: Boolean(p.tournamentState.active),
      round: Math.max(0, Math.min(4, Math.round(p.tournamentState.round))),
      wins: Math.max(0, Math.min(100, Math.round(p.tournamentState.wins))),
      cupName: (p.tournamentState.cupName || 'FIFA LEGENDS Cup').slice(0, 60),
    },
  };

  if (p.photoURL && p.photoURL.length <= 500) {
    payload.photoURL = p.photoURL;
  }

  return payload;
}

export function computeLeaderboardScore(p: UserProfile): { accuracy: number; score: number } {
  const total = p.correctCount + p.incorrectCount;
  const accuracy = total > 0 ? Math.round((p.correctCount / total) * 100) : 0;
  const score =
    p.correctCount * 100 +
    p.matchesWon * 150 +
    p.trophies.length * 250 +
    p.bestStreak * 30 -
    p.incorrectCount * 10;
  return { accuracy, score: Math.max(0, score) };
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export function subscribeAuth(cb: (user: User | null) => void) {
  return onAuthStateChanged(auth, cb);
}

export async function loadOrCreateUserProfile(user: User, localDraft?: UserProfile): Promise<UserProfile> {
  const userPath = `users/${user.uid}`;
  const docRef = doc(db, 'users', user.uid);
  let snap;
  try {
    snap = await getDoc(docRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  if (snap.exists()) {
    const data = snap.data() as UserProfile;
    return {
      ...createDefaultProfile(user.uid, user.displayName || 'Player', user.photoURL || undefined),
      ...data,
      uid: user.uid,
    };
  }

  const base = localDraft
    ? {
        ...localDraft,
        uid: user.uid,
        displayName: (user.displayName || localDraft.displayName || 'Player').slice(0, 80),
        ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 500) } : {}),
      }
    : createDefaultProfile(user.uid, user.displayName || 'Player', user.photoURL || undefined);

  const payload = {
    ...sanitizeProfileForSave(base, user.uid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(docRef, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, userPath);
  }

  await syncLeaderboardEntry(base, user.uid);
  return base;
}

export async function saveUserProfile(profile: UserProfile): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  const userPath = `users/${currentUser.uid}`;
  const docRef = doc(db, 'users', currentUser.uid);

  const payload = {
    ...sanitizeProfileForSave(profile, currentUser.uid),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(docRef, payload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, userPath);
  }

  await syncLeaderboardEntry(profile, currentUser.uid);
}

export async function syncLeaderboardEntry(profile: UserProfile, uid: string): Promise<void> {
  const lbPath = `leaderboard/${uid}`;
  const lbRef = doc(db, 'leaderboard', uid);
  const { accuracy, score } = computeLeaderboardScore(profile);

  const lbPayload: Record<string, unknown> = {
    uid,
    displayName: (profile.displayName || 'Player').slice(0, 80),
    correctCount: Math.max(0, Math.round(profile.correctCount)),
    incorrectCount: Math.max(0, Math.round(profile.incorrectCount)),
    accuracy,
    score,
    matchesWon: Math.max(0, Math.round(profile.matchesWon)),
    trophiesCount: Math.min(30, profile.trophies.length),
    division: profile.weeklyLeague.division,
    isPublic: true,
    updatedAt: serverTimestamp(),
  };

  if (profile.photoURL && profile.photoURL.length <= 500) {
    lbPayload.photoURL = profile.photoURL;
  }

  try {
    await setDoc(lbRef, lbPayload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, lbPath);
  }
}

export function subscribeLeaderboard(
  onData: (entries: LeaderboardEntry[]) => void,
  onError?: (err: Error) => void
) {
  const lbCol = collection(db, 'leaderboard');
  const q = query(
    lbCol,
    where('isPublic', '==', true),
    limit(100)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const rows: LeaderboardEntry[] = snapshot.docs
        .map((d) => d.data() as LeaderboardEntry)
        .sort((a, b) => b.score - a.score || b.accuracy - a.accuracy)
        .slice(0, 25);
      onData(rows);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'leaderboard');
      } catch (e) {
        if (onError && e instanceof Error) onError(e);
      }
    }
  );
}
