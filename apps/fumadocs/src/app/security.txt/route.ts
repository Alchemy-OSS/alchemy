import { securityTxtResponse } from "@/lib/security-txt";

// The legacy root location, for scanners that look there first.
export function GET(): Response {
  return securityTxtResponse();
}
