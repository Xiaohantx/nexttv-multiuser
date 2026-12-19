import { beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { NextResponse } from "next/server";

let requireAdminImpl;
let resolveBaselineImpl;

mock.module("@/lib/auth-server", () => ({
  requireAdmin: () => requireAdminImpl(),
}));

mock.module("@/lib/upstream-baseline", () => ({
  resolveUpstreamBaseline: (options) => resolveBaselineImpl(options),
}));

const { GET } = await import("./route");

const adminAuth = async () => ({
  user: { id: 1, username: "admin", role: "admin" },
});
const ownerAuth = async () => ({
  user: { id: 2, username: "owner", role: "owner" },
});

beforeEach(() => {
  requireAdminImpl = adminAuth;
  resolveBaselineImpl = async () => ({
    status: "commit",
    repo: "SeqCrafter/NextTV",
    tag: null,
    commit: "553891acd0c4167eae4dc0a406a73e465020e8e6",
    shortCommit: "553891a",
    displayText: "提交 553891a",
    url: "https://github.com/SeqCrafter/NextTV/commit/553891acd0c4167eae4dc0a406a73e465020e8e6",
  });
});

function expectNoStore(response) {
  expect(response.headers.get("Cache-Control")).toBe("no-store");
}

describe("GET /api/admin/upstream-version", () => {
  test("unauthenticated request returns 401 with no-store", async () => {
    requireAdminImpl = async () => ({
      errorResponse: NextResponse.json(
        { error: "未登录或登录已过期" },
        { status: 401 },
      ),
    });
    const response = await GET();
    expect(response.status).toBe(401);
    expectNoStore(response);
    expect(await response.json()).toEqual({ error: "未登录或登录已过期" });
  });

  test("normal user returns 403 with no-store", async () => {
    requireAdminImpl = async () => ({
      errorResponse: NextResponse.json(
        { error: "需要管理员权限" },
        { status: 403 },
      ),
    });
    const response = await GET();
    expect(response.status).toBe(403);
    expectNoStore(response);
    expect(await response.json()).toEqual({ error: "需要管理员权限" });
  });

  test("admin gets 200 known commit baseline with no-store", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expectNoStore(response);
    expect(await response.json()).toEqual({
      status: "commit",
      repo: "SeqCrafter/NextTV",
      tag: null,
      commit: "553891acd0c4167eae4dc0a406a73e465020e8e6",
      shortCommit: "553891a",
      displayText: "提交 553891a",
      url: "https://github.com/SeqCrafter/NextTV/commit/553891acd0c4167eae4dc0a406a73e465020e8e6",
    });
  });

  test("owner gets 200 known tag baseline with no-store", async () => {
    requireAdminImpl = ownerAuth;
    resolveBaselineImpl = async () => ({
      status: "tag",
      repo: "SeqCrafter/NextTV",
      tag: "v2.3.0",
      commit: "553891acd0c4167eae4dc0a406a73e465020e8e6",
      shortCommit: "553891a",
      displayText: "v2.3.0",
      url: "https://github.com/SeqCrafter/NextTV/releases/tag/v2.3.0",
    });
    const response = await GET();
    expect(response.status).toBe(200);
    expectNoStore(response);
    expect(await response.json()).toEqual({
      status: "tag",
      repo: "SeqCrafter/NextTV",
      tag: "v2.3.0",
      commit: "553891acd0c4167eae4dc0a406a73e465020e8e6",
      shortCommit: "553891a",
      displayText: "v2.3.0",
      url: "https://github.com/SeqCrafter/NextTV/releases/tag/v2.3.0",
    });
  });

  test("admin gets 200 unrecorded baseline with no-store", async () => {
    resolveBaselineImpl = async () => ({
      status: "unrecorded",
      repo: "SeqCrafter/NextTV",
      tag: null,
      commit: null,
      shortCommit: null,
      displayText: "未记录",
      url: null,
    });
    const response = await GET();
    expect(response.status).toBe(200);
    expectNoStore(response);
    expect(await response.json()).toEqual({
      status: "unrecorded",
      repo: "SeqCrafter/NextTV",
      tag: null,
      commit: null,
      shortCommit: null,
      displayText: "未记录",
      url: null,
    });
  });

  test("baseline failure returns 500 with code and no-store", async () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("corrupted baseline");
    failure.code = "BASELINE_READ_FAILED";
    resolveBaselineImpl = async () => {
      throw failure;
    };
    const response = await GET();
    expect(response.status).toBe(500);
    expectNoStore(response);
    expect(await response.json()).toEqual({
      error: "版本信息暂不可用",
      code: "UPSTREAM_BASELINE_UNAVAILABLE",
    });
    expect(errors).toHaveBeenCalledWith(
      "[upstream-version]",
      "BASELINE_READ_FAILED",
    );
    errors.mockRestore();
  });
});
