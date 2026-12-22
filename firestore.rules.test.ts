/**
 * SPIDERMAN — Firestore Security Rules TDD Spec (Dirty Dozen)
 * Run with Firebase Local Emulator & @firebase/rules-unit-testing:
 *   firebase emulators:exec --only firestore "npx vitest run firestore.rules.test.ts"
 */

export const DIRTY_DOZEN_PAYLOADS = [
  { name: '1. PII Read Spoof', path: 'privateUsers/userA', op: 'get', actor: 'userB', expect: 'PERMISSION_DENIED' },
  { name: '2. Shadow Field Injection on Profile', path: 'publicProfiles/userA', op: 'create', actor: 'userA', payload: { isAdmin: true }, expect: 'PERMISSION_DENIED' },
  { name: '3. Identity Spoof on Post', path: 'posts/p1', op: 'create', actor: 'userA', payload: { authorId: 'userB' }, expect: 'PERMISSION_DENIED' },
  { name: '4. Oversized ID Poisoning', path: `posts/${'x'.repeat(150)}`, op: 'create', actor: 'userA', expect: 'PERMISSION_DENIED' },
  { name: '5. Unverified Email Write', path: 'posts/p2', op: 'create', actor: 'unverifiedUser', expect: 'PERMISSION_DENIED' },
  { name: '6. Unauthorized Post Edit', path: 'posts/p_owned_by_A', op: 'update', actor: 'userB', payload: { content: 'hacked' }, expect: 'PERMISSION_DENIED' },
  { name: '7. Client Timestamp Forgery', path: 'posts/p3', op: 'create', actor: 'userA', payload: { createdAt: '2020-01-01T00:00:00Z' }, expect: 'PERMISSION_DENIED' },
  { name: '8. Private Message Eavesdrop', path: 'conversations/dm_userA_userB/messages', op: 'list', actor: 'userC', expect: 'PERMISSION_DENIED' },
  { name: '9. Sender Spoof in Conversation', path: 'conversations/dm_userA_userB/messages/m1', op: 'create', actor: 'userA', payload: { senderId: 'userB' }, expect: 'PERMISSION_DENIED' },
  { name: '10. Friend Request Self-Accept', path: 'friendships/userA_userB', op: 'update', actor: 'userA', payload: { status: 'accepted' }, expect: 'PERMISSION_DENIED' },
  { name: '11. Notification Inbox Scraping', path: 'notifications', op: 'list', actor: 'userB', expect: 'PERMISSION_DENIED' },
  { name: '12. Terminal Friendship Reopen', path: 'friendships/userA_userB', op: 'update', actor: 'userB', payload: { status: 'pending' }, expect: 'PERMISSION_DENIED' },
] as const;
