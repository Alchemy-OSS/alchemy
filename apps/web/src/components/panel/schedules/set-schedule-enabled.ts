import type { ScheduleDto } from "@alchemy/shared/schedules";

import { api } from "@/lib/api";
import { scheduleEnabledInput } from "@/lib/panel/schedule-steps";

/** Pause a schedule or turn it on: the row switch and the command palette. */
export function setScheduleEnabled(
	serverId: string,
	schedule: ScheduleDto,
	enabled: boolean
): Promise<ScheduleDto> {
	return api.schedules.update(
		serverId,
		schedule.id,
		scheduleEnabledInput(schedule, enabled)
	);
}
