import { cleanEvents } from './_lib/clean.js';
import { readConfig } from './_lib/config.js';
import { getPage, withSession } from './_lib/hevy.js';
import { pageParam, sinceParam } from './_lib/http.js';

export function GET(request: Request): Promise<Response> {
  return withSession(request, readConfig(), async (hevy) => {
    const url = new URL(request.url);
    const page = pageParam(url);
    const since = encodeURIComponent(sinceParam(url));
    const urlOf = (n: number) => `/v1/workouts/events?since=${since}&page=${n}&pageSize=10`;
    return cleanEvents(await getPage(hevy, 'events', urlOf, page), page);
  });
}
