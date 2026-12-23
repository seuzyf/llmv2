// The local listener marks its own page. No administrator token is persisted.
export const localPage =
  document.querySelector('meta[name="llmv2-entry"]')?.getAttribute('content') === 'local-admin';
export const adminName = '本机管理员';
let key = '';
export function setLocalKey(value: string) {
  if (localPage) key = value;
}
export function localHeaders(): Record<string, string> {
  return key ? { 'x-admin-token': key } : {};
}
