import crypto from "crypto";

const BASE_URL = process.env.TEST_BASE_URL ?? "http://localhost:3000";
const ADMIN_KEY = process.env.ADMIN_TEST_KEY ?? "prowider-test-admin-2026";
const WEBHOOK_SECRET =
  process.env.WEBHOOK_SECRET ?? "dev-webhook-secret-change-me-in-production-32bytes";

function assert(condition: unknown, message: string) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function run() {
  console.log(`Running Prowider verification against ${BASE_URL}\n`);

  // 1. Health check
  const healthRes = await fetch(`${BASE_URL}/api/health`);
  const health = await healthRes.json();
  assert(healthRes.ok && health.database === "connected", "Database health check failed");
  assert(health.counts.services === 3, "Expected 3 seeded services");
  assert(health.counts.providers === 8, "Expected 8 seeded providers");
  console.log("✔ 1. Health check passed (PostgreSQL connected, 3 services, 8 providers)");

  // 2. Duplicate rule test (same mobile + same service = 409; different service = 201)
  const testMobile = `99${String(Date.now()).slice(-8)}`;
  const leadPayload = (serviceId: number) => ({
    customerName: "Verify Bot",
    mobileNumber: testMobile,
    city: "Bengaluru",
    serviceId,
    description: "Automated verification test enquiry for concurrency and allocation rules.",
  });

  const s1First = await fetch(`${BASE_URL}/api/leads`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(leadPayload(1)),
  });
  const s1Body = await s1First.json();
  assert(s1First.status === 201, `Expected 201 for first S1 lead, got ${s1First.status}`);

  const [s2Res, s1DupRes] = await Promise.all([
    fetch(`${BASE_URL}/api/leads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(leadPayload(2)),
    }),
    fetch(`${BASE_URL}/api/leads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(leadPayload(1)),
    }),
  ]);

  assert(s2Res.status === 201, `Expected 201 for same mobile on Service 2, got ${s2Res.status}`);
  assert(s1DupRes.status === 409, `Expected 409 for duplicate mobile+Service 1, got ${s1DupRes.status}`);
  console.log("✔ 2. Duplicate enquiry rule verified (S1=201, S2=201, S1 duplicate=409)");

  // Verify mandatory provider rule if assigned
  if (s1Body.status === "ASSIGNED") {
    const ids = s1Body.assignedProviders.map((p: { id: number }) => p.id);
    assert(ids.length === 3, `Expected 3 providers for S1 lead, got ${ids.length}`);
    assert(ids.includes(1), "Mandatory Provider 1 missing from Service 1 assignment");
    console.log(`✔ 3. Service 1 allocation verified: providers [${ids.join(", ")}]`);
  } else {
    console.log(`ℹ 3. Service 1 marked pending (likely quota full): ${s1Body.pendingReason}`);
  }

  // 4. Auth check on protected test endpoint
  const unauthRes = await fetch(`${BASE_URL}/api/test/overview`);
  assert(unauthRes.status === 401, `Expected 401 without admin auth, got ${unauthRes.status}`);
  const authRes = await fetch(`${BASE_URL}/api/test/overview`, {
    headers: { "x-admin-test-key": ADMIN_KEY },
  });
  assert(authRes.ok, `Expected 200 with valid x-admin-test-key, got ${authRes.status}`);
  console.log("✔ 4. /api/test/* protection verified (401 unauthenticated, 200 authenticated)");

  // 5. Subscription & Webhook security (pending -> invalid sig -> valid success -> duplicate replay)
  const subRes = await fetch(`${BASE_URL}/api/subscribe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerId: 1 }),
  });
  const subData = await subRes.json();
  assert(subRes.status === 201 && subData.payment.status === "PENDING", "Subscribe must create PENDING");

  const eventId = `evt_verify_${Date.now()}`;
  const rawBody = JSON.stringify({
    event_id: eventId,
    event_type: "payment.succeeded",
    payment_ref: subData.payment.paymentRef,
  });

  // 5a. Invalid signature
  const badSig = `sha256=${crypto.createHmac("sha256", "wrong-secret").update(rawBody).digest("hex")}`;
  const badRes = await fetch(`${BASE_URL}/api/webhook/payment-success`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-webhook-signature": badSig },
    body: rawBody,
  });
  assert(badRes.status === 401, `Expected 401 for invalid signature, got ${badRes.status}`);

  // 5b. Valid signature
  const goodSig = `sha256=${crypto.createHmac("sha256", WEBHOOK_SECRET).update(rawBody).digest("hex")}`;
  const okRes = await fetch(`${BASE_URL}/api/webhook/payment-success`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-webhook-signature": goodSig },
    body: rawBody,
  });
  const okBody = await okRes.json();
  assert(okRes.status === 200 && okBody.status === "PROCESSED", `Expected PROCESSED, got ${JSON.stringify(okBody)}`);

  // 5c. Duplicate replay
  const dupRes = await fetch(`${BASE_URL}/api/webhook/payment-success`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-webhook-signature": goodSig },
    body: rawBody,
  });
  const dupBody = await dupRes.json();
  assert(
    dupRes.status === 200 && dupBody.duplicate === true && dupBody.status === "DUPLICATE_IGNORED",
    `Expected DUPLICATE_IGNORED, got ${JSON.stringify(dupBody)}`
  );
  console.log("✔ 5. Payment webhook security verified (invalid=401, valid=PROCESSED, replay=DUPLICATE_IGNORED)");

  // 6. 20 simultaneous requests stress test
  const burst = await Promise.all(
    Array.from({ length: 20 }, (_, i) => {
      const mobile = `97${String(Date.now() % 1000000).padStart(6, "0")}${String(i).padStart(2, "0")}`;
      return fetch(`${BASE_URL}/api/leads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: `Burst ${i}`,
          mobileNumber: mobile,
          city: "Pune",
          serviceId: 1,
          description: `Stress test lead ${i} fired concurrently.`,
        }),
      }).then(async (r) => ({ status: r.status, body: await r.json() }));
    })
  );

  const serverErrors = burst.filter((r) => r.status >= 500);
  assert(serverErrors.length === 0, `Encountered ${serverErrors.length} 5xx errors in 20-lead burst`);
  const assignedCount = burst.filter((r) => r.body.status === "ASSIGNED").length;
  const pendingCount = burst.filter((r) => r.body.status === "PENDING_ALLOCATION").length;
  console.log(
    `✔ 6. 20 simultaneous leads completed with 0 server errors (assigned=${assignedCount}, pending=${pendingCount})`
  );

  // 7. Verify quota invariant on PostgreSQL via test overview
  const overviewRes = await fetch(`${BASE_URL}/api/test/overview`, {
    headers: { "x-admin-test-key": ADMIN_KEY },
  });
  const overview = await overviewRes.json();
  for (const p of overview.providers) {
    assert(
      p.leadsUsed >= 0 && p.leadsUsed <= p.monthlyQuota,
      `${p.name} violated quota invariant: ${p.leadsUsed}/${p.monthlyQuota}`
    );
  }
  console.log("✔ 7. All 8 providers satisfy 0 <= leadsUsed <= monthlyQuota (10)");
  console.log("\nALL VERIFICATION CHECKS PASSED.");
}

run().catch((err) => {
  console.error("\nVERIFICATION FAILED:", err);
  process.exit(1);
});
