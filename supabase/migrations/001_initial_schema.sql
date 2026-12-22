-- =============================================================================
-- SPIDERMAN — Complete Supabase (PostgreSQL) Initial Migration
-- File: supabase/migrations/001_initial_schema.sql
--
-- Covers:
--   1. profiles
--   2. posts
--   3. post_likes
--   4. comments
--   5. friendships
--   6. follows
--   7. conversations
--   8. conversation_members
--   9. messages (text, image, voice, link, file — NO calling features)
--  10. notifications
--  11. webrtc_signals (DataChannel P2P file transfer signaling only)
--  12. Storage buckets + RLS policies + Realtime publication
-- =============================================================================

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. PROFILES
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text unique not null check (username ~ '^[a-z0-9_]{3,30}$'),
  display_name text not null check (char_length(display_name) between 1 and 60),
  bio text not null default '' check (char_length(bio) <= 320),
  photo_url text not null default '' check (photo_url = '' or photo_url ~* '^https?://'),
  cover_url text not null default '' check (cover_url = '' or cover_url ~* '^https?://'),
  website text not null default '' check (website = '' or website ~* '^https?://'),
  location text not null default '' check (char_length(location) <= 80),
  is_online boolean not null default false,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_username on public.profiles (username);
create index if not exists idx_profiles_display_name on public.profiles (lower(display_name));

-- Auto-create profile after Google OAuth sign-up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base_handle text;
  final_handle text;
begin
  base_handle := lower(regexp_replace(split_part(coalesce(new.email, 'user'), '@', 1), '[^a-z0-9_]', '', 'g'));
  if char_length(base_handle) < 3 then
    base_handle := 'member';
  end if;
  final_handle := left(base_handle, 20) || '_' || substr(replace(new.id::text, '-', ''), 1, 6);

  insert into public.profiles (id, username, display_name, photo_url)
  values (
    new.id,
    final_handle,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', 'New Member'),
    coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- -----------------------------------------------------------------------------
-- 2. POSTS
-- -----------------------------------------------------------------------------
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles (id) on delete cascade,
  content text not null default '' check (char_length(content) <= 2500),
  media_type text not null default 'none' check (media_type in ('none', 'image', 'video')),
  media_url text not null default '' check (media_url = '' or media_url ~* '^https?://'),
  video_provider text not null default 'none' check (video_provider in ('none', 'youtube', 'vimeo', 'mp4')),
  video_embed_url text not null default '' check (video_embed_url = '' or video_embed_url ~* '^https?://'),
  visibility text not null default 'public' check (visibility in ('public', 'followers')),
  likes_count integer not null default 0 check (likes_count >= 0),
  comments_count integer not null default 0 check (comments_count >= 0),
  shares_count integer not null default 0 check (shares_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_posts_created_at on public.posts (created_at desc);
create index if not exists idx_posts_author_id on public.posts (author_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 3. POST LIKES
-- -----------------------------------------------------------------------------
create table if not exists public.post_likes (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

-- -----------------------------------------------------------------------------
-- 4. COMMENTS
-- -----------------------------------------------------------------------------
create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  content text not null check (char_length(content) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_comments_post_id on public.comments (post_id, created_at asc);

-- -----------------------------------------------------------------------------
-- 5. FRIENDSHIPS
-- -----------------------------------------------------------------------------
create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint friendships_no_self check (requester_id <> recipient_id),
  unique (requester_id, recipient_id)
);

-- -----------------------------------------------------------------------------
-- 6. FOLLOWS
-- -----------------------------------------------------------------------------
create table if not exists public.follows (
  follower_id uuid not null references public.profiles (id) on delete cascade,
  following_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint follows_no_self check (follower_id <> following_id),
  primary key (follower_id, following_id)
);

-- -----------------------------------------------------------------------------
-- 7. CONVERSATIONS & 8. CONVERSATION MEMBERS
-- -----------------------------------------------------------------------------
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  last_message_text text not null default '' check (char_length(last_message_text) <= 300),
  last_message_type text not null default 'none' check (last_message_type in ('none', 'text', 'image', 'voice', 'link', 'file')),
  last_message_sender_id uuid references public.profiles (id) on delete set null,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create index if not exists idx_conv_members_user on public.conversation_members (user_id);

-- -----------------------------------------------------------------------------
-- 9. MESSAGES (Text, Image, Voice Note, Link Preview, File — NO Calling)
-- -----------------------------------------------------------------------------
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  type text not null check (type in ('text', 'image', 'voice', 'link', 'file')),
  text text not null default '' check (char_length(text) <= 4000),
  media_url text not null default '' check (media_url = '' or media_url ~* '^https?://'),
  media_mime text not null default '' check (char_length(media_mime) <= 120),
  media_size integer not null default 0 check (media_size between 0 and 26214400),
  media_duration real not null default 0 check (media_duration between 0 and 600),
  file_name text not null default '' check (char_length(file_name) <= 255),
  transfer_mode text not null default 'none' check (transfer_mode in ('none', 'storage', 'p2p')),
  link_url text not null default '' check (link_url = '' or link_url ~* '^https?://'),
  link_title text not null default '' check (char_length(link_title) <= 200),
  link_domain text not null default '' check (char_length(link_domain) <= 120),
  status text not null default 'sent' check (status in ('sent', 'delivered', 'seen')),
  created_at timestamptz not null default now()
);

create index if not exists idx_messages_conversation on public.messages (conversation_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 10. NOTIFICATIONS
-- -----------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  actor_id uuid not null references public.profiles (id) on delete cascade,
  type text not null check (type in ('like', 'comment', 'follow', 'friend_request', 'friend_accept', 'message')),
  target_id text not null default '' check (char_length(target_id) <= 128),
  message text not null check (char_length(message) between 1 and 240),
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_recipient on public.notifications (recipient_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 11. WEBRTC SIGNALS (DataChannel P2P File Transfers ONLY)
-- -----------------------------------------------------------------------------
create table if not exists public.webrtc_signals (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  from_user_id uuid not null references public.profiles (id) on delete cascade,
  to_user_id uuid not null references public.profiles (id) on delete cascade,
  transfer_id text not null check (char_length(transfer_id) between 1 and 128),
  kind text not null check (kind in ('offer', 'answer', 'ice', 'cancel', 'ready', 'file_meta')),
  payload text not null default '' check (char_length(payload) <= 20000),
  created_at timestamptz not null default now()
);

-- =============================================================================
-- ROW LEVEL SECURITY (RLS)
-- =============================================================================
alter table public.profiles enable row level security;
alter table public.posts enable row level security;
alter table public.post_likes enable row level security;
alter table public.comments enable row level security;
alter table public.friendships enable row level security;
alter table public.follows enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.notifications enable row level security;
alter table public.webrtc_signals enable row level security;

-- Helper: check conversation membership
create or replace function public.is_conversation_member(conv_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.conversation_members
    where conversation_id = conv_id and user_id = auth.uid()
  );
$$;

-- Profiles policies
create policy "Public profiles viewable by signed-in users"
  on public.profiles for select to authenticated using (true);
create policy "Users insert own profile"
  on public.profiles for insert to authenticated with check (auth.uid() = id);
create policy "Users update own profile"
  on public.profiles for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

-- Posts policies
create policy "Public posts readable"
  on public.posts for select to authenticated using (
    visibility = 'public'
    or author_id = auth.uid()
    or exists (
      select 1 from public.follows f
      where f.following_id = author_id and f.follower_id = auth.uid()
    )
  );
create policy "Users create own posts"
  on public.posts for insert to authenticated with check (auth.uid() = author_id);
create policy "Users update own posts"
  on public.posts for update to authenticated using (auth.uid() = author_id) with check (auth.uid() = author_id);
create policy "Users delete own posts"
  on public.posts for delete to authenticated using (auth.uid() = author_id);

-- Post likes policies
create policy "Likes readable by signed-in users"
  on public.post_likes for select to authenticated using (true);
create policy "Users like as themselves"
  on public.post_likes for insert to authenticated with check (auth.uid() = user_id);
create policy "Users remove own like"
  on public.post_likes for delete to authenticated using (auth.uid() = user_id);

-- Comments policies
create policy "Comments readable"
  on public.comments for select to authenticated using (true);
create policy "Users create own comments"
  on public.comments for insert to authenticated with check (auth.uid() = author_id);
create policy "Users delete own comments"
  on public.comments for delete to authenticated using (auth.uid() = author_id);

-- Friendships policies
create policy "Participants view friendships"
  on public.friendships for select to authenticated
  using (auth.uid() = requester_id or auth.uid() = recipient_id);
create policy "Users send friend requests"
  on public.friendships for insert to authenticated
  with check (auth.uid() = requester_id and status = 'pending');
create policy "Recipients respond to friend requests"
  on public.friendships for update to authenticated
  using (auth.uid() = recipient_id and status = 'pending')
  with check (auth.uid() = recipient_id and status in ('accepted', 'declined'));
create policy "Participants delete friendships"
  on public.friendships for delete to authenticated
  using (auth.uid() = requester_id or auth.uid() = recipient_id);

-- Follows policies
create policy "Follows readable"
  on public.follows for select to authenticated using (true);
create policy "Users follow as themselves"
  on public.follows for insert to authenticated with check (auth.uid() = follower_id);
create policy "Users unfollow own edges"
  on public.follows for delete to authenticated using (auth.uid() = follower_id);

-- Conversations & members policies
create policy "Members view conversations"
  on public.conversations for select to authenticated
  using (public.is_conversation_member(id));
create policy "Signed-in users create conversations"
  on public.conversations for insert to authenticated with check (true);
create policy "Members update conversation metadata"
  on public.conversations for update to authenticated
  using (public.is_conversation_member(id));

create policy "Members view membership rows"
  on public.conversation_members for select to authenticated
  using (public.is_conversation_member(conversation_id));
create policy "Users join conversation"
  on public.conversation_members for insert to authenticated
  with check (user_id = auth.uid() or public.is_conversation_member(conversation_id));
create policy "Users update own read cursor"
  on public.conversation_members for update to authenticated
  using (user_id = auth.uid());

-- Messages policies (STRICTLY members only)
create policy "Members read private messages"
  on public.messages for select to authenticated
  using (public.is_conversation_member(conversation_id));
create policy "Members send messages as themselves"
  on public.messages for insert to authenticated
  with check (public.is_conversation_member(conversation_id) and sender_id = auth.uid());
create policy "Recipients update message status"
  on public.messages for update to authenticated
  using (public.is_conversation_member(conversation_id));

-- Notifications policies (recipient-only read)
create policy "Recipients read own notifications"
  on public.notifications for select to authenticated
  using (auth.uid() = recipient_id);
create policy "Actors insert notifications"
  on public.notifications for insert to authenticated
  with check (auth.uid() = actor_id);
create policy "Recipients mark notifications read"
  on public.notifications for update to authenticated
  using (auth.uid() = recipient_id);

-- WebRTC Signals policies (DataChannel only, members only)
create policy "Members read signals"
  on public.webrtc_signals for select to authenticated
  using (public.is_conversation_member(conversation_id));
create policy "Members emit own signals"
  on public.webrtc_signals for insert to authenticated
  with check (public.is_conversation_member(conversation_id) and from_user_id = auth.uid());
create policy "Members clean up signals"
  on public.webrtc_signals for delete to authenticated
  using (public.is_conversation_member(conversation_id));

-- Enable Supabase Realtime on live tables
alter publication supabase_realtime add table public.messages;
alter publication supabase_realtime add table public.notifications;
alter publication supabase_realtime add table public.webrtc_signals;
alter publication supabase_realtime add table public.conversations;

-- =============================================================================
-- STORAGE BUCKETS (Images, Voice Messages, P2P Fallback Files)
-- Enforce max file size & MIME allowlist in Supabase Dashboard / Storage API
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('post-media', 'post-media', true, 10485760, array['image/jpeg','image/png','image/webp','image/gif']),
  ('avatars', 'avatars', true, 5242880, array['image/jpeg','image/png','image/webp']),
  ('chat-media', 'chat-media', false, 26214400, array['image/jpeg','image/png','image/webp','audio/webm','audio/mp4','audio/ogg','audio/mpeg','application/pdf','text/plain','application/zip'])
on conflict (id) do nothing;
