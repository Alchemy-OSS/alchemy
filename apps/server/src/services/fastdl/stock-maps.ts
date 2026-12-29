const SPACES = /\s+/;

const stock = (names: string): ReadonlySet<string> =>
	new Set(names.trim().split(SPACES));

/**
 * Maps that come with a game. Every player has them, so they are not
 * published. A map missing here is only published without need; a name that
 * is not the game's own would keep a custom map from its players, so names
 * that are not certain are left out.
 */
const STOCK_MAPS: Record<string, ReadonlySet<string>> = {
	css: stock(`
		cs_assault cs_compound cs_havana cs_italy cs_militia cs_office de_aztec
		de_cbble de_chateau de_dust de_dust2 de_inferno de_nuke de_piranesi
		de_port de_prodigy de_tides de_train test_hardware test_speakers
	`),
	dods: stock(`
		dod_anzio dod_argentan dod_avalanche dod_colmar dod_donner dod_flash
		dod_jagd dod_kalt dod_palermo
	`),
	gmod: stock(`
		gm_construct gm_flatgrass
	`),
	hl2dm: stock(`
		dm_lockdown dm_overwatch dm_powerhouse dm_resistance dm_runoff dm_steamlab
		dm_underpass halls3
	`),
	tf2: stock(`
		arena_afterlife arena_badlands arena_byre arena_granary arena_lumberyard
		arena_lumberyard_event arena_nucleus arena_offblast_final arena_perks
		arena_ravine arena_sawmill arena_watchtower arena_well background01
		cp_5gorge cp_altitude cp_ambush_event cp_badlands cp_brew cp_burghausen
		cp_canaveral_5cp cp_carrier cp_cloak cp_coldfront cp_cowerhouse
		cp_darkmarsh cp_degrootkeep cp_degrootkeep_rats cp_dustbowl cp_egypt_final
		cp_fastlane cp_fortezza cp_foundry cp_freaky_fair cp_freight_final1
		cp_frostwatch cp_fulgur cp_gorge cp_gorge_event cp_granary cp_gravelpit
		cp_gravelpit_snowy cp_gullywash_final1 cp_hadal cp_hardwood_final
		cp_junction_final cp_lavapit_final cp_manor_event cp_mercenarypark
		cp_metalworks cp_mojave cp_mossrock cp_mountainlab cp_overgrown
		cp_powerhouse cp_process_final cp_reckoner cp_snakewater_final1
		cp_snowplow cp_spookeyridge cp_standin_final cp_steel cp_sulfur
		cp_sunshine cp_sunshine_event cp_vanguard cp_well cp_wildcat_event
		cp_yukon_final cppl_gavle ctf_2fort ctf_2fort_invasion ctf_applejack
		ctf_crasher ctf_doublecross ctf_doublecross_event ctf_doublecross_snowy
		ctf_foundry ctf_frosty ctf_gorge ctf_haarp ctf_hellfire
		ctf_helltrain_event ctf_landfall ctf_pelican_peak ctf_penguin_peak
		ctf_pressure ctf_sawmill ctf_snowfall_final ctf_thundermountain
		ctf_turbine ctf_turbine_winter ctf_well devtest itemtest koth_badlands
		koth_bagel_event koth_blowout koth_brazil koth_cachoeira koth_camp_saxton
		koth_cascade koth_demolition koth_dusker koth_harvest_event
		koth_harvest_final koth_highpass koth_king koth_krampus
		koth_lakeside_event koth_lakeside_final koth_lazarus koth_los_muertos
		koth_mannhole koth_maple_ridge_event koth_megalo koth_megaton
		koth_moonshine_event koth_nucleus koth_overcast_final koth_probed
		koth_rotunda koth_sawmill koth_sawmill_event koth_sharkbay koth_slasher
		koth_slaughter_event koth_slime koth_snowtower koth_suijin
		koth_synthetic_event koth_toxic koth_trainsawlaser koth_undergrove_event
		koth_viaduct koth_viaduct_event mvm_bigrock mvm_coaltown mvm_decoy
		mvm_example mvm_ghost_town mvm_mannhattan mvm_mannworks mvm_rottenburg
		pass_brickyard pass_district pass_template pass_timbertown pd_atom_smash
		pd_circus pd_cursed_cove_event pd_farmageddon pd_galleria pd_mannsylvania
		pd_monster_bash pd_pit_of_death_event pd_selbyen pd_snowville_event
		pd_watergate pl_aquarius pl_badwater pl_barnblitz pl_bloodwater pl_borneo
		pl_breadspace pl_cactuscanyon pl_camber pl_cashworks pl_chilly pl_citadel
		pl_coal_event pl_corruption pl_embargo pl_emerge pl_enclosure_final
		pl_fifthcurve_event pl_frontier_final pl_frostcliff pl_goldrush
		pl_hasslecastle pl_hoodoo_final pl_millstone_event pl_odyssey pl_patagonia
		pl_phoenix pl_pier pl_precipice_event_final pl_redwood pl_rumble_event
		pl_rumford_event pl_sawtooth pl_sludgepit_event pl_snowycoast pl_spineyard
		pl_swiftwater_final1 pl_terror_event pl_thundermountain pl_upward
		pl_venice pl_wutville_event plr_bananabay plr_cutter plr_hacksaw
		plr_hacksaw_event plr_hightower plr_hightower_event plr_nightfall_final
		plr_pipeline rd_asteroid sd_doomsday sd_doomsday_event tc_hydro
		tow_dynamite tr_dustbowl tr_target vsh_distillery vsh_maul vsh_nucleus
		vsh_outburst vsh_skirmish vsh_tinyrock zi_atoll zi_blazehattan
		zi_devastation_final1 zi_murky zi_sanitarium zi_woods
	`),
};

const ROOT_MAP = /^maps\/([^/]+)\.bsp$/i;

/** Whether `name` (`maps/ctf_2fort.bsp`) is a map the game ships with. */
export function isStockMap(gameId: string, name: string): boolean {
	const map = ROOT_MAP.exec(name)?.[1]?.toLowerCase();
	return map !== undefined && Object.hasOwn(STOCK_MAPS, gameId)
		? (STOCK_MAPS[gameId]?.has(map) ?? false)
		: false;
}
