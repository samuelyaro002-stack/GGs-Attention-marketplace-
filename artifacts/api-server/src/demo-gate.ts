import { isAdminUser } from "./middlewares/security";

/**
 * Demo scoring invents likes and XP from the link, so it must never run for ordinary users with real rewards.
 * Admins can use it to test. Setting ALLOW_DEMO_SUBMISSIONS=true opens it to everyone (testing only).
 */
export function demoSubmissionsAllowed(userId: string | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.ALLOW_DEMO_SUBMISSIONS === "true") return true;
  return Boolean(userId) && isAdminUser(userId as string);
}
