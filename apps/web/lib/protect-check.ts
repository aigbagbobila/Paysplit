export const PROTECT_CHECK_STALL_MS = 12_000;

export function isProtectCheckPath(pathname: string | null | undefined): boolean {
  return typeof pathname === 'string' && /\/protect-check\/?$/.test(pathname);
}
