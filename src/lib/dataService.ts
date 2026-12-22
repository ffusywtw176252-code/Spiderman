import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase.ts';
import type {
  AppNotification,
  ChatMessage,
  Conversation,
  Friendship,
  MediaType,
  MessageType,
  NotificationType,
  Post,
  PostComment,
  PostVisibility,
  PrivateUser,
  PublicProfile,
  TransferMode,
  VideoProvider,
} from './types.ts';
import {
  extractFirstUrl,
  generateDefaultUsername,
  getUrlDomain,
  MAX_BIO_LEN,
  MAX_COMMENT_LEN,
  MAX_DISPLAY_NAME_LEN,
  MAX_LOCATION_LEN,
  MAX_MESSAGE_TEXT_LEN,
  MAX_POST_CONTENT_LEN,
  MAX_WEBSITE_LEN,
  sanitizeSafeUrl,
} from './validation.ts';
import {
  generateId,
  getConversationId,
  getFollowId,
  getFriendshipId,
  getSortedPair,
} from './utils.ts';

// ---------------------------------------------------------------------------
// Auth & Profiles
// ---------------------------------------------------------------------------
export async function ensureUserProfiles(user: User): Promise<{
  profile: PublicProfile;
  privateUser: PrivateUser;
}> {
  const pubRef = doc(db, 'publicProfiles', user.uid);
  const privRef = doc(db, 'privateUsers', user.uid);

  try {
    const [pubSnap, privSnap] = await Promise.all([getDoc(pubRef), getDoc(privRef)]);
    if (pubSnap.exists() && privSnap.exists()) {
      await updateDoc(pubRef, {
        isOnline: true,
        lastSeenAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {
        profile: pubSnap.data() as PublicProfile,
        privateUser: privSnap.data() as PrivateUser,
      };
    }

    const batch = writeBatch(db);
    let profile: PublicProfile;
    let privateUser: PrivateUser;

    if (!pubSnap.exists()) {
      let username = generateDefaultUsername(user.email, user.uid);
      const claimRef = doc(db, 'usernames', username);
      const claimSnap = await getDoc(claimRef);
      if (claimSnap.exists() && claimSnap.data().uid !== user.uid) {
        username = `${username.slice(0, 22)}_${Date.now().toString(36).slice(-5)}`;
      }
      const displayName = (user.displayName || 'SPIDERMAN Member')
        .trim()
        .slice(0, MAX_DISPLAY_NAME_LEN);
      const photoUrl = sanitizeSafeUrl(user.photoURL || '');

      const profileDoc = {
        uid: user.uid,
        username,
        displayName,
        bio: '',
        photoUrl,
        coverUrl: '',
        website: '',
        location: '',
        followersCount: 0,
        followingCount: 0,
        postsCount: 0,
        isOnline: true,
        lastSeenAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      batch.set(pubRef, profileDoc);
      batch.set(doc(db, 'usernames', username), {
        uid: user.uid,
        createdAt: serverTimestamp(),
      });
      profile = {
        ...profileDoc,
        lastSeenAt: null,
        createdAt: null,
        updatedAt: null,
      };
    } else {
      profile = pubSnap.data() as PublicProfile;
      batch.update(pubRef, {
        isOnline: true,
        lastSeenAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (!privSnap.exists()) {
      const privDoc = {
        uid: user.uid,
        email: (user.email || `${user.uid}@users.local`).slice(0, 254),
        emailVerified: Boolean(user.emailVerified),
        notificationsEnabled: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      batch.set(privRef, privDoc);
      privateUser = {
        ...privDoc,
        createdAt: null,
        updatedAt: null,
      };
    } else {
      privateUser = privSnap.data() as PrivateUser;
    }

    await batch.commit();
    const freshPub = await getDoc(pubRef);
    const freshPriv = await getDoc(privRef);
    return {
      profile: (freshPub.data() as PublicProfile) || profile,
      privateUser: (freshPriv.data() as PrivateUser) || privateUser,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `publicProfiles/${user.uid}`);
  }
}

export async function updatePresence(uid: string, isOnline: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'publicProfiles', uid), {
      isOnline,
      lastSeenAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal on tab close
  }
}

export async function fetchPublicProfile(uid: string): Promise<PublicProfile | null> {
  try {
    const snap = await getDoc(doc(db, 'publicProfiles', uid));
    return snap.exists() ? (snap.data() as PublicProfile) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `publicProfiles/${uid}`);
  }
}

export async function updateUserProfile(
  current: PublicProfile,
  updates: {
    displayName: string;
    username: string;
    bio: string;
    website: string;
    location: string;
    photoUrl?: string;
    coverUrl?: string;
  },
): Promise<PublicProfile> {
  const newUsername = updates.username.trim().toLowerCase();
  const displayName = updates.displayName.trim().slice(0, MAX_DISPLAY_NAME_LEN);
  const bio = updates.bio.trim().slice(0, MAX_BIO_LEN);
  const website = sanitizeSafeUrl(updates.website).slice(0, MAX_WEBSITE_LEN);
  const location = updates.location.trim().slice(0, MAX_LOCATION_LEN);
  const photoUrl = updates.photoUrl !== undefined ? sanitizeSafeUrl(updates.photoUrl) : current.photoUrl;
  const coverUrl = updates.coverUrl !== undefined ? sanitizeSafeUrl(updates.coverUrl) : current.coverUrl;

  const batch = writeBatch(db);

  if (newUsername !== current.username) {
    const newClaimRef = doc(db, 'usernames', newUsername);
    const existingClaim = await getDoc(newClaimRef);
    if (existingClaim.exists() && existingClaim.data().uid !== current.uid) {
      throw new Error('That username is already taken.');
    }
    batch.set(newClaimRef, { uid: current.uid, createdAt: serverTimestamp() });
    batch.delete(doc(db, 'usernames', current.username));
  }

  const pubRef = doc(db, 'publicProfiles', current.uid);
  batch.update(pubRef, {
    displayName,
    username: newUsername,
    bio,
    website,
    location,
    photoUrl,
    coverUrl,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    const updated = await getDoc(pubRef);
    return updated.data() as PublicProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `publicProfiles/${current.uid}`);
  }
}

export async function updateNotificationPreference(uid: string, enabled: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'privateUsers', uid), {
      notificationsEnabled: enabled,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `privateUsers/${uid}`);
  }
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
export async function emitNotification(
  actor: PublicProfile,
  recipientId: string,
  type: NotificationType,
  targetId: string,
  message: string,
): Promise<void> {
  if (!recipientId || recipientId === actor.uid) return;
  const id = generateId('ntf');
  try {
    await setDoc(doc(db, 'notifications', id), {
      id,
      recipientId,
      actorId: actor.uid,
      actorName: actor.displayName.slice(0, MAX_DISPLAY_NAME_LEN),
      actorUsername: actor.username,
      actorPhotoUrl: sanitizeSafeUrl(actor.photoUrl),
      type,
      targetId: targetId.slice(0, 128),
      message: message.slice(0, 240),
      isRead: false,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if recipient notification cannot be delivered
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      isRead: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

export async function markAllNotificationsRead(items: AppNotification[]): Promise<void> {
  const unread = items.filter((n) => !n.isRead).slice(0, 40);
  if (unread.length === 0) return;
  const batch = writeBatch(db);
  unread.forEach((item) => {
    batch.update(doc(db, 'notifications', item.id), { isRead: true });
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'notifications');
  }
}

// ---------------------------------------------------------------------------
// Posts, Likes, Comments
// ---------------------------------------------------------------------------
export async function createPost(
  author: PublicProfile,
  input: {
    content: string;
    mediaType: MediaType;
    mediaUrl: string;
    videoProvider: VideoProvider;
    videoEmbedUrl: string;
    visibility: PostVisibility;
  },
): Promise<Post> {
  const id = generateId('post');
  const postPayload = {
    id,
    authorId: author.uid,
    authorName: author.displayName.slice(0, MAX_DISPLAY_NAME_LEN),
    authorUsername: author.username,
    authorPhotoUrl: sanitizeSafeUrl(author.photoUrl),
    content: input.content.trim().slice(0, MAX_POST_CONTENT_LEN),
    mediaType: input.mediaType,
    mediaUrl: sanitizeSafeUrl(input.mediaUrl),
    videoProvider: input.videoProvider,
    videoEmbedUrl: sanitizeSafeUrl(input.videoEmbedUrl),
    visibility: input.visibility,
    likesCount: 0,
    commentsCount: 0,
    sharesCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'posts', id), postPayload);
  batch.update(doc(db, 'publicProfiles', author.uid), {
    postsCount: increment(1),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    const created = await getDoc(doc(db, 'posts', id));
    return created.data() as Post;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `posts/${id}`);
  }
}

export async function updatePost(
  postId: string,
  updates: {
    content: string;
    mediaType: MediaType;
    mediaUrl: string;
    videoProvider: VideoProvider;
    videoEmbedUrl: string;
    visibility: PostVisibility;
  },
): Promise<void> {
  try {
    await updateDoc(doc(db, 'posts', postId), {
      content: updates.content.trim().slice(0, MAX_POST_CONTENT_LEN),
      mediaType: updates.mediaType,
      mediaUrl: sanitizeSafeUrl(updates.mediaUrl),
      videoProvider: updates.videoProvider,
      videoEmbedUrl: sanitizeSafeUrl(updates.videoEmbedUrl),
      visibility: updates.visibility,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `posts/${postId}`);
  }
}

export async function deletePost(post: Post): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'posts', post.id));
  batch.update(doc(db, 'publicProfiles', post.authorId), {
    postsCount: increment(-1),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `posts/${post.id}`);
  }
}

export async function fetchPostsPage(
  pageSize = 12,
  cursor?: QueryDocumentSnapshot | null,
  authorId?: string,
): Promise<{ posts: Post[]; lastDoc: QueryDocumentSnapshot | null; hasMore: boolean }> {
  try {
    const constraints = authorId
      ? [
          where('authorId', '==', authorId),
          orderBy('createdAt', 'desc'),
          orderBy(documentId(), 'desc'),
          limit(pageSize),
        ]
      : [
          where('visibility', '==', 'public'),
          orderBy('createdAt', 'desc'),
          orderBy(documentId(), 'desc'),
          limit(pageSize),
        ];

    const q = cursor
      ? query(collection(db, 'posts'), ...constraints, startAfter(cursor))
      : query(collection(db, 'posts'), ...constraints);

    const snap = await getDocs(q);
    const posts = snap.docs.map((d) => d.data() as Post);
    return {
      posts,
      lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
      hasMore: snap.docs.length === pageSize,
    };
  } catch (error) {
    // Fallback without composite index when Firestore index is still building
    try {
      const fallbackQ = authorId
        ? query(collection(db, 'posts'), where('authorId', '==', authorId), limit(40))
        : query(collection(db, 'posts'), where('visibility', '==', 'public'), limit(40));
      const snap = await getDocs(fallbackQ);
      const sorted = snap.docs
        .map((d) => d.data() as Post)
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      return { posts: sorted, lastDoc: null, hasMore: false };
    } catch (innerErr) {
      handleFirestoreError(innerErr, OperationType.LIST, 'posts');
    }
  }
}

export async function checkIsPostLiked(postId: string, uid: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'posts', postId, 'likes', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function togglePostLike(
  post: Post,
  actor: PublicProfile,
  currentlyLiked: boolean,
): Promise<boolean> {
  const likeRef = doc(db, 'posts', post.id, 'likes', actor.uid);
  const postRef = doc(db, 'posts', post.id);
  const batch = writeBatch(db);

  if (currentlyLiked) {
    batch.delete(likeRef);
    batch.update(postRef, {
      likesCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(likeRef, {
      uid: actor.uid,
      postId: post.id,
      createdAt: serverTimestamp(),
    });
    batch.update(postRef, {
      likesCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    if (!currentlyLiked && post.authorId !== actor.uid) {
      void emitNotification(
        actor,
        post.authorId,
        'like',
        post.id,
        `${actor.displayName} liked your post.`,
      );
    }
    return !currentlyLiked;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `posts/${post.id}/likes/${actor.uid}`);
  }
}

export async function incrementPostShare(postId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'posts', postId), {
      sharesCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `posts/${postId}`);
  }
}

export async function fetchComments(postId: string): Promise<PostComment[]> {
  try {
    const q = query(
      collection(db, 'posts', postId, 'comments'),
      where('postId', '==', postId),
      orderBy('createdAt', 'asc'),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as PostComment);
  } catch {
    try {
      const snap = await getDocs(
        query(collection(db, 'posts', postId, 'comments'), where('postId', '==', postId), limit(100)),
      );
      return snap.docs
        .map((d) => d.data() as PostComment)
        .sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, `posts/${postId}/comments`);
    }
  }
}

export async function addComment(
  post: Post,
  author: PublicProfile,
  content: string,
): Promise<PostComment> {
  const id = generateId('cmt');
  const payload = {
    id,
    postId: post.id,
    authorId: author.uid,
    authorName: author.displayName.slice(0, MAX_DISPLAY_NAME_LEN),
    authorUsername: author.username,
    authorPhotoUrl: sanitizeSafeUrl(author.photoUrl),
    content: content.trim().slice(0, MAX_COMMENT_LEN),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'posts', post.id, 'comments', id), payload);
  batch.update(doc(db, 'posts', post.id), {
    commentsCount: increment(1),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    if (post.authorId !== author.uid) {
      void emitNotification(
        author,
        post.authorId,
        'comment',
        post.id,
        `${author.displayName} commented on your post.`,
      );
    }
    const created = await getDoc(doc(db, 'posts', post.id, 'comments', id));
    return created.data() as PostComment;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `posts/${post.id}/comments/${id}`);
  }
}

export async function deleteComment(postId: string, commentId: string): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'posts', postId, 'comments', commentId));
  batch.update(doc(db, 'posts', postId), {
    commentsCount: increment(-1),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `posts/${postId}/comments/${commentId}`);
  }
}

// ---------------------------------------------------------------------------
// Follows & Friendships
// ---------------------------------------------------------------------------
export async function checkIsFollowing(followerId: string, followingId: string): Promise<boolean> {
  if (followerId === followingId) return false;
  try {
    const snap = await getDoc(doc(db, 'follows', getFollowId(followerId, followingId)));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function toggleFollow(
  actor: PublicProfile,
  targetUid: string,
  currentlyFollowing: boolean,
): Promise<boolean> {
  if (actor.uid === targetUid) return false;
  const followId = getFollowId(actor.uid, targetUid);
  const followRef = doc(db, 'follows', followId);
  const batch = writeBatch(db);

  if (currentlyFollowing) {
    batch.delete(followRef);
    batch.update(doc(db, 'publicProfiles', actor.uid), {
      followingCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'publicProfiles', targetUid), {
      followersCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(followRef, {
      followerId: actor.uid,
      followingId: targetUid,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'publicProfiles', actor.uid), {
      followingCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'publicProfiles', targetUid), {
      followersCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    if (!currentlyFollowing) {
      void emitNotification(
        actor,
        targetUid,
        'follow',
        actor.uid,
        `${actor.displayName} started following you.`,
      );
    }
    return !currentlyFollowing;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `follows/${followId}`);
  }
}

export async function fetchFriendship(uidA: string, uidB: string): Promise<Friendship | null> {
  const id = getFriendshipId(uidA, uidB);
  try {
    const snap = await getDoc(doc(db, 'friendships', id));
    return snap.exists() ? (snap.data() as Friendship) : null;
  } catch {
    return null;
  }
}

export async function sendFriendRequest(actor: PublicProfile, recipientId: string): Promise<Friendship> {
  const id = getFriendshipId(actor.uid, recipientId);
  const memberIds = getSortedPair(actor.uid, recipientId);
  const ref = doc(db, 'friendships', id);
  try {
    await setDoc(ref, {
      id,
      requesterId: actor.uid,
      recipientId,
      memberIds,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void emitNotification(
      actor,
      recipientId,
      'friend_request',
      id,
      `${actor.displayName} sent you a friend request.`,
    );
    const snap = await getDoc(ref);
    return snap.data() as Friendship;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `friendships/${id}`);
  }
}

export async function respondFriendRequest(
  actor: PublicProfile,
  friendship: Friendship,
  decision: 'accepted' | 'declined',
): Promise<void> {
  const ref = doc(db, 'friendships', friendship.id);
  try {
    await updateDoc(ref, {
      status: decision,
      updatedAt: serverTimestamp(),
    });
    if (decision === 'accepted') {
      void emitNotification(
        actor,
        friendship.requesterId,
        'friend_accept',
        friendship.id,
        `${actor.displayName} accepted your friend request.`,
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `friendships/${friendship.id}`);
  }
}

export async function removeFriendship(friendshipId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'friendships', friendshipId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `friendships/${friendshipId}`);
  }
}

// ---------------------------------------------------------------------------
// Conversations & Private Messages (NO audio/video calling)
// ---------------------------------------------------------------------------
export async function getOrCreateConversation(
  myUid: string,
  otherUid: string,
): Promise<Conversation> {
  const id = getConversationId(myUid, otherUid);
  const convRef = doc(db, 'conversations', id);
  try {
    const existing = await getDoc(convRef);
    if (existing.exists()) {
      return existing.data() as Conversation;
    }

    const memberIds = getSortedPair(myUid, otherUid);
    const batch = writeBatch(db);
    batch.set(convRef, {
      id,
      memberIds,
      lastMessageText: '',
      lastMessageType: 'none',
      lastMessageSenderId: '',
      lastMessageAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    memberIds.forEach((uid) => {
      batch.set(doc(db, 'conversations', id, 'members', uid), {
        uid,
        role: 'member',
        lastReadAt: serverTimestamp(),
        joinedAt: serverTimestamp(),
      });
    });
    await batch.commit();
    const created = await getDoc(convRef);
    return created.data() as Conversation;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `conversations/${id}`);
  }
}

export async function sendMessage(
  conversationId: string,
  sender: PublicProfile,
  recipientUid: string,
  input: {
    type: MessageType;
    text?: string;
    mediaUrl?: string;
    mediaMime?: string;
    mediaSize?: number;
    mediaDuration?: number;
    fileName?: string;
    transferMode?: TransferMode;
    linkUrl?: string;
    linkTitle?: string;
  },
): Promise<ChatMessage> {
  const id = generateId('msg');
  const rawText = (input.text || '').trim().slice(0, MAX_MESSAGE_TEXT_LEN);
  const detectedUrl = input.linkUrl ? sanitizeSafeUrl(input.linkUrl) : extractFirstUrl(rawText);
  const linkUrl = detectedUrl || '';
  const linkDomain = linkUrl ? getUrlDomain(linkUrl) : '';
  const type: MessageType =
    input.type === 'text' && linkUrl ? 'link' : input.type;

  const summary =
    type === 'image'
      ? 'Sent a photo'
      : type === 'voice'
      ? 'Sent a voice message'
      : type === 'file'
      ? `Shared file: ${input.fileName || 'Attachment'}`
      : rawText.slice(0, 180) || linkUrl.slice(0, 180);

  const payload = {
    id,
    conversationId,
    senderId: sender.uid,
    type,
    text: rawText,
    mediaUrl: sanitizeSafeUrl(input.mediaUrl || ''),
    mediaMime: (input.mediaMime || '').slice(0, 120),
    mediaSize: Math.max(0, Math.min(26214400, Math.round(input.mediaSize || 0))),
    mediaDuration: Math.max(0, Math.min(600, Number(input.mediaDuration || 0))),
    fileName: (input.fileName || '').slice(0, 255),
    transferMode: (input.transferMode || 'none') as TransferMode,
    linkUrl,
    linkTitle: (input.linkTitle || linkDomain).slice(0, 200),
    linkDomain,
    status: 'sent' as const,
    createdAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'conversations', conversationId, 'messages', id), payload);
  batch.update(doc(db, 'conversations', conversationId), {
    lastMessageText: summary.slice(0, 300),
    lastMessageType: type,
    lastMessageSenderId: sender.uid,
    lastMessageAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    void emitNotification(
      sender,
      recipientUid,
      'message',
      conversationId,
      `${sender.displayName}: ${summary.slice(0, 120)}`,
    );
    return { ...payload, createdAt: null };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `conversations/${conversationId}/messages/${id}`);
  }
}

export async function markMessagesSeen(
  conversationId: string,
  myUid: string,
  messages: ChatMessage[],
): Promise<void> {
  const unseen = messages.filter(
    (m) => m.senderId !== myUid && m.status !== 'seen',
  );
  if (unseen.length === 0) return;
  const batch = writeBatch(db);
  unseen.slice(-25).forEach((m) => {
    batch.update(doc(db, 'conversations', conversationId, 'messages', m.id), {
      status: 'seen',
    });
  });
  batch.update(doc(db, 'conversations', conversationId, 'members', myUid), {
    lastReadAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch {
    // Non-fatal
  }
}

export async function fetchAllProfiles(maxCount = 50): Promise<PublicProfile[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'publicProfiles'), limit(maxCount)),
    );
    return snap.docs.map((d) => d.data() as PublicProfile);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'publicProfiles');
  }
}

export async function searchDirectory(
  searchTerm: string,
): Promise<{ profiles: PublicProfile[]; posts: Post[] }> {
  const term = searchTerm.trim().toLowerCase();
  const [profiles, { posts }] = await Promise.all([
    fetchAllProfiles(60),
    fetchPostsPage(40),
  ]);

  if (!term) {
    return { profiles, posts };
  }

  return {
    profiles: profiles.filter(
      (p) =>
        p.username.toLowerCase().includes(term) ||
        p.displayName.toLowerCase().includes(term) ||
        p.bio.toLowerCase().includes(term),
    ),
    posts: posts.filter(
      (post) =>
        post.content.toLowerCase().includes(term) ||
        post.authorName.toLowerCase().includes(term) ||
        post.authorUsername.toLowerCase().includes(term),
    ),
  };
}
