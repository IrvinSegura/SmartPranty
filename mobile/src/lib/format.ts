import type { PantryItem, StorageLocation, Urgency } from './types';

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** Parses a "YYYY-MM-DD" date at local noon so time zones never shift the day. */
export function parseIsoDate(iso: string): Date {
  return new Date(`${iso}T12:00:00`);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The local calendar day of a Date as "YYYY-MM-DD". */
export function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Today on this phone's calendar (not the UTC day). */
export function todayIso(): string {
  return toIsoDate(new Date());
}

export function shiftIsoDate(iso: string, days: number): string {
  const d = parseIsoDate(iso);
  d.setDate(d.getDate() + days);
  return toIsoDate(d);
}

/** "24 nov" */
export function formatShortDate(iso: string): string {
  const d = parseIsoDate(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** A server timestamp ("2026-11-24T03:00:00Z") in local time: "23 nov, 21:00". */
export function formatShortDateTime(isoDateTime: string): string {
  const d = new Date(isoDateTime);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function daysUntil(iso: string): number {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return Math.round((parseIsoDate(iso).getTime() - today.getTime()) / 86_400_000);
}

/** "hoy", "mañana", "en 3 días", "hace 2 días" */
export function relativeDays(days: number): string {
  if (days === 0) return 'hoy';
  if (days === 1) return 'mañana';
  if (days === -1) return 'ayer';
  return days > 0 ? `en ${days} días` : `hace ${Math.abs(days)} días`;
}

export function urgencyLabel(urgency: Urgency, daysLeft: number): string {
  switch (urgency) {
    case 'expired':
      return daysLeft === -1 ? 'Caducó ayer' : `Caducó hace ${Math.abs(daysLeft)} d`;
    case 'today':
      return 'Caduca hoy';
    case 'soon':
      return daysLeft === 1 ? 'Caduca mañana' : `Caduca en ${daysLeft} d`;
    default:
      return `${daysLeft} días`;
  }
}

/**
 * The server's rule (pantry/expiry.py), with the threshold it sends on each item. The app only uses it to label a
 * date changed offline until the change syncs and the server's own urgency replaces it.
 */
export function urgencyFor(daysLeft: number, soonThresholdDays: number): Urgency {
  if (daysLeft < 0) return 'expired';
  if (daysLeft === 0) return 'today';
  return daysLeft <= soonThresholdDays ? 'soon' : 'ok';
}

/** The date the server gives an item moved to `location` on `movedOn` without a date (pantry/service.py). */
export function estimatedExpiry(
  item: Pick<PantryItem, 'shelf_life_days'>,
  location: StorageLocation,
  movedOn = todayIso(),
): string {
  return shiftIsoDate(movedOn, item.shelf_life_days[location]);
}

export const URGENCY_TONE = {
  expired: 'danger',
  today: 'danger',
  soon: 'warning',
  ok: 'success',
} as const satisfies Record<Urgency, 'danger' | 'warning' | 'success'>;

/** Drops trailing zeros from backend decimals: "1.000" → "1", "0.50" → "0.5". */
export function formatQuantity(quantity: string | number, unit: string): string {
  const n = Number(quantity);
  const value = Number.isFinite(n) ? String(Number(n.toFixed(2))) : String(quantity);
  return unit ? `${value} ${unit}` : value;
}

/** After sending a recipe's (or the menu's) missing ingredients to the shopping list: what the server added. */
export function addedToListMessage(count: number): string {
  return count ? `${plural(count, 'ingrediente')} en tu lista de compras` : 'Ya estaba todo en tu lista de compras';
}

/** Catalog names are stored lowercase ("pechuga de pollo"); show them as "Pechuga de pollo". */
export function capitalize(text: string): string {
  return text ? text.charAt(0).toLocaleUpperCase('es-MX') + text.slice(1) : text;
}

/** Whole pesos for estimates: "$1,240". */
export function formatMoney(value: string | number): string {
  const n = Math.round(Number(value) || 0);
  return `$${n.toLocaleString('es-MX')}`;
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export const LOCATION_ICON = {
  fridge: 'fridge',
  freezer: 'freezer',
  pantry: 'pantry',
} as const satisfies Record<StorageLocation, string>;

export function errorMessage(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

/** A past server timestamp, short: "hace 5 min", "hace 2 h", "ayer, 21:00", "18 nov". */
export function formatRelativeTime(isoDateTime: string, now = new Date()): string {
  const then = new Date(isoDateTime);
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (minutes < 1) return 'ahora';
  if (minutes < 60) return `hace ${minutes} min`;
  const time = `${pad(then.getHours())}:${pad(then.getMinutes())}`;
  const days = Math.round((parseIsoDate(toIsoDate(now)).getTime() - parseIsoDate(toIsoDate(then)).getTime()) / 86_400_000);
  if (days === 0) return minutes < 360 ? `hace ${Math.floor(minutes / 60)} h` : `hoy, ${time}`;
  if (days === 1) return `ayer, ${time}`;
  return formatShortDate(toIsoDate(then));
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** A day of the menu: "Hoy", "Mañana", "Miércoles 25". */
export function formatPlanDay(iso: string): string {
  const days = daysUntil(iso);
  if (days === 0) return 'Hoy';
  if (days === 1) return 'Mañana';
  const d = parseIsoDate(iso);
  return `${capitalize(WEEKDAYS[d.getDay()])} ${d.getDate()}`;
}
