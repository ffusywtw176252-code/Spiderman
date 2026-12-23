import type { LocalSettings, PostPrivacy } from './types.ts';

export function resolveDefaultPostPrivacy(
  settings: Pick<LocalSettings, 'postPrivacy' | 'profileVisibility'> | null | undefined,
): PostPrivacy {
  if (
    settings?.postPrivacy === 'public' ||
    settings?.postPrivacy === 'friends' ||
    settings?.postPrivacy === 'only_me'
  ) {
    return settings.postPrivacy;
  }
  if (settings?.profileVisibility === 'public') return 'public';
  if (settings?.profileVisibility === 'private') return 'only_me';
  return 'friends';
}

/**
 * Safely resolves the effective privacy of a post.
 * Older posts without a privacy field fail closed to 'only_me' so they are never exposed accidentally.
 */
export function resolvePostPrivacy(post: { privacy?: PostPrivacy } | null | undefined): PostPrivacy {
  if (post?.privacy === 'public' || post?.privacy === 'friends' || post?.privacy === 'only_me') {
    return post.privacy;
  }
  return 'only_me';
}

export function canViewPost(
  post: { authorId: string; privacy?: PostPrivacy },
  viewerUid: string | null | undefined,
  acceptedFriendIds: ReadonlySet<string>,
): boolean {
  const privacy = resolvePostPrivacy(post);
  if (privacy === 'public') return true;
  if (!viewerUid) return false;
  if (post.authorId === viewerUid) return true;
  if (privacy === 'friends') return acceptedFriendIds.has(post.authorId);
  return false;
}

export function getPostPrivacyLabel(privacy: PostPrivacy): string {
  switch (privacy) {
    case 'public':
      return 'Public';
    case 'friends':
      return 'Friends';
    case 'only_me':
      return 'Only Me';
  }
}

export function getPostPrivacyDescription(privacy: PostPrivacy): string {
  switch (privacy) {
    case 'public':
      return 'Anyone can view these posts, including non-friends.';
    case 'friends':
      return 'Only users with an accepted friendship can view these posts.';
    case 'only_me':
      return 'Only you can view these posts.';
  }
}
