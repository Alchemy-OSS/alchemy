/**
 * How the platform bills servers (`BILLING_MODE` of the API): a Polar
 * subscription per server, metered usage, or nothing (self-hosted).
 */
export type BillingMode = "subscription" | "usage" | "disabled";
