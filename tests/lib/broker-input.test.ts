import { brokerConnectionSchema } from "@/lib/account/broker-input";

function connection(overrides: Record<string, unknown> = {}) {
  return {
    broker: "alpaca",
    name: "Paper desk",
    paper: true,
    api_key: "PKTEST12345678",
    secret_key: "secret-value-12345",
    passphrase: "",
    max_order_value: "",
    max_orders_per_day: "",
    ...overrides,
  };
}

function firstMessage(overrides: Record<string, unknown>): string | undefined {
  const parsed = brokerConnectionSchema.safeParse(connection(overrides));
  return parsed.success ? undefined : parsed.error.issues[0]?.message;
}

describe("order limits on a new broker connection", () => {
  it("reads a comma-grouped amount as the number it is", () => {
    const parsed = brokerConnectionSchema.parse(
      connection({ max_order_value: "25,000", max_orders_per_day: "1,000" }),
    );

    expect(parsed.max_order_value).toBe(25_000);
    expect(parsed.max_orders_per_day).toBe(1_000);
  });

  it("keeps an empty limit empty, so the service applies its own default", () => {
    const parsed = brokerConnectionSchema.parse(connection());

    expect(parsed.max_order_value).toBe("");
    expect(parsed.max_orders_per_day).toBe("");
  });

  it.each([
    ["max_order_value", "twenty", /largest single order/iu],
    ["max_order_value", "-5", /largest single order/iu],
    ["max_order_value", "200000000", /largest single order/iu],
    ["max_orders_per_day", "2.5", /orders per day/iu],
    ["max_orders_per_day", "0", /orders per day/iu],
    ["max_orders_per_day", "20000", /orders per day/iu],
  ])("names the field when %s is %j", (field, value, pattern) => {
    const message = firstMessage({ [field]: value });

    expect(message).toMatch(pattern);
    expect(message).not.toBe("Invalid input");
  });
});
