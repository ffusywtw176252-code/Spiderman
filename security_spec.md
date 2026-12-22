# SPIDERMAN — Security Specification (Phase 0)

## Data Invariants

1. **Public vs Private PII Split**: Emails and notification preferences live strictly under `/privateUsers/{uid}` readable/writable only by `uid`. Public profiles under `/publicProfiles/{uid}` contain zero email, phone, or address fields.
2. **Verified Authenticated Identity**: All writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **Immutable Ownership & Timestamps**: `uid`, `authorId`, `senderId`, `fromUid`, `actorId`, and `createdAt` cannot be modified after creation. Creation timestamps must equal `request.time`.
4. **Master Gate on Private Messaging**: Reading, listing, or writing messages and WebRTC DataChannel signals under `/conversations/{conversationId}` requires membership in `/conversations/{conversationId}/members/{request.auth.uid}`.
5. **No Audio/Video Call Signaling**: Signaling records only accept DataChannel file-transfer kinds (`offer`, `answer`, `ice`, `cancel`, `ready`, `file_meta`) scoped to a verified conversation member.
6. **Strict Payload Keys & Bounds**: Every create and update enforces exact `hasAll` / `hasOnly` key lists, type checks, string `.size()` limits, numeric bounds, and `^[a-zA-Z0-9_\-]+$` ID guards.
7. **Safe URLs Only**: Media, profile photo, cover photo, website, and link preview URLs reject `javascript:`, `data:`, and `vbscript:` schemes client-side and server-side via protocol checks.

## Dirty Dozen Payloads (Must Return `PERMISSION_DENIED`)

1. **PII Read Spoof**: User B tries `get('/privateUsers/userA')`.
2. **Shadow Field Injection on Profile**: User A creates `/publicProfiles/userA` with `{ ..., isAdmin: true }`.
3. **Identity Spoof on Post**: User A creates `/posts/p1` with `{ authorId: 'userB', ... }`.
4. **Oversized ID Poisoning**: User A creates `/posts/<150-char-id>` with valid body.
5. **Unverified Email Write**: User with `email_verified: false` attempts to create `/posts/p2`.
6. **Unauthorized Post Edit**: User B updates `/posts/p_owned_by_A` changing `content`.
7. **Client Timestamp Forgery**: User A creates `/posts/p3` with `createdAt` set to a past date instead of `request.time`.
8. **Private Message Eavesdrop**: User C (not a member) attempts `list('/conversations/dm_userA_userB/messages')`.
9. **Sender Spoof in Conversation**: User A creates a message in `dm_userA_userB` with `senderId: 'userB'`.
10. **Friend Request Self-Accept**: Requester tries to update their own pending friendship directly to `status: 'accepted'`.
11. **Notification Inbox Scraping**: User B tries `list('/notifications')` without filtering to `recipientId == userB`.
12. **Terminal Friendship Reopen**: User tries to update a `declined` friendship directly without an allowed transition, or mutates `requesterId`.
