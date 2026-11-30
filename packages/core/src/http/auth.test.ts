import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";
import { allowed, hostOk, ingestAuthorized, loginOk, originOk } from "./auth.ts";

const req = (headers: Record<string, string | string[]>) => ({ headers }) as unknown as IncomingMessage;

test("allowed accepts loopback names and listed extra hosts, case-insensitively", () => {
  assert.equal(allowed("localhost", []), true);
  assert.equal(allowed("LOCALHOST", []), true);
  assert.equal(allowed("127.0.0.1", []), true);
  assert.equal(allowed("evil.test", []), false);
  assert.equal(allowed("box.tail.ts.net", ["box.tail.ts.net"]), true);
});

test("hostOk checks the Host header, with ports and IPv6", () => {
  assert.equal(hostOk(req({})), false);
  assert.equal(hostOk(req({ host: "127.0.0.1:7777" })), true);
  assert.equal(hostOk(req({ host: "[::1]:7777" })), true);
  assert.equal(hostOk(req({ host: "rebind.test:7777" })), false);
  assert.equal(hostOk(req({ host: "box.ts.net" }), ["box.ts.net"]), true);
});

test("originOk lets a missing Origin through and rejects foreign or malformed ones", () => {
  assert.equal(originOk(req({})), true);
  assert.equal(originOk(req({ origin: "http://localhost:5173" })), true);
  assert.equal(originOk(req({ origin: "https://evil.test" })), false);
  assert.equal(originOk(req({ origin: "not a url" })), false);
  assert.equal(originOk(req({ origin: "https://box.ts.net" }), ["box.ts.net"]), true);
});

test("loginOk requires the Tailscale login only when one is configured", () => {
  assert.equal(loginOk(req({}), ""), true);
  assert.equal(loginOk(req({}), "me@x.test"), false);
  assert.equal(loginOk(req({ "tailscale-user-login": " Me@X.test " }), "me@x.test"), true);
  assert.equal(loginOk(req({ "tailscale-user-login": "other@x.test" }), "me@x.test"), false);
});

test("ingestAuthorized needs a matching bearer token", () => {
  assert.equal(ingestAuthorized(req({ authorization: "Bearer secret" }), "secret"), true);
  assert.equal(ingestAuthorized(req({ authorization: "Bearer  secret " }), "secret"), true);
  assert.equal(ingestAuthorized(req({ authorization: "Bearer nope" }), "secret"), false);
  assert.equal(ingestAuthorized(req({ authorization: "Basic secret" }), "secret"), false);
  assert.equal(ingestAuthorized(req({}), "secret"), false);
  assert.equal(ingestAuthorized(req({ authorization: "Bearer " }), ""), false);
});
