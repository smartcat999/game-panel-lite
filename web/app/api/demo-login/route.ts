import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function getDemoCredentials(): { username: string; password: string } | null {
  const username = (process.env.GP_DEMO_USERNAME || "").trim();
  const password = process.env.GP_DEMO_PASSWORD || "";
  if (!username || !password) return null;
  return { username, password };
}

function getApiServerOrigin(): string {
  return (
    process.env.GAMEPANEL_APISERVER_URL ||
    process.env.NEXT_PUBLIC_APISERVER_URL ||
    "http://127.0.0.1:8080"
  ).replace(/\/+$/, "");
}

export async function GET() {
  const creds = getDemoCredentials();
  if (!creds) {
    return NextResponse.json(
      { enabled: false },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.json(
    { enabled: true, username: creds.username },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST() {
  const creds = getDemoCredentials();
  if (!creds) {
    return NextResponse.json(
      { message: "当前环境未开启只读演示登录" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const res = await fetch(
      `${getApiServerOrigin()}/apis/iam.gamepanel.io/v1/sessions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          apiVersion: "iam.gamepanel.io/v1",
          kind: "Session",
          subjectKind: "User",
          identifier: creds.username,
          username: creds.username,
          password: creds.password,
        }),
      },
    );

    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body?.token) {
      return NextResponse.json(
        {
          message:
            typeof body?.message === "string" && body.message
              ? body.message
              : `演示账号登录失败 (${res.status})`,
        },
        { status: res.ok ? 502 : res.status, headers: { "Cache-Control": "no-store" } },
      );
    }

    return NextResponse.json(
      {
        token: body.token,
        sessionName:
          typeof body?.metadata?.name === "string" ? body.metadata.name : undefined,
        userName:
          body?.user?.metadata?.name ||
          (typeof body?.user === "string" ? body.user : "") ||
          creds.username,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { message: "演示登录服务暂时不可用，请稍后重试" },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
