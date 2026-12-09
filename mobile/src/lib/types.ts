// Mirrors the backend response schemas (backend/app/modules/*/schemas.py and routers).

export type StorageLocation = 'fridge' | 'freezer' | 'pantry';
export type Urgency = 'expired' | 'today' | 'soon' | 'ok';
export type CaptureSource = 'manual' | 'voice' | 'receipt' | 'barcode' | 'shopping_list';
export type ShoppingOrigin = 'recipe' | 'staple' | 'manual' | 'plan';

export type PantryItem = {
  id: string;
  catalog_item_id: string | null;
  display_name: string;
  quantity: string;
  unit: string;
  location: StorageLocation;
  expires_on: string;
  status: 'active' | 'used' | 'discarded';
  source: CaptureSource;
  urgency: Urgency;
  days_left: number;
};

export type DraftItem = {
  display_name: string;
  catalog_item_id: string | null;
  matched: boolean;
  quantity: number;
  unit: string;
  location: StorageLocation;
  expires_on: string;
  source: CaptureSource;
  /** EAN/UPC of a scanned product; saving it teaches the household the code. */
  barcode?: string | null;
};

/** GET /households/{id}/pantry/stats: one month, values are estimates in MXN (decimal strings). */
export type PantryStats = {
  month: string;
  used_count: number;
  rescued_count: number;
  rescued_value: string;
  discarded_count: number;
  discarded_value: string;
  unpriced_count: number;
};

export type CatalogItem = {
  id: string;
  name: string;
  category: string;
  default_unit: string;
  default_location: StorageLocation;
};

export type RecipeSuggestion = {
  recipe_id: string;
  title: string;
  prep_minutes: number;
  score: number;
  have: string[];
  missing: string[];
  rescues: string[];
};

export type ShoppingItem = {
  id: string;
  catalog_item_id: string | null;
  display_name: string;
  quantity: string;
  unit: string;
  origin: ShoppingOrigin;
  recipe_id: string | null;
  checked: boolean;
};

export const LOCATION_LABELS: Record<StorageLocation, string> = {
  fridge: 'Refrigerador',
  freezer: 'Congelador',
  pantry: 'Alacena',
};

export type MemberRole = 'owner' | 'member';

export type User = {
  id: string;
  email: string;
  display_name: string;
};

export type Membership = {
  household_id: string;
  household_name: string;
  role: MemberRole;
};

/** What sign-up and sign-in return; the households come from GET /households. */
export type SessionResponse = {
  token: string;
  user: User;
};

export type Household = {
  id: string;
  name: string;
};

export type HouseholdMember = {
  id: string;
  user_id: string;
  display_name: string;
  role: MemberRole;
  joined_at: string;
};

export type Invitation = {
  code: string;
  expires_at: string;
  household_name: string;
};

/** What the daily reminder will say on a given day (GET /households/{id}/pantry/digests). */
export type UpcomingDigest = {
  day: string;
  title: string;
  body: string;
  item_ids: string[];
};

export type ActivityKind =
  | 'pantry_added'
  | 'pantry_used'
  | 'pantry_discarded'
  | 'pantry_moved'
  | 'shopping_added'
  | 'shopping_checked'
  | 'shopping_checkout'
  | 'member_joined'
  | 'member_left'
  | 'member_removed'
  | 'plan_created';

/** One entry of the household history (GET /households/{id}/activity). */
export type ActivityEvent = {
  id: string;
  kind: ActivityKind;
  actor_name: string;
  is_mine: boolean;
  subject: string | null;
  detail: string | null;
  count: number;
  created_at: string;
};

export type ActivityPage = {
  events: ActivityEvent[];
  /** Events by other members since this user last opened the history. */
  unread_count: number;
};

export type MealPlanDay = {
  day: string;
  recipe: { id: string; title: string; prep_minutes: number } | null;
  /** Ingredients this day uses before they expire. */
  rescues: string[];
  /** What still has to be bought for this day. */
  missing: string[];
  /** Before today: shown, but no longer planned against the pantry. */
  past: boolean;
};

/** GET /households/{id}/meal-plan: the household's shared menu. */
export type MealPlan = {
  start_on: string;
  created_by_name: string;
  days: MealPlanDay[];
  /** Distinct ingredients to buy for the days ahead. */
  missing_count: number;
};
