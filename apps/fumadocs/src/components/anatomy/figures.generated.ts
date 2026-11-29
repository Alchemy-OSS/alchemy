// Written by apps/web/anatomy/build.mjs. Do not edit by hand.
import type { Figure, FigureData } from "./lives";

export const FIGURES: { [Id in keyof FigureData]: Figure<FigureData[Id]> } = {
	sleep: {
		width: 720,
		height: 460,
		label: "A bench with a track. At one end a world disk stands in its dock and never moves. At the other end is a shed with a shutter. When a player steps on the round pad, the shutter opens and a machine rolls out along the track to the disk; its fan turns and an hour meter runs. When the pad is empty the machine rolls back into the shed and the meter stops. The disk stays.",
		data: {"P":{"origin":[359.111,237.716],"scale":1.572,"azimuth":42,"elevation":30},"park":-96,"docked":65,"shutter":42,"panDrop":1.4,"pawnRise":26,"pawns":3,"dial":{"at":[-6,59],"r":13,"top":8},"fan":[13,-2,32.8]},
	},
	backups: {
		width: 720,
		height: 460,
		label: "A copy station. A world disk stands in a dock and never moves. Next to it a blank card waits. When a 24 hour timer reaches four in the morning, or when the round button is pressed, the disk is copied onto the card. A gantry lifts the card and sets it on a rail of snapshot cards. The row moves up one place and the oldest card leaves the end.",
		data: {"P":{"origin":[421.889,299.315],"scale":1.613,"azimuth":42,"elevation":30},"park":-99,"slot":-60,"pitch":15,"kept":5,"dockDrop":13.8,"bedDrop":24,"dial":{"at":[-66,57],"r":11,"top":11},"mark":0.167},
	},
	deploy: {
		width: 720,
		height: 460,
		label: "A small bench where a server builds itself. A low firewall with a row of ports comes down first, then the world disk into its dock, then the machine beside it, then an agent with an antenna on top of the machine, then the game cartridge next to the disk. Lamps turn on, one port opens, and a player steps onto the mat in front of it.",
		data: {"P":{"origin":[333.721,210.754],"scale":2.085,"azimuth":42,"elevation":30},"rise":44,"fan":[13,-2,28.8],"order":["firewall","volume","machine","agent","game"]},
	},
};
