import { config } from "../../config";

interface PaymentIntent { id: string; status: string; latest_charge?: string | null }

async function stripeRequest(path: string, values: Record<string, string>, idempotencyKey: string) {
  const key = config.STRIPE_SECRET_KEY;
  if (!key?.startsWith("sk_test_")) throw new Error("stripe payment failed: configure an sk_test_ key only");
  let response: Response;
  try {
    response = await fetch(`https://api.stripe.com/v1/${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Idempotency-Key": idempotencyKey,
      },
      body: new URLSearchParams(values),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new Error(`stripe payment failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  const json = await response.json() as any;
  if (!response.ok) throw new Error(`stripe payment failed: ${json?.error?.message ?? response.status}`);
  return json;
}

/** Optional test-only payment. No Stripe key means the local mock-store flow stays unchanged. */
export async function createTestPayment(amountPaise: number, agentId: string, transactionId: string) {
  if (!config.STRIPE_SECRET_KEY) return null;
  const intent = await stripeRequest("payment_intents", {
    amount: String(amountPaise),
    currency: config.STRIPE_CURRENCY,
    payment_method: "pm_card_visa",
    confirm: "true",
    "automatic_payment_methods[enabled]": "true",
    "automatic_payment_methods[allow_redirects]": "never",
    "metadata[agent_id]": agentId,
    "metadata[transaction_id]": transactionId,
  }, transactionId) as PaymentIntent;
  if (intent.status !== "succeeded") {
    throw new Error(`stripe payment failed: payment intent status ${intent.status}`);
  }
  return { id: intent.id, latest_charge: intent.latest_charge ?? null };
}

/** Compensate in Stripe test mode if the mock order fails after payment succeeds. */
export async function refundTestPayment(paymentIntentId: string, transactionId: string) {
  try {
    await stripeRequest("refunds", { payment_intent: paymentIntentId }, `refund_${transactionId}`);
  } catch (e) {
    console.error("test payment refund failed", e);
  }
}
