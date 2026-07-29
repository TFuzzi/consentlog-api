const test = require("node:test");
const assert = require("node:assert/strict");
const { requireRole } = require("../src/auth");

/**
 * requireRole() wird direkt getestet (ohne echten Keycloak/JWKS), analog zu
 * validate.test.js - die Middleware braucht nur ein bereits durch
 * verifyToken() befuelltes req.auth mit realm_access.roles.
 */

function fakeRes() {
  const res = {};
  res.statusCode = 200;
  res.body = undefined;
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body) => {
    res.body = body;
    return res;
  };
  return res;
}

test("requireRole laesst Anfragen mit passender Rolle durch", () => {
  const middleware = requireRole("consentlog-viewer");
  const req = { auth: { realm_access: { roles: ["consentlog-viewer", "andere-rolle"] } } };
  const res = fakeRes();
  let nextCalled = false;

  middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(res.statusCode, 200);
});

test("requireRole blockiert Anfragen ohne die erforderliche Rolle mit 403", () => {
  const middleware = requireRole("consentlog-viewer");
  const req = { auth: { realm_access: { roles: ["andere-rolle"] } } };
  const res = fakeRes();
  let nextCalled = false;

  middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
  assert.match(res.body.error, /consentlog-viewer/);
});

test("requireRole blockiert Anfragen ganz ohne realm_access/roles", () => {
  const middleware = requireRole("consentlog-viewer");
  const req = { auth: {} };
  const res = fakeRes();
  let nextCalled = false;

  middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});
