"use server";

import { redirect } from "next/navigation";
import { findUserByIdentifier, verifyPassword } from "@/lib/db";
import { createSession, deleteSession } from "@/lib/session";

export async function login(prevState, formData) {
  const username = String(formData.get("username") || "").trim();
  const password = String(formData.get("password") || "");

  if (!username) {
    return { error: "请输入用户名或邮箱" };
  }
  if (!password) {
    return { error: "请输入密码" };
  }

  const user = findUserByIdentifier(username);
  if (!user) {
    return { error: "用户名或密码错误" };
  }
  if (user.disabled) {
    return { error: "该账户已被管理员禁用" };
  }

  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) {
    return { error: "用户名或密码错误" };
  }

  await createSession(user);
  redirect("/");
}

export async function logout() {
  await deleteSession();
  redirect("/login");
}
