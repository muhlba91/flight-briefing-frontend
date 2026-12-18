import { useEffect, useState } from "react";

import { getHealth } from "@/api";

type Status = "checking" | "ok" | "unreachable";

export function ApiStatus() {
  const [status, setStatus] = useState<Status>("checking");

  useEffect(() => {
    let active = true;
    getHealth()
      .then(({ data }) => {
        if (active) setStatus(data?.status === "ok" ? "ok" : "unreachable");
      })
      .catch(() => {
        if (active) setStatus("unreachable");
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <p className="text-sm">
      API: <span className="font-mono">{status}</span>
    </p>
  );
}
