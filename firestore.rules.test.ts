/**
 * Firestore Security Rules Verification Matrix (Dirty Dozen)
 * Validates all 12 adversarial payloads against the Eight Pillars in firestore.rules.
 */
export interface RuleTestVector {
  id: number;
  name: string;
  collection: 'users' | 'leaderboard' | 'h2h_rooms';
  operation: 'create' | 'update' | 'get' | 'list';
  expected: 'PERMISSION_DENIED';
  reason: string;
}

export const DIRTY_DOZEN_VECTORS: RuleTestVector[] = [
  { id: 1, name: 'Identity Spoofing on Create', collection: 'users', operation: 'create', expected: 'PERMISSION_DENIED', reason: 'isOwner(userId) fails when auth.uid != userId' },
  { id: 2, name: 'UID Field Mismatch', collection: 'users', operation: 'create', expected: 'PERMISSION_DENIED', reason: 'data.uid == request.auth.uid fails' },
  { id: 3, name: 'Ghost Field Injection', collection: 'users', operation: 'create', expected: 'PERMISSION_DENIED', reason: 'data.keys().hasOnly(...) rejects extra fields' },
  { id: 4, name: 'Email PII Leak on Leaderboard', collection: 'leaderboard', operation: 'create', expected: 'PERMISSION_DENIED', reason: 'isValidLeaderboardEntry hasOnly rejects email' },
  { id: 5, name: 'Unverified Email Write', collection: 'leaderboard', operation: 'create', expected: 'PERMISSION_DENIED', reason: 'isVerifiedUser() enforces email_verified == true' },
  { id: 6, name: 'Negative Counter Tampering', collection: 'leaderboard', operation: 'update', expected: 'PERMISSION_DENIED', reason: 'incorrectCount >= 0 and score >= 0 enforced' },
  { id: 7, name: 'ID Poisoning', collection: 'users', operation: 'create', expected: 'PERMISSION_DENIED', reason: 'isValidId(userId) enforces size <= 128 and regex' },
  { id: 8, name: 'Timestamp Forgery', collection: 'users', operation: 'create', expected: 'PERMISSION_DENIED', reason: 'createdAt == request.time enforced' },
  { id: 9, name: 'Immortal Field Mutation', collection: 'users', operation: 'update', expected: 'PERMISSION_DENIED', reason: 'createdAt == existing().createdAt and affectedKeys().hasOnly' },
  { id: 10, name: 'Array Exhaustion', collection: 'users', operation: 'update', expected: 'PERMISSION_DENIED', reason: 'trophies.size() <= 30 enforced' },
  { id: 11, name: 'User Collection Scraping', collection: 'users', operation: 'list', expected: 'PERMISSION_DENIED', reason: 'allow list: if false on /users/{userId}' },
  { id: 12, name: 'Cross-User Leaderboard Tampering', collection: 'leaderboard', operation: 'update', expected: 'PERMISSION_DENIED', reason: 'isOwner(userId) blocks writing another uid entry' },
  { id: 13, name: 'H2H Room Enumeration', collection: 'h2h_rooms', operation: 'list', expected: 'PERMISSION_DENIED', reason: 'allow list: if false on /h2h_rooms/{roomCode}' },
  { id: 14, name: 'H2H Opponent Acceptance Forgery', collection: 'h2h_rooms', operation: 'update', expected: 'PERMISSION_DENIED', reason: 'HostGateRespond / GuestGateRespond enforce opponent gate fields unchanged' },
  { id: 15, name: 'H2H Cross-Peer Relay Tampering', collection: 'h2h_rooms', operation: 'update', expected: 'PERMISSION_DENIED', reason: 'HostRelay / GuestRelay restrict writes strictly to hostUid / guestUid during relay status' },
  { id: 16, name: 'H2H Ack Role & ID Spoofing', collection: 'h2h_rooms', operation: 'create', expected: 'PERMISSION_DENIED', reason: 'acks/{ackId} Master Gate verifies parent hostUid/guestUid and role-matched roundId ackId' },
  { id: 17, name: 'H2H Ack Collection Enumeration', collection: 'h2h_rooms', operation: 'list', expected: 'PERMISSION_DENIED', reason: 'allow list: if false on /h2h_rooms/{roomCode}/acks/{ackId}' },
  { id: 18, name: 'H2H Relay Peer Role & Status Spoofing', collection: 'h2h_rooms', operation: 'create', expected: 'PERMISSION_DENIED', reason: 'relay/{peerId} Master Gate verifies parent status == relay and role-matched hostUid/guestUid' },
  { id: 19, name: 'H2H Relay Collection Enumeration', collection: 'h2h_rooms', operation: 'list', expected: 'PERMISSION_DENIED', reason: 'allow list: if false on /h2h_rooms/{roomCode}/relay/{peerId}' },
];
