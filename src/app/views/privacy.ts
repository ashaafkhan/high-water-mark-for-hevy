import { BRAND } from '../../brand';
import type { View } from '../context';
import { h, type Child } from '../dom';
import { LEGAL } from '../legal';
import { heading } from '../parts';
import { HISTORY_NOTE } from './data';

const part = (title: string, ...body: Child[]) => h('section', {}, h('h2', {}, title), body);
const p = (...text: Child[]) => h('p', {}, ...text);
const items = (...lines: [string, Child][]) => h('ul', { class: 'plain' }, lines.map(([term, text]) => h('li', {}, h('strong', {}, `${term} `), text)));

export function privacyView(): View {
  const contact = LEGAL.contact ?? 'the contact address, which is not published yet';
  return {
    title: 'Privacy notice',
    main: [h('div', { class: 'reading' },
      heading('Privacy notice'),
      h('p', { class: 'soft' }, `Last updated ${LEGAL.updated}`),
      h('p', { class: 'lede' }, `${BRAND.fullName} can read your sessions and cannot change them. Your history is saved in your own browser, not in a database of ours. There is no AI, no analytics and no advertising.`),
      p(BRAND.independence, ' ', LEGAL.operator && LEGAL.contact ? `It is run by ${LEGAL.operator}. Contact: ${LEGAL.contact}.` : 'The name and contact address of the person who runs it are not published here yet.'),
      part('What we receive from Hevy',
        p('If you connect your account, you give the app one permission: to read your workouts (read-workout). The sample needs no account.'),
        p(h('strong', {}, 'We use:')),
        items(
          ['Your workouts:', 'titles, dates and times, exercises, sets, weights, reps, distances, durations, set types and effort ratings, how many workouts there are, and Hevy\'s ID numbers for workouts and exercises. Titles are included, so anything personal typed in one comes too. Effort ratings are used only to say when the same set was logged as easier. End times are saved with the rest and not used.'],
          ['Your Hevy username,', 'to show which account is connected and to keep each person\'s saved history apart. It goes on a poster only if you ask for it.'],
          ['Access tokens,', 'the keys that let the app read your workouts. We never see your Hevy password.']),
        p(h('strong', {}, 'We receive but throw away: '), 'notes and descriptions, photos and videos attached to workouts, routine links, your Hevy user ID and your profile picture. Hevy may send these. Our server never passes them on or saves them.')),
      part('Where it goes',
        items(
          ['Your browser', 'keeps a copy of your workouts and your username, so the app opens quickly. It also remembers sets you hide or mark as right, stored with your username, and choices such as kg or lb and the day or night chart.'],
          ['Cookies in your browser', 'handle sign-in. One holds your tokens, their expiry time, your username and a random session number, encrypted so that only our server can read it. Another protects the sign-in step and lasts 10 minutes. Neither is used for tracking.'],
          ['Our server', 'passes your workouts from Hevy to your browser without saving them. It may briefly hold renewed tokens and your username in memory, so that you stay signed in, and the session number after you disconnect, so that the session cannot start again.'],
          ['Vercel,', `our hosting company, runs that server${LEGAL.hostRegion ? ` in ${LEGAL.hostRegion}` : ''}. Your workouts pass through it on their way to you.`]),
        p('Vercel records technical details of each visit: your IP address, the approximate place worked out from it, browser type, the time, the address requested and the requests our server makes to Hevy. Our own code writes nothing to these records. The names of your lifts, your workouts and the dates you look at are kept out of the addresses it sees.'),
        p('An address can show roughly when your history was last updated, and the one-time code Hevy sends when you sign in. That code is used at once and then no longer works. If the sign-in fails, an unused code expires after 10 minutes.'),
        p('Vercel also uses these records for its own purposes, under its own privacy notice, and its terms let it use content that passes through its service to improve its products. It is a US company, so your data may be processed in the United States and in other countries where it or its suppliers operate.'),
        p('We do not sell your data, combine it with other people\'s, or share it with anyone except Vercel. We do not use it to train AI. ', LEGAL.trainingOff ? 'We have turned off Vercel\'s use of it for training AI models. ' : 'Whether Vercel may use it to train AI models is a setting we have not yet confirmed is off. ', 'A poster is made in your browser and is shared only if you share it.')),
      part('Why we may use it',
        items(
          ['Workouts, username and tokens:', `to give you the maps you asked for. Lawful basis: ${LEGAL.basis.account}.`],
          ['Technical records:', `to keep the service secure and working. Lawful basis: ${LEGAL.basis.records}.`]),
        !LEGAL.basis.confirmed && p('The person who runs the app has not confirmed these two grounds yet. Accounts cannot connect until that is done.')),
      part('How long it is kept',
        items(
          ['Workouts, username and hidden or marked sets:', 'in your browser until you disconnect. If they have not been updated from Hevy for 30 days, or your sign-in has ended, they are deleted the next time you open the app.'],
          ['Sets you hide in the sample:', 'until you disconnect, or until you clear this site\'s data. They say nothing about your own training.'],
          ['Choices such as kg or lb:', 'until you clear this site\'s data in your browser. They say nothing about your training.'],
          ['A note that a disconnect did not finish:', 'only until it has finished. It says nothing else.'],
          ['Sign-in cookie:', 'until you disconnect, or at most 60 days after your last visit.'],
          ['Technical records:', LEGAL.logPeriod ? `we can view them for ${LEGAL.logPeriod}. Vercel may keep its own copy for longer.` : 'for as long as Vercel keeps them.'])),
      part('How to stop and delete',
        h('ol', { class: 'steps' },
          h('li', {}, 'Here: open ', h('a', { href: '/data' }, 'Your data'), ' and choose Disconnect and delete.'),
          h('li', {}, 'In Hevy: open your settings, then Apps and AI plugins, and remove the app. This ends its access.')),
        p('If you only do the second step, access ends at once, but sessions already saved stay in your browser until the app is next opened there. Repeat the first step in each browser you used. If you never open the app again, clear this site\'s data in your browser settings. On a shared device, disconnect when you finish. Posters you saved are yours and are not deleted.'),
        p(HISTORY_NOTE)),
      part('Your rights',
        p(`Depending on where you live, you can ask to see, correct, move, limit or delete your data, or object to its use. Write to ${contact}. Most of it is only in your browser, so we may not hold a copy. You can also complain to your local data protection authority.`),
        p('The app makes no automated decisions about you and gives no medical advice. It is for Hevy users aged 16 or over.')),
      part('Changes',
        p('If this notice changes, the date above changes. If we want to use your data in a new way, we will tell you before we start.')))],
  };
}
