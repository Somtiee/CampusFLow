import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { SESSION_COOKIE_NAME } from "@/lib/auth/constants";
import { config, proxy } from "./proxy";

describe("proxy", () => {
  it("redirects protected portals to /connect without a session cookie", () => {
    const res = proxy(new NextRequest("http://localhost:3000/admin/staff?x=1"));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/connect");
    expect(location.searchParams.get("next")).toBe("/admin/staff");
  });

  it("lets requests with a session cookie through to the authoritative gate", () => {
    const req = new NextRequest("http://localhost:3000/student", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=opaque` },
    });
    expect(proxy(req).headers.get("x-middleware-next")).toBe("1");
  });

  it("covers every portal prefix", () => {
    expect(config.matcher).toEqual(
      expect.arrayContaining(["/onboarding/:path*", "/student/:path*", "/staff/:path*", "/department/:path*", "/admin/:path*"]),
    );
  });
});
