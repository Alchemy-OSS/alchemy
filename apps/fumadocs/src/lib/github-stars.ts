import {
  createStarLoader,
  GITHUB_REPO,
  GITHUB_STARS_MAX_AGE_SECONDS,
} from "@alchemy/shared/github";
import { unstable_cache } from "next/cache";

/*
 * The loader throws when GitHub gives no count. The cache stores nothing
 * then and keeps serving the count it already has, so a failed request does
 * not blank the header for an hour.
 */
const cachedStars = unstable_cache(
  createStarLoader(),
  ["github-stars", GITHUB_REPO],
  { revalidate: GITHUB_STARS_MAX_AGE_SECONDS },
);

/**
 * Star count of the public repository for the header, fetched on the server
 * at most once an hour. Null when GitHub has never answered: the header then
 * shows the link without a number.
 */
export async function getGithubStars(): Promise<number | null> {
  try {
    return await cachedStars();
  } catch {
    return null;
  }
}
