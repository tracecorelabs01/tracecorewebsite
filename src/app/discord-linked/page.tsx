"use client";

import { useEffect } from "react";

// The end of the "Connect Discord" popup at checkout. After Discord (or an error) redirects back here, this page
// tells the opener how it went and closes itself; the checkout then refreshes without losing the form the customer
// had filled in. Opened outside a popup it just shows a friendly note.
export default function DiscordLinkedPage() {
  useEffect(() => {
    if (window.opener) {
      const error = new URLSearchParams(window.location.search).get("error");
      window.opener.postMessage({ type: "tcl:discord-linked", error }, window.location.origin);
      window.close();
    }
  }, []);
  return (
    <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", background: "#060304", color: "#9ca3af", padding: 24, textAlign: "center", fontSize: 14 }}>
      Discord connected. You can close this window and continue your order.
    </main>
  );
}
