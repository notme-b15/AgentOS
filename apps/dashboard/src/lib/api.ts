import { supabase } from "./supabase";

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(public status: number, public body: any) {
    super(body?.message ?? body?.error ?? `HTTP ${status}`);
  }
}

/** Calls the AgentOS API with the logged-in human's session token. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const organizationId = data.session?.user.id
    ? localStorage.getItem(`agentos:workspace:${data.session.user.id}`) : null;
  if (organizationId && !headers.has("x-agentos-organization-id")) {
    headers.set("x-agentos-organization-id", organizationId);
  }
  const apiPath = API_BASE_URL ? `${API_BASE_URL}${path}` : `/api${path}`;
  const res = await fetch(apiPath, {
    ...init,
    headers,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

export function describeError(e: unknown): string {
  if (e instanceof ApiError) {
    const issues = e.body?.issues;
    const fields = issues?.fieldErrors
      ? Object.entries(issues.fieldErrors).map(([k, v]) => `${k}: ${(v as string[]).join(", ")}`).join("; ")
      : "";
    return fields ? `${e.message} (${fields})` : e.message;
  }
  return e instanceof Error ? e.message : String(e);
}
