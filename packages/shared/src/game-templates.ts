import {
	compileTemplateWith,
	templateProblemsWith,
} from "./game-template-compile";
import type { GameTemplate } from "./game-template-schema";
import { GAME_TEMPLATE_CHECKS, type GameDefinition } from "./games";

/**
 * Game templates, the checked entry points. A template is one JSON file in
 * `templates/` that compiles to a `GameDefinition`. The parts:
 *
 * - `./game-template-schema`: the strict schema and its constants,
 * - `./game-template-launch`: the launch line of kind `steam`,
 * - `./game-template-rules`: the security rules a schema cannot express,
 * - `./game-template-compile`: template to definition, loading the files,
 * - `./game-template-runner`: the runner image constants.
 *
 * This file binds them to the checks of `./games` (digest pinning, the
 * default capability list, the definition rules). `./games` loads every
 * file of `templates/index.ts` into `GAMES` with the same checks, so a
 * template that would fail here stops the build and the API start.
 */

/**
 * Every reason `raw` (parsed JSON) is not a loadable game template, or an
 * empty list. Enforces, in this order:
 *
 * 1. the strict schema: an unknown key fails, so a template cannot carry a
 *    script, a privileged flag, host networking, a device or a capability
 *    to add, because there is no field for any of them;
 * 2. the rules: image pinned by digest, capabilities and the process limit
 *    only below the defaults, extra mounts inside the data folder, ports
 *    from 1024 up, at most 8 public and none reserved, a launch line
 *    without shell metacharacters whose program is inside the data folder,
 *    and a source with an allowed licence;
 * 3. the rules of the compiled `GameDefinition`.
 */
export function templateProblems(raw: unknown): string[] {
	return templateProblemsWith(raw, GAME_TEMPLATE_CHECKS);
}

/**
 * The game definition of a template. Throws a `GameTemplateError` with
 * every reason when {@link templateProblems} finds one.
 */
export function compileTemplate(
	template: GameTemplate,
	file?: string
): GameDefinition {
	return compileTemplateWith(template, GAME_TEMPLATE_CHECKS, file);
}
