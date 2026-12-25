export type AppTab = 'home' | 'friend' | 'message' | 'settings';
export type ProfileVisibility = 'public' | 'friends' | 'private';
export type PostPrivacy = 'public' | 'friends' | 'only_me';
export type PostStorageBucket = PostPrivacy | 'legacy';
export type FriendshipStatus = 'pending_in' | 'pending_out' | 'accepted' | 'declined';
export type MediaKind = 'post' | 'avatar' | 'cover' | 'message_photo' | 'message_audio';
export type MessageType = 'text' | 'photo' | 'link' | 'voice';
export type MusicProviderId = 'jamendo' | 'audius';
export type MusicSource = MusicProviderId | 'upload';

export interface PostMusicAttachment {
  source: MusicSource;
  trackId: string;
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  streamUrl: string;
  storagePath?: string;
  mimeType?: string;
  durationSec?: number;
  licenseName?: string;
  licenseUrl?: string;
  attributionUrl?: string;
  downloadAllowed?: boolean;
  rightsConfirmed?: boolean;
}

export interface MusicTrackResult {
  id: string;
  provider: MusicProviderId;
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  streamUrl: string;
  durationSec: number;
  licenseName: string;
  licenseUrl: string;
  attributionUrl: string;
  downloadAllowed: boolean;
}

export interface MusicConfigStatus {
  configured: boolean;
  provider: MusicProviderId | null;
  connected: boolean;
  isAdmin: boolean;
  userEmailVerified?: boolean;
  source?: 'env' | 'admin' | 'none';
  keyPreview?: string | null;
  updatedAt?: number | null;
  lastTestedAt?: number | null;
  lastError?: string | null;
  persistent?: boolean;
  envOverrideActive?: boolean;
}

export interface AuthUserSession {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  emailVerified: boolean;
  providerIds: string[];
}

export interface LocalProfile {
  id: string;
  displayName: string;
  username: string;
  bio: string;
  location: string;
  avatarMediaId: string | null;
  avatarRemoteUrl?: string;
  coverMediaId: string | null;
  isSelf: boolean;
  isDemo: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface LocalSettings {
  key: 'app_settings';
  selfProfileId: string;
  profileVisibility: ProfileVisibility;
  postPrivacy?: PostPrivacy;
  allowFriendRequests: boolean;
  showActivityStatus: boolean;
  notificationsEnabled: boolean;
  pushNotificationsEnabled?: boolean;
  messageNotificationsEnabled?: boolean;
  callNotificationsEnabled?: boolean;
  notificationSoundEnabled?: boolean;
  screenshotProtection?: boolean;
  seeded: boolean;
  updatedAt: number;
}

export interface LocalPost {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatarMediaId: string | null;
  authorPhotoURL?: string | null;
  title?: string;
  description?: string;
  content: string;
  mediaId: string | null;
  privacy?: PostPrivacy;
  storageBucket?: PostStorageBucket;
  music?: PostMusicAttachment | null;
  remoteSynced?: boolean;
  isLiked: boolean;
  likesCount: number;
  commentsCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface LocalComment {
  id: string;
  postId: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatarMediaId: string | null;
  content: string;
  createdAt: number;
  updatedAt: number;
}

export interface LocalFriendship {
  id: string;
  peerProfileId: string;
  status: FriendshipStatus;
  note: string;
  createdAt: number;
  updatedAt: number;
}

export interface LocalFriendEntry {
  friendship: LocalFriendship;
  profile: LocalProfile;
}

export interface LocalConversation {
  id: string;
  peerProfileId: string;
  lastMessageText: string;
  lastMessageType: MessageType;
  lastMessageAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface LocalConversationEntry {
  conversation: LocalConversation;
  peer: LocalProfile;
}

export type MessageDeliveryStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface LocalMessage {
  id: string;
  conversationId: string;
  senderId: string;
  recipientId?: string;
  type: MessageType;
  text: string;
  linkUrl: string | null;
  linkHost: string | null;
  linkTitle: string | null;
  mediaId: string | null;
  audioDurationSec: number | null;
  deliveryStatus?: MessageDeliveryStatus;
  errorReason?: string | null;
  remoteSynced?: boolean;
  deliveredAt?: number | null;
  readAt?: number | null;
  forwarded?: boolean;
  forwardedFrom?: string | null;
  deletedForEveryone?: boolean;
  deletedAt?: number | null;
  deletedBy?: string | null;
  createdAt: number;
}

export interface LocalMediaRecord {
  id: string;
  blob: Blob;
  mimeType: string;
  size: number;
  kind: MediaKind;
  createdAt: number;
}

export interface RealtimeUserProfile {
  uid: string;
  displayName: string;
  username: string;
  searchName: string;
  email?: string;
  bio: string;
  location?: string;
  photoURL: string;
  hasAvatar?: boolean;
  avatarVersion?: number;
  hasCover?: boolean;
  coverVersion?: number;
  profileVisibility?: ProfileVisibility;
  allowFriendRequests?: boolean;
  postPrivacy?: PostPrivacy;
  screenshotProtection?: boolean;
  profileTheme?: ProfileThemeId;
  createdAt?: number;
  updatedAt: number;
}

export interface RealtimeUserProfileDetails {
  bio?: string;
  location?: string;
  updatedAt: number;
}

export interface RealtimeUserMediaRecord {
  mimeType: string;
  size: number;
  chunkCount: number;
  version: number;
  updatedAt: number;
  chunks?: Record<string, string> | string[];
}

export interface RealtimeFriendRequest {
  fromUid: string;
  toUid: string;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: number;
  updatedAt: number;
}

export interface RealtimeFriend {
  friendUid: string;
  since: number;
  conversationId: string;
}

export interface RealtimeConversationMeta {
  participants: Record<string, boolean>;
  createdAt?: number;
  lastMessageId?: string;
  lastMessageText?: string;
  lastMessageType?: MessageType;
  lastMessageAt?: number;
  lastSenderId?: string;
}

export interface RealtimeMessageRecord {
  id: string;
  conversationId: string;
  senderId: string;
  recipientId: string;
  type: MessageType;
  text: string;
  linkUrl: string | null;
  linkHost: string | null;
  linkTitle: string | null;
  mimeType: string | null;
  mediaSize: number | null;
  mediaChunks: number | null;
  audioDurationSec: number | null;
  encKey: string | null;
  encIv: string | null;
  status: 'sent' | 'delivered' | 'read';
  createdAt: number;
  deliveredAt: number | null;
  readAt: number | null;
  forwarded?: boolean;
  forwardedFrom?: string | null;
  deletedForEveryone?: boolean;
  deletedAt?: number | null;
  deletedBy?: string | null;
}

export interface RealtimePendingInboxItem {
  conversationId: string;
  senderId: string;
  msgId: string;
  type: MessageType;
  createdAt: number;
  hasMedia: boolean;
}

export interface RealtimePostRecord {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorPhotoURL: string;
  title: string;
  description: string;
  content: string;
  hasPhoto: boolean;
  mimeType: string | null;
  mediaSize: number | null;
  mediaChunks: number | null;
  privacy?: PostPrivacy;
  storageBucket?: PostStorageBucket;
  music?: PostMusicAttachment | null;
  createdAt: number;
  updatedAt: number;
}

export type PremiumPlanId = 'monthly' | 'six_months' | 'yearly';
export type ApplicationStatus = 'pending' | 'approved' | 'rejected';
export type MembershipStatus = 'active' | 'expired' | 'revoked';
export type ProfileThemeId = 'obsidian' | 'midnight' | 'crimson' | 'graphite' | 'gold';

export interface PlatformBadgeRecord {
  uid: string;
  isSuperAdmin?: boolean;
  verified?: boolean;
  verifiedAt?: number;
  verifiedLabel?: string;
  premium?: boolean;
  premiumPlan?: PremiumPlanId | '';
  premiumExpiresAt?: number;
  suspended?: boolean;
  updatedAt: number;
}

export interface UserSuspensionRecord {
  suspended: boolean;
  reason?: string;
  updatedAt: number;
}

export interface PlatformConfigRecord {
  pricing: {
    monthly: number;
    sixMonths: number;
    yearly: number;
  };
  benefits: string[];
  paymentMethodsText: string;
  verificationSettings: {
    enabled: boolean;
    feeUsd: number;
    requirements: string;
    policyText: string;
  };
  announcement: {
    enabled: boolean;
    title: string;
    body: string;
    updatedAt: number;
  };
  updatedAt: number;
}

export interface BannerAdRecord {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  hasImage: boolean;
  linkUrl: string;
  startDate: number;
  endDate: number;
  active: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface BannerAdMetrics {
  impressions: number;
  clicks: number;
}

export interface PremiumApplicationRecord {
  id: string;
  userId: string;
  username: string;
  email: string;
  plan: PremiumPlanId;
  amountUsd: number;
  durationDays: number;
  paymentMethod: string;
  transactionId: string;
  hasScreenshot: boolean;
  status: ApplicationStatus;
  rejectReason?: string;
  createdAt: number;
  updatedAt: number;
  reviewedAt?: number;
}

export interface VerificationApplicationRecord {
  id: string;
  userId: string;
  username: string;
  email: string;
  paymentMethod: string;
  transactionId: string;
  note?: string;
  hasScreenshot: boolean;
  status: ApplicationStatus;
  rejectReason?: string;
  createdAt: number;
  updatedAt: number;
  reviewedAt?: number;
}

export interface MembershipRecord {
  uid: string;
  plan: PremiumPlanId;
  amountUsd?: number;
  status: MembershipStatus;
  startedAt: number;
  expiresAt: number;
  updatedAt: number;
}

export interface UserNotificationRecord {
  id: string;
  type?: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: number;
}

export interface ReportRecord {
  id: string;
  reporterUid: string;
  targetType: 'user' | 'post';
  targetId: string;
  targetLabel?: string;
  reason: string;
  details?: string;
  status: 'open' | 'resolved' | 'dismissed';
  createdAt: number;
  resolvedAt?: number;
}

export interface AdminLogRecord {
  id: string;
  action: string;
  targetId?: string;
  targetLabel?: string;
  details: string;
  actorEmail: string;
  createdAt: number;
}

export interface PresenceRecord {
  online: boolean;
  lastActiveAt: number;
}

export interface RealtimeCommentRecord {
  id: string;
  postId: string;
  postAuthorId: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorPhotoURL: string;
  content: string;
  createdAt: number;
  updatedAt: number;
}

export type ReactionType = 'like' | 'love' | 'care' | 'haha' | 'wow' | 'sad' | 'angry';

export interface RealtimeReactionRecord {
  uid: string;
  type: ReactionType;
  displayName: string;
  username: string;
  photoURL: string;
  createdAt: number;
  updatedAt: number;
}

export type GroupPrivacy = 'public' | 'private';
export type GroupRole = 'admin' | 'member';

export interface GroupRecord {
  id: string;
  name: string;
  description: string;
  privacy: GroupPrivacy;
  requireApproval: boolean;
  hasPhoto: boolean;
  photoMimeType?: string | null;
  photoChunks?: number | null;
  memberCount: number;
  creatorId: string;
  createdAt: number;
  updatedAt: number;
}

export interface GroupMetaRecord {
  lastMessageText?: string;
  lastMessageType?: MessageType;
  lastMessageAt?: number;
  lastSenderName?: string;
}

export interface GroupMemberRecord {
  uid: string;
  role: GroupRole;
  joinedAt: number;
  addedBy: string;
}

export interface UserGroupEntry {
  groupId: string;
  name: string;
  privacy: GroupPrivacy;
  role: GroupRole;
  joinedAt: number;
}

export interface GroupJoinRequestRecord {
  uid: string;
  groupId: string;
  displayName: string;
  username: string;
  status: ApplicationStatus;
  createdAt: number;
  updatedAt: number;
}

export interface GroupMessageRecord {
  id: string;
  groupId: string;
  senderId: string;
  senderName: string;
  senderUsername: string;
  senderPhotoURL: string;
  type: MessageType;
  text: string;
  linkUrl: string | null;
  linkHost: string | null;
  linkTitle: string | null;
  hasMedia?: boolean;
  mimeType?: string | null;
  mediaSize?: number | null;
  mediaChunks?: number | null;
  audioDurationSec?: number | null;
  forwarded?: boolean;
  forwardedFrom?: string | null;
  deletedForEveryone?: boolean;
  deletedAt?: number | null;
  deletedBy?: string | null;
  createdAt: number;
}

export type CallStatus =
  | 'calling'
  | 'ringing'
  | 'accepted'
  | 'connecting'
  | 'connected'
  | 'rejected'
  | 'busy'
  | 'missed'
  | 'ended'
  | 'failed';

export interface CallSdpPayload {
  type: 'offer' | 'answer';
  sdp: string;
}

export interface CallIceCandidatePayload {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

export interface CallScreenShareState {
  active: boolean;
  sharerUid: string;
  updatedAt: number;
}

export interface CallRenegotiationPayload {
  fromUid: string;
  type: 'offer' | 'answer';
  sdp: string;
  seq: number;
  sharing: boolean;
  updatedAt: number;
}

export interface CallSessionRecord {
  id: string;
  callerUid: string;
  calleeUid: string;
  status: CallStatus;
  createdAt: number;
  connectedAt?: number;
  updatedAt: number;
  endedAt?: number;
  endedBy?: string;
  endReason?: string;
  offer?: CallSdpPayload;
  answer?: CallSdpPayload;
  screenShare?: CallScreenShareState;
  renegotiation?: CallRenegotiationPayload;
  callerCandidates?: Record<string, CallIceCandidatePayload>;
  calleeCandidates?: Record<string, CallIceCandidatePayload>;
}

export interface IncomingCallRecord {
  callId: string;
  callerUid: string;
  calleeUid: string;
  status: 'ringing' | 'busy' | 'missed' | 'rejected' | 'ended';
  createdAt: number;
}

export interface ActiveCallMarker {
  callId: string;
  peerUid: string;
  updatedAt: number;
}

export interface UserMusicTrack {
  id: string;
  ownerUid: string;
  title: string;
  artist?: string;
  downloadUrl: string;
  storagePath: string;
  mimeType: string;
  size: number;
  durationSec?: number;
  createdAt: number;
  updatedAt: number;
}

export interface NotificationSettingsRecord {
  pushEnabled: boolean;
  messageNotifications: boolean;
  callNotifications: boolean;
  soundEnabled: boolean;
  updatedAt: number;
}

export interface PushSubscriptionRef {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
  createdAt: number;
  updatedAt: number;
}

export interface NotificationEventRecord {
  id: string;
  type: 'message' | 'incoming_call';
  senderUid: string;
  recipientUid: string;
  convId?: string;
  callId?: string;
  createdAt: number;
}

export type CallHistoryOutcome =
  | 'connected'
  | 'missed'
  | 'rejected'
  | 'cancelled'
  | 'failed'
  | 'busy';

export interface CallHistoryRecord {
  callId: string;
  convId: string;
  callerUid: string;
  calleeUid: string;
  status: CallHistoryOutcome;
  startedAt: number;
  connectedAt: number | null;
  endedAt: number;
  durationSec: number;
  countedAsConnected: boolean;
  createdAt: number;
}
