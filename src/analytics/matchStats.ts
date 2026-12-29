import { DURATION_BUCKETS } from './events';

/** Loopback (*.localhost included), private networks and .local names: a model server on this machine or network. */
const LOCAL_HOST = /^(localhost|.+\.localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[^.]+\.local)$/i;

export function isLocalHost(hostname: string): boolean {
  return LOCAL_HOST.test(hostname);
}

/** A Firebase Hosting preview channel, `<site>--<channel>-<hash>.web.app` (npm run deploy:preview). */
const PREVIEW_CHANNEL_HOST = /^[a-z0-9-]+--[a-z0-9-]+\.web\.app$/i;

export function isPreviewChannelHost(hostname: string): boolean {
  return PREVIEW_CHANNEL_HOST.test(hostname);
}

export function durationBucket(gameSeconds: number): (typeof DURATION_BUCKETS)[number] {
  const m = gameSeconds / 60;
  if (m < 2) return '0-2m';
  if (m < 5) return '2-5m';
  if (m < 10) return '5-10m';
  if (m < 15) return '10-15m';
  if (m < 20) return '15-20m';
  if (m < 30) return '20-30m';
  return '30m+';
}
