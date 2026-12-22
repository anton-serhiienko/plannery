import { describe, expect, it } from 'vitest';
import { isSameOrigin } from '../lib/origin';

const check = (headers: Record<string, string>) => isSameOrigin(new Headers(headers));

describe('isSameOrigin', () => {
  it('accepts requests from the app itself', () => {
    expect(check({ origin: 'https://app.example', host: 'app.example' })).toBe(true);
    expect(check({ origin: 'http://localhost:3000', host: 'localhost:3000' })).toBe(true);
    // Behind a proxy the public host is in x-forwarded-host.
    expect(check({ origin: 'https://app.example', 'x-forwarded-host': 'app.example', host: '10.0.0.1' })).toBe(true);
  });

  it('rejects other sites, opaque and missing origins', () => {
    expect(check({ origin: 'https://evil.example', host: 'app.example' })).toBe(false);
    expect(check({ origin: 'https://app.example.evil.example', host: 'app.example' })).toBe(false);
    expect(check({ origin: 'null', host: 'app.example' })).toBe(false);
    expect(check({ host: 'app.example' })).toBe(false);
  });
});
