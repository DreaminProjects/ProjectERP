#!/usr/bin/env node
/**
 * All-in-one backend supervisor for Render's free tier.
 *
 * Render free gives ONE web service within 750 instance-hours/month, so the
 * gateway + auth + catalog + inventory + sales run as child processes in a
 * single container instead of five services. Databases stay separate
 * (auth/catalog/inventory/sales) on Neon; only compute is merged.
 *
 * Boot order: gateway on $PORT FIRST -> migrations (idempotent) -> services
 * -> wait /health/ready. This order is load-bearing: Render scans for an
 * open port and health-checks /health/live; when children started first,
 * an internal service (catalog, then sales) claimed the public port and
 * every /api/v1/* request 404'd on the wrong process while health stayed
 * green (2026-12-29 login outage). Gateway /health/live answers at once;
 * /health/ready stays 503 until every downstream service is ready, and the
 * proxy returns 503 until upstreams accept connections. Children also bind
 * loopback only. Children restart with exponential backoff; SIGTERM is
 * forwarded so Render deploys/restarts shut down cleanly.
 */
'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');

const APP_ROOT = process.env.APP_ROOT || path.resolve(__dirname, '..', '..');

// Start order matters on 512 MB: inventory (Payments/Sales data) and auth
// (sign-in/session) first, staggered below, so boot CPU/memory spikes do not
// take every service down together (2026-12-29 Payments outage).
const SERVICES = [
  { name: 'inventory', port: 3002, database: 'inventory', migrate: true },
  { name: 'auth', port: 3004, database: 'auth', migrate: true },
  { name: 'catalog', port: 3001, database: 'catalog', migrate: true },
  { name: 'sales', port: 3003, database: 'sales', migrate: false },
];

// Five Nest processes idle at ~100 MB RSS each locally; uncapped V8 heaps let
// GC lag until the 512 MB cgroup kills a child. Caps keep total old-space
// <= 288 MB and force earlier collection. Inventory carries the most routes.
const HEAP_MB = { gateway: 48, inventory: 80, auth: 64, catalog: 48, sales: 48 };
function nodeArgsFor(name) {
  return [`--max-old-space-size=${HEAP_MB[name] ?? 48}`, '--max-semi-space-size=2', '--optimize-for-size'];
}

function databaseFor(service, env) {
  return env[`${service.name.toUpperCase()}_PGDATABASE`] || service.database;
}

function childEnv(service, env) {
  return {
    ...env,
    NODE_ENV: env.NODE_ENV || 'production',
    PORT: String(service.port),
    // Loopback only: Render scans for an open port to route public traffic.
    // If a child binds 0.0.0.0 it can win that scan (catalog starts first)
    // and every /api/v1/* request 404s on the wrong service while
    // /health/ready still answers. Only the gateway may be public.
    HOST: '127.0.0.1',
    PGDATABASE: databaseFor(service, env),
    // Small pools: 5 processes on a 512 MB free instance + Neon compute.
    PGPOOL_MAX: env.PGPOOL_MAX || '2',
    CATALOG_SERVICE_URL: env.CATALOG_SERVICE_URL || 'http://127.0.0.1:3001',
  };
}

function gatewayEnv(env) {
  return {
    ...env,
    NODE_ENV: env.NODE_ENV || 'production',
    PORT: String(env.PORT || 10000),
    AUTH_SERVICE_URL: 'http://127.0.0.1:3004',
    CATALOG_SERVICE_URL: 'http://127.0.0.1:3001',
    INVENTORY_SERVICE_URL: 'http://127.0.0.1:3002',
    SALES_SERVICE_URL: 'http://127.0.0.1:3003',
    // Vercel rewrite + Render proxy sit in front of the gateway.
    TRUST_PROXY_HOPS: env.TRUST_PROXY_HOPS || '2',
  };
}

function missingEnv(env) {
  const missing = [];
  for (const name of ['PGHOST', 'PGUSER', 'PGPASSWORD']) {
    if (!env[name]) missing.push(name);
  }
  if (!env.AUTH_JWT_PRIVATE_KEY && !env.AUTH_JWT_PRIVATE_KEY_PATH) {
    missing.push('AUTH_JWT_PRIVATE_KEY');
  }
  if (!env.GATEWAY_JWT_PUBLIC_KEY && !env.GATEWAY_JWT_PUBLIC_KEY_PATH) {
    missing.push('GATEWAY_JWT_PUBLIC_KEY');
  }
  return missing;
}

function backoffDelay(attempt) {
  return Math.min(1000 * 2 ** attempt, 10000);
}

function serviceEntry(service) {
  return path.join(APP_ROOT, 'services', service.name, 'dist', 'main.js');
}

function log(name, chunk) {
  for (const line of String(chunk).split('\n')) {
    if (line.trim()) process.stdout.write(`[${name}] ${line}\n`);
  }
}

function runOnce(name, entry, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...nodeArgsFor(name.split('-')[0]), entry], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (c) => log(name, c));
    child.stderr.on('data', (c) => log(name, c));
    child.on('error', () => resolve(1));
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

async function runMigrations(env) {
  await Promise.all(SERVICES.filter((s) => s.migrate).map(async (service) => {
    const entry = path.join(APP_ROOT, 'services', service.name, 'dist', 'migrate.js');
    const migrateEnv = {
      ...childEnv(service, env),
      MIGRATIONS_DIR: path.join(APP_ROOT, 'services', service.name, 'migrations'),
    };
    // Neon compute scales to zero; first connection may need a wake-up retry.
    let code = 1;
    for (let attempt = 0; attempt < 6 && code !== 0; attempt += 1) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, backoffDelay(attempt - 1)));
      code = await runOnce(`${service.name}-migrate`, entry, migrateEnv);
    }
    if (code !== 0) {
      // Non-fatal: exiting here crash-loops the whole container on Render
      // (Exited with status 1, 2026-12-29 23:58) and takes login/Payments
      // down with it. Start services anyway; /health/ready stays honest
      // and the failure is loud in logs for follow-up.
      console.error(`[supervisor] ${service.name} migrations FAILED (exit ${code}); starting services anyway`);
    }
  }));
}

async function waitReady(name, url, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${name} did not become ready at ${url}`);
}

const children = new Map();
let shuttingDown = false;

function supervise(name, entry, env) {
  let attempt = 0;
  let startedAt = Date.now();
  const start = () => {
    startedAt = Date.now();
    const child = spawn(process.execPath, [...nodeArgsFor(name), entry], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    children.set(name, child);
    child.stdout.on('data', (c) => log(name, c));
    child.stderr.on('data', (c) => log(name, c));
    child.on('exit', (code, signal) => {
      children.delete(name);
      if (shuttingDown) return;
      if (Date.now() - startedAt > 60000) attempt = 0;
      const delay = backoffDelay(attempt);
      attempt += 1;
      console.error(`[supervisor] ${name} exited (code=${code} signal=${signal}); restarting in ${delay}ms`);
      setTimeout(start, delay).unref?.();
    });
  };
  start();
}

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`[supervisor] ${signal} received; stopping children`);
  for (const child of children.values()) child.kill('SIGTERM');
  setTimeout(() => process.exit(0), 8000).unref?.();
  const check = setInterval(() => {
    if (children.size === 0) {
      clearInterval(check);
      process.exit(0);
    }
  }, 250);
  check.unref?.();
}

/**
 * Modular monolith (default since 2026-12-30): gateway + auth/catalog/
 * inventory/sales Nest modules in ONE Node process. Five processes idled
 * at ~523 MB summed RSS on Render's 512 MB free instance and flapped on
 * every redeploy; one process shares V8/modules and boots in seconds.
 * Boundaries stay: same modules, routes, DB schemas, loopback ports and
 * gateway proxy contracts, so splitting back out is BACKEND_MODE=services
 * (rollback) or separate deploys later. Only gateway binds public $PORT.
 */
async function startMonolith(env) {
  Object.assign(process.env, gatewayEnv(env), { PGPOOL_MAX: env.PGPOOL_MAX || '2' });
  const gateway = require(path.join(APP_ROOT, 'apps', 'api-gateway', 'dist', 'main.js'));
  await gateway.bootstrap(Number(process.env.PORT || 10000));
  console.info(`[monolith] gateway live on port ${process.env.PORT || 10000}; starting modules`);
  await runMigrations(env);
  await Promise.all(SERVICES.map(async (service) => {
    try {
      const mod = require(serviceEntry(service));
      await mod.bootstrap(service.port, '127.0.0.1');
      console.info(`[monolith] ${service.name} module live on 127.0.0.1:${service.port}`);
    } catch (error) {
      console.error(`[monolith] ${service.name} module failed to start:`, error instanceof Error ? error.stack : error);
    }
  }));
  const mem = process.memoryUsage();
  console.info(`[monolith] all modules started; rss=${Math.round(mem.rss / 1048576)}MB heapUsed=${Math.round(mem.heapUsed / 1048576)}MB`);
}

async function main() {
  const missing = missingEnv(process.env);
  if (missing.length > 0) {
    console.error(`[supervisor] Missing required environment variables: ${missing.join(', ')} (see docs/DEPLOY.md)`);
    process.exit(1);
  }
  process.on('unhandledRejection', (reason) => {
    console.error('[supervisor] unhandled rejection (continuing):', reason instanceof Error ? reason.stack : reason);
  });
  process.on('uncaughtException', (error) => {
    console.error('[supervisor] uncaught exception (continuing):', error.stack);
  });
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  if ((process.env.BACKEND_MODE || 'monolith') !== 'services') {
    await startMonolith(process.env);
    return;
  }
  const gatewayPort = process.env.PORT || 10000;
  supervise('gateway', path.join(APP_ROOT, 'apps', 'api-gateway', 'dist', 'main.js'), gatewayEnv(process.env));
  try {
    await waitReady('gateway', `http://127.0.0.1:${gatewayPort}/health/live`);
  } catch (error) {
    // supervise() keeps restarting the gateway; a fatal exit here only
    // makes Render restart the whole container and flap every service.
    console.error(`[supervisor] gateway not live yet, continuing: ${error instanceof Error ? error.message : error}`);
  }
  console.info(`[supervisor] gateway live on port ${gatewayPort}; starting services`);
  await runMigrations(process.env);
  for (const service of SERVICES) {
    supervise(service.name, serviceEntry(service), childEnv(service, process.env));
    // Short fixed stagger only: waiting for each Nest boot to finish before
    // starting the next made catalog/sales (last) unavailable for over a
    // minute on every redeploy (2026-12-30 01:34). Heap caps bound memory;
    // boots overlap and readiness is awaited in parallel below.
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  await Promise.all(SERVICES.map(async (service) => {
    try {
      await waitReady(service.name, `http://127.0.0.1:${service.port}/health/ready`);
      console.info(`[supervisor] ${service.name} ready`);
    } catch (error) {
      // Never kill the whole container because one downstream is slow/crashing:
      // supervise() keeps restarting it and gateway /health/ready stays honest
      // 503 until it recovers. Fatal shutdown here looped every ~90s and took
      // login down with it (2026-12-29).
      console.error(`[supervisor] ${service.name} not ready yet, continuing: ${error instanceof Error ? error.message : error}`);
    }
  }));
  console.info('[supervisor] all services ready');
}

if (require.main === module) {
  main().catch((error) => {
    console.error('[supervisor] fatal:', error instanceof Error ? error.message : error);
    shutdown('fatal');
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 1000).unref?.();
  });
}

module.exports = { SERVICES, HEAP_MB, nodeArgsFor, childEnv, gatewayEnv, missingEnv, backoffDelay, databaseFor, startMonolith };
