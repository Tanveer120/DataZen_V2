import "dotenv/config";
import path from "node:path";
import { pathToFileURL } from "node:url";

export interface LoadTestResult {
  concurrency: number;
  iterations: number;
  totalRequests: number;
  failures: number;
  p50Ms: number;
  p95Ms: number;
  rssMbBefore: number | null;
  rssMbAfter: number | null;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx]!;
}

export async function runLoadTest(opts: {
  baseUrl: string;
  cookieHeader: string;
  csrfToken: string;
  reportId: string;
  concurrency?: number;
  iterations?: number;
}): Promise<LoadTestResult> {
  const concurrency = opts.concurrency ?? 30;
  const iterations = opts.iterations ?? 3;
  const latencies: number[] = [];
  let failures = 0;

  const getRss = async (): Promise<number | null> => {
    try {
      const res = await fetch(`${opts.baseUrl}/api/health`);
      const data = (await res.json()) as { memory?: { rssMb?: number } };
      return data.memory?.rssMb ?? null;
    } catch {
      return null;
    }
  };

  const rssMbBefore = await getRss();

  const worker = async (workerId: number) => {
    for (let i = 0; i < iterations; i++) {
      const t0 = Date.now();
      try {
        const isExport = (workerId + i) % 5 === 0;
        if (isExport) {
          const initRes = await fetch(`${opts.baseUrl}/reports/${opts.reportId}/export`, {
            method: "POST",
            headers: {
              cookie: opts.cookieHeader,
              "x-dz-csrf": opts.csrfToken,
              "content-type": "application/json",
            },
            body: JSON.stringify({}),
          });
          if (!initRes.ok) {
            failures += 1;
          } else {
            const { downloadUrl } = (await initRes.json()) as { downloadUrl: string };
            const dlRes = await fetch(`${opts.baseUrl}${downloadUrl}`, {
              headers: { cookie: opts.cookieHeader },
            });
            if (!dlRes.ok) failures += 1;
          }
        } else {
          const execRes = await fetch(`${opts.baseUrl}/reports/${opts.reportId}/execute?page=${(i % 3) + 1}`, {
            method: "POST",
            headers: {
              cookie: opts.cookieHeader,
              "x-dz-csrf": opts.csrfToken,
              "content-type": "application/json",
            },
            body: JSON.stringify({}),
          });
          if (!execRes.ok) failures += 1;
        }
      } catch {
        failures += 1;
      } finally {
        latencies.push(Date.now() - t0);
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, (_, idx) => worker(idx)));
  const rssMbAfter = await getRss();

  latencies.sort((a, b) => a - b);
  return {
    concurrency,
    iterations,
    totalRequests: concurrency * iterations,
    failures,
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    rssMbBefore,
    rssMbAfter,
  };
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1]!)).href;
if (isMain) {
  const baseUrl = process.env.LOAD_BASE_URL ?? "http://127.0.0.1:3000";
  const cookieHeader = process.env.LOAD_COOKIE ?? "";
  const csrfToken = process.env.LOAD_CSRF ?? "";
  const reportId = process.env.LOAD_REPORT_ID ?? "";
  if (!reportId || !cookieHeader) {
    console.error("Set LOAD_BASE_URL, LOAD_COOKIE, LOAD_CSRF, and LOAD_REPORT_ID to run load test.");
    process.exit(1);
  }
  runLoadTest({ baseUrl, cookieHeader, csrfToken, reportId })
    .then((res) => {
      console.log("Load test summary:", res);
      if (res.failures > 0) process.exit(1);
    })
    .catch((err) => {
      console.error("Load test failed:", err);
      process.exit(1);
    });
}
