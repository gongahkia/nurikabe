export const ANALYTICS_EVENTS = { APP_STARTED: "app_started", GET_LICENSE: "get_license" } as const;
// Personal edition sends no analytics.
export const captureEvent = async (_name: string, _properties?: Record<string, unknown>) => {};
export const trackAppStart = async (_version: string, _instance: string) => {};
