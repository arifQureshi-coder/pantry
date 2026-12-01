export type Location = 'Fridge' | 'Freezer' | 'Pantry';
export type Status = 'active' | 'used' | 'binned';

export interface Item {
  id: string;
  name: string;
  brand?: string;
  image?: string;        // URL (Open Food Facts) or data URL
  barcode?: string;
  categoryId: string;
  location: Location;
  quantity: number;
  unit?: string;
  expiry?: string;       // yyyy-mm-dd
  expiryMonthOnly?: boolean;
  expiryStatus?: 'reading' | 'pending' | 'failed'; // undefined = confirmed (or no date)
  expiryRaw?: string;    // text the scanner read, until the date is confirmed
  expiryMethod?: 'ocr' | 'ai'; // how the pending/failed date was read
  noExpiry?: boolean;    // explicitly does not expire (not the same as a missing date)
  opened?: string;       // yyyy-mm-dd
  price?: number;        // unit price in AUD
  boughtOn?: string;     // yyyy-mm-dd, optional purchase date
  collectionId?: string; // grocery run / "spree"; missing = Regular
  ingredients?: string[]; // plain recipe ingredients ("minced beef"); several for a mixed can; [] = not used for recipes; missing = not mapped yet
  ingredientBy?: 'auto' | 'ai' | 'user'; // who set them: the built-in list, AI, or the user
  /** @deprecated v6 single ingredient; moved into `ingredients` by the v7 upgrade. */
  ingredient?: string;
  addedAt: number;
  status: Status;
  finishedAt?: number;
}

export interface Category { id: string; name: string; icon: string; preset?: boolean; }
/** A grocery run ("spree"), e.g. Regular, Stocking up, Guests – Dec. Every item belongs to one. */
export interface Collection { id: string; name: string; builtin?: boolean; createdAt: number; }
export interface ShopItem { id: string; name: string; done: boolean; addedAt: number; fromItemId?: string; collectionId?: string; } // no collectionId = Regular

export type Provider = 'gemini' | 'openai';
export interface Settings {
  provider: Provider;
  geminiKey: string;
  geminiModel: string;
  openaiKey: string;
  openaiModel: string;
  leadDays: number;
  lastNotified?: string;   // yyyy-mm-dd, avoid repeat notifications on the same day
  view?: 'grouped' | 'list' | 'grid'; // old (v8) setting, no longer read
  homeView?: 'grid' | 'list';
  useAiScan?: boolean;  // default true; when false, expiry photos never call Gemini
  mealdbKey?: string;   // TheMealDB supporter key; empty = free test key '1'
}

/** boughtAt: when the groceries were bought (item's bought-on date, else when it was added). Stats periods use it. */
export interface WasteEvent { id: string; itemId?: string; name: string; categoryId: string; collectionId?: string; type: 'used' | 'binned'; at: number; boughtAt?: number; unitPrice?: number; quantity?: number; }

/** A recorded spend, kept even if the item is later used up or deleted. */
export interface Purchase {
  id: string;
  itemId?: string;
  name: string;
  barcode?: string;
  categoryId: string;
  collectionId?: string;
  unitPrice: number;
  quantity: number;
  total: number;
  at: number;
  boughtAt?: number;     // when the groceries were bought (see WasteEvent)
}
