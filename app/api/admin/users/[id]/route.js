import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-server";
import { deleteUserByAdmin, updateUserByAdmin } from "@/lib/db";

export async function PATCH(request, context) {
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { id } = await context.params;
    const body = await request.json();
    const user = await updateUserByAdmin(
      Number(id),
      {
        role: body?.role,
        disabled: body?.disabled,
        password: body?.password,
      },
      auth.user,
    );
    return NextResponse.json({ ok: true, user });
  } catch (error) {
    const msg = error?.message || "更新用户失败";
    const status = msg.includes("仅站长") ? 403 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function DELETE(_request, context) {
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { id } = await context.params;
    deleteUserByAdmin(Number(id), auth.user);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const msg = error?.message || "删除用户失败";
    const status = msg.includes("仅站长") ? 403 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
