/** Optional capabilities and settings supplied by the office server. */
export type RuntimeEnv = Env & {
  SESSION_COOKIE_NAME?: string;
  OFFICE_NETWORK_FILE?: (reference: string, headOnly: boolean) => Promise<Response | null>;
};
