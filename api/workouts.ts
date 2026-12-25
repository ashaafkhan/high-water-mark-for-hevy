import { cleanWorkouts } from './_lib/clean.js';
import { readConfig } from './_lib/config.js';
import { getPage, withSession } from './_lib/hevy.js';
import { pageParam } from './_lib/http.js';

export function GET(request: Request): Promise<Response> {
  return withSession(request, readConfig(), async (hevy) => {
    const page = pageParam(new URL(request.url));
    return cleanWorkouts(await getPage(hevy, 'workouts', (n) => `/v1/workouts?page=${n}&pageSize=10`, page), page);
  });
}
