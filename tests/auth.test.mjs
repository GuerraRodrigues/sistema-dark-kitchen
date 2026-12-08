import assert from "node:assert/strict";
import test from "node:test";

import {
  createSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from "../src/auth.js";

test("senha usa scrypt com salt e verifica somente a senha correta", async () => {
  const hash = await hashPassword("uma-senha-bem-longa");
  assert.match(hash, /^scrypt\$32768\$8\$1\$/);
  assert.equal(await verifyPassword("uma-senha-bem-longa", hash), true);
  assert.equal(await verifyPassword("outra-senha", hash), false);
});

test("token de sessão é aleatório e o hash não expõe o token", () => {
  const first = createSessionToken();
  const second = createSessionToken();
  assert.notEqual(first, second);
  assert.equal(hashSessionToken(first).length, 64);
  assert.notEqual(hashSessionToken(first), first);
});
