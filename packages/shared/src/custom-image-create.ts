import type { z } from "zod";

import { CreateServerInputSchema } from "./api";
import { SetCustomImageInputSchema } from "./custom-image";

/**
 * `POST /api/servers/custom-image`: a new bring-your-own game that runs a
 * container image instead of a Steam app. It takes what every create takes,
 * without the game (it is always the bring-your-own one), its Steam startup
 * values and the free trial. A route of its own, so the released create
 * schema does not name a feature that is not released (`./release`).
 */
export const CreateCustomImageServerInputSchema = CreateServerInputSchema.omit({
	gameId: true,
	trial: true,
	turnstileToken: true,
	variables: true,
}).extend({ customImage: SetCustomImageInputSchema });
export type CreateCustomImageServerInput = z.infer<
	typeof CreateCustomImageServerInputSchema
>;
