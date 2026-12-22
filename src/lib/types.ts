export type AppTab = 'home' | 'friend' | 'message' | 'settings';
export type ProfileVisibility = 'public' | 'friends' | 'private';
export type FriendshipStatus = 'pending_in' | 'pending_out' | 'accepted' | 'declined';
export type MediaKind = 'post' | 'avatar' | 'cover' | 'message_photo' | 'message_audio';
export type MessageType = 'text' | 'photo' | 'link' | 'voice';

export interface AuthUserSession {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  emailVerified: boolean;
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
  allowFriendRequests: boolean;
  showActivityStatus: boolean;
  notificationsEnabled: boolean;
  seeded: boolean;
  updatedAt: number;
}

export interface LocalPost {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatarMediaId: string | null;
  content: string;
  mediaId: string | null;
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
  bio: string;
  photoURL: string;
  updatedAt: number;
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
}

export interface RealtimePendingInboxItem {
  conversationId: string;
  senderId: string;
  msgId: string;
  type: MessageType;
  createdAt: number;
  hasMedia: boolean;
}
