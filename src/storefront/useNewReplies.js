import { useEffect, useRef, useState } from 'react';
import { newReplies, readSeen, saveSeen } from './support-chat.js';

const inFront = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

// The store's answers this browser has not shown yet, for /soporte: `firstNew` is where the chat
// marks them and `unread` how many arrived with the tab in the background, for its title. An
// answer is seen once the page is in front; its mark stays until the buyer leaves the tab.
export function useNewReplies(subdomain, thread) {
  const [visible, setVisible] = useState(inFront);
  const [seenAt, setSeenAt] = useState(() => readSeen(subdomain));
  // The latest answer shown, also where the storage is blocked.
  const shown = useRef(seenAt);
  const fresh = thread ? newReplies(thread.messages, seenAt) : [];
  const latest = fresh.at(-1)?.at ?? 0;

  useEffect(() => {
    const update = () => {
      const front = inFront();
      // What was on screen is not new any more when the buyer comes back.
      if (!front) setSeenAt(shown.current);
      setVisible(front);
    };
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  useEffect(() => {
    if (!visible || latest <= shown.current) return;
    shown.current = latest;
    saveSeen(subdomain, latest);
  }, [visible, latest, subdomain]);

  return { firstNew: fresh[0]?.id, unread: visible ? 0 : fresh.length };
}
