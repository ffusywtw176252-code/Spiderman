import type { Timestamp } from 'firebase/firestore';

export type MediaType = 'none' | 'image' | 'video';
export type VideoProvider = 'none' | 'youtube' | 'vimeo' | 'mp4';
export type PostVisibility = 'public' | 'followers';
export type MessageType = 'text' | 'image' | 'voice' | 'link' | 'file';
export type TransferMode = 'none' | 'storage' | 'p2p';
export type MessageStatus = 'sent' | 'delivered' | 'seen';
export type FriendshipStatus = 'pending' | 'accepted' | 'declined';
export type NotificationType =
  | 'like'
  | 'comment'
  | 'follow'
  | 'friend_request'
  | 'friend_accept'
  | 'message';

export type SignalKind =
  | 'offer'
  | 'answer'
  | 'ice'
  | 'cancel'
  | 'ready'
  | 'file_meta';

export interface PublicProfile {
  uid: string;
  username: string;
  displayName: string;
  bio: string;
  photoUrl: string;
  coverUrl: string;
  website: string;
  location: string;
  followersCount: number;
  followingCount: number;
  postsCount: number;
  isOnline: boolean;
  lastSeenAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PrivateUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  notificationsEnabled: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Post {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorPhotoUrl: string;
  content: string;
  mediaType: MediaType;
  mediaUrl: string;
  videoProvider: VideoProvider;
  videoEmbedUrl: string;
  visibility: PostVisibility;
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  isCachedOffline?: boolean;
}

export interface PostComment {
  id: string;
  postId: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorPhotoUrl: string;
  content: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Follow {
  followerId: string;
  followingId: string;
  createdAt: Timestamp | null;
}

export interface Friendship {
  id: string;
  requesterId: string;
  recipientId: string;
  memberIds: [string, string];
  status: FriendshipStatus;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Conversation {
  id: string;
  memberIds: [string, string];
  lastMessageText: string;
  lastMessageType: 'none' | MessageType;
  lastMessageSenderId: string;
  lastMessageAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  type: MessageType;
  text: string;
  mediaUrl: string;
  mediaMime: string;
  mediaSize: number;
  mediaDuration: number;
  fileName: string;
  transferMode: TransferMode;
  linkUrl: string;
  linkTitle: string;
  linkDomain: string;
  status: MessageStatus;
  createdAt: Timestamp | null;
  isLocalCacheOnly?: boolean;
  localObjectUrl?: string;
}

export interface WebRTCSignal {
  id: string;
  conversationId: string;
  fromUid: string;
  toUid: string;
  transferId: string;
  kind: SignalKind;
  payload: string;
  createdAt: Timestamp | null;
}

export interface AppNotification {
  id: string;
  recipientId: string;
  actorId: string;
  actorName: string;
  actorUsername: string;
  actorPhotoUrl: string;
  type: NotificationType;
  targetId: string;
  message: string;
  isRead: boolean;
  createdAt: Timestamp | null;
}

export interface P2PTransferState {
  transferId: string;
  conversationId: string;
  direction: 'send' | 'receive';
  fileName: string;
  fileSize: number;
  mimeType: string;
  bytesTransferred: number;
  progress: number;
  status: 'connecting' | 'transferring' | 'completed' | 'fallback' | 'cancelled' | 'failed';
  error?: string;
  downloadUrl?: string;
}

export type AppTab = 'feed' | 'explore' | 'messages' | 'notifications' | 'profile';
