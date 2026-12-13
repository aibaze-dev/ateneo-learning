import { useState } from 'react';
import { authClient } from '@/lib/auth-client.js';

// Copies a prompt for the seller's agent. The prompt carries the deployment's upload access
// ({ url, token }), asked for at the moment of the click: `build(upload)` returns its text.
// `copied` and `copying` hold the `kind` of the prompt just copied or being prepared.
export function usePromptCopy() {
  const [copied, setCopied] = useState('');
  const [copying, setCopying] = useState('');
  const [error, setError] = useState('');
  async function copy(kind, build) {
    setCopying(kind); setCopied(''); setError('');
    let failureMessage = 'No se pudo copiar el prompt. Probá de nuevo.';
    const load = async () => {
      const { data: upload, error: denied } = await authClient.$fetch('/landings/upload-access', { method: 'GET', cache: 'no-store' });
      if (!upload?.url || !upload.token || denied) {
        failureMessage = denied?.status === 503
          ? 'Revisá la configuración de UPLOAD_TOKEN en Convex y volvé a copiar el prompt.'
          : 'No se pudo obtener el acceso de subida. Revisá tu sesión de administrador y volvé a intentar.';
        throw new Error(failureMessage);
      }
      return build(upload);
    };
    try {
      // Start the clipboard write during the click, including in browsers with transient activation.
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const content = load().then(text => new Blob([text], { type: 'text/plain' }));
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': content })]);
      } else {
        await navigator.clipboard.writeText(await load());
      }
      setCopied(kind); setTimeout(() => setCopied(''), 2000);
    } catch { setError(failureMessage); }
    finally { setCopying(''); }
  }
  return { copied, copying, error, copy };
}
