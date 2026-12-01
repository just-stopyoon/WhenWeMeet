// GA4, moved from the Vercel gateway (api/gateway.js) into the app's own
// document head (#20 section 4).
export const GA_MEASUREMENT_ID = 'G-R553VVDCZ4';

// Only the production domain is tagged; test servers, localhost and
// *.workers.dev are not. A port on the production name is still production.
export function analyticsEnabled(host: unknown): boolean {
  return typeof host === 'string' && /^whenmeet\.net(?::\d+)?$/i.test(host);
}

// Same script the gateway injected. It reads only the action type of
// same-origin /api/meeting POSTs, never the PIN, nickname, invite code or
// submitted content, and reads the response from a clone.
export const analyticsScript = `window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
var safeReferrer = '';
try { safeReferrer = document.referrer ? new URL(document.referrer).origin + '/' : ''; } catch (_) {}
gtag('set', {page_location: window.location.origin + '/', page_referrer: safeReferrer, page_title: '언제 만날래'});
gtag('config', '${GA_MEASUREMENT_ID}', {allow_google_signals: false, allow_ad_personalization_signals: false});
(function () {
  if (!window.fetch || window.__whenMeetEventsInstalled) return;
  window.__whenMeetEventsInstalled = true;
  var originalFetch = window.fetch;
  window.fetch = function (input, init) {
    var action = null;
    try {
      var url = new URL(typeof input === 'string' ? input : input.url, window.location.origin);
      if (url.origin === window.location.origin && url.pathname === '/api/meeting' &&
          init && String(init.method).toUpperCase() === 'POST' && typeof init.body === 'string') {
        action = JSON.parse(init.body).type;
      }
    } catch (_) {}
    var result = originalFetch.apply(this, arguments);
    if (action) result.then(function (response) {
      if (!response.ok) return;
      return response.clone().json().then(function (data) {
        if (data.error || !data.room) return;
        var names = {
          create: 'meeting_created', join: 'meeting_joined',
          schedule: 'availability_submitted', date: 'meeting_date_confirmed',
          vote: 'region_vote_submitted', addLink: 'place_link_added'
        };
        if (Object.prototype.hasOwnProperty.call(names, action)) gtag('event', names[action]);
        if ((action === 'vote' || action === 'random') && data.room.stage === 'final') {
          gtag('event', 'meeting_location_confirmed');
        }
      });
    }).catch(function () { /* Analytics must never affect the app request. */ });
    return result;
  };
})();`;
