import { createPlaygroundProxy } from "@/lib/playground-proxy";
import { resolveSiteUrls } from "@/lib/site";

const handler = createPlaygroundProxy(resolveSiteUrls().apiUrl);

export const dynamic = "force-dynamic";

export {
  handler as DELETE,
  handler as GET,
  handler as HEAD,
  handler as PATCH,
  handler as POST,
  handler as PUT,
};
