"use client";

/**
 * Last-resort boundary when the root layout itself fails. Renders its own
 * document with inline styles because global CSS isn't guaranteed here.
 */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#f6f7f9", color: "#101828" }}>
        <title>CampusFlow is unavailable</title>
        <main style={{ maxWidth: 420, margin: "18vh auto", padding: "0 24px", textAlign: "center" }}>
          <h1 style={{ fontSize: 20, fontWeight: 600, margin: 0 }}>CampusFlow couldn&apos;t load</h1>
          <p style={{ color: "#475467", fontSize: 14, lineHeight: 1.6 }}>
            Something went wrong on our side. Your wallet and session are unaffected.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{ marginTop: 16, height: 44, padding: "0 20px", border: 0, borderRadius: 8, background: "#0d1d3a", color: "#fff", fontSize: 15, cursor: "pointer" }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
