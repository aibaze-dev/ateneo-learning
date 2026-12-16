import { useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '@/lib/api.js';
import { readChat } from './support-chat.js';

// The support conversation this browser has with the store, for /post-purchase: null without one
// (or while it loads), otherwise whether the store's message is the latest.
export function useStoredChat(subdomain) {
  const [chat] = useState(() => (subdomain ? readChat(subdomain) : ''));
  const thread = useQuery(api.contactRequests.thread, chat ? { subdomain, chat } : 'skip');
  if (!thread) return null;
  return { replied: thread.messages.at(-1)?.from === 'store', closed: thread.status === 'closed' };
}
