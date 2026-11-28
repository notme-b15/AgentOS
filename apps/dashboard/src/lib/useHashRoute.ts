import { useEffect, useState } from "react";

export function useHashRoute() {
  const [hash, setHash] = useState(window.location.hash || "#/overview");
  useEffect(() => {
    const on = () => setHash(window.location.hash || "#/overview");
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const [page = "overview", param] = hash.replace(/^#\//, "").split("/");
  return { page, param };
}
