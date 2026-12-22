import React, { useState } from 'react';
import { Bell, CheckCheck, Heart, MessageCircle, MessageSquare, UserPlus } from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { markAllNotificationsRead, markNotificationRead } from '../lib/dataService.ts';
import { getNotificationPermission, requestNotificationPermission } from '../lib/notifications.ts';
import type { AppNotification } from '../lib/types.ts';
import { formatRelativeTime } from '../lib/utils.ts';

interface NotificationsViewProps {
  notifications: AppNotification[];
  onOpenProfile: (uid: string) => void;
  onOpenConversation: (conversationId: string) => void;
}

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  notifications,
  onOpenProfile,
  onOpenConversation,
}) => {
  const [perm, setPerm] = useState(getNotificationPermission());

  const handleEnableBrowser = async () => {
    const next = await requestNotificationPermission();
    setPerm(next);
  };

  const handleOpenItem = (item: AppNotification) => {
    if (!item.isRead) {
      void markNotificationRead(item.id);
    }
    if (item.type === 'message' && item.targetId) {
      onOpenConversation(item.targetId);
    } else if (item.actorId) {
      onOpenProfile(item.actorId);
    }
  };

  const iconForType = (type: AppNotification['type']) => {
    switch (type) {
      case 'like':
        return <Heart className="w-4 h-4 text-rose-500" />;
      case 'comment':
        return <MessageSquare className="w-4 h-4 text-neutral-300" />;
      case 'message':
        return <MessageCircle className="w-4 h-4 text-white" />;
      case 'follow':
      case 'friend_request':
      case 'friend_accept':
        return <UserPlus className="w-4 h-4 text-emerald-400" />;
      default:
        return <Bell className="w-4 h-4 text-neutral-400" />;
    }
  };

  return (
    <div className="min-h-screen">
      <div className="sticky top-0 z-20 h-14 px-4 sm:px-5 border-b border-neutral-900 bg-black/85 backdrop-blur-md flex items-center justify-between gap-3">
        <h1 className="font-display text-lg font-semibold text-white">Notifications</h1>
        {notifications.some((n) => !n.isRead) && (
          <button
            type="button"
            onClick={() => void markAllNotificationsRead(notifications)}
            className="inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <CheckCheck className="w-4 h-4" />
            <span>Mark all read</span>
          </button>
        )}
      </div>

      {perm !== 'granted' && perm !== 'unsupported' && (
        <div className="px-4 sm:px-5 py-3.5 border-b border-neutral-900 bg-neutral-950 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-neutral-300">
            Enable browser alerts for new messages, likes, comments, and friend requests.
          </div>
          <button
            type="button"
            onClick={() => void handleEnableBrowser()}
            className="px-3.5 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 whitespace-nowrap shrink-0"
          >
            Enable alerts
          </button>
        </div>
      )}

      {notifications.length === 0 ? (
        <div className="p-12 text-center space-y-2">
          <Bell className="w-6 h-6 text-neutral-600 mx-auto" />
          <p className="text-sm text-neutral-400">No notifications yet.</p>
          <p className="text-xs text-neutral-600">
            Likes, comments, follows, friend requests, and messages appear here in real time.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-neutral-900">
          {notifications.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleOpenItem(item)}
              className={`w-full px-4 sm:px-5 py-4 flex items-start gap-3 text-left transition-colors hover:bg-neutral-950 ${
                item.isRead ? '' : 'bg-neutral-950/60'
              }`}
            >
              <div className="pt-1 shrink-0">{iconForType(item.type)}</div>
              <Avatar src={item.actorPhotoUrl} name={item.actorName} size="sm" />
              <div className="flex-1 min-w-0">
                <p className="text-sm text-neutral-200 leading-snug">{item.message}</p>
                <p className="text-xs text-neutral-500 mt-1 tabular-nums">
                  {formatRelativeTime(item.createdAt)}
                  {!item.isRead ? ' · Unread' : ''}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
