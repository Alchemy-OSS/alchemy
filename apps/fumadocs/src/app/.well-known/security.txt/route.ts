import { securityTxtResponse } from "@/lib/security-txt";

// Share the main site's disclosure policy (see lib/security-txt.ts).
export function GET(): Response {
  return securityTxtResponse();
}
