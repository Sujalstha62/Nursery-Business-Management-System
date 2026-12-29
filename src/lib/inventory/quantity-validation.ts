import { z } from "zod";

const MAX_INVENTORY_QUANTITY = 2_147_483_647;

export const wholeQuantitySchema = z.string()
  .regex(/^\d{1,10}$/)
  .refine((value) => Number(value) <= MAX_INVENTORY_QUANTITY);

export const positiveWholeQuantitySchema = wholeQuantitySchema
  .refine((value) => Number(value) > 0);
