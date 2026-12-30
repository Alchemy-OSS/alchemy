import { GAMES } from "@alchemy/shared/games";
import { LOCATIONS } from "@alchemy/shared/plans";

import { TONE_CLASSES } from "@/components/server-status-badge";
import { apiRequestTarget } from "@/lib/api-request";
import {
	LEGACY_VIEW_STORAGE_KEY,
	PREFS_STORAGE_KEY,
	plainStatusLabel,
} from "@/lib/dashboard-fleet";
import { EARLY_RESPONSES_KEY } from "@/lib/early-responses";
import { EARLY_VIEW_KEY } from "@/lib/early-view";
import { ANSI_PATTERN } from "@/lib/panel/ansi";
import {
	POWER_VIEWS,
	STATUS_VIEWS,
	type StatusView,
} from "@/lib/server-status";

export const EARLY_VIEW_ID = "early-view";
/** Enough to fill the screen; the console itself brings the rest. */
export const EARLY_CONSOLE_LINES = 200;
/** Stands for the server id while the console's address is put together. */
const ID = "SERVER_ID";

/** A value as script text that cannot end the script element. */
function text(value: unknown): string {
	return JSON.stringify(value).replaceAll("<", "\\u003c");
}

function statusEntry({ label, tone }: StatusView): string[] {
	const { badge, dot } = TONE_CLASSES[tone];
	return [plainStatusLabel(label), badge, dot];
}

/** Label and classes by state, the same as `ServerStatusBadge` shows. */
function badges(views: Record<string, StatusView>): Record<string, string[]> {
	return Object.fromEntries(
		Object.entries(views).map(([state, view]) => [state, statusEntry(view)])
	);
}

const STATUSES = badges(STATUS_VIEWS);
const POWERS = badges(POWER_VIEWS);
const GAME_NAMES = Object.fromEntries(
	Object.entries(GAMES).map(([id, game]) => [id, game.shortName])
);
const CITIES = Object.fromEntries(
	Object.entries(LOCATIONS).map(([id, location]) => [id, location.city])
);

/**
 * Draws the answer of the early request (lib/early-requests.ts) as soon as it
 * is there, in the HTML of markup.ts. It runs before the page's scripts, so
 * it is written in the page as text.
 *
 * It copies the answer and leaves the original to the page. A failed answer,
 * an empty list and a list the visitor sorts, groups or filters in another
 * way show nothing: the page draws those itself. If React has taken the
 * empty element away already, the page is there and nothing is drawn.
 */
export const EARLY_VIEW = `(function(){try{
var early=window[${text(EARLY_RESPONSES_KEY)}],url=early&&Object.keys(early)[0];
if(!url)return;
var state=window[${text(EARLY_VIEW_KEY)}]={};
var panel=/^\\/servers\\/([0-9a-f]{24})(\\/console\\/?$)?/.exec(location.pathname);
var statuses=${text(STATUSES)},powers=${text(POWERS)},games=${text(GAME_NAMES)},cities=${text(CITIES)};
var prefs={};
if(!panel){
prefs=JSON.parse(localStorage.getItem(${text(PREFS_STORAGE_KEY)})||"null")||{};
if(location.search||(prefs.view||localStorage.getItem(${text(LEGACY_VIEW_STORAGE_KEY)})||"list")!=="list"||(prefs.group||"none")!=="none"||(prefs.sortKey||"name")!=="name"||(prefs.status||"all")!=="all")return;
}
function slot(node,name){return node.querySelector('[data-early="'+name+'"]')}
function put(node,name,value){slot(node,name).textContent=value}
function fill(node,server){
var status=server.status==="active"&&server.powerState?powers[server.powerState]:statuses[server.status];
put(node,"name",server.name);
put(node,"about",(games[server.gameId]||server.gameId)+" \\u00b7 "+(cities[server.location]||server.location));
put(node,"address",server.connectAddress||"");
if(status){put(node,"status",status[0]);slot(node,"badge").className+=" "+status[1];slot(node,"dot").className+=" "+status[2]}
}
function drawList(root,servers){
var pins=Array.isArray(prefs.pinned)?prefs.pinned:[],sign=prefs.sortDir==="desc"?-1:1;
var names=new Intl.Collator("en",{numeric:true,sensitivity:"base"});
var list=servers.filter(function(server){return server.status!=="deleted"});
if(!list.length)return false;
list.sort(function(a,b){return pins.includes(b.id)-pins.includes(a.id)||sign*(names.compare(a.name,b.name)||(a.id<b.id?-1:1))});
var template=root.querySelector("template"),rows=slot(root,"rows");
list.forEach(function(server){
var row=template.content.cloneNode(true);
fill(row,server);
slot(row,"name").href="/servers/"+encodeURIComponent(server.id);
rows.appendChild(row);
});
return true;
}
function drawServer(root,server){
if(server.status==="deleted")return false;
fill(root,server);
var chip=slot(root,"chip"),address=server.connectAddress;
if(!address){chip.remove();return true}
chip.setAttribute("aria-label","Copy address "+address);
chip.onclick=function(){
navigator.clipboard.writeText(address).then(function(){
chip.setAttribute("aria-label","Address copied");
slot(root,"copy").classList.add("hidden");
slot(root,"copied").classList.remove("hidden");
},function(){});
};
return true;
}
function drawLines(){
var root=document.getElementById(${text(EARLY_VIEW_ID)});
if(!root||!state.shown||!state.lines)return;
var box=slot(root,"lines"),colors=new RegExp(${text(ANSI_PATTERN.source)},"g");
state.lines.forEach(function(raw){
var line=String(raw).replace(colors,"").trimEnd();
if(!line)return;
var item=document.createElement("li");
item.className="whitespace-pre-wrap break-words px-3";
item.textContent=line;
box.appendChild(item);
});
if(!box.firstChild)return;
box.hidden=false;
box.scrollTop=box.scrollHeight;
}
function nothing(){}
early[url].response.then(function(answer){return answer&&answer.clone().json()}).then(function(data){
var root=document.getElementById(${text(EARLY_VIEW_ID)});
if(!data||!root)return;
if(!(panel?drawServer(root,data):drawList(root,data.servers)))return;
state.shown=true;
root.hidden=false;
drawLines();
}).catch(nothing);
if(panel&&panel[2])fetch(${text(apiRequestTarget("GET", `/servers/${ID}/console?lines=${EARLY_CONSOLE_LINES}`).url)}.replace(${text(ID)},panel[1]),{credentials:"include"}).then(function(answer){return answer.ok?answer.json():null}).then(function(data){
if(!data||!data.lines||!data.lines.length)return;
state.server=panel[1];
state.lines=data.lines;
drawLines();
}).catch(nothing);
}catch(error){}})()`;
