import { getAwsConfig } from '../config/awsConfig';

const SESSION_KEY = 'leaveflow_cognito_session';
const PKCE_VERIFIER_KEY = 'leaveflow_pkce_verifier';

function generateRandomString(length = 64) {
  const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const values = new Uint8Array(length);
  window.crypto.getRandomValues(values);
  return Array.from(values, (v) => charset[v % charset.length]).join('');
}

async function sha256Base64Url(plain) {
  const encoder = new TextEncoder();
  const data = encoder.encode(plain);
  const hash = await window.crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(hash);
  let str = '';
  bytes.forEach((b) => {
    str += String.fromCharCode(b);
  });
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function parseJwtPayload(token) {
  try {
    const base64Url = token.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonPayload);
  } catch {
    return null;
  }
}

function buildSessionFromTokens(tokens) {
  const claims = parseJwtPayload(tokens.id_token || tokens.IdToken) || {};
  const groups = claims['cognito:groups'] || [];

  let role = 'employee';
  if (groups.includes('HR_Admin') || groups.includes('hr_admin')) {
    role = 'hr_admin';
  } else if (groups.includes('Manager') || groups.includes('manager')) {
    role = 'manager';
  }

  const session = {
    idToken: tokens.id_token || tokens.IdToken,
    accessToken: tokens.access_token || tokens.AccessToken,
    expiresAt: claims.exp ? claims.exp * 1000 : Date.now() + 3600 * 1000,
    user: {
      employee_id: claims['custom:employee_id'] || claims.sub,
      name: claims.name || claims.email || 'Cognito User',
      email: claims.email || '',
      role,
      groups
    }
  };

  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return session;
}

export function getCurrentSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.idToken && parsed?.expiresAt && Date.now() > parsed.expiresAt) {
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// Direct Cognito Sign-In (works on both http:// S3 static website and http://localhost)
export async function loginWithCognitoPassword(email, password) {
  const config = getAwsConfig();
  if (!config.cognitoRegion || !config.clientId) {
    throw new Error('Cognito Region and Client ID must be configured before signing in.');
  }

  const res = await fetch(`https://cognito-idp.${config.cognitoRegion}.amazonaws.com/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth'
    },
    body: JSON.stringify({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: config.clientId,
      AuthParameters: {
        USERNAME: email.trim(),
        PASSWORD: password
      }
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.__type || 'Cognito sign-in failed.');
  }

  if (data.ChallengeName) {
    throw new Error(`Cognito returned challenge "${data.ChallengeName}". Please set a permanent password.`);
  }

  return buildSessionFromTokens(data.AuthenticationResult);
}

// Optional Cognito Hosted UI OAuth2 PKCE Sign-In (for localhost or HTTPS domains)
export async function startCognitoLogin() {
  const config = getAwsConfig();
  if (!config.cognitoDomain || !config.clientId) {
    throw new Error('Cognito Domain and Client ID must be configured before signing in.');
  }

  const verifier = generateRandomString(64);
  const challenge = await sha256Base64Url(verifier);
  sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);

  const params = new URLSearchParams({
    client_id: config.clientId,
    response_type: 'code',
    scope: 'email openid profile',
    redirect_uri: config.redirectUri,
    code_challenge_method: 'S256',
    code_challenge: challenge
  });

  window.location.assign(`${config.cognitoDomain}/oauth2/authorize?${params.toString()}`);
}

export async function handleCognitoCallbackIfPresent() {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code');
  if (!code) return null;

  const config = getAwsConfig();
  const verifier = sessionStorage.getItem(PKCE_VERIFIER_KEY);
  if (!verifier || !config.cognitoDomain || !config.clientId) {
    return null;
  }

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: config.clientId,
    code,
    redirect_uri: config.redirectUri,
    code_verifier: verifier
  });

  const res = await fetch(`${config.cognitoDomain}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Cognito token exchange failed: ${errText}`);
  }

  const tokens = await res.json();
  const session = buildSessionFromTokens(tokens);
  sessionStorage.removeItem(PKCE_VERIFIER_KEY);

  url.searchParams.delete('code');
  url.searchParams.delete('state');
  window.history.replaceState({}, document.title, url.pathname + url.search);

  return session;
}

export function logoutCognito() {
  localStorage.removeItem(SESSION_KEY);
}
