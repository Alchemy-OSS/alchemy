import { routes } from "@/lib/routes";
import { SIGNED_IN_HINT_KEY } from "@/lib/signed-in-hint";

/**
 * Runs while the HTML of a guarded page is read. A browser that was never
 * signed in goes to the sign-in page at once, not after the scripts and the
 * session check: that took 8 seconds on a slow phone (#56).
 *
 * Only a speed-up of the auth guard, which still decides. A signed-in browser
 * without the hint comes straight back, because the sign-in page writes the
 * hint. Where storage does not work the hint says nothing, so nothing happens.
 */
export const SIGNED_OUT_REDIRECT = `(function(){try{var s=localStorage,k=${JSON.stringify(SIGNED_IN_HINT_KEY)},p=k+":probe";if(s.getItem(k)==="1")return;s.setItem(p,"1");s.removeItem(p)}catch(e){return}location.replace(${JSON.stringify(`${routes.login()}?next=`)}+encodeURIComponent(location.pathname+location.search))})()`;
