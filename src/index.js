import { onRequestGet as announcementsGet, onRequestPost as announcementsPost } from '../functions/api/announcements.js';
import { onRequestGet as statsGet, onRequestPost as statsPost } from '../functions/api/stats.js';
import { onRequestGet as authGet, onRequestPost as authPost } from '../functions/api/admin-auth.js';
import { onRequestPost as geminiPost } from '../functions/api/gemini-edit.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const context = { request, env, ctx, params: {} };

    if (url.pathname === '/api/announcements') {
      if (request.method === 'GET') return announcementsGet(context);
      if (request.method === 'POST') return announcementsPost(context);
    }

    if (url.pathname === '/api/stats') {
      if (request.method === 'GET') return statsGet(context);
      if (request.method === 'POST') return statsPost(context);
    }

    if (url.pathname === '/api/admin-auth') {
      if (request.method === 'GET') return authGet(context);
      if (request.method === 'POST') return authPost(context);
    }

    if (url.pathname === '/api/gemini-edit') {
      if (request.method === 'POST') return geminiPost(context);
    }

    if (env && env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  }
};
