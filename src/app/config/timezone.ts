/**
 * The app works in Egypt time. Task deadlines ("10:00 PM"), class start times, the
 * deadline checker's "today" and Zoom attendance times are all read in this zone,
 * whatever zone the server machine (or Vercel) runs in.
 *
 * Imported first in server.ts. APP_TIMEZONE can override it; the default is Africa/Cairo
 * (the same zone Zoom meetings are created in).
 */
export const APP_TIMEZONE = process.env.APP_TIMEZONE || 'Africa/Cairo';

process.env.TZ = APP_TIMEZONE;
