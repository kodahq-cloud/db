export interface UserPlanInfo {
  db_plan?: string | null;
  db_subscription_end_at?: string | null;
  is_guest?: boolean;
}

export const FREE_DRIVERS = new Set(['mysql', 'mariadb', 'sqlite']);
export const FREE_MAX_TABS = 3;

export function isFreeDriver(driver?: string | null): boolean {
  if (!driver) return false;
  return FREE_DRIVERS.has(driver.trim().toLowerCase());
}

export function parseSubscriptionEnd(raw?: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = /^\d{4}-\d{2}-\d{2} \d/.test(trimmed) ? trimmed.replace(' ', 'T') : trimmed;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? null : ms;
}

export function isUserExpired(user?: UserPlanInfo | null, now: number = Date.now()): boolean {
  if (!user || user.is_guest) return false;
  const plan = (user.db_plan || 'free').toLowerCase();
  if (plan !== 'pro') return false;
  const end = parseSubscriptionEnd(user.db_subscription_end_at);
  if (end === null) return false;
  return now > end;
}

export function isUserProActive(user?: UserPlanInfo | null, now: number = Date.now()): boolean {
  if (!user || user.is_guest) return false;
  return (user.db_plan || 'free').toLowerCase() === 'pro' && !isUserExpired(user, now);
}

export function getSubscriptionDaysRemaining(
  user?: UserPlanInfo | null,
  now: number = Date.now()
): number | null {
  if (!isUserProActive(user, now)) return null;
  const end = parseSubscriptionEnd(user?.db_subscription_end_at);
  if (end === null) return null;
  const diffMs = end - now;
  if (diffMs <= 0) return 0;
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}
