import type { IconName } from '@/components/icon';
import type { Tone } from '@/constants/theme';

import { capitalize, plural } from './format';
import type { ActivityEvent, ActivityKind } from './types';

/** "al refrigerador", "a la alacena": where an item was moved. */
const MOVED_TO: Record<string, string> = {
  fridge: 'al refrigerador',
  freezer: 'al congelador',
  pantry: 'a la alacena',
};

export const ACTIVITY_LOOK: Record<ActivityKind, { icon: IconName; tone: Tone }> = {
  pantry_added: { icon: 'basket', tone: 'primary' },
  pantry_used: { icon: 'checkCircle', tone: 'success' },
  pantry_discarded: { icon: 'trash', tone: 'warning' },
  pantry_moved: { icon: 'swap', tone: 'neutral' },
  shopping_added: { icon: 'cartAdd', tone: 'primary' },
  shopping_checked: { icon: 'check', tone: 'success' },
  shopping_checkout: { icon: 'pantry', tone: 'success' },
  member_joined: { icon: 'people', tone: 'primary' },
  member_left: { icon: 'logout', tone: 'neutral' },
  member_removed: { icon: 'close', tone: 'neutral' },
  plan_created: { icon: 'calendar', tone: 'primary' },
};

/** One Spanish sentence: "Ana marcó Leche en la lista", "Tú usaste Pechuga de pollo". */
export function describeActivity(event: ActivityEvent): string {
  const mine = event.is_mine;
  const who = mine ? 'Tú' : event.actor_name;
  // Second person for the caller's own actions, third person for everyone else's.
  const verb = (tu: string, el: string) => `${who} ${mine ? tu : el}`;
  const subject = capitalize(event.subject ?? '');
  const others = event.count - 1;

  switch (event.kind) {
    case 'pantry_added':
      return `${verb('agregaste', 'agregó')} ${subject}${others > 0 ? ` y ${others} más` : ''} a la despensa`;
    case 'pantry_used':
      return `${verb('usaste', 'usó')} ${subject}`;
    case 'pantry_discarded':
      return `${verb('desechaste', 'desechó')} ${subject}`;
    case 'pantry_moved':
      return `${verb('moviste', 'movió')} ${subject} ${MOVED_TO[event.detail ?? ''] ?? 'de lugar'}`;
    case 'shopping_added':
      if (event.detail === 'recipe') return `${verb('agregaste', 'agregó')} ${plural(event.count, 'faltante')} de ${subject} a la lista`;
      if (event.detail === 'plan') return `${verb('agregaste', 'agregó')} ${plural(event.count, 'ingrediente')} del menú a la lista`;
      return `${verb('agregaste', 'agregó')} ${subject} a la lista`;
    case 'shopping_checked':
      return `${verb('marcaste', 'marcó')} ${subject} en la lista`;
    case 'shopping_checkout':
      return `${verb('pasaste', 'pasó')} ${plural(event.count, 'artículo')} de la lista a la despensa`;
    case 'member_joined':
      return mine ? 'Te uniste al hogar' : `${who} se unió al hogar`;
    case 'member_left':
      return mine ? 'Saliste del hogar' : `${who} salió del hogar`;
    case 'member_removed':
      return `${verb('quitaste', 'quitó')} a ${event.subject ?? 'alguien'} del hogar`;
    case 'plan_created':
      return `${verb('armaste', 'armó')} el menú de la semana`;
  }
}

export const SHOPPING_KINDS: ReadonlySet<ActivityKind> = new Set(['shopping_added', 'shopping_checked', 'shopping_checkout']);

/** Body of the "someone used the shopping list" alert: the newest change, plus how many more. */
export function summarizeShoppingActivity(events: ActivityEvent[]): string {
  const [newest, ...rest] = events;
  const sentence = describeActivity(newest);
  return rest.length ? `${sentence} y ${plural(rest.length, 'cambio')} más.` : `${sentence}.`;
}
