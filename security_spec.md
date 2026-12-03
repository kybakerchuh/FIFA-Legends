# Security Specification — OST Legends Mini-Football

## 1. Data Invariants
1. A `UserProfile` document at `/users/{userId}` can only be read, created, or updated by the authenticated, email-verified user whose `request.auth.uid == userId`. Listing `/users` is strictly forbidden.
2. A `LeaderboardEntry` document at `/leaderboard/{userId}` contains zero PII (no email, phone, or address) and can only be created or updated by `request.auth.uid == userId` with verified email.
3. All numeric counters (`correctCount`, `incorrectCount`, `coins`, `matchesPlayed`, `matchesWon`, `goalsScored`, `score`, `accuracy`, `trophiesCount`) are bounded integers preventing overflow or negative tampering.
4. `createdAt` on `/users/{userId}` is immutable and set strictly via `request.time`. `updatedAt` must equal `request.time` on every write.
5. `uid` inside documents is immutable and must match `request.auth.uid` and the valid document ID regex `^[a-zA-Z0-9_\\-]+$`.
6. Bounded lists (`unlockedKits.size() <= 20`, `trophies.size() <= 30`) prevent Denial-of-Wallet storage exhaustion.

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. **Identity Spoofing on Create**: User `alice` tries to create `/users/bob` with `uid: "bob"`.
2. **UID Field Mismatch**: User `alice` creates `/users/alice` with `uid: "bob"`.
3. **Ghost Field Injection (Shadow Write)**: User `alice` writes `/users/alice` adding `isAdmin: true`.
4. **Email PII Leak on Leaderboard**: User `alice` writes `/leaderboard/alice` adding `email: "alice@example.com"`.
5. **Unverified Email Write**: User with `email_verified: false` attempts to write `/leaderboard/alice`.
6. **Negative Counter Tampering**: User `alice` sets `incorrectCount: -50` or `score: -10`.
7. **ID Poisoning**: Attempt write to `/users/${'a'.repeat(500)}`.
8. **Timestamp Forgery**: User `alice` supplies client timestamp `createdAt: Timestamp.fromMillis(1000)` instead of `serverTimestamp()`.
9. **Immortal Field Mutation**: User `alice` attempts to modify `createdAt` or `uid` on update.
10. **Array Exhaustion**: User `alice` writes `trophies` with 100 strings (`> 30` cap).
11. **User Collection Scraping**: User `alice` executes `getDocs(collection(db, 'users'))` (`allow list` denied).
12. **Cross-User Leaderboard Tampering**: User `alice` attempts to overwrite `/leaderboard/bob`.
13. **H2H Room Listing / Scraping**: User `alice` executes `getDocs(collection(db, 'h2h_rooms'))` (`allow list` denied).
14. **H2H Opponent Acceptance Forgery**: Host tries to update `gate.guestAccepted = true` or Guest tries to update `gate.hostAccepted = true` (`HostGateRespond` / `GuestGateRespond` isolate opponent fields).
15. **H2H Finished Room Re-open**: Participant attempts to update an `h2h_rooms` doc after `status == 'finished'` (Terminal State Locking).
16. **H2H Cross-Peer Relay Tampering**: Guest tries to overwrite `hostRelay` or Host tries to overwrite `guestRelay`, or an outsider tries to enable `status: 'relay'`.
17. **H2H Ack Subcollection Spoofing & List Scraping**: Non-participant attempts `get` or `list` on `/h2h_rooms/{roomCode}/acks/{ackId}`, or Guest tries to write `${roundId}_host` with `role: 'host'` (Master Gate `get()` enforces parent room membership and role-matched `ackId`).
18. **H2H Relay Subcollection Cross-Peer Spoofing & List Scraping**: Non-participant attempts `get` or `list` on `/h2h_rooms/{roomCode}/relay/{peerId}`, Guest tries to write `/relay/host`, Host tries to write `/relay/guest`, or either participant writes `/relay/{peerId}` when parent room `status != 'relay'` (Master Gate `get()` enforces `status == 'relay'`, UID role matching, and `allow list: if false`).

