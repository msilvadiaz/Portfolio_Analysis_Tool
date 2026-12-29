import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("https://fonts.googleapis.com/**", (r) => r.abort());
  await page.route("**/functions/v1/market-data", (r) => {
    const { ticker } = r.request().postDataJSON();
    const price = { "CAD=X": 1.35, AAPL: 100, MSFT: 50 }[ticker];
    if (!price) return r.fulfill({ status: 404, json: {} });
    const history = Object.fromEntries(
      [1, 2, 3, 4, 5].map((i) => ["2026-01-0" + i, price + i ** (price / 50)]),
    );
    return r.fulfill({
      json: {
        price,
        history,
        previous_close: price - 1,
        asOf: Date.now(),
        currency: "USD",
      },
    });
  });
  await page.goto("/");
  await expect(page.getByLabel("Account email")).toBeVisible();
});
test("guest positions, simulation, currency and mobile layout", async ({
  page,
}) => {
  for (const ticker of ["AAPL", "MSFT", "AAPL"]) {
    await page.getByLabel("Ticker", { exact: true }).fill(ticker);
    await page.getByLabel("Shares", { exact: true }).fill("2");
    await page.getByLabel("Broker", { exact: true }).fill("Fidelity");
    await page.getByRole("button", { name: "Add stock" }).click();
    await expect(
      page.getByLabel("Delete " + ticker + " at Fidelity"),
    ).toBeEnabled();
  }
  await expect(page.locator(".summary")).toContainText("$500.00");
  await expect(page.getByText("Recommended").first()).toBeVisible();
  await page.reload();
  await page.getByText("Switch to CAD").click();
  await expect(page.locator(".summary")).toContainText("$675.00");
  await page.getByLabel("Optimization Goal").selectOption("risk_preset");
  await expect(page.getByLabel("Risk Preset")).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  page.once("dialog", (d) => d.accept());
  await page.getByLabel("Delete MSFT at Fidelity").click();
  await expect(page.locator(".summary")).toContainText("$540.00");
});
test("a missing price never shows a partial total", async ({ page }) => {
  await page.evaluate(() =>
    localStorage.setItem(
      "stockboard.positions.v1",
      JSON.stringify(
        ["AAPL", "MISSING"].map((ticker) => ({
          ticker,
          shares: 2,
          broker: "One",
        })),
      ),
    ),
  );
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Missing market prices");
  await expect(page.locator(".summary strong").first()).toHaveText("—");
});
test("verified session imports guest positions and signs out", async ({
  page,
}) => {
  const rows = [];
  await page.route("**/auth/v1/logout*", (r) => r.fulfill({ status: 204 }));
  await page.route("**/rest/v1/**", (r) => {
    const request = r.request();
    if (request.url().endsWith("add_positions")) {
      const { expected_owner, positions } = request.postDataJSON();
      expect(expected_owner).toBe("test-owner");
      rows.push(...positions);
      return r.fulfill({ status: 204 });
    }
    if (request.method() === "DELETE") {
      rows.length = 0;
      return r.fulfill({ status: 204 });
    }
    return r.fulfill({ json: request.url().includes("offset=1") ? [] : rows });
  });
  await page.evaluate(() => {
    localStorage.setItem(
      "sb-localhost-auth-token",
      JSON.stringify({
        access_token: "fixture",
        refresh_token: "fixture",
        expires_at: Date.now() / 1000 + 3600,
        user: { id: "test-owner", email: "owner@example.org" },
      }),
    );
    localStorage.setItem(
      "stockboard.positions.v1",
      JSON.stringify([{ ticker: "AAPL", broker: "One", shares: 2 }]),
    );
  });
  await page.reload();
  page.on("dialog", (d) => d.accept());
  await page.getByText("Import 1 guest positions").click();
  await expect(page.locator(".summary")).toContainText("$200.00");
  await page.getByLabel("Delete AAPL at One").click();
  await expect(page.getByText("No stocks yet.")).toBeVisible();
  await page.getByText("Log out").click();
  await expect(page.getByLabel("Account email")).toBeVisible();
  expect(rows).toHaveLength(0);
});

test("TSLA uses local quote after a legacy empty 502", async ({ page }) => {
  await page.route("**/functions/v1/market-data", (r) =>
    r.request().postDataJSON().ticker === "TSLA"
      ? r.fulfill({ status: 502, json: {} })
      : r.fallback(),
  );
  await page.route("**/__local-quote?ticker=TSLA", (r) => {
    expect(r.request().headers().authorization).toBeUndefined();
    return r.fulfill({
      json: {
        price: 201,
        previous_close: 200,
        currency: "USD",
        asOf: Date.now(),
        history: {},
      },
    });
  });
  await page.getByLabel("Ticker", { exact: true }).fill("TSLA");
  await page.getByLabel("Shares", { exact: true }).fill("2");
  await page.getByLabel("Broker", { exact: true }).fill("Wealthsimple");
  await page.getByRole("button", { name: "Add stock" }).click();
  await expect(page.locator(".summary")).toContainText("$402.00");
  await expect(page.getByText(/Local quote fallback active/)).toBeVisible();
});

test("sign-in returns to the dashboard base even from a deep link", async ({ page }) => {
  await page.route("**/auth/v1/otp**", (route) => route.fulfill({ json: {} }));
  await page.evaluate(() => history.pushState(null, "", "/holdings?view=all#details"));
  await page.getByLabel("Account email").fill("guest@example.org");
  const sent = page.waitForRequest("**/auth/v1/otp**");
  await page.getByRole("button", { name: "Email sign-in link" }).click();
  const url = new URL((await sent).url());
  expect(url.searchParams.get("redirect_to")).toBe(new URL("/", page.url()).href);
  await expect(page.getByText(/Check your inbox/)).toBeVisible();
});
