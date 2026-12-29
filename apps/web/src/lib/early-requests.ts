import { apiRequestTarget } from "@/lib/api-request";
import { EARLY_RESPONSES_KEY } from "@/lib/early-responses";
import { SIGNED_IN_HINT_KEY } from "@/lib/signed-in-hint";

/** Stands for the server id while the address is put together. */
const ID = "SERVER_ID";

/**
 * Runs while the HTML of a signed-in page is read. It asks the API for the
 * servers, or for the one server of a panel, while the scripts are still
 * loading: on a slow phone those take five seconds, and the request used to
 * wait for them (#56).
 *
 * Only for a browser that was signed in on its last visit. The API checks the
 * session as always, and an answer that is not a success is thrown away, so
 * the page asks again and handles it. The server id must look like one.
 */
export const EARLY_REQUESTS = `(function(){try{if(localStorage.getItem(${JSON.stringify(SIGNED_IN_HINT_KEY)})!=="1")return;var p=location.pathname,m=/^\\/servers\\/([0-9a-f]{24})(?:\\/|$)/.exec(p),u=m?${JSON.stringify(apiRequestTarget("GET", `/servers/${ID}`).url)}.replace(${JSON.stringify(ID)},m[1]):p==="/dashboard"?${JSON.stringify(apiRequestTarget("GET", "/servers").url)}:"";if(!u)return;var e=window[${JSON.stringify(EARLY_RESPONSES_KEY)}]={};e[u]={at:Date.now(),response:fetch(u,{credentials:"include"}).then(function(r){return r.ok?r:null},function(){return null})}}catch(e){}})()`;
