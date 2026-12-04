import { z } from "zod";
import type { Product } from "@agentos/shared";
import { createOrder, getProduct, searchStoreProducts } from "../store";
import { formatINR } from "@agentos/shared";
import { registerConnector } from "./registry";
import type { AgentConnector, ParseResult } from "./contract";

const searchSchema = z.object({ query: z.string().trim().max(100).default("") }).strict();
const purchaseSchema = z.object({
  product_id: z.string().min(1).max(64),
  qty: z.number().int().min(1).max(10).default(1),
}).strict();
const parse = <T>(schema: z.ZodType<T>) => (input: unknown): ParseResult<T> => {
  const result = schema.safeParse(input);
  if (result.success) return { success: true, data: result.data };
  const issue = result.error.issues[0];
  return { success: false, detail: issue ? `${issue.path.join(".") || "request"}: ${issue.message}` : "invalid request" };
};

const toCatalogEntry = (product: Product) => ({
  id: product.id, name: product.name, merchant: product.merchant, description: product.description,
  category: product.category, price_paise: product.price_paise, price_inr: formatINR(product.price_paise),
});

export const shoppingConnector: AgentConnector = {
  id: "shopping",
  actions: [
    {
      name: "search_products", scope: "search_products", mode: "read", parse: parse(searchSchema),
      async execute({ query }) {
        const products = await searchStoreProducts(query);
        return { count: products.length, products: products.map(toCatalogEntry) };
      },
      audit: (params, result: any) => ({ query: params.query, count: result.count }),
    },
    {
      name: "purchase", scope: "purchase", mode: "purchase", parse: parse(purchaseSchema),
      parseApproval(input) {
        if (!input || typeof input !== "object") return { success: false, detail: "approval parameters are invalid" };
        const params = input as Record<string, unknown>;
        return parse(purchaseSchema)({ product_id: params.product_id, qty: params.qty ?? 1 });
      },
      notFoundDetail: ({ product_id }) => `no product '${product_id}'`,
      async prepare({ product_id, qty }) {
        const product = await getProduct(product_id);
        if (!product) return null;
        const amountPaise = product.price_paise * qty;
        return {
          resourceId: product.id, quantity: qty, amountPaise, merchant: product.merchant,
          category: product.category,
          audit: { product_id: product.id, qty, amount: amountPaise, merchant: product.merchant },
          approvalParams: { product_id: product.id, qty }, state: product,
        };
      },
      async execute(_params, prepared, context) {
        const product = prepared.state;
        const order = await createOrder({
          product_id: product.id, qty: prepared.quantity, agent_id: context.agentId,
          transaction_id: context.transactionId, organization_id: context.organizationId,
        });
        return {
          order_id: order.order_id, product: order.product_name, quantity: order.qty,
          total_paise: order.total_paise, total_inr: formatINR(order.total_paise),
          transaction_id: context.transactionId,
        };
      },
    },
  ],
};

registerConnector(shoppingConnector);
