/**
 * The coupon forms' reading of what was typed: units (a percentage, or rupees and dollars as
 * a decimal sent in paise and cents), the strict bodies they build, and how a code reads in
 * the table.
 */
import {
  adminCouponCreateBodySchema,
  adminCouponUpdateBodySchema,
  changedCouponFields,
  COUPON_FIELD_RULES,
  COUPON_LOCKED_RULE,
  couponDiscountLabel,
  couponDurationLabel,
  couponFieldErrorsFrom,
  couponFormValues,
  couponIntervalsLabel,
  couponPlansLabel,
  couponStatusLabel,
  couponStatusTone,
  couponUsageLabel,
  majorToMinor,
  minorToMajorInput,
  readCouponCreateForm,
  readCouponUpdateForm,
} from "@/lib/admin/coupons";
import { FLAT_FOREVER, OFFER_ID, coupon } from "../fixtures/coupons";

function form(fields: Record<string, string | readonly string[]>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const item of Array.isArray(value) ? value : [value]) data.append(name, item);
  }
  return data;
}

const CREATE_FIELDS = {
  code: " launch50 ",
  description: "Launch offer",
  kind: "percent",
  percent_off: "50",
  plans: ["pro", "desk"],
  intervals: ["monthly"],
  duration: "cycles",
  cycles: "3",
  starts_at: "2026-12-01T00:00:00.000Z",
  expires_at: "",
  max_redemptions: "100",
  max_per_account: "1",
  razorpay_offer_id: OFFER_ID,
  active: "on",
};

describe("money in the smallest unit", () => {
  it.each([
    ["500", 50000],
    ["499.50", 49950],
    ["499.5", 49950],
    ["0.29", 29],
    ["1", 100],
    [" 2499 ", 249900],
  ])("reads %j as %i", (typed, minor) => {
    expect(majorToMinor(typed)).toBe(minor);
  });

  it.each(["", "0", "0.00", "499,50", "1,000", "12.345", "-5", "five", "1e3", "12345678"])(
    "refuses %j rather than guess",
    (typed) => {
      expect(majorToMinor(typed)).toBeNull();
    },
  );

  it("shows a stored amount back as the decimal it was typed as", () => {
    expect(minorToMajorInput(50000)).toBe("500");
    expect(minorToMajorInput(49950)).toBe("499.50");
    expect(minorToMajorInput(5)).toBe("0.05");
    expect(minorToMajorInput(null)).toBe("");
  });
});

describe("the create form", () => {
  it("builds the strict body, with the code upper-cased and empty fields left to the service", () => {
    const reading = readCouponCreateForm(form(CREATE_FIELDS));
    expect(reading).toEqual({
      ok: true,
      body: {
        code: "LAUNCH50",
        description: "Launch offer",
        kind: "percent",
        percent_off: 50,
        plans: ["pro", "desk"],
        intervals: ["monthly"],
        duration: "cycles",
        cycles: 3,
        // To the second, as the service writes instants.
        starts_at: "2026-12-01T00:00:00Z",
        max_redemptions: 100,
        max_per_account: 1,
        active: true,
        razorpay_offer_id: OFFER_ID,
      },
    });
  });

  it("sends a fixed amount in paise with its currency, and every cycle with no count", () => {
    const reading = readCouponCreateForm(
      form({
        ...CREATE_FIELDS,
        kind: "amount",
        percent_off: "",
        amount_off: "499.50",
        currency: "INR",
        duration: "forever",
        cycles: "",
        active: "",
      }),
    );
    expect(reading.ok).toBe(true);
    if (!reading.ok) return;
    expect(reading.body).toMatchObject({
      kind: "amount",
      amount_off: 49950,
      currency: "INR",
      duration: "forever",
      active: false,
    });
    expect(reading.body).not.toHaveProperty("percent_off");
    expect(reading.body).not.toHaveProperty("cycles");
  });

  it.each([
    [{ code: "LA" }, "code"],
    [{ code: "LAUNCH 50" }, "code"],
    [{ percent_off: "0" }, "percent_off"],
    [{ percent_off: "101" }, "percent_off"],
    [{ percent_off: "12.5" }, "percent_off"],
    [{ kind: "amount", amount_off: "499,50", currency: "INR" }, "amount_off"],
    [{ kind: "amount", amount_off: "500", currency: "" }, "currency"],
    [{ kind: "amount", amount_off: "", currency: "INR" }, "amount_off"],
    [{ plans: [] }, "plans"],
    [{ plans: ["pro", "teams"] }, "plans"],
    [{ intervals: [] }, "intervals"],
    [{ cycles: "" }, "cycles"],
    [{ cycles: "121" }, "cycles"],
    [{ expires_at: "2026-11-30T00:00:00.000Z" }, "expires_at"],
    [{ starts_at: "tomorrow" }, "starts_at"],
    [{ max_redemptions: "0" }, "max_redemptions"],
    [{ max_per_account: "" }, "max_per_account"],
    [{ razorpay_offer_id: "sub_Abc123XYZ456" }, "razorpay_offer_id"],
    [{ description: "x".repeat(201) }, "description"],
  ] as const)("refuses %j with the console's sentence for %s", (change, field) => {
    const reading = readCouponCreateForm(form({ ...CREATE_FIELDS, ...change }));
    expect(reading.ok).toBe(false);
    if (reading.ok) return;
    expect(reading.fieldErrors[field]).toBe(COUPON_FIELD_RULES[field]);
  });

  it("refuses a field sent twice rather than pick one", () => {
    const reading = readCouponCreateForm(form({ ...CREATE_FIELDS, percent_off: ["10", "90"] }));
    expect(reading.ok).toBe(false);
  });
});

describe("the edit form", () => {
  it("sends the version and only the fields the form says changed", () => {
    const reading = readCouponUpdateForm(
      form({
        ...CREATE_FIELDS,
        expected_version: "4",
        description: "Launch offer, extended",
        max_redemptions: "",
        changed: ["description", "max_redemptions"],
      }),
    );
    expect(reading).toEqual({
      ok: true,
      body: { expected_version: 4, description: "Launch offer, extended", max_redemptions: null },
    });
  });

  it("clears a term the form no longer shows when the kind changes", () => {
    const reading = readCouponUpdateForm(
      form({
        expected_version: "2",
        kind: "amount",
        amount_off: "500",
        currency: "USD",
        changed: ["kind", "amount_off", "currency", "percent_off"],
      }),
    );
    expect(reading).toEqual({
      ok: true,
      body: {
        expected_version: 2,
        kind: "amount",
        amount_off: 50000,
        currency: "USD",
        percent_off: null,
      },
    });
  });

  it("says when nothing changed, and refuses a version or field list it cannot trust", () => {
    expect(readCouponUpdateForm(form({ expected_version: "1" }))).toMatchObject({
      ok: false,
      message: "Nothing has changed.",
    });
    expect(readCouponUpdateForm(form({ changed: ["description"], description: "x" })).ok).toBe(
      false,
    );
    expect(
      readCouponUpdateForm(form({ expected_version: "1", changed: ["code"], code: "OTHER" })).ok,
    ).toBe(false);
    expect(
      readCouponUpdateForm(form({ expected_version: "1", changed: ["active"], active: "on" })).ok,
    ).toBe(false);
  });

  it("compares what the form sends against what it first showed", () => {
    const original = coupon();
    const initial = couponFormValues(original);
    const untouched = form({
      description: "Launch offer",
      kind: "percent",
      percent_off: "50",
      plans: ["pro", "desk"],
      intervals: ["monthly"],
      duration: "cycles",
      cycles: "3",
      starts_at: "2026-12-01T00:00:00Z",
      expires_at: "",
      max_redemptions: "100",
      max_per_account: "1",
      razorpay_offer_id: OFFER_ID,
    });
    const all = Object.keys(initial) as Array<keyof typeof initial>;
    expect(changedCouponFields(untouched, initial, all)).toEqual([]);

    untouched.set("percent_off", "40");
    untouched.delete("plans");
    untouched.append("plans", "desk");
    expect(changedCouponFields(untouched, initial, all)).toEqual(["percent_off", "plans"]);

    expect(couponFormValues(FLAT_FOREVER).amount_off).toEqual(["500"]);
  });
});

describe("the service's refusals of a field", () => {
  it("are put in the console's words, and a locked term says it is locked", () => {
    expect(
      couponFieldErrorsFrom({
        fields: {
          percent_off: "fixed once the code has been used in a checkout; make a new code",
          max_per_account: "<script>at least 1</script>",
          not_a_field: "anything",
        },
      }),
    ).toEqual({
      percent_off: COUPON_LOCKED_RULE,
      max_per_account: COUPON_FIELD_RULES.max_per_account,
    });
    expect(couponFieldErrorsFrom({})).toEqual({});
    expect(couponFieldErrorsFrom({ fields: ["percent_off"] })).toEqual({});
  });
});

describe("how a code reads", () => {
  it("states the discount with its unit", () => {
    expect(couponDiscountLabel(coupon())).toBe("50% off");
    expect(couponDiscountLabel(FLAT_FOREVER)).toBe("₹500 off");
    expect(
      couponDiscountLabel({ kind: "amount", percent_off: null, amount_off: 999, currency: "USD" }),
    ).toBe("$9.99 off");
  });

  it("states how long it lasts, where it applies, and how much it has been used", () => {
    expect(couponDurationLabel(coupon())).toBe("First 3 billing cycles");
    expect(couponDurationLabel(coupon({ cycles: 1 }))).toBe("First billing cycle");
    expect(couponDurationLabel(FLAT_FOREVER)).toBe("Every billing cycle");
    expect(couponPlansLabel(["desk", "pro"])).toBe("Terminal, Terminal Pro");
    expect(couponIntervalsLabel(["yearly", "monthly"])).toBe("Monthly, yearly");
    expect(couponUsageLabel(coupon())).toBe("3 / 100");
    expect(couponUsageLabel(FLAT_FOREVER)).toBe("7 / no limit");
  });

  it("names every status and gives an unknown one a readable label", () => {
    expect(couponStatusLabel("active")).toBe("Active");
    expect(couponStatusLabel("inactive")).toBe("Turned off");
    expect(couponStatusLabel("scheduled")).toBe("Not started");
    expect(couponStatusLabel("used_up")).toBe("Used up");
    expect(couponStatusLabel("paused_by_razorpay")).toBe("Paused By Razorpay");
    expect(couponStatusTone("active")).toBe("live");
    expect(couponStatusTone("something")).toBe("neutral");
  });
});

describe("the strict schemas", () => {
  it("refuse a field the service does not take", () => {
    expect(
      adminCouponUpdateBodySchema.safeParse({ expected_version: 1, redeemed: 0 }).success,
    ).toBe(false);
    expect(
      adminCouponCreateBodySchema.safeParse({
        code: "LAUNCH50",
        kind: "percent",
        percent_off: 50,
        plans: ["pro"],
        intervals: ["monthly"],
        duration: "forever",
        razorpay_offer_id: OFFER_ID,
        version: 1,
      }).success,
    ).toBe(false);
  });
});
