import React, { useEffect, useState } from 'react';
import { Loader2, MessageCircle, Search } from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { PostCard } from './PostCard.tsx';
import { searchDirectory } from '../lib/dataService.ts';
import type { Post, PublicProfile } from '../lib/types.ts';
import { extractErrorMessage } from '../lib/utils.ts';

interface ExploreViewProps {
  currentProfile: PublicProfile;
  onOpenProfile: (uid: string) => void;
  onStartChat: (peer: PublicProfile) => void;
}

export const ExploreView: React.FC<ExploreViewProps> = ({
  currentProfile,
  onOpenProfile,
  onStartChat,
}) => {
  const [queryText, setQueryText] = useState('');
  const [mode, setMode] = useState<'people' | 'posts'>('people');
  const [profiles, setProfiles] = useState<PublicProfile[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      void searchDirectory(queryText)
        .then((res) => {
          if (!active) return;
          setProfiles(res.profiles);
          setPosts(res.posts);
        })
        .catch((err) => {
          if (!active) return;
          setError(extractErrorMessage(err));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 220);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [queryText]);

  return (
    <div className="min-h-screen">
      <div className="sticky top-0 z-20 p-4 border-b border-neutral-900 bg-black/90 backdrop-blur-md space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search people by name or @username, or public posts..."
            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-neutral-500 focus:outline-none focus:border-neutral-600"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-neutral-950 border border-neutral-900 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setMode('people')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'people' ? 'bg-neutral-800 text-white' : 'text-neutral-400 hover:text-white'
            }`}
          >
            People ({profiles.length})
          </button>
          <button
            type="button"
            onClick={() => setMode('posts')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'posts' ? 'bg-neutral-800 text-white' : 'text-neutral-400 hover:text-white'
            }`}
          >
            Posts ({posts.length})
          </button>
        </div>
      </div>

      {error && <p className="p-4 text-xs text-rose-400">{error}</p>}

      {loading ? (
        <div className="p-10 flex items-center justify-center text-neutral-500 text-sm">
          <Loader2 className="w-4 h-4 animate-spin mr-2" />
          Searching…
        </div>
      ) : mode === 'people' ? (
        <div className="divide-y divide-neutral-900">
          {profiles.length === 0 ? (
            <p className="p-10 text-center text-sm text-neutral-500">No matching profiles found.</p>
          ) : (
            profiles.map((person) => (
              <div
                key={person.uid}
                className="p-4 sm:px-5 flex items-center justify-between gap-3 hover:bg-neutral-950/70 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onOpenProfile(person.uid)}
                  className="flex items-center gap-3 min-w-0 text-left flex-1"
                >
                  <Avatar
                    src={person.photoUrl}
                    name={person.displayName}
                    size="md"
                    showPresence
                    isOnline={person.isOnline}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">{person.displayName}</div>
                    <div className="text-xs text-neutral-500 truncate">
                      @{person.username}
                      {person.bio ? ` · ${person.bio}` : ''}
                    </div>
                  </div>
                </button>

                {person.uid !== currentProfile.uid && (
                  <button
                    type="button"
                    onClick={() => onStartChat(person)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-neutral-800 text-neutral-200 rounded-lg hover:bg-neutral-900 whitespace-nowrap shrink-0"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Message</span>
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      ) : (
        <div>
          {posts.length === 0 ? (
            <p className="p-10 text-center text-sm text-neutral-500">No matching public posts found.</p>
          ) : (
            posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                currentProfile={currentProfile}
                onOpenProfile={onOpenProfile}
                onDeleted={(id) => setPosts((prev) => prev.filter((p) => p.id !== id))}
                onUpdated={(id, next) =>
                  setPosts((prev) => prev.map((p) => (p.id === id ? { ...p, content: next } : p)))
                }
              />
            ))
          )}
        </div>
      )}
    </div>
  );
};
