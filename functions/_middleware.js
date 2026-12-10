export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.pathname === '/owner-stats' || url.pathname === '/owner-stats/') {
    url.pathname = '/admin';
    return Response.redirect(url.toString(), 302);
  }
  return context.next();
}
