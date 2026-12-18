import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";

const API = "https://mltcore-prd-apim.azure-api.net/me";
const SUBSCRIPTION_KEY = "40aadf2a4bed4231a70c5bb45790a5ed";
const TENANT = "mylightb2cprd";
const POLICY = "B2C_1A_MYLIGHTSYSTEMS_signup_signin";
const OAUTH = `https://${TENANT}.b2clogin.com/${TENANT}.onmicrosoft.com/${POLICY}`;
const CLIENT_ID = "13cb2062-2b0f-4b72-a84c-a5bcb998e714";
const SCOPE = `${CLIENT_ID} openid profile offline_access`;
const REDIRECT = "https://client.mylight150.com/";
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const keychain = (...args) => execFileSync("security", ["find-generic-password", "-s", "mylight", ...args], { encoding: "utf8" });
const base64url = (buffer) => buffer.toString("base64url");

async function login() {
  const cookies = new Map();
  const request = async (url, init = {}) => {
    const response = await fetch(url, {
      ...init,
      redirect: "manual",
      headers: { "User-Agent": USER_AGENT, Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "), ...init.headers },
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1));
    }
    return response;
  };
  const expect = (step, response, status) => {
    if (response.status !== status) throw new Error(`MyLight150 login ${step}: HTTP ${response.status}`);
  };

  const verifier = base64url(randomBytes(48));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  const state = base64url(randomBytes(16));
  const authorize = await request(`${OAUTH}/oauth2/v2.0/authorize?${new URLSearchParams({
    client_id: CLIENT_ID, scope: SCOPE, redirect_uri: REDIRECT, response_type: "code", response_mode: "fragment",
    code_challenge: challenge, code_challenge_method: "S256", state,
  })}`);
  expect("authorize", authorize, 200);
  await authorize.text();
  const csrf = cookies.get("x-ms-cpim-csrf");
  const trans = cookies.get("x-ms-cpim-trans");
  if (!csrf || !trans) throw new Error("MyLight150 login authorize: session cookies missing");

  const credentials = await request(`${OAUTH}/SelfAsserted?${new URLSearchParams({ tx: `StateProperties=${trans}`, p: POLICY })}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-CSRF-TOKEN": csrf },
    body: new URLSearchParams({ request_type: "RESPONSE", signInName: keychain().match(/"acct"<blob>="([^"]+)"/)[1], password: keychain("-w").trim() }),
  });
  expect("credentials", credentials, 200);
  const verdict = await credentials.json().catch(() => ({}));
  if (verdict.status && verdict.status !== "200") throw new Error(`MyLight150 login credentials rejected (${verdict.status})`);

  const confirmed = await request(`${OAUTH}/api/CombinedSigninAndSignup/confirmed?${new URLSearchParams({
    rememberMe: "true", csrf_token: csrf, tx: `StateProperties=${trans}`, p: POLICY, diags: "",
  })}`, { headers: { "X-CSRF-TOKEN": csrf } });
  expect("confirmation", confirmed, 302);
  const fragment = new URLSearchParams((confirmed.headers.get("location") ?? "").split("#")[1] ?? "");
  if (fragment.get("state") && fragment.get("state") !== state) throw new Error("MyLight150 login confirmation: state mismatch");
  const code = fragment.get("code");
  if (!code) throw new Error(`MyLight150 login confirmation: ${fragment.get("error") ?? "no authorization code"}`);

  const token = await request(`${OAUTH}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: CLIENT_ID, scope: SCOPE, code_verifier: verifier, code, redirect_uri: REDIRECT }),
  });
  expect("token", token, 200);
  const { access_token: accessToken } = await token.json();
  if (!accessToken) throw new Error("MyLight150 login token: no access token");
  return accessToken;
}

export async function connectMyLight150() {
  const token = await login();
  return async (path, params = {}) => {
    const query = new URLSearchParams(params).toString();
    const response = await fetch(`${API}${path}${query ? `?${query}` : ""}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "Ocp-Apim-Subscription-Key": SUBSCRIPTION_KEY,
        Accept: "application/json",
        Origin: REDIRECT,
        Referer: REDIRECT,
        "X-client-Type": "Web",
        "User-Agent": USER_AGENT,
      },
    });
    if (!response.ok) throw new Error(`MyLight150 ${path}: HTTP ${response.status}`);
    return response.json();
  };
}
