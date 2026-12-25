import { cleanCount } from './_lib/clean.js';
import { readConfig } from './_lib/config.js';
import { withSession } from './_lib/hevy.js';

export function GET(request: Request): Promise<Response> {
  return withSession(request, readConfig(), async (hevy) => cleanCount(await hevy.get('/v1/workouts/count')));
}
