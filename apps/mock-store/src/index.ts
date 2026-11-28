import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import express from "express";
import cors from "cors";
import type { Product } from "@agentos/shared";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../../.env") });
const PORT = Number(process.env.MOCK_STORE_PORT ?? 4100);

// Prices in paise. Spread from Rs 500 to Rs 10,000 so every demo case exists.
export const PRODUCTS: Product[] = [
  { id: "p_notebook",   name: "Spiral Notebook Set",      merchant: "Campus Store", price_paise: 50_000,    description: "Pack of 5 ruled notebooks." },
  { id: "p_mouse",      name: "Wireless Mouse",           merchant: "Campus Store", price_paise: 120_000,   description: "2.4GHz wireless optical mouse." },
  { id: "p_keyboard",   name: "Mechanical Keyboard",      merchant: "Campus Store", price_paise: 300_000,   description: "Hot-swappable 75% mechanical keyboard." },
  { id: "p_headphones", name: "Noise-Cancelling Headphones", merchant: "Campus Store", price_paise: 450_000, description: "Over-ear, 30h battery." },
  { id: "p_monitor",    name: "27-inch 4K Monitor",       merchant: "Campus Store", price_paise: 800_000,   description: "IPS panel, USB-C input." },
  { id: "p_chair",      name: "Ergonomic Office Chair",   merchant: "Campus Store", price_paise: 1_000_000, description: "Adjustable lumbar support." },
];

const app = express();
app.use(cors());
app.use(express.json());

app.get("/health", (_req, res) => res.json({ ok: true, service: "mock-store" }));

app.get("/products", (req, res) => {
  const q = String(req.query.query ?? "").toLowerCase().trim();
  const results = q
    ? PRODUCTS.filter((p) => `${p.name} ${p.description}`.toLowerCase().includes(q))
    : PRODUCTS;
  res.json(results);
});

app.get("/products/:id", (req, res) => {
  const product = PRODUCTS.find((p) => p.id === req.params.id);
  if (!product) return res.status(404).json({ error: "unknown_product" });
  res.json(product);
});

// ---- Orders: the "execute" side effect. The store computes the total itself. ----
interface Order {
  order_id: string; product_id: string; product_name: string; qty: number;
  total_paise: number; agent_id: string | null; transaction_id: string | null; created_at: string;
}
const orders: Order[] = [];

app.post("/orders", (req, res) => {
  const { product_id, qty, agent_id, transaction_id } = req.body ?? {};
  const product = PRODUCTS.find((p) => p.id === product_id);
  if (!product) return res.status(404).json({ error: "unknown_product" });
  if (!Number.isInteger(qty) || qty < 1 || qty > 10) return res.status(400).json({ error: "invalid_qty" });
  const order: Order = {
    order_id: `ord_${randomBytes(4).toString("hex")}`,
    product_id: product.id, product_name: product.name, qty,
    total_paise: product.price_paise * qty,
    agent_id: agent_id ?? null, transaction_id: transaction_id ?? null,
    created_at: new Date().toISOString(),
  };
  orders.push(order);
  res.status(201).json(order);
});

app.get("/orders", (_req, res) => res.json(orders));

app.listen(PORT, () => console.log(`Mock store listening on http://localhost:${PORT}`));
