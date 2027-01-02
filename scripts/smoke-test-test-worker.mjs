const BASE_URL = (process.env.OSRSHUB_TEST_BASE_URL ??
  'https://osrshubtest.prices-app.workers.dev').replace(/\/$/, '');

const ROUTES = [
  { name: 'website', path: '/', requireSuccess: true },
  { name: 'data-health', path: '/api/data/health', requireSuccess: true },
  { name: 'data-knowledge', path: '/api/data/knowledge', requireSuccess: true },
];

async function checkRoute(route) {
  const url = new URL(route.path, BASE_URL);
  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { accept: 'application/json, text/html;q=0.9, */*;q=0.8' },
      signal: AbortSignal.timeout(12_000),
      redirect: 'follow',
    });
  } catch (error) {
    return {
      name: route.name,
      path: route.path,
      reachable: false,
      ok: false,
      error: error instanceof Error ? error.name + ': ' + error.message : String(error),
    };
  }

  const contentType = response.headers.get('content-type') ?? '';
  const body = await response.text();
  let jsonKeys = [];
  let jsonValid = false;
  if (contentType.toLowerCase().includes('json') && body.length > 0) {
    try {
      const parsed = JSON.parse(body);
      jsonValid = true;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        jsonKeys = Object.keys(parsed).slice(0, 20);
      }
    } catch {
      jsonValid = false;
    }
  }

  const ok = response.status >= 200 && response.status < 300;
  return {
    name: route.name,
    path: route.path,
    reachable: true,
    status: response.status,
    ok,
    contentType,
    bodyBytes: Buffer.byteLength(body),
    jsonValid: contentType.toLowerCase().includes('json') ? jsonValid : null,
    jsonKeys,
    redirected: response.redirected,
    finalPath: new URL(response.url).pathname,
  };
}

async function main() {
  const results = [];
  for (const route of ROUTES) {
    results.push(await checkRoute(route));
  }

  const report = {
    baseUrl: BASE_URL,
    method: 'GET',
    routes: results,
    writesPerformed: false,
    adminRoutesAccessed: false,
    syncEndpointInvoked: false,
    d1Modified: false,
    deployed: false,
  };
  console.log(JSON.stringify(report, null, 2));

  const failures = results.filter(result => !result.ok);
  if (failures.length > 0) {
    console.error('One or more public test routes did not return a 2xx status.');
    process.exitCode = 1;
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
