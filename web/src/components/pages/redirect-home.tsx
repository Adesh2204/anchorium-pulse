"use client";

import { useEffect } from "react";

/** Sends the visitor to the dashboard (for routes that have no page of their own yet). */
export function RedirectToDashboard() {
  useEffect(() => {
    window.location.replace("/dashboard");
  }, []);
  return null;
}
