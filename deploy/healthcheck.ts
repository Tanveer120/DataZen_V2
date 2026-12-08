import "dotenv/config";

export async function checkHealth(
  url = process.env.HEALTHCHECK_URL ?? `http://127.0.0.1:${process.env.PORT ?? "3000"}/api/ready`,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; status: number; body: unknown }> {
  const res = await fetchImpl(url, {
    method: "GET",
    signal: AbortSignal.timeout(5000),
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const ready =
    res.ok &&
    typeof body === "object" &&
    body !== null &&
    (body as { ready?: boolean }).ready === true;
  return { ok: ready, status: res.status, body };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  checkHealth()
    .then((result) => {
      if (!result.ok) {
        console.error("DataZen healthcheck failed:", result);
        process.exit(1);
      }
      console.log("DataZen healthcheck OK:", result);
    })
    .catch((err) => {
      console.error("DataZen healthcheck error:", err);
      process.exit(1);
    });
}
