// A backend-free public invoice link carries its own snapshot in the URL.
// This makes a shared invoice readable on another device without a server.
export function encodeShare(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `local.${btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')}`;
}
export function decodeShare(token) {
  if (!String(token).startsWith('local.')) throw new Error('لینک فاکتور معتبر نیست.');
  const encoded = String(token).slice(6).replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(encoded + '='.repeat((4 - encoded.length % 4) % 4));
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}
