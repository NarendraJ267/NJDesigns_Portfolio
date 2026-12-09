// POST { password } → { token }   (the owner's sign-in)
import { checkPassword, makeToken, json, fail } from "./_lib.js";

export async function POST(request) {
  try {
    const { password } = await request.json().catch(() => ({}));
    if (!checkPassword(password)) {
      await new Promise((r) => setTimeout(r, 800)); // slow down guessing
      return json({ error: "Wrong password." }, 401);
    }
    return json({ token: makeToken() });
  } catch (e) {
    return fail(e);
  }
}
