import { useEffect } from 'react';
import { clarityTags, startClarity } from '@/lib/clarity.js';
import { attributionArgs } from './attribution.js';

// Records the visit once the page has something real to show (`exists`): a store that exists, or
// a purchase that was found. Tagged with the store and the ad that brought the visitor.
export function useClarity(subdomain, exists) {
  useEffect(() => { if (exists) startClarity(clarityTags(subdomain, attributionArgs(subdomain).attribution)); }, [exists, subdomain]);
}
