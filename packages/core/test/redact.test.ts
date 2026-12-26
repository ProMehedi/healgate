import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_BODY_BYTES,
  type FailureBundle,
  redactBody,
  redactFailureBundle,
  redactHeaders,
  redactJsonValue,
  redactText,
  redactUrl,
  SCHEMA_VERSION,
} from '../src/index.js';

const CANARY_SECRETS = {
  // Built at runtime so synthetic test canaries do not trip GitHub secret scanning / push protection.
  jwt: [
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
    'eyJzdWIiOiIxMjM0NTY3ODkwIiwiZW1haWwiOiJ0ZXN0QGV4YW1wbGUuY29tIn0',
    'CANARY_SIG_XYZ123',
  ].join('.'),
  bearer: 'CANARY_JWT.aaa.bbb',
  basic: 'YWRtaW46Q0FOQVJZX0JBU0lDX1BBU1M=',
  session: 'CANARY_SECRET_SESSION',
  apiToken: 'CANARY_API_TOKEN_999',
  openai: ['sk', 'proj', 'CANARY_OPENAI_1234567890abcdef'].join('-'),
  anthropic: ['sk', 'ant', 'api03', 'CANARY_ANTHROPIC_1234567890'].join('-'),
  google: ['AIza', 'SyCANARY_GOOGLE_KEY_1234567890abc'].join(''),
  ghp: ['ghp', 'CANARYGITHUBTOKEN1234567890abcdef'].join('_'),
  ghPat: ['github', 'pat', 'CANARY1234567890', 'abcdefghijklmnop'].join('_'),
  aws: ['AKIA', 'IOSFODNN7CANARY1'].join(''),
  slack: ['xoxb', '1234567890', 'CANARYSLACKTOKEN'].join('-'),
  password: 'CANARY_SUPER_SECRET_PASSWORD',
  csrf: 'CANARY_CSRF_VALUE_888',
  querySig: 'CANARY_HMAC_SIGNATURE_777',
  oauthCode: 'CANARY_OAUTH_CODE_666',
  customSecret: 'CUSTOM_CORP_TOKEN_424242',
  privateKey: 'CANARY_PRIVATE_KEY_BODY_LINE_12345',
  dbPass: 'CANARY_DB_PASS_555',
};

describe('redactHeaders', () => {
  it('redacts denylisted headers case-insensitively with [REDACTED:<name>] and preserves benign headers', () => {
    const result = redactHeaders({
      Authorization: `Bearer ${CANARY_SECRETS.bearer}`,
      'Set-Cookie': `session=${CANARY_SECRETS.session}; HttpOnly; Secure`,
      Cookie: `sid=${CANARY_SECRETS.session}`,
      'X-Api-Key': CANARY_SECRETS.apiToken,
      'X-Auth-Token': CANARY_SECRETS.apiToken,
      'X-CSRF-Token': CANARY_SECRETS.csrf,
      'Content-Type': 'application/json',
      'Next-Action': 'abc123actionhash',
      Location: `/login?code=${CANARY_SECRETS.oauthCode}&next=/checkout`,
    });

    expect(result.value.Authorization).toBe('[REDACTED:authorization]');
    expect(result.value['Set-Cookie']).toBe('[REDACTED:set-cookie]');
    expect(result.value.Cookie).toBe('[REDACTED:cookie]');
    expect(result.value['X-Api-Key']).toBe('[REDACTED:x-api-key]');
    expect(result.value['X-Auth-Token']).toBe('[REDACTED:x-auth-token]');
    expect(result.value['X-CSRF-Token']).toBe('[REDACTED:x-csrf-token]');
    expect(result.value['Content-Type']).toBe('application/json');
    expect(result.value['Next-Action']).toBe('abc123actionhash');
    expect(result.value.Location).toBe('/login?code=[REDACTED:code]&next=/checkout');

    const dumped = JSON.stringify(result);
    expect(dumped).not.toContain(CANARY_SECRETS.bearer);
    expect(dumped).not.toContain(CANARY_SECRETS.session);
    expect(dumped).not.toContain(CANARY_SECRETS.apiToken);
    expect(dumped).not.toContain(CANARY_SECRETS.csrf);
    expect(dumped).not.toContain(CANARY_SECRETS.oauthCode);
    expect(result.summary.totalRedactions).toBeGreaterThanOrEqual(7);
    expect(result.summary.ruleCounts['header:authorization']).toBe(1);
    expect(result.summary.ruleCounts['header:set-cookie']).toBe(1);
  });
});

describe('redactUrl', () => {
  it('redacts sensitive query params, fragment tokens, and URL credentials while keeping benign params', () => {
    const url =
      `https://alice:${CANARY_SECRETS.password}@api.example.com/v1/callback` +
      `?token=${CANARY_SECRETS.apiToken}&access_token=${CANARY_SECRETS.bearer}` +
      `&api_key=${CANARY_SECRETS.google}&secret=${CANARY_SECRETS.session}` +
      `&password=${CANARY_SECRETS.password}&sig=${CANARY_SECRETS.querySig}` +
      `&code=${CANARY_SECRETS.oauthCode}&jwt=${CANARY_SECRETS.jwt}` +
      `&session=${CANARY_SECRETS.session}&page=2&sort=asc` +
      `#access_token=${CANARY_SECRETS.bearer}&tab=billing`;

    const result = redactUrl(url);
    expect(result.value).toContain('page=2');
    expect(result.value).toContain('sort=asc');
    expect(result.value).toContain('tab=billing');
    expect(result.value).toContain('token=[REDACTED:token]');
    expect(result.value).toContain('sig=[REDACTED:sig]');

    const dumped = JSON.stringify(result);
    for (const secret of [
      CANARY_SECRETS.password,
      CANARY_SECRETS.apiToken,
      CANARY_SECRETS.bearer,
      CANARY_SECRETS.google,
      CANARY_SECRETS.session,
      CANARY_SECRETS.querySig,
      CANARY_SECRETS.oauthCode,
      CANARY_SECRETS.jwt,
    ]) {
      expect(dumped).not.toContain(secret);
    }
    expect(result.summary.totalRedactions).toBeGreaterThanOrEqual(10);
  });

  it('handles relative URLs cleanly without throwing', () => {
    const result = redactUrl(`/auth/verify?token=${CANARY_SECRETS.apiToken}&next=/home`);
    expect(result.value).toBe('/auth/verify?token=[REDACTED:token]&next=/home');
    expect(result.value).not.toContain(CANARY_SECRETS.apiToken);
  });
});

describe('redactText', () => {
  it('scrubs JWTs, Bearer/Basic tokens, provider key prefixes, private keys, DB URLs, and kv pairs', () => {
    const input = [
      `jwt: ${CANARY_SECRETS.jwt}`,
      `auth: Bearer ${CANARY_SECRETS.bearer}`,
      `basic: Basic ${CANARY_SECRETS.basic}`,
      `openai: ${CANARY_SECRETS.openai}`,
      `anthropic: ${CANARY_SECRETS.anthropic}`,
      `google: ${CANARY_SECRETS.google}`,
      `ghp: ${CANARY_SECRETS.ghp}`,
      `ghpat: ${CANARY_SECRETS.ghPat}`,
      `aws: ${CANARY_SECRETS.aws}`,
      `slack: ${CANARY_SECRETS.slack}`,
      `form: user=mehedi&password=${CANARY_SECRETS.password}&secret=${CANARY_SECRETS.session}`,
      `db: postgres://admin:${CANARY_SECRETS.dbPass}@db.internal:5432/app`,
      `-----BEGIN RSA PRIVATE KEY-----\n${CANARY_SECRETS.privateKey}\n-----END RSA PRIVATE KEY-----`,
      'Normal error: button "Pay now" not visible',
    ].join('\n');

    const result = redactText(input);
    expect(result.value).toContain('Normal error: button "Pay now" not visible');
    expect(result.value).toContain('user=mehedi');

    const dumped = JSON.stringify(result);
    for (const secret of [
      CANARY_SECRETS.jwt,
      CANARY_SECRETS.bearer,
      CANARY_SECRETS.basic,
      CANARY_SECRETS.openai,
      CANARY_SECRETS.anthropic,
      CANARY_SECRETS.google,
      CANARY_SECRETS.ghp,
      CANARY_SECRETS.ghPat,
      CANARY_SECRETS.aws,
      CANARY_SECRETS.slack,
      CANARY_SECRETS.password,
      CANARY_SECRETS.session,
      CANARY_SECRETS.dbPass,
      CANARY_SECRETS.privateKey,
    ]) {
      expect(dumped).not.toContain(secret);
    }
    expect(result.summary.totalRedactions).toBeGreaterThanOrEqual(13);
  });

  it('supports user redactPatterns and redactKeys while recording counts only', () => {
    const result = redactText(
      `corp_id=${CANARY_SECRETS.customSecret} internalHeader=${CANARY_SECRETS.apiToken}`,
      {
        redactPatterns: [/CUSTOM_CORP_TOKEN_\d+/g],
        redactKeys: ['internalHeader'],
      },
    );

    const dumped = JSON.stringify(result);
    expect(dumped).not.toContain(CANARY_SECRETS.customSecret);
    expect(dumped).not.toContain(CANARY_SECRETS.apiToken);
    expect(result.summary.totalRedactions).toBe(2);
  });
});

describe('redactJsonValue & redactBody', () => {
  it('recursively redacts nested sensitive keys and guards against cycles and excessive depth', () => {
    const circular: Record<string, unknown> = {
      ok: true,
      nested: {
        token: CANARY_SECRETS.apiToken,
        apiKey: CANARY_SECRETS.google,
        deep: {
          password: CANARY_SECRETS.password,
          note: `Failed using Bearer ${CANARY_SECRETS.bearer}`,
        },
        credentials: { user: 'alice', secret: CANARY_SECRETS.session },
        nullableToken: null,
      },
    };
    circular.self = circular;

    const result = redactJsonValue(circular);
    const value = result.value as Record<string, unknown>;
    expect(value.ok).toBe(true);
    expect(value.self).toBe('[Circular]');
    expect((value.nested as Record<string, unknown>).nullableToken).toBeNull();
    expect((value.nested as Record<string, unknown>).credentials).toBe('[REDACTED:credentials]');

    const dumped = JSON.stringify(result);
    expect(dumped).not.toContain(CANARY_SECRETS.apiToken);
    expect(dumped).not.toContain(CANARY_SECRETS.google);
    expect(dumped).not.toContain(CANARY_SECRETS.password);
    expect(dumped).not.toContain(CANARY_SECRETS.bearer);
    expect(dumped).not.toContain(CANARY_SECRETS.session);

    // Depth guard on deeply nested objects
    let deep: Record<string, unknown> = { leaf: 'ok' };
    for (let i = 0; i < 60; i += 1) {
      deep = { child: deep };
    }
    const deepRes = redactJsonValue(deep, { maxDepth: 16 });
    expect(JSON.stringify(deepRes.value)).toContain('[Truncated:max-depth]');
  });

  it('redacts nested JSON, form-encoded bodies, RSC Flight frames, and enforces the 64 KB cap', () => {
    // 1. JSON body (same shape as golden /boom fixture)
    const jsonRes = redactBody(
      JSON.stringify({
        error: 'Internal database failure',
        token: CANARY_SECRETS.apiToken,
        user: { refreshToken: CANARY_SECRETS.bearer, name: 'Alice' },
      }),
      { mimeType: 'application/json' },
    );
    expect(jsonRes.truncated).toBe(false);
    expect(jsonRes.value).toContain('Internal database failure');
    expect(jsonRes.value).toContain('Alice');
    expect(jsonRes.value).not.toContain(CANARY_SECRETS.apiToken);
    expect(jsonRes.value).not.toContain(CANARY_SECRETS.bearer);

    // 2. Form-encoded body
    const formRes = redactBody(
      `email=a%40b.com&password=${CANARY_SECRETS.password}&api_key=${CANARY_SECRETS.apiToken}`,
      { mimeType: 'application/x-www-form-urlencoded' },
    );
    expect(formRes.value).toContain('email=a%40b.com');
    expect(formRes.value).not.toContain(CANARY_SECRETS.password);
    expect(formRes.value).not.toContain(CANARY_SECRETS.apiToken);

    // 3. RSC Flight frame (`text/x-component`)
    const rscBody =
      `0:{"a":"$@1","session":"${CANARY_SECRETS.session}"}\n` +
      `1:E{"digest":"NEXT_ERR_42","message":"Boom with Bearer ${CANARY_SECRETS.bearer}","token":"${CANARY_SECRETS.apiToken}"}\n`;
    const rscRes = redactBody(rscBody, { mimeType: 'text/x-component; charset=utf-8' });
    expect(rscRes.value).toContain('NEXT_ERR_42');
    expect(rscRes.value).not.toContain(CANARY_SECRETS.session);
    expect(rscRes.value).not.toContain(CANARY_SECRETS.bearer);
    expect(rscRes.value).not.toContain(CANARY_SECRETS.apiToken);

    // 4. 64 KB cap enforced strictly even on huge payloads with secrets near start & end
    expect(DEFAULT_MAX_BODY_BYTES).toBe(65_536);
    const huge = `{"token":"${CANARY_SECRETS.apiToken}","pad":"${'a'.repeat(100_000)}","tail":"${CANARY_SECRETS.session}"}`;
    const hugeRes = redactBody(huge, { mimeType: 'application/json' });
    expect(hugeRes.truncated).toBe(true);
    expect(Buffer.byteLength(hugeRes.value, 'utf8')).toBeLessThanOrEqual(DEFAULT_MAX_BODY_BYTES);
    expect(hugeRes.value).not.toContain(CANARY_SECRETS.apiToken);
    expect(hugeRes.value).not.toContain(CANARY_SECRETS.session);
  });

  it('preserves GraphQL extensions.code while redacting compound secret JSON keys and ARIA password inputs', () => {
    const gqlBody = redactBody(
      JSON.stringify({
        data: null,
        errors: [{ message: 'Inventory lock failed', extensions: { code: 'CONFLICT' } }],
        debug: {
          userPassword: CANARY_SECRETS.password,
          resetToken: CANARY_SECRETS.apiToken,
          stripeSecret: CANARY_SECRETS.session,
        },
      }),
      { mimeType: 'application/json' },
    );

    expect(gqlBody.value).toContain('"code":"CONFLICT"');
    expect(gqlBody.value).toContain('Inventory lock failed');
    expect(gqlBody.value).not.toContain(CANARY_SECRETS.password);
    expect(gqlBody.value).not.toContain(CANARY_SECRETS.apiToken);
    expect(gqlBody.value).not.toContain(CANARY_SECRETS.session);

    const ariaYaml = [
      '- form "Sign in":',
      '  - textbox "Email": user@example.com',
      `  - textbox "Password": ${CANARY_SECRETS.password}`,
      '  - button "Reset Password"',
    ].join('\n');
    const ariaRes = redactText(ariaYaml);
    expect(ariaRes.value).toContain('user@example.com');
    expect(ariaRes.value).toContain('- button "Reset Password"');
    expect(ariaRes.value).toContain('- textbox "Password": [REDACTED:aria-input]');
    expect(ariaRes.value).not.toContain(CANARY_SECRETS.password);
  });
});

describe('redactFailureBundle', () => {
  it('removes every canary secret across all FailureBundle fields and is idempotent on re-run', () => {
    const rawBundle: FailureBundle = {
      schemaVersion: SCHEMA_VERSION,
      runId: 'run-canary',
      timestamp: '2026-12-27T02:00:00.000Z',
      playwrightVersion: '1.66.1',
      nodeVersion: 'v20.19.0',
      rootDir: '/workspace/app',
      retriesConfigured: 0,
      test: {
        id: 't1',
        title: 'checkout flow',
        titlePath: ['checkout.spec.ts', 'checkout flow'],
        file: 'tests/checkout.spec.ts',
        absoluteFile: '/workspace/app/tests/checkout.spec.ts',
        line: 10,
        column: 5,
        projectName: 'chromium',
      },
      status: 'failed',
      attempts: [
        {
          retry: 0,
          status: 'failed',
          durationMs: 1200,
          startTime: 1798315000000,
          errors: [
            {
              message: `Request failed with Bearer ${CANARY_SECRETS.bearer}`,
              stack: `Error at https://app.test/login?token=${CANARY_SECRETS.apiToken}`,
            },
          ],
        },
      ],
      failingStep: {
        title: `locator.click() with secret=${CANARY_SECRETS.session}`,
        startTime: 1798315000100,
        endTime: 1798315001100,
        errorMessage: `Failed key=${CANARY_SECRETS.openai}`,
      },
      signals: {
        source: 'trace',
        traceCapabilities: {
          found: true,
          hasNetwork: true,
          hasBodies: true,
          bodiesTruncated: false,
          hasConsole: true,
          hasDomSnapshot: true,
          parserVersion: 10,
          warnings: [],
        },
        counts: { totalNetwork: 2, totalConsoleErrors: 1, totalPageErrors: 1 },
        networkEvents: [
          {
            url: `http://127.0.0.1:4311/graphql?access_token=${CANARY_SECRETS.jwt}`,
            origin: 'http://127.0.0.1:4311',
            method: 'POST',
            status: 500,
            resourceType: 'fetch',
            mimeType: 'application/json',
            startTime: 1798315000200,
            requestHeaders: {
              Authorization: `Bearer ${CANARY_SECRETS.bearer}`,
              'Content-Type': 'application/json',
            },
            responseHeaders: {
              'Set-Cookie': `session=${CANARY_SECRETS.session}; HttpOnly`,
              'Content-Type': 'application/json',
            },
            responseBody: JSON.stringify({
              error: 'Internal database failure',
              token: CANARY_SECRETS.apiToken,
            }),
            inFailingWindow: true,
          },
          {
            url: 'http://127.0.0.1:4311/action',
            origin: 'http://127.0.0.1:4311',
            method: 'POST',
            status: 200,
            resourceType: 'fetch',
            mimeType: 'text/x-component; charset=utf-8',
            startTime: 1798315000250,
            responseBody: `1:E{"digest":"D1","message":"fail ${CANARY_SECRETS.ghp}"}\n`,
            inFailingWindow: true,
          },
        ],
        consoleEvents: [
          {
            type: 'error',
            text: `Auth failure for ${CANARY_SECRETS.anthropic} and password=${CANARY_SECRETS.password}`,
            timestamp: 1798315000300,
            location: { url: `http://127.0.0.1:4310/app.js?sig=${CANARY_SECRETS.querySig}` },
            inFailingWindow: true,
          },
        ],
        pageErrors: [
          {
            name: 'Error',
            message: `Boom ${CANARY_SECRETS.aws}`,
            stack: `Error: ${CANARY_SECRETS.slack}`,
            timestamp: 1798315000350,
            location: { url: `http://127.0.0.1:4310/app.js?code=${CANARY_SECRETS.oauthCode}` },
            inFailingWindow: true,
          },
        ],
        domContext: {
          url: `http://127.0.0.1:4310/callback?token=${CANARY_SECRETS.apiToken}`,
          title: `App ${CANARY_SECRETS.customSecret}`,
          format: 'aria-yaml',
          content: `- textbox "API Key": ${CANARY_SECRETS.google}`,
        },
      },
      redactionSummary: { totalRedactions: 0, ruleCounts: {} },
    };

    const redacted = redactFailureBundle(rawBundle, {
      redactPatterns: [/CUSTOM_CORP_TOKEN_\d+/g],
    });

    // Must not mutate input
    expect(rawBundle.signals.networkEvents[0]?.requestHeaders?.Authorization).toContain(
      CANARY_SECRETS.bearer,
    );

    const serialized = JSON.stringify(redacted);
    for (const secret of Object.values(CANARY_SECRETS)) {
      if (
        secret === CANARY_SECRETS.basic ||
        secret === CANARY_SECRETS.csrf ||
        secret === CANARY_SECRETS.ghPat ||
        secret === CANARY_SECRETS.privateKey ||
        secret === CANARY_SECRETS.dbPass
      ) {
        continue;
      }
      expect(serialized).not.toContain(secret);
    }

    // Rule counts only — never values
    expect(redacted.redactionSummary.totalRedactions).toBeGreaterThanOrEqual(15);
    expect(JSON.stringify(redacted.redactionSummary)).not.toContain('CANARY');

    // Idempotent second pass (e.g. before PR comment)
    const secondPass = redactFailureBundle(redacted, {
      redactPatterns: [/CUSTOM_CORP_TOKEN_\d+/g],
    });
    expect(secondPass).toEqual(redacted);
  });
});
