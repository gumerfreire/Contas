import { z } from 'zod';

export const APP_NAME = 'Contas';
export const APP_VERSION = '2.0.0';
export const CURRENCY = 'EUR';

export const LIMITS = {
  memberNameMax: 40,
  pinMin: 4,
  pinMax: 64,
  catalogNameMax: 40,
  noteMax: 500,
  /** 9.999.999,99 € */
  amountMaxCents: 999_999_999,
  maxBatchRows: 5000,
} as const;

/* -------------------------------------------------------------------------- */
/*                                   Helpers                                  */
/* -------------------------------------------------------------------------- */

const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Normalised key used to detect the same member/catalog name regardless of case or spacing. */
export function nameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('es');
}

export const idSchema = z.string().uuid();
export const isoDateTimeSchema = z
  .string()
  .refine((v) => ISO_DATETIME_RE.test(v) && !Number.isNaN(Date.parse(v)), 'Fecha y hora inválidas');
export const dateOnlySchema = z
  .string()
  .regex(DATE_ONLY_RE, 'Fecha inválida')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'La fecha no existe');

export const memberNameSchema = z
  .string()
  .trim()
  .min(1, 'El nombre es obligatorio')
  .max(LIMITS.memberNameMax, `Máximo ${LIMITS.memberNameMax} caracteres`);
export const catalogNameSchema = z
  .string()
  .trim()
  .min(1, 'El nombre es obligatorio')
  .max(LIMITS.catalogNameMax, `Máximo ${LIMITS.catalogNameMax} caracteres`);
export const pinSchema = z
  .string()
  .trim()
  .min(LIMITS.pinMin, `El PIN debe tener al menos ${LIMITS.pinMin} caracteres`)
  .max(LIMITS.pinMax, `El PIN no puede superar ${LIMITS.pinMax} caracteres`);
export const deviceIdSchema = z.string().min(8).max(64);

const amountCentsSchema = z.number().int().positive().max(LIMITS.amountMaxCents);
const noteSchema = z.string().max(LIMITS.noteMax).nullable();

/* -------------------------------------------------------------------------- */
/*                              Syncable entities                             */
/* -------------------------------------------------------------------------- */

export const memberSchema = z.object({
  id: idSchema,
  name: memberNameSchema,
  nameKey: z.string().min(1),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export const categorySchema = z.object({
  id: idSchema,
  name: catalogNameSchema,
  sortOrder: z.number().int().min(0),
  archivedAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export const subcategorySchema = z.object({
  id: idSchema,
  categoryId: idSchema,
  name: catalogNameSchema,
  sortOrder: z.number().int().min(0),
  archivedAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export const walletSchema = z.object({
  id: idSchema,
  name: catalogNameSchema,
  sortOrder: z.number().int().min(0),
  archivedAt: isoDateTimeSchema.nullable(),
  /** Opening balance of the wallet in cents. May be negative (e.g. a credit card in debt). */
  initialBalanceCents: z.number().int().min(-LIMITS.amountMaxCents).max(LIMITS.amountMaxCents),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export const expenseSchema = z.object({
  id: idSchema,
  amountCents: amountCentsSchema,
  categoryId: idSchema,
  subcategoryId: idSchema,
  walletId: idSchema,
  spentOn: dateOnlySchema,
  note: noteSchema,
  createdBy: idSchema,
  updatedBy: idSchema,
  deviceId: z.string().min(1).max(64),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  deletedAt: isoDateTimeSchema.nullable(),
});

/** Money added to a wallet (salary, refunds…). Not part of the expense statistics. */
export const incomeSchema = z.object({
  id: idSchema,
  amountCents: amountCentsSchema,
  walletId: idSchema,
  occurredOn: dateOnlySchema,
  note: noteSchema,
  createdBy: idSchema,
  updatedBy: idSchema,
  deviceId: z.string().min(1).max(64),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  deletedAt: isoDateTimeSchema.nullable(),
});

/** Money moved between two wallets. Neutral for the total balance; wallets must differ. */
export const transferSchema = z.object({
  id: idSchema,
  amountCents: amountCentsSchema,
  fromWalletId: idSchema,
  toWalletId: idSchema,
  occurredOn: dateOnlySchema,
  note: noteSchema,
  createdBy: idSchema,
  updatedBy: idSchema,
  deviceId: z.string().min(1).max(64),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  deletedAt: isoDateTimeSchema.nullable(),
});

export type WireMember = z.infer<typeof memberSchema>;
export type WireCategory = z.infer<typeof categorySchema>;
export type WireSubcategory = z.infer<typeof subcategorySchema>;
export type WireWallet = z.infer<typeof walletSchema>;
export type WireExpense = z.infer<typeof expenseSchema>;
export type WireIncome = z.infer<typeof incomeSchema>;
export type WireTransfer = z.infer<typeof transferSchema>;

/** Catalog rows (categories, subcategories) share the same shape as categories. */
export type WireCatalogItem = WireCategory;

/* -------------------------------------------------------------------------- */
/*                                Sync protocol                               */
/* -------------------------------------------------------------------------- */

export const syncChangesSchema = z.object({
  members: z.array(memberSchema).max(200).optional(),
  categories: z.array(categorySchema).max(2000).optional(),
  subcategories: z.array(subcategorySchema).max(5000).optional(),
  wallets: z.array(walletSchema).max(1000).optional(),
  expenses: z.array(expenseSchema).max(LIMITS.maxBatchRows).optional(),
  incomes: z.array(incomeSchema).max(LIMITS.maxBatchRows).optional(),
  transfers: z.array(transferSchema).max(LIMITS.maxBatchRows).optional(),
});

export const syncRequestSchema = z.object({
  cursor: z.number().int().min(0),
  deviceId: deviceIdSchema,
  changes: syncChangesSchema,
});

export type SyncRequest = z.infer<typeof syncRequestSchema>;
export type SyncChanges = z.infer<typeof syncChangesSchema>;

export interface SyncResponse {
  /** New cursor: every server change up to and including this sequence number has been delivered. */
  cursor: number;
  /** Server time when the sync was processed (ISO UTC). */
  now: string;
  changes: {
    members: WireMember[];
    categories: WireCategory[];
    subcategories: WireSubcategory[];
    wallets: WireWallet[];
    expenses: WireExpense[];
    incomes: WireIncome[];
    transfers: WireTransfer[];
  };
}

/* -------------------------------------------------------------------------- */
/*                                Auth protocol                               */
/* -------------------------------------------------------------------------- */

export const setupRequestSchema = z.object({
  name: memberNameSchema,
  pin: pinSchema,
});

export const joinRequestSchema = z.object({
  name: memberNameSchema,
  pin: pinSchema,
});

export const changePinRequestSchema = z.object({
  currentPin: z.string().trim().min(1, 'Introduce el PIN actual').max(LIMITS.pinMax),
  newPin: pinSchema,
});

export type SetupRequest = z.infer<typeof setupRequestSchema>;
export type JoinRequest = z.infer<typeof joinRequestSchema>;
export type ChangePinRequest = z.infer<typeof changePinRequestSchema>;

export interface StatusResponse {
  configured: boolean;
  appName: string;
  version: string;
}

export interface AuthResponse {
  token: string;
  member: WireMember;
}

export interface MeResponse {
  member: WireMember;
}

export interface OkResponse {
  ok: true;
}
